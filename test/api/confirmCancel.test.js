import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as confirm } from '../../functions/api/bookings/[ref]/confirm.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { seedUser, call, callWithTasks, sessionFor, cookieOf, staffCookie } from '../helpers/api.js';
import { bookingEnv, fixedClock, seedBooking } from '../helpers/booking.js';
import { stubFetch } from '../helpers/fetchStub.js';

let restore;
let stub;
beforeEach(() => {
  restore = fixedClock('2026-12-04T02:00:00.000Z');
  stub = stubFetch(async () => new Response('{}', { status: 201 }));
});
afterEach(() => { restore(); stub.restore(); });

async function setup() {
  const db = createTestDb();
  const env = bookingEnv(db);
  const adminId = await seedUser(db, { username: 'owner', password: 'correct-horse-battery' });
  const admin = cookieOf(await sessionFor(db, adminId));
  return { db, env, admin };
}
const post = async (db, ref, cookies, body = {}, env = bookingEnv(db)) => {
  const { res, settle } = await callWithTasks(confirm, { path: `/api/bookings/${ref}/confirm`, body, env, cookies, params: { ref } });
  await settle();
  return res;
};
const row = (db, id) => db.prepare('SELECT * FROM bookings WHERE id = ?').bind(id).first();
const deposit = async (db, id) => (await row(db, id)).required_deposit;
const logs = (db, id) => db.prepare("SELECT * FROM activity_log WHERE booking_id = ? AND action = 'BOOKING_CONFIRMED'").bind(id).all().then((r) => r.results);
const outbox = (db, id) => db.prepare('SELECT kind FROM email_outbox WHERE booking_id = ? ORDER BY kind').bind(id).all().then((r) => r.results.map((x) => x.kind));

test('confirm with deposit paid', async () => {
  const { db, env, admin } = await setup();
  const probe = await seedBooking(db, env);
  const b = await seedBooking(db, env, { amountPaid: await deposit(db, probe.id), body: { checkInDate: '2026-12-20' } });
  const before = await outbox(db, b.id);
  const { res, settle } = await callWithTasks(confirm, { path: '/x', body: {}, env, cookies: admin, params: { ref: b.reference } });
  assert.equal(res.status, 200);
  await settle();
  const out = await res.json();
  assert.equal(out.status, 'CONFIRMED');
  const r = await row(db, b.id);
  assert.equal(r.status, 'CONFIRMED');
  assert.equal(r.expires_at, null);
  assert.equal(r.confirmed_at, out.confirmedAt);
  assert.ok(r.confirmed_at);
  assert.equal((await logs(db, b.id)).length, 1);
  const kinds = await outbox(db, b.id);
  assert.ok(kinds.includes('GUEST_CONFIRMED') && kinds.includes('OWNER_CONFIRMED'));
  assert.equal(kinds.length, before.length + 2);
});

test('confirm twice', async () => {
  const { db, env, admin } = await setup();
  const probe = await seedBooking(db, env);
  const b = await seedBooking(db, env, { amountPaid: await deposit(db, probe.id), body: { checkInDate: '2026-12-20' } });
  assert.equal((await post(db, b.reference, admin)).status, 200);
  const kinds = await outbox(db, b.id);
  const res = await post(db, b.reference, admin);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error.code, 'INVALID_STATE');
  assert.equal((await logs(db, b.id)).length, 1);
  assert.deepEqual(await outbox(db, b.id), kinds);
});

test('deposit rule', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env);
  let res = await post(db, b.reference, admin);
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error.code, 'DEPOSIT_REQUIRED');
  const conf = await staffCookie(db, ['bookings.confirm']);
  res = await post(db, b.reference, conf, { overrideReason: 'Paid in cash, receipt to follow' });
  assert.equal(res.status, 403);
  res = await post(db, b.reference, admin, { overrideReason: 'Paid in cash, receipt to follow' });
  assert.equal(res.status, 200);
  assert.equal(JSON.parse((await logs(db, b.id))[0].details_json).overrideReason, 'Paid in cash, receipt to follow');
});

test('promo redeemed on confirm', async () => {
  const { db, env, admin } = await setup();
  await db.prepare("INSERT INTO promo_codes (code, discount_type, discount_value) VALUES ('TESTPROMO','FIXED',100)").run();
  const b = await seedBooking(db, env, { promoCode: 'TESTPROMO' });
  assert.equal((await post(db, b.reference, admin, { overrideReason: 'Waived by owner' })).status, 200);
  assert.equal(await db.prepare("SELECT current_uses FROM promo_codes WHERE code = 'TESTPROMO'").first('current_uses'), 1);
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM promo_redemptions WHERE booking_id = ?').bind(b.id).first('n'), 1);
});

test('two confirms race for a promo with one use left', async () => {
  const { db, env, admin } = await setup();
  await db.prepare("INSERT INTO promo_codes (code, discount_type, discount_value, max_uses) VALUES ('ONEUSE','FIXED',100,1)").run();
  const a = await seedBooking(db, env, { promoCode: 'ONEUSE', body: { checkInDate: '2026-12-10' } });
  const c = await seedBooking(db, env, { promoCode: 'ONEUSE', body: { checkInDate: '2026-12-20' } });
  for (const x of [a, c]) await db.prepare('UPDATE bookings SET amount_paid = required_deposit WHERE id = ?').bind(x.id).run();
  const rs = await Promise.all([post(db, a.reference, admin), post(db, c.reference, admin)]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
  assert.equal(await db.prepare("SELECT current_uses FROM promo_codes WHERE code = 'ONEUSE'").first('current_uses'), 1);
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM bookings WHERE status = 'CONFIRMED'").first('n'), 1);
});

test('price-overridden booking skips redemption', async () => {
  const { db, env, admin } = await setup();
  await db.prepare("INSERT INTO promo_codes (code, discount_type, discount_value, max_uses) VALUES ('FULL','FIXED',100,5)").run();
  const b = await seedBooking(db, env, { promoCode: 'FULL' });
  await db.prepare("UPDATE promo_codes SET max_uses = 1, current_uses = 1 WHERE code = 'FULL'").run();
  await db.prepare('UPDATE bookings SET price_overridden = 1, amount_paid = required_deposit WHERE id = ?').bind(b.id).run();
  assert.equal((await post(db, b.reference, admin)).status, 200);
  assert.equal(await db.prepare("SELECT current_uses FROM promo_codes WHERE code = 'FULL'").first('current_uses'), 1);
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM promo_redemptions WHERE booking_id = ?').bind(b.id).first('n'), 0);
});

test('event not quoted', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env, { body: { packageId: 'event-birthday', nights: 1, guestCount: 40 } });
  const res = await post(db, b.reference, admin);
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error.code, 'EVENT_NOT_QUOTED');
});

test('confirm needs bookings.confirm', async () => {
  const { db, env } = await setup();
  const b = await seedBooking(db, env);
  assert.equal((await post(db, b.reference, await staffCookie(db, ['bookings.view']))).status, 403);
});

test('confirm statement budget', async () => {
  const { db, env, admin } = await setup();
  await db.prepare("INSERT INTO promo_codes (code, discount_type, discount_value) VALUES ('BUDGET','FIXED',100)").run();
  const b = await seedBooking(db, env, { promoCode: 'BUDGET' });
  await db.prepare('UPDATE bookings SET amount_paid = required_deposit WHERE id = ?').bind(b.id).run();
  const { db: counted, counter } = countStatements(db);
  const res = await post(db, b.reference, admin, {}, bookingEnv(counted));
  assert.equal(res.status, 200);
  assert.ok(counter.n <= 15, `used ${counter.n}`);
});
