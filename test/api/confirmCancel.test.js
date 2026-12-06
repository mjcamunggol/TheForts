import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as confirm } from '../../functions/api/bookings/[ref]/confirm.js';
import { onRequestPost as cancel } from '../../functions/api/bookings/[ref]/cancel.js';
import { onRequestGet as track } from '../../functions/api/public/track/index.js';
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

test('a promo booking made before holds existed takes its use on confirm', async () => {
  const { db, env, admin } = await setup();
  await db.prepare("INSERT INTO promo_codes (code, discount_type, discount_value) VALUES ('TESTPROMO','FIXED',100)").run();
  const b = await seedBooking(db, env, { promoCode: 'TESTPROMO', hold: false });
  assert.equal((await post(db, b.reference, admin, { overrideReason: 'Waived by owner' })).status, 200);
  assert.equal(await db.prepare("SELECT current_uses FROM promo_codes WHERE code = 'TESTPROMO'").first('current_uses'), 1);
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM promo_redemptions WHERE booking_id = ?').bind(b.id).first('n'), 1);
});

test('a booking holding the last use confirms, and the use stays taken', async () => {
  const { db, env, admin } = await setup();
  await db.prepare("INSERT INTO promo_codes (code, discount_type, discount_value, max_uses) VALUES ('LAST','FIXED',100,1)").run();
  const b = await seedBooking(db, env, { promoCode: 'LAST' });
  await db.prepare('UPDATE bookings SET amount_paid = required_deposit WHERE id = ?').bind(b.id).run();
  assert.equal(await uses(db, 'LAST'), 1);
  assert.equal((await post(db, b.reference, admin)).status, 200);
  assert.equal(await uses(db, 'LAST'), 1);
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM promo_redemptions WHERE booking_id = ? AND released_at IS NULL').bind(b.id).first('n'), 1);
});

test('two confirms of pre-hold bookings race for a promo with one use left', async () => {
  const { db, env, admin } = await setup();
  await db.prepare("INSERT INTO promo_codes (code, discount_type, discount_value, max_uses) VALUES ('ONEUSE','FIXED',100,1)").run();
  const a = await seedBooking(db, env, { promoCode: 'ONEUSE', hold: false, body: { checkInDate: '2026-12-10' } });
  const c = await seedBooking(db, env, { promoCode: 'ONEUSE', hold: false, body: { checkInDate: '2026-12-20' } });
  for (const x of [a, c]) await db.prepare('UPDATE bookings SET amount_paid = required_deposit WHERE id = ?').bind(x.id).run();
  const rs = await Promise.all([post(db, a.reference, admin), post(db, c.reference, admin)]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
  assert.equal(await db.prepare("SELECT current_uses FROM promo_codes WHERE code = 'ONEUSE'").first('current_uses'), 1);
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM bookings WHERE status = 'CONFIRMED'").first('n'), 1);
  const loser = rs.find((r) => r.status === 409);
  assert.equal((await loser.json()).error.code, 'PROMO_LIMIT');
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM promo_redemptions').first('n'), 1);
});

test('a pre-hold booking whose promo is used up cannot confirm', async () => {
  const { db, env, admin } = await setup();
  await db.prepare("INSERT INTO promo_codes (code, discount_type, discount_value, max_uses) VALUES ('FULLUP','FIXED',100,5)").run();
  const b = await seedBooking(db, env, { promoCode: 'FULLUP', hold: false });
  await db.prepare("UPDATE promo_codes SET current_uses = max_uses WHERE code = 'FULLUP'").run();
  await db.prepare('UPDATE bookings SET amount_paid = required_deposit WHERE id = ?').bind(b.id).run();
  const res = await post(db, b.reference, admin);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error.code, 'PROMO_LIMIT');
  assert.equal((await row(db, b.id)).status, 'PENDING');
});

// env whose first multi-statement batch is preceded by `sql` (simulates a concurrent write after the read).
const racing = (db, sql, ...params) => {
  const wrapped = Object.create(db);
  let done = false;
  wrapped.batch = async (stmts) => {
    if (!done && stmts.length > 2) { done = true; await db.prepare(sql).bind(...params).run(); }
    return db.batch(stmts);
  };
  return bookingEnv(wrapped);
};

test('stale read: booking cancelled between read and batch gives CONFLICT', async () => {
  const { db, env, admin } = await setup();
  await db.prepare("INSERT INTO promo_codes (code, discount_type, discount_value, max_uses) VALUES ('STALE','FIXED',100,5)").run();
  const b = await seedBooking(db, env, { promoCode: 'STALE', hold: false });
  await db.prepare('UPDATE bookings SET amount_paid = required_deposit WHERE id = ?').bind(b.id).run();
  const res = await post(db, b.reference, admin, {}, racing(db, "UPDATE bookings SET status = 'CANCELLED' WHERE reference = ?", b.reference));
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error.code, 'CONFLICT');
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM promo_redemptions').first('n'), 0);
  assert.equal(await db.prepare("SELECT current_uses FROM promo_codes WHERE code = 'STALE'").first('current_uses'), 0);
});

test('price overridden between read and batch: confirms without redeeming', async () => {
  const { db, env, admin } = await setup();
  await db.prepare("INSERT INTO promo_codes (code, discount_type, discount_value, max_uses) VALUES ('OVR','FIXED',100,5)").run();
  const b = await seedBooking(db, env, { promoCode: 'OVR', hold: false });
  await db.prepare('UPDATE bookings SET amount_paid = required_deposit WHERE id = ?').bind(b.id).run();
  const res = await post(db, b.reference, admin, {}, racing(db, 'UPDATE bookings SET price_overridden = 1 WHERE reference = ?', b.reference));
  assert.equal(res.status, 200);
  assert.equal((await row(db, b.id)).status, 'CONFIRMED');
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM promo_redemptions').first('n'), 0);
  assert.equal(await db.prepare("SELECT current_uses FROM promo_codes WHERE code = 'OVR'").first('current_uses'), 0);
});

