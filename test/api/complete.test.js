import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as complete } from '../../functions/api/bookings/[ref]/complete.js';
import { onRequestPost as validate } from '../../functions/api/gatepass/validate.js';
import { onRequestGet as qr } from '../../functions/api/public/qr.png.js';
import { onRequestGet as track } from '../../functions/api/public/track/index.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { call, staffCookie } from '../helpers/api.js';
import { bookingEnv, fixedClock, seedBooking } from '../helpers/booking.js';

let restore;
beforeEach(() => { restore = fixedClock('2026-12-10T01:00:00.000Z'); });
afterEach(() => restore());

const day = { packageId: 'day-tour', checkInDate: '2026-12-10', nights: 1, guestCount: 4 };
async function setup({ status = 'CONFIRMED', body = day, perms = ['operations.complete', 'gatepass.validate'] } = {}) {
  const db = createTestDb();
  const env = bookingEnv(db);
  const b = await seedBooking(db, env, { status, amountPaid: 1000, body });
  return { db, env, b, cookies: await staffCookie(db, perms, 'staff1') };
}
const post = (env, cookies, ref) => call(complete, { path: `/api/bookings/${ref}/complete`, env, cookies, params: { ref }, body: {} });

test('complete deletes the pass but keeps the booking, admissions and log', async () => {
  const { db, env, b, cookies } = await setup();
  const uid = await db.prepare('SELECT id FROM users WHERE username = ?').bind('staff1').first('id');
  await db.prepare("INSERT INTO gatepass_admissions (booking_id, action, guests_admitted, staff_user_id, created_at) VALUES (?, 'ACCEPTED', 3, ?, '2026-12-10T00:30:00.000Z')").bind(b.id, uid).run();
  const res = await post(env, cookies, b.reference);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { reference: b.reference, completedAt: '2026-12-10T01:00:00.000Z' });
  const row = await db.prepare('SELECT status, gatepass_code, completed_by_user_id FROM bookings WHERE id = ?').bind(b.id).first();
  assert.deepEqual({ ...row }, { status: 'CONFIRMED', gatepass_code: null, completed_by_user_id: uid });
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM gatepass_admissions WHERE booking_id = ?').bind(b.id).first('n'), 1);
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM activity_log WHERE booking_id = ? AND action = 'BOOKING_COMPLETED'").bind(b.id).first('n'), 1);
  const v = await call(validate, { path: '/api/gatepass/validate', body: { code: b.reference }, env, cookies });
  assert.equal((await v.json()).verdict, 'NOT_FOUND');
  assert.equal((await call(qr, { path: `/api/public/qr.png?code=${b.reference}`, method: 'GET', env })).status, 404);
  assert.equal((await call(track, { path: `/api/public/track?code=${b.reference}`, method: 'GET', env })).status, 404);
});

test('complete twice is 409 ALREADY_COMPLETED', async () => {
  const { env, b, cookies } = await setup();
  await post(env, cookies, b.reference);
  const res = await post(env, cookies, b.reference);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error.code, 'ALREADY_COMPLETED');
});

test('future stay is 422 NOT_STARTED', async () => {
  const { env, b, cookies } = await setup({ body: { ...day, checkInDate: '2026-12-11' } });
  const res = await post(env, cookies, b.reference);
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error.code, 'NOT_STARTED');
});

test('PENDING is 409 INVALID_STATE', async () => {
  const { env, b, cookies } = await setup({ status: 'PENDING' });
  const res = await post(env, cookies, b.reference);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error.code, 'INVALID_STATE');
});

test('no permission is 403; unknown ref is 404', async () => {
  const { env, b, cookies } = await setup({ perms: ['gatepass.validate'] });
  assert.equal((await post(env, cookies, b.reference)).status, 403);
  const ok = await staffCookie(env.DB, ['operations.complete'], 'staff2');
  assert.equal((await post(env, ok, 'FORTS-000000')).status, 404);
});

test('budget: at most 15 statements', async () => {
  const { db: raw, env, b, cookies } = await setup();
  const { db, counter } = countStatements(raw);
  assert.equal((await post({ ...env, DB: db }, cookies, b.reference)).status, 200);
  assert.ok(counter.n <= 15, `statements: ${counter.n}`);
});

test('a stay checking in later today cannot be completed until its entry window opens', async () => {
  const { db, env, b, cookies } = await setup();
  const at = await db.prepare('SELECT check_in_time FROM bookings WHERE id = ?').bind(b.id).first('check_in_time');
  const opens = Date.parse(`2026-12-10T${at}:00+08:00`) - 2 * 3600 * 1000;
  const early = fixedClock(new Date(opens - 60 * 1000).toISOString());
  try {
    const res = await post(env, cookies, b.reference);
    assert.equal(res.status, 422);
    assert.equal((await res.json()).error.code, 'NOT_STARTED');
  } finally { early(); }
  const open = fixedClock(new Date(opens).toISOString());
  try {
    assert.equal((await post(env, cookies, b.reference)).status, 200);
  } finally { open(); }
});
