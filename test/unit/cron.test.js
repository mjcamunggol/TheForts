import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from '../helpers/d1.js';
import { stubFetch } from '../helpers/fetchStub.js';
import { GMAIL_ENV, gmailOk, sendCalls, resetGmail, TOKEN_URL } from '../helpers/gmail.js';
import { countStatements } from '../helpers/countDb.js';
import { seedUser } from '../helpers/api.js';
import { bookingEnv, seedBooking } from '../helpers/booking.js';
import { clock } from '../../functions/lib/clock.js';
import cron, { runCron } from '../../workers/cron/index.js';

const T0 = new Date('2026-12-04T03:00:00.000Z');
const realNow = clock.now;
let stub;
const iso = (offsetMs) => new Date(T0.getTime() + offsetMs).toISOString();
const DAY = 86400000;
const envFor = (db) => bookingEnv(db, { ...GMAIL_ENV, SENDER_EMAIL: 's@example.com', SENDER_NAME: 'Forts' });

beforeEach(() => {
  clock.now = () => new Date(T0);
  resetGmail();
  stub = stubFetch(gmailOk());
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
  assert.deepEqual(out, { expired: 1, sent: 2, failed: 0, reminders: 0, reviews: 0, receiptsPurged: 0, gatepassesPurged: 0 });
  assert.equal((await db.prepare('SELECT status FROM bookings WHERE id = ?').bind(id).first()).status, 'EXPIRED');
  assert.equal(sendCalls(stub).length, 2);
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
  assert.deepEqual(await runCron(envFor(db)), { expired: 0, sent: 0, failed: 0, reminders: 0, reviews: 0, receiptsPurged: 0, gatepassesPurged: 0 });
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
  // subrequests: one token call plus at most the 15 sends, well under the 50 limit
  assert.equal(stub.calls.filter((c) => c.url === TOKEN_URL).length, 1);
  assert.equal(sendCalls(stub).length, out.sent);
  assert.ok(stub.calls.length <= 16, `subrequests: ${stub.calls.length}`);
});

const at = (isoStr) => { clock.now = () => new Date(isoStr); };
const outboxOf = (db, kind) => db.prepare('SELECT dedupe_key FROM email_outbox WHERE kind = ?').bind(kind).all().then((r) => r.results.map((x) => x.dedupe_key));
// Blocks are irrelevant here; dropping them lets several stays share dates.
const seedStay = async (db, over = {}) => {
  const b = await seedBooking(db, envFor(db), { status: 'CONFIRMED', ...over });
  await db.prepare('DELETE FROM booking_slots WHERE booking_id = ?').bind(b.id).run();
  return b;
};

test('reminder at 09:00 Manila', async () => {
  const db = await createTestDb();
  at('2026-12-01T00:00:00Z');
  const { id } = await seedStay(db, { body: { checkInDate: '2026-12-05' } });
  await seedStay(db, { status: 'PENDING', body: { checkInDate: '2026-12-05', guestEmail: 'p@example.com' } });
  at('2026-12-04T00:30:00Z');
  assert.equal((await runCron(envFor(db))).reminders, 0);
  at('2026-12-04T01:00:00Z');
  assert.equal((await runCron(envFor(db))).reminders, 1);
  assert.deepEqual(await outboxOf(db, 'GUEST_REMINDER'), [`booking:${id}:GUEST_REMINDER:2026-12-05`]);
  assert.equal((await runCron(envFor(db))).reminders, 0);
  assert.equal((await outboxOf(db, 'GUEST_REMINDER')).length, 1);
});

test('moved booking gets a new reminder', async () => {
  const db = await createTestDb();
  at('2026-12-01T00:00:00Z');
  const { id } = await seedStay(db, { body: { checkInDate: '2026-12-05' } });
  at('2026-12-04T01:00:00Z');
  await runCron(envFor(db));
  await db.prepare("UPDATE bookings SET check_in_date = '2026-12-06' WHERE id = ?").bind(id).run();
  at('2026-12-05T01:00:00Z');
  assert.equal((await runCron(envFor(db))).reminders, 1);
  assert.equal((await outboxOf(db, 'GUEST_REMINDER')).length, 2);
});

test('no guest emails for a booking without an email address', async () => {
  const db = await createTestDb();
  at('2026-12-01T00:00:00Z');
  const a = await seedStay(db, { body: { checkInDate: '2026-12-05' } });
  const b = await seedStay(db, { body: { checkInDate: '2026-12-05', guestEmail: 'x@example.com' } });
  await db.prepare('UPDATE bookings SET guest_email = NULL WHERE id = ?').bind(a.id).run();
  await db.prepare("UPDATE bookings SET guest_email = '', check_out_date = '2026-12-04' WHERE id = ?").bind(b.id).run();
  await db.prepare("UPDATE bookings SET check_out_date = '2026-12-04' WHERE id = ?").bind(a.id).run();
  at('2026-12-04T12:30:00Z');
  const out = await runCron(envFor(db));
  assert.equal(out.reminders, 0);
  assert.equal(out.reviews, 0);
});

