import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from '../helpers/d1.js';
import { stubFetch } from '../helpers/fetchStub.js';
import { countStatements } from '../helpers/countDb.js';
import { clock } from '../../functions/lib/clock.js';
import { encryptGatepass } from '../../functions/lib/gatepass.js';
import { enqueueStmt, deliverDue } from '../../functions/lib/outbox.js';
import { KINDS } from '../../functions/lib/emailTemplates.js';

const T0 = new Date('2026-12-04T03:00:00.000Z');
const realNow = clock.now;
let stub;
const env = {
  BREVO_API_KEY: 'k', SENDER_EMAIL: 's@example.com', SENDER_NAME: 'Forts',
  PUBLIC_SITE_URL: 'https://theforts.pages.dev', OWNER_EMAIL: 'owner@example.com',
  GATEPASS_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
};
const setNow = (d) => { clock.now = () => new Date(d); };
const brevoOk = () => new Response('{}', { status: 201 });

beforeEach(() => { setNow(T0); });
afterEach(() => { clock.now = realNow; stub?.restore(); stub = null; });

async function seed(db, { email = 'g@example.com', enc = null, reference = 'FORTS-123456' } = {}) {
  const iso = T0.toISOString();
  await db.prepare(`INSERT INTO site_config (config_key, config_json) VALUES ('payment_accounts', ?)
    ON CONFLICT(config_key) DO UPDATE SET config_json = excluded.config_json`)
    .bind(JSON.stringify({ gcashNumber: '0917', gcashAccountName: 'A', bdoNumber: '001', bdoAccountName: 'B' })).run();
  const r = await db.prepare(`INSERT INTO bookings (reference, status, category, package_id, time_slot, check_in_date, check_out_date,
      check_in_time, check_out_time, nights, guest_name, guest_email, guest_phone, guest_count, gatepass_enc, required_deposit,
      final_price, expires_at, created_at, updated_at)
    VALUES (?, 'PENDING', 'resort', 'overnight-family', 'overnight', '2026-12-10', '2026-12-12', '14:00', '12:00', 2, 'Ana', ?, '0917', 8, ?, 8499, 17998, ?, ?, ?)`)
    .bind(reference, email, enc, iso, iso, iso).run();
  return r.meta.last_row_id;
}

const enqueueBoth = (db, id, opts = {}) => db.batch([
  enqueueStmt(db, { kind: KINDS.GUEST_RECEIVED, recipient: 'guest', whereSql: 'b.id = ?', params: [id], now: T0.toISOString() }),
  enqueueStmt(db, { kind: KINDS.OWNER_NEW_BOOKING, recipient: 'owner', ownerEmail: env.OWNER_EMAIL, whereSql: 'b.id = ?', params: [id], now: T0.toISOString() }),
  ...(opts.extra || []),
].filter(Boolean));
const rows = async (db) => (await db.prepare('SELECT * FROM email_outbox ORDER BY id').all()).results;

test('enqueue is idempotent', async () => {
  const db = createTestDb();
  const id = await seed(db);
  await enqueueBoth(db, id);
  await enqueueBoth(db, id);
  const r = await rows(db);
  assert.equal(r.length, 2);
  assert.equal(r[0].dedupe_key, `booking:${id}:GUEST_RECEIVED`);
  assert.equal(r[1].to_email, 'owner@example.com');
  assert.equal(r[1].to_name, 'The Forts Riverside');
  assert.equal(r[0].to_name, 'Ana');
});

test('dedupeSuffix allows a distinct row', async () => {
  const db = createTestDb();
  const id = await seed(db);
  const mk = (s) => enqueueStmt(db, { kind: KINDS.GUEST_TRACKER_LINK, recipient: 'guest', whereSql: 'b.id = ?', params: [id], now: T0.toISOString(), dedupeSuffix: s });
  await db.batch([mk(':h1'), mk(':h2'), mk(':h1')]);
  assert.equal((await rows(db)).length, 2);
});

test('guest row skipped without email', async () => {
  const db = createTestDb();
  const id = await seed(db, { email: null });
  await enqueueBoth(db, id);
  const r = await rows(db);
  assert.equal(r.length, 1);
  assert.equal(r[0].kind, 'OWNER_NEW_BOOKING');
});

test('owner row skipped without OWNER_EMAIL', async () => {
  const db = createTestDb();
  const id = await seed(db);
  assert.equal(enqueueStmt(db, { kind: KINDS.OWNER_EXPIRED, recipient: 'owner', ownerEmail: undefined, whereSql: 'b.id = ?', params: [id], now: T0.toISOString() }), null);
  assert.equal(enqueueStmt(db, { kind: KINDS.OWNER_EXPIRED, recipient: 'owner', ownerEmail: '', whereSql: 'b.id = ?', params: [id], now: T0.toISOString() }), null);
});

