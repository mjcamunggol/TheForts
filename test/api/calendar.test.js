import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as calendar } from '../../functions/api/calendar.js';
import { onRequestGet as globalActivity } from '../../functions/api/activity.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { seedUser, call, sessionFor, cookieOf, staffCookie } from '../helpers/api.js';
import { bookingEnv, fixedClock, seedBooking } from '../helpers/booking.js';

let restore;
beforeEach(() => { restore = fixedClock('2026-12-04T02:00:00.000Z'); });
afterEach(() => restore());

const get = (db, path, cookies, env = bookingEnv(db), handler = calendar) => call(handler, { path, method: 'GET', env, cookies });

test('calendar needs calendar.view', async () => {
  const db = createTestDb();
  assert.equal((await get(db, '/api/calendar?month=2026-12', await staffCookie(db, ['bookings.view']))).status, 403);
});

test('overnight spans its dates', async () => {
  const db = createTestDb();
  const a = await seedBooking(db, bookingEnv(db), { body: { checkInDate: '2026-12-10' } });
  const body = await (await get(db, '/api/calendar?month=2026-12', await staffCookie(db, ['calendar.view']))).json();
  assert.equal(body.month, '2026-12');
  assert.deepEqual(body.days, ['2026-12-10', '2026-12-11', '2026-12-12'].map((date) => ({ date, refs: [a.reference] })));
  assert.equal(body.bookings[a.reference].reference, a.reference);
  assert.ok(!['money', 'collectible', 'finalPrice', 'amountPaid', 'outstanding'].some((k) => k in body.bookings[a.reference]), 'no money keys');
});

test('month edge clipping', async () => {
  const db = createTestDb();
  const a = await seedBooking(db, bookingEnv(db), { body: { checkInDate: '2026-12-10', nights: 1 } });
  await db.prepare("UPDATE bookings SET check_in_date = '2026-11-30', check_out_date = '2026-12-01' WHERE id = ?").bind(a.id).run();
  const body = await (await get(db, '/api/calendar?month=2026-12', await staffCookie(db, ['calendar.view']))).json();
  assert.deepEqual(body.days, [{ date: '2026-12-01', refs: [a.reference] }]);
});

test('all statuses included', async () => {
  const db = createTestDb();
  const env = bookingEnv(db);
  const a = await seedBooking(db, env, { status: 'CANCELLED' });
  const body = await (await get(db, '/api/calendar?month=2026-12', await staffCookie(db, ['calendar.view']))).json();
  assert.equal(body.bookings[a.reference].status, 'CANCELLED');
});

test('contact gated', async () => {
  const db = createTestDb();
  const a = await seedBooking(db, bookingEnv(db), {});
  let body = await (await get(db, '/api/calendar?month=2026-12', await staffCookie(db, ['calendar.view']))).json();
  assert.equal('guestPhone' in body.bookings[a.reference], false);
  body = await (await get(db, '/api/calendar?month=2026-12', await staffCookie(db, ['calendar.view', 'bookings.view_contact'], 'staff2'))).json();
  assert.equal(body.bookings[a.reference].guestPhone, '09170000000');
});

test('bad month', async () => {
  const db = createTestDb();
  const cookie = await staffCookie(db, ['calendar.view']);
  for (const m of ['2026-13', '2026-1', '']) {
    const res = await get(db, `/api/calendar?month=${m}`, cookie);
    assert.equal(res.status, 422, m);
  }
  assert.equal((await get(db, '/api/calendar', cookie)).status, 422);
});

test('calendar statement budget', async () => {
  const db = createTestDb();
  const env = bookingEnv(db);
  await seedBooking(db, env, {});
  const adminId = await seedUser(db, { username: 'owner', password: 'correct-horse-battery' });
  const { db: cdb, counter } = countStatements(db);
  const res = await get(db, '/api/calendar?month=2026-12', cookieOf(await sessionFor(db, adminId)), { ...env, DB: cdb });
  assert.equal(res.status, 200);
  assert.ok(counter.n <= 10, String(counter.n));
});

test('global activity redacts details by permission', async () => {
  const db = createTestDb();
  const env = bookingEnv(db);
  await seedBooking(db, env, {});
  const created = async (cookie) => {
    const body = await (await get(db, '/api/activity', cookie, env, globalActivity)).json();
    return body.items.find((i) => i.action === 'BOOKING_CREATED').details;
  };
  assert.equal('finalPrice' in await created(await staffCookie(db, ['audit.view'])), false);
  const adminId = await seedUser(db, { username: 'owner', password: 'correct-horse-battery' });
  assert.ok('finalPrice' in await created(cookieOf(await sessionFor(db, adminId))));
});

test('seedBooking CANCELLED frees slots and gatepass', async () => {
  const db = createTestDb();
  const a = await seedBooking(db, bookingEnv(db), { status: 'CANCELLED' });
  const row = await db.prepare('SELECT confirmed_at, gatepass_hash, gatepass_enc FROM bookings WHERE id = ?').bind(a.id).first();
  assert.deepEqual(row, { confirmed_at: null, gatepass_hash: null, gatepass_enc: null });
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM booking_slots WHERE booking_id = ?').bind(a.id).first('n'), 0);
});