test('review at 20:00 Manila on checkout day', async () => {
  const db = await createTestDb();
  at('2026-12-01T00:00:00Z');
  const { id } = await seedStay(db, { body: { checkInDate: '2026-12-03', nights: 1 } });
  await db.prepare("UPDATE bookings SET check_out_date = '2026-12-04' WHERE id = ?").bind(id).run();
  at('2026-12-04T11:30:00Z');
  assert.equal((await runCron(envFor(db))).reviews, 0);
  at('2026-12-04T12:00:00Z');
  assert.equal((await runCron(envFor(db))).reviews, 1);
  assert.deepEqual(await outboxOf(db, 'GUEST_REVIEW'), [`booking:${id}:GUEST_REVIEW:2026-12-04`]);
});

test('receipt purge after 60 days', async () => {
  const db = await createTestDb();
  at('2026-12-04T03:00:00Z');
  const old = await seedStay(db);
  const recent = await seedStay(db, { body: { guestEmail: 'r@example.com' } });
  await db.prepare("UPDATE bookings SET check_out_date = '2026-10-01' WHERE id = ?").bind(old.id).run();
  await db.prepare("UPDATE bookings SET check_out_date = '2026-10-10' WHERE id = ?").bind(recent.id).run();
  for (const id of [old.id, recent.id]) {
    await db.prepare("INSERT INTO booking_receipts (booking_id, mime, data, size, uploaded_at) VALUES (?, 'image/png', x'0102', 2, '2026-10-01T00:00:00Z')").bind(id).run();
  }
  assert.equal((await runCron(envFor(db))).receiptsPurged, 1);
  const r = (id) => db.prepare('SELECT data, purged_at FROM booking_receipts WHERE booking_id = ?').bind(id).first();
  const o = await r(old.id);
  assert.equal(o.data, null);
  assert.equal(o.purged_at, '2026-12-04T03:00:00.000Z');
  const n = await r(recent.id);
  assert.notEqual(n.data, null);
  assert.equal(n.purged_at, null);
});

test('scheduled hands runCron to waitUntil', async () => {
  const db = await createTestDb();
  await seedHold(db, 'F-1', '2026-12-10');
  let p;
  cron.scheduled({}, envFor(db), { waitUntil: (x) => { p = x; } });
  assert.deepEqual(await p, { expired: 1, sent: 2, failed: 0, reminders: 0, reviews: 0, receiptsPurged: 0, gatepassesPurged: 0 });
});

test('gatepass purge: 7 days after checkout, logged once, only live unfinished PENDING/CONFIRMED rows', async () => {
  const db = await createTestDb();
  at('2026-11-20T00:00:00Z');
  const mk = async (out) => {
    const b = await seedStay(db, { body: { checkInDate: '2026-11-25', nights: 1 } });
    await db.prepare('UPDATE bookings SET check_out_date = ? WHERE id = ?').bind(out, b.id).run();
    return b.id;
  };
  const due = await mk('2026-11-27');
  const kept = await mk('2026-11-28');
  const done = await mk('2026-11-27');
  const cancelled = await mk('2026-11-27');
  await db.prepare("UPDATE bookings SET completed_at = '2026-11-27T05:00:00Z' WHERE id = ?").bind(done).run();
  await db.prepare("UPDATE bookings SET status = 'CANCELLED' WHERE id = ?").bind(cancelled).run(); // codes stay set so the guards are what protect them
  const pending = await mk('2026-11-27');
  await db.prepare("UPDATE bookings SET status = 'PENDING', expires_at = NULL WHERE id = ?").bind(pending).run();
  at('2026-12-04T03:00:00Z');
  assert.equal((await runCron(envFor(db))).gatepassesPurged, 2);
  const c = Object.fromEntries((await db.prepare('SELECT id, gatepass_code FROM bookings').all()).results.map((r) => [r.id, r.gatepass_code]));
  assert.equal(c[due], null);
  assert.equal(c[pending], null);
  assert.ok(c[kept] && c[done] && c[cancelled]);
  assert.deepEqual((await ids(db, "SELECT booking_id FROM activity_log WHERE action = 'GATEPASS_PURGED'")).sort(), [due, pending].sort());
  assert.equal((await runCron(envFor(db))).gatepassesPurged, 0);
  assert.equal((await ids(db, "SELECT id FROM activity_log WHERE action = 'GATEPASS_PURGED'")).length, 2);
});
