import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as validate } from '../../functions/api/gatepass/validate.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { call, staffCookie } from '../helpers/api.js';
import { bookingEnv, fixedClock, seedBooking } from '../helpers/booking.js';

let restore;
beforeEach(() => { restore = fixedClock('2026-12-10T01:00:00.000Z'); }); // 09:00 Manila
afterEach(() => restore());

const day = { packageId: 'day-tour', checkInDate: '2026-12-10', nights: 1, guestCount: 4 };
async function setup(perms = ['gatepass.validate'], status = 'CONFIRMED') {
  const db = createTestDb();
  const env = bookingEnv(db);
  const b = await seedBooking(db, env, { status, amountPaid: 1000, body: day });
  return { db, env, b, cookies: await staffCookie(db, perms, 'gate1') };
}
const post = (env, cookies, code, extra = {}) => call(validate, { path: '/api/gatepass/validate', body: { code }, env, cookies, ...extra });

test('validate OK for a confirmed booking in the window', async () => {
  const { env, b, cookies } = await setup();
  const res = await post(env, cookies, b.code);
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.verdict, 'OK');
  assert.equal(out.booking.reference, b.reference);
  assert.equal(out.admission, null);
  assert.deepEqual(out.window, { opensAt: '2026-12-09T22:00:00.000Z', closesAt: '2026-12-10T09:00:00.000Z' });
});

test('accepts a loosely typed code', async () => {
  const { env, b, cookies } = await setup();
  assert.equal((await (await post(env, cookies, b.reference.slice(6))).json()).verdict, 'OK');
});

test('validate reports an active admission', async () => {
  const { db, env, b, cookies } = await setup();
  const uid = await db.prepare('SELECT id FROM users WHERE username = ?').bind('gate1').first('id');
  await db.prepare("INSERT INTO gatepass_admissions (booking_id, action, guests_admitted, staff_user_id, created_at) VALUES (?, 'ACCEPTED', 3, ?, '2026-12-10T00:30:00.000Z')").bind(b.id, uid).run();
  const out = await (await post(env, cookies, b.code)).json();
  assert.equal(out.verdict, 'ALREADY_ADMITTED');
  assert.deepEqual(out.admission, { id: 1, staffUsername: 'gate1', at: '2026-12-10T00:30:00.000Z', guestsAdmitted: 3 });
});

test('NOT_CONFIRMED for PENDING', async () => {
  const { env, b, cookies } = await setup(undefined, 'PENDING');
  assert.equal((await (await post(env, cookies, b.code)).json()).verdict, 'NOT_CONFIRMED');
});

test('NOT_FOUND for garbage and for a cancelled booking\'s reference', async () => {
  const { env, b, cookies } = await setup(undefined, 'CANCELLED');
  for (const code of ['hello', '', null, b.reference]) {
    const out = await (await post(env, cookies, code)).json();
    assert.equal(out.verdict, 'NOT_FOUND');
    assert.equal(out.booking, null);
    assert.equal(out.window, null);
  }
});

test('collectible-only role sees collectible, no money', async () => {
  const { db, env, b } = await setup();
  const cookies = await staffCookie(db, ['gatepass.validate', 'operations.collectible'], 'gate2');
  const out = (await (await post(env, cookies, b.code)).json()).booking;
  assert.equal(typeof out.collectible, 'number');
  assert.equal(out.money, undefined);
  assert.equal(out.guestPhone, undefined);
});

test('no permission is 403, no session is 401', async () => {
  const { db, env, b } = await setup();
  assert.equal((await post(env, await staffCookie(db, ['bookings.view'], 'nogate'), b.code)).status, 403);
  assert.equal((await post(env, {}, b.code)).status, 401);
});

test('61st validate in a minute is 429', async () => {
  const { env, b, cookies } = await setup();
  for (let i = 0; i < 60; i++) assert.equal((await post(env, cookies, b.code)).status, 200);
  const res = await post(env, cookies, b.code);
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error.code, 'RATE_LIMITED');
});

test('validate writes only the rate-limit row and stays within budget', async () => {
  const { db, env, b, cookies } = await setup();
  const before = await db.prepare('SELECT (SELECT COUNT(*) FROM activity_log) a, (SELECT COUNT(*) FROM gatepass_admissions) g, (SELECT COUNT(*) FROM bookings WHERE updated_at IS NOT NULL) b').first();
  const { db: counted, counter } = countStatements(db);
  assert.equal((await post(bookingEnv(counted), cookies, b.code)).status, 200);
  assert.ok(counter.n <= 10, `validate used ${counter.n}`);
  assert.deepEqual(await db.prepare('SELECT (SELECT COUNT(*) FROM activity_log) a, (SELECT COUNT(*) FROM gatepass_admissions) g, (SELECT COUNT(*) FROM bookings WHERE updated_at IS NOT NULL) b').first(), before);
});