test('deliverDue sends and marks SENT', async () => {
  const db = createTestDb();
  const id = await seed(db, { enc: await encryptGatepass(env, 'K7QM-3XRP-9DTA') });
  await enqueueBoth(db, id);
  stub = stubFetch(brevoOk);
  const { db: cdb, counter } = countStatements(db);
  const res = await deliverDue(Object.assign({}, env, { DB: cdb }), {});
  assert.deepEqual(res, { sent: 2, failed: 0 });
  assert.equal(stub.calls.filter((c) => c.url.includes('api.brevo.com')).length, 2);
  assert.ok(stub.calls.some((c) => JSON.parse(c.init.body).htmlContent.includes('K7QM-3XRP-9DTA')));
  assert.equal(counter.n, 4);
  for (const r of await rows(db)) {
    assert.equal(r.status, 'SENT');
    assert.ok(r.subject);
    assert.equal(r.sent_at, T0.toISOString());
    assert.equal(r.last_error, null);
  }
});

test('failure schedules backoff and ends DEAD after 6 attempts', async () => {
  const db = createTestDb();
  const id = await seed(db);
  await db.batch([enqueueStmt(db, { kind: KINDS.GUEST_RECEIVED, recipient: 'guest', whereSql: 'b.id = ?', params: [id], now: T0.toISOString() })]);
  stub = stubFetch(() => new Response('x', { status: 500 }));
  const e = { ...env, DB: db };
  assert.deepEqual(await deliverDue(e, {}), { sent: 0, failed: 1 });
  let r = (await rows(db))[0];
  assert.equal(r.status, 'FAILED');
  assert.equal(r.attempts, 1);
  assert.equal(r.next_attempt_at, new Date(T0.getTime() + 3600e3).toISOString());
  assert.equal(r.last_error, 'EMAIL_FAILED');
  // not due yet
  assert.deepEqual(await deliverDue(e, {}), { sent: 0, failed: 0 });
  for (let k = 2; k <= 6; k++) {
    const at = new Date(r.next_attempt_at);
    setNow(at);
    await deliverDue(e, {});
    r = (await rows(db))[0];
    assert.equal(r.attempts, k);
    if (k < 6) {
      assert.equal(r.status, 'FAILED');
      assert.equal(r.next_attempt_at, new Date(at.getTime() + 2 ** (k - 1) * 3600e3).toISOString());
    }
  }
  assert.equal(r.status, 'DEAD');
  setNow(new Date(Date.parse(r.next_attempt_at) + 86400e3));
  assert.deepEqual(await deliverDue(e, {}), { sent: 0, failed: 0 });
});

test('concurrent deliverDue sends each row once', async () => {
  const db = createTestDb();
  const id = await seed(db);
  await enqueueBoth(db, id);
  stub = stubFetch(brevoOk);
  const e = { ...env, DB: db };
  const [a, b] = await Promise.all([deliverDue(e, {}), deliverDue(e, {})]);
  assert.equal(stub.calls.length, 2);
  assert.equal(a.sent + b.sent, 2);
});

test('limit and bookingId filter', async () => {
  const db = createTestDb();
  const id1 = await seed(db);
  const id2 = await seed(db, { reference: 'FORTS-222222' });
  await enqueueBoth(db, id1);
  await enqueueBoth(db, id2);
  stub = stubFetch(brevoOk);
  await deliverDue({ ...env, DB: db }, { bookingId: id2 });
  assert.equal(stub.calls.length, 2);
  await deliverDue({ ...env, DB: db }, { limit: 1 });
  assert.equal(stub.calls.length, 3);
});

async function fillSent(db, n) {
  const iso = T0.toISOString();
  for (let i = 0; i < n; i++) {
    await db.prepare(`INSERT INTO email_outbox (dedupe_key, kind, to_email, status, sent_at, created_at) VALUES (?, 'X', 'a@b.c', 'SENT', ?, ?)`)
      .bind(`fill:${i}`, iso, iso).run();
  }
}

test('daily caps: 270 blocks guests', async () => {
  const db = createTestDb();
  const id = await seed(db);
  await enqueueBoth(db, id);
  await fillSent(db, 270);
  stub = stubFetch(brevoOk);
  assert.deepEqual(await deliverDue({ ...env, DB: db }, {}), { sent: 0, failed: 0 });
  assert.equal(stub.calls.length, 0);
});

test('daily caps: 240 blocks owner but not guest', async () => {
  const db = createTestDb();
  const id = await seed(db);
  await enqueueBoth(db, id);
  await fillSent(db, 240);
  stub = stubFetch(brevoOk);
  assert.deepEqual(await deliverDue({ ...env, DB: db }, {}), { sent: 1, failed: 0 });
  const r = (await rows(db)).filter((x) => x.dedupe_key.startsWith('booking:'));
  assert.equal(r.find((x) => x.kind === 'GUEST_RECEIVED').status, 'SENT');
  assert.equal(r.find((x) => x.kind === 'OWNER_NEW_BOOKING').status, 'PENDING');
});