test('price-overridden booking skips redemption', async () => {
  const { db, env, admin } = await setup();
  await db.prepare("INSERT INTO promo_codes (code, discount_type, discount_value, max_uses) VALUES ('FULL','FIXED',100,5)").run();
  const b = await seedBooking(db, env, { promoCode: 'FULL', hold: false });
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

// ---- cancel ----
const cancelPost = async (db, ref, cookies, body = { reason: 'Guest changed plans' }, env = bookingEnv(db)) => {
  const { res, settle } = await callWithTasks(cancel, { path: `/api/bookings/${ref}/cancel`, body, env, cookies, params: { ref } });
  await settle();
  return res;
};
const uses = (db, code) => db.prepare('SELECT current_uses FROM promo_codes WHERE code = ?').bind(code).first('current_uses');

test('cancel frees blocks and gatepass', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env);
  const res = await cancelPost(db, b.reference, admin);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { reference: b.reference, status: 'CANCELLED' });
  const r = await row(db, b.id);
  assert.equal(r.status, 'CANCELLED');
  assert.equal(r.cancel_reason, 'Guest changed plans');
  assert.ok(r.cancelled_at);
  assert.equal(r.expires_at, null);
  assert.equal(r.gatepass_code, null);
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM booking_slots WHERE booking_id = ?').bind(b.id).first('n'), 0);
  const t = await call(track, { path: `/api/public/track?code=${b.code}`, method: 'GET', env });
  assert.equal(t.status, 404);
  await seedBooking(db, env);
  const l = await db.prepare("SELECT details_json FROM activity_log WHERE booking_id = ? AND action = 'BOOKING_CANCELLED'").bind(b.id).all();
  assert.equal(l.results.length, 1);
  assert.equal(JSON.parse(l.results[0].details_json).from, 'PENDING');
});

test('cancel releases a redeemed promo', async () => {
  const { db, env, admin } = await setup();
  await db.prepare("INSERT INTO promo_codes (code, discount_type, discount_value) VALUES ('REL','FIXED',100)").run();
  const b = await seedBooking(db, env, { promoCode: 'REL' });
  assert.equal((await post(db, b.reference, admin, { overrideReason: 'Waived by owner' })).status, 200);
  assert.equal(await uses(db, 'REL'), 1);
  assert.equal((await cancelPost(db, b.reference, admin)).status, 200);
  assert.equal(await uses(db, 'REL'), 0);
  assert.ok(await db.prepare('SELECT released_at FROM promo_redemptions WHERE booking_id = ?').bind(b.id).first('released_at'));
});

test('cancel of a pending promo booking gives its held use back', async () => {
  const { db, env, admin } = await setup();
  await db.prepare("INSERT INTO promo_codes (code, discount_type, discount_value, current_uses) VALUES ('PEND','FIXED',100,3)").run();
  const b = await seedBooking(db, env, { promoCode: 'PEND' });
  assert.equal(await uses(db, 'PEND'), 4);
  assert.equal((await cancelPost(db, b.reference, admin)).status, 200);
  assert.equal(await uses(db, 'PEND'), 3);
});

test('cancel leaves payments untouched', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env, { status: 'CONFIRMED', amountPaid: 3000 });
  assert.equal((await cancelPost(db, b.reference, admin)).status, 200);
  assert.equal((await row(db, b.id)).amount_paid, 3000);
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM payments WHERE booking_id = ? AND kind = 'REFUND'").bind(b.id).first('n'), 0);
});

test('cancel twice and cancel EXPIRED give INVALID_STATE', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env);
  assert.equal((await cancelPost(db, b.reference, admin)).status, 200);
  const res = await cancelPost(db, b.reference, admin);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error.code, 'INVALID_STATE');
  const e = await seedBooking(db, env, { status: 'EXPIRED' });
  assert.equal((await cancelPost(db, e.reference, admin)).status, 409);
});

test('cancel reason required', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env);
  for (const reason of ['', 'ab']) assert.equal((await cancelPost(db, b.reference, admin, { reason })).status, 422);
  assert.equal((await row(db, b.id)).status, 'PENDING');
});

test('cancel queues guest and owner emails', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env);
  await cancelPost(db, b.reference, admin);
  const kinds = await outbox(db, b.id);
  assert.ok(kinds.includes('GUEST_CANCELLED') && kinds.includes('OWNER_CANCELLED'));
});

test('cancel needs bookings.cancel', async () => {
  const { db, env } = await setup();
  const b = await seedBooking(db, env);
  assert.equal((await cancelPost(db, b.reference, await staffCookie(db, ['bookings.view']))).status, 403);
});

test('cancel statement budget', async () => {
  const { db, env, admin } = await setup();
  await db.prepare("INSERT INTO promo_codes (code, discount_type, discount_value) VALUES ('CANCELBUD','FIXED',100)").run();
  const b = await seedBooking(db, env, { promoCode: 'CANCELBUD' });
  const { db: counted, counter } = countStatements(db);
  assert.equal((await cancelPost(db, b.reference, admin, undefined, bookingEnv(counted))).status, 200);
  assert.ok(counter.n <= 15, `used ${counter.n}`);
});
