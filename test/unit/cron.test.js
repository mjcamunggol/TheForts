import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from '../helpers/d1.js';
import { stubFetch } from '../helpers/fetchStub.js';
import { countStatements } from '../helpers/countDb.js';
import { seedUser } from '../helpers/api.js';
import { bookingEnv } from '../helpers/booking.js';
import { clock } from '../../functions/lib/clock.js';
import cron, { runCron } from '../../workers/cron/index.js';

const T0 = new Date('2026-12-04T03:00:00.000Z');
const realNow = clock.now;
let stub;
const iso = (offsetMs) => new Date(T0.getTime() + offsetMs).toISOString();
const DAY = 86400000;
const envFor = (db) => bookingEnv(db, { BREVO_API_KEY: 'k', SENDER_EMAIL: 's@example.com', SENDER_NAME: 'Forts' });

beforeEach(() => {
  clock.now = () => new Date(T0);
  stub = stubFetch(() => new Response('{}', { status: 201 }));
});
afterEach(() => { clock.now = realNow; stub.restore(); });

async function seedHold(db, ref, date) {
  const r = await db.prepare(`INSERT INTO bookings (reference, status, category, package_id, time_slot, check_in_date, check_out_date,
      check_in_time, check_out_time, nights, guest_name, guest_email, guest_phone, guest_count, required_deposit, final_price, expires_at, created_at, updated_at)
    VALUES (?, 'PENDING', 'resort', 'overnight-family', 'overnight', ?, ?, '14:00', '12:00', 1, 'Ana', 'g@example.com', '0917', 8, 100, 200, ?, ?, ?)`)
    .bind(ref, date, date, iso(-3600000), iso(-DAY), iso(-DAY)).run();
  await db.prepare('INSERT INTO booking_slots (slot_date, block, booking_id) VALUES (?, ?, ?)').bind(date, 'AM', r.meta.last_row_id).run();
  return r.meta.last_row_id;
}

async function seedPurgeRows(db) {
  const sec = Math.floor(T0.getTime() / 1000);
  const uid = await seedUser(db, { username: 'u', password: 'pw' });
  await db.batch([
    db.prepare('INSERT INTO rate_limits (bucket, window_start, count) VALUES (?,?,1)').bind('old', sec - 3 * 3600),
    db.prepare('INSERT INTO rate_limits (bucket, window_start, count) VALUES (?,?,1)').bind('cur', Math.floor(sec / 3600) * 3600),
    ...[['old', -8 * DAY], ['new', DAY]].map(([id, off]) => db.prepare(
      'INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at) VALUES (?,?,?,?,?)').bind(id, uid, iso(-30 * DAY), iso(off), iso(-30 * DAY))),
    ...[['old', -181 * DAY], ['new', -DAY]].map(([t, off]) => db.prepare(
      `INSERT INTO auth_events (user_id, username_tried, ip, event, created_at) VALUES (?,?,?,'LOGIN_OK',?)`).bind(uid, t, '1.1.1.1', iso(off))),
  ]);
}
const ids = async (db, sql) => (await db.prepare(sql).all()).results.map((r) => Object.values(r)[0]);

test('runCron expires, emails and purges', async () => {
  const db = await createTestDb();
  const id = await seedHold(db, 'F-1', '2026-12-10');
  await seedPurgeRows(db);
  const out = await runCron(envFor(db));
  assert.deepEqual(out, { expired: 1, sent: 2, failed: 0 });
  assert.equal((await db.prepare('SELECT status FROM bookings WHERE id = ?').bind(id).first()).status, 'EXPIRED');
  assert.equal(stub.calls.length, 2);
  assert.deepEqual(await ids(db, 'SELECT bucket FROM rate_limits'), ['cur']);
  assert.deepEqual(await ids(db, 'SELECT id FROM sessions'), ['new']);
  assert.deepEqual(await ids(db, 'SELECT username_tried FROM auth_events'), ['new']);
});

test('second run does nothing new', async () => {
  const db = await createTestDb();
  await seedHold(db, 'F-1', '2026-12-10');
  await runCron(envFor(db));
  const n = async () => [await ids(db, 'SELECT id FROM activity_log'), await ids(db, 'SELECT id FROM email_outbox')];
  const before = await n();
  stub.calls.length = 0;
  assert.deepEqual(await runCron(envFor(db)), { expired: 0, sent: 0, failed: 0 });
  assert.deepEqual(await n(), before);
  assert.equal(stub.calls.length, 0);
});

test('budget: at most 45 statements and 15 sends', async () => {
  const raw = await createTestDb();
  for (let i = 0; i < 3; i++) await seedHold(raw, `F-${i}`, `2026-12-1${i}`);
  const b = await seedHold(raw, 'F-X', '2026-12-20');
  await raw.prepare(`UPDATE bookings SET status = 'CONFIRMED', expires_at = NULL WHERE id = ?`).bind(b).run();
  for (let i = 0; i < 20; i++) {
    await raw.prepare(`INSERT INTO email_outbox (dedupe_key, kind, booking_id, to_email, to_name, created_at, next_attempt_at)
      VALUES (?, 'GUEST_EXPIRED', ?, 'g@example.com', 'Ana', ?, ?)`).bind(`k${i}`, b, iso(-DAY), iso(-DAY)).run();
  }
  const { db, counter } = countStatements(raw);
  const out = await runCron(envFor(db));
  assert.equal(out.expired, 3);
  assert.ok(out.sent <= 15);
  assert.ok(counter.n <= 45, `statements: ${counter.n}`);
});

test('scheduled hands runCron to waitUntil', async () => {
  const db = await createTestDb();
  await seedHold(db, 'F-1', '2026-12-10');
  let p;
  cron.scheduled({}, envFor(db), { waitUntil: (x) => { p = x; } });
  assert.deepEqual(await p, { expired: 1, sent: 2, failed: 0 });
});