test('render failure is recorded without sending', async () => {
  const db = createTestDb();
  const id = await seed(db, { enc: 'AAAAAAAAAAAAAAAAAAAAAAAA' });
  await db.batch([enqueueStmt(db, { kind: KINDS.GUEST_RECEIVED, recipient: 'guest', whereSql: 'b.id = ?', params: [id], now: T0.toISOString() })]);
  stub = stubFetch(brevoOk);
  const logged = [];
  const origErr = console.error;
  console.error = (...a) => logged.push(a);
  try {
    assert.deepEqual(await deliverDue({ ...env, DB: db }, {}), { sent: 0, failed: 1 });
  } finally {
    console.error = origErr;
  }
  assert.deepEqual(logged.map((a) => a.slice(0, 3)), [['[outbox] render failed', 1, 'GUEST_RECEIVED']]);
  assert.equal(stub.calls.length, 0);
  const r = (await rows(db))[0];
  assert.equal(r.status, 'FAILED');
  assert.equal(r.last_error, 'RENDER_FAILED');
});

test('a row at 6 attempts is never re-claimed', async () => {
  const db = createTestDb();
  const id = await seed(db);
  await db.batch([enqueueStmt(db, { kind: KINDS.GUEST_RECEIVED, recipient: 'guest', whereSql: 'b.id = ?', params: [id], now: T0.toISOString() })]);
  await db.prepare(`UPDATE email_outbox SET status = 'FAILED', attempts = 6, next_attempt_at = '2026-01-01T00:00:00.000Z'`).run();
  stub = stubFetch(brevoOk);
  assert.deepEqual(await deliverDue({ ...env, DB: db }, {}), { sent: 0, failed: 0 });
  assert.equal(stub.calls.length, 0);
  assert.equal((await rows(db))[0].attempts, 6);
});

test('corrupt gatepass only fails kinds that render it', async () => {
  const db = createTestDb();
  const id = await seed(db, { enc: 'AAAAAAAAAAAAAAAAAAAAAAAA' });
  await enqueueBoth(db, id);
  stub = stubFetch(brevoOk);
  const origErr = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await deliverDue({ ...env, DB: db }, {}), { sent: 1, failed: 1 });
  } finally {
    console.error = origErr;
  }
  const r = await rows(db);
  assert.equal(r.find((x) => x.kind === 'OWNER_NEW_BOOKING').status, 'SENT');
  const g = r.find((x) => x.kind === 'GUEST_RECEIVED');
  assert.equal(g.status, 'FAILED');
  assert.equal(g.last_error, 'RENDER_FAILED');
});

test('latestPayment enqueue links the newest payment', async () => {
  const db = createTestDb();
  const id = await seed(db);
  const iso = T0.toISOString();
  const pay = (amt) => db.prepare(`INSERT INTO payments (booking_id, kind, amount, method, paid_on, created_at) VALUES (?, 'PAYMENT', ?, 'GCASH', '2026-12-04', ?)`).bind(id, amt, iso).run();
  await pay(100);
  const p2 = (await pay(200)).meta.last_row_id;
  const enq = () => enqueueStmt(db, { kind: 'GUEST_PAYMENT', recipient: 'guest', whereSql: 'b.id = ?', params: [id], now: iso, latestPayment: true, dedupeSuffix: 'ignored' }).run();
  await enq();
  await enq();
  const rows = (await db.prepare('SELECT payment_id, dedupe_key FROM email_outbox').all()).results;
  assert.deepEqual(rows, [{ payment_id: p2, dedupe_key: `booking:${id}:GUEST_PAYMENT:${p2}` }]);
});

test('deliverDue renders the linked payment', async () => {
  const db = createTestDb();
  const id = await seed(db);
  const iso = T0.toISOString();
  await db.prepare(`INSERT INTO payments (booking_id, kind, amount, method, paid_on, created_at) VALUES (?, 'PAYMENT', 2500, 'GCASH', '2026-12-04', ?)`).bind(id, iso).run();
  await enqueueStmt(db, { kind: KINDS.GUEST_PAYMENT, recipient: 'guest', whereSql: 'b.id = ?', params: [id], now: iso, latestPayment: true }).run();
  stub = stubFetch(brevoOk);
  const res = await deliverDue(Object.assign({}, env, { DB: db }), {});
  assert.deepEqual(res, { sent: 1, failed: 0 });
  const html = JSON.parse(stub.calls.find((c) => c.url.includes('api.brevo.com')).init.body).htmlContent;
  assert.ok(html.includes('₱2,500') && html.includes('GCASH'));
});
