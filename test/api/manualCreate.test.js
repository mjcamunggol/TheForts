import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as create } from '../../functions/api/bookings/index.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { seedUser, callWithTasks, sessionFor, cookieOf, staffCookie } from '../helpers/api.js';
import { bookingEnv, bookingBody, fixedClock } from '../helpers/booking.js';
import { stubFetch } from '../helpers/fetchStub.js';

let restore;
let stub;
beforeEach(() => {
  restore = fixedClock('2026-12-04T02:00:00.000Z');
  stub = stubFetch(async () => new Response('{}', { status: 201 }));
});
afterEach(() => { restore(); stub.restore(); });

const IN_24H = '2026-12-05T02:00:00.000Z';
async function setup(extra) {
  const raw = createTestDb();
  const env = bookingEnv(raw, extra);
  const adminId = await seedUser(raw, { username: 'owner', password: 'correct-horse-battery' });
  return { raw, env, adminId, admin: cookieOf(await sessionFor(raw, adminId)) };
}
const manual = (over = {}) => {
  const { turnstileToken: _t, ...rest } = bookingBody(over);
  return rest;
};
const post = async (env, cookies, body, headers = {}) => {
  const { res, settle } = await callWithTasks(create, { path: '/api/bookings', body, env, cookies, headers });
  await settle();
  return res;
};
const one = (db, sql, ...p) => db.prepare(sql).bind(...p).first();
const code = async (res) => (await res.json()).error.code;

test('walk-in pending without email', async () => {
  const { raw, env, adminId, admin } = await setup();
  const res = await post(env, admin, manual({ source: 'WALK_IN', guestEmail: '' }));
  assert.equal(res.status, 201);
  const out = await res.json();
  assert.equal(out.status, 'PENDING');
  assert.equal(out.expiresAt, IN_24H);
  assert.equal(out.gatepassCode, out.reference);
  assert.ok(out.money.finalPrice > 0);
  assert.equal(out.money.paymentStatus, 'UNPAID');
  const row = await one(raw, 'SELECT * FROM bookings WHERE reference = ?', out.reference);
  assert.equal(row.source, 'WALK_IN');
  assert.equal(row.guest_email, null);
  assert.equal(row.expires_at, IN_24H);
  assert.equal(row.created_by_user_id, adminId);
  const kinds = (await raw.prepare('SELECT kind FROM email_outbox WHERE booking_id = ?').bind(row.id).all()).results.map((r) => r.kind);
  assert.deepEqual(kinds, ['OWNER_NEW_BOOKING']);
});

test('confirmed with deposit payment', async () => {
  const { raw, env, adminId, admin } = await setup();
  const quoted = await (await post(env, admin, manual())).json();
  const dep = quoted.money.requiredDeposit;
  const res = await post(env, admin, manual({ checkInDate: '2026-12-20', status: 'CONFIRMED', payment: { amount: dep, method: 'CASH' } }));
  assert.equal(res.status, 201);
  const out = await res.json();
  assert.equal(out.status, 'CONFIRMED');
  assert.equal(out.expiresAt, null);
  assert.equal(out.money.amountPaid, dep);
  assert.equal(out.money.paymentStatus, 'PARTIALLY_PAID');
  const row = await one(raw, 'SELECT * FROM bookings WHERE reference = ?', out.reference);
  assert.equal(row.status, 'CONFIRMED');
  assert.equal(row.confirmed_at, '2026-12-04T02:00:00.000Z');
  assert.equal(row.amount_paid, dep);
  assert.equal(row.payment_status, 'PARTIALLY_PAID');
  const pays = (await raw.prepare('SELECT * FROM payments WHERE booking_id = ?').bind(row.id).all()).results;
  assert.equal(pays.length, 1);
  assert.equal(pays[0].recorded_by_user_id, adminId);
  assert.equal(pays[0].idempotency_key, null);
  assert.ok(await one(raw, "SELECT 1 x FROM activity_log WHERE action = 'PAYMENT_RECORDED' AND booking_id = ?", row.id));
  const kinds = (await raw.prepare('SELECT kind FROM email_outbox WHERE booking_id = ?').bind(row.id).all()).results.map((r) => r.kind);
  assert.ok(kinds.includes('GUEST_CONFIRMED'));
  assert.ok(!kinds.includes('GUEST_RECEIVED'));
});

test('confirmed without deposit is rejected; override reason allows it', async () => {
  const { raw, env, admin } = await setup();
  const res = await post(env, admin, manual({ status: 'CONFIRMED' }));
  assert.equal(res.status, 422);
  assert.equal(await code(res), 'DEPOSIT_REQUIRED');
  assert.equal(await one(raw, 'SELECT COUNT(*) n FROM bookings').then((r) => r.n), 0);
  const ok = await post(env, admin, manual({ status: 'CONFIRMED', overrideReason: 'Regular guest, pays on arrival' }));
  assert.equal(ok.status, 201);
  const out = await ok.json();
  assert.equal(out.status, 'CONFIRMED');
  const log = await one(raw, "SELECT details_json FROM activity_log WHERE action = 'BOOKING_CREATED' AND booking_id = (SELECT id FROM bookings WHERE reference = ?)", out.reference);
  assert.equal(JSON.parse(log.details_json).overrideReason, 'Regular guest, pays on arrival');
});

test('collectible only without payments.view', async () => {
  const { raw, env } = await setup();
  const staff = await staffCookie(raw, ['bookings.create', 'operations.collectible']);
  const out = await (await post(env, staff, manual())).json();
  assert.equal(out.money, undefined);
  const due = await one(raw, 'SELECT final_price f FROM bookings WHERE reference = ?', out.reference).then((r) => r.f);
  assert.equal(out.collectible, due);
  const viewer = await staffCookie(raw, ['bookings.create', 'payments.view', 'operations.collectible'], 'viewer');
  const o2 = await (await post(env, viewer, manual({ checkInDate: '2026-12-20' }))).json();
  assert.ok(o2.money.finalPrice > 0);
  assert.equal(o2.collectible, undefined);
});

test('permission matrix', async () => {
  const { raw, env } = await setup();
  const staff = await staffCookie(raw, ['bookings.create']);
  for (const extra of [
    { status: 'CONFIRMED' },
    { payment: { amount: 100, method: 'CASH' } },
    { priceOverride: { finalPrice: 5000, reason: 'Deal' } },
    { internalNotes: 'vip' },
    { expiresAt: null },
  ]) {
    const res = await post(env, staff, manual({ ...extra, guestPhone: 'bad' }));
    assert.equal(res.status, 403, JSON.stringify(extra));
  }
  const confirmer = await staffCookie(raw, ['bookings.create', 'bookings.confirm'], 'confirmer');
  assert.equal((await post(env, confirmer, manual({ status: 'CONFIRMED', overrideReason: 'because', guestPhone: 'bad' }))).status, 403);
  const ok = await post(env, staff, manual());
  assert.equal(ok.status, 201);
  const out = await ok.json();
  assert.equal(out.money, undefined);
  assert.equal(out.collectible, undefined);
});

test('price override', async () => {
  const { raw, env, admin } = await setup();
  const res = await post(env, admin, manual({ priceOverride: { finalPrice: 5000, reason: 'Friends and family' } }));
  assert.equal(res.status, 201);
  const out = await res.json();
  assert.equal(out.money.finalPrice, 5000);
  const row = await one(raw, 'SELECT * FROM bookings WHERE reference = ?', out.reference);
  assert.deepEqual([row.final_price, row.required_deposit, row.price_overridden], [5000, 2500, 1]);
  const log = await one(raw, "SELECT details_json FROM activity_log WHERE action = 'BOOKING_CREATED'");
  const d = JSON.parse(log.details_json);
  assert.equal(d.finalPrice, 5000);
  assert.ok(d.calculatedPrice > 5000);
  assert.equal(d.priceReason, 'Friends and family');
});

test('confirmed event needs a quote', async () => {
  const { env, admin } = await setup();
  const ev = manual({ packageId: 'event-birthday', guestCount: 50, nights: undefined, checkInDate: '2026-12-15', status: 'CONFIRMED', overrideReason: 'x yz' });
  const res = await post(env, admin, ev);
  assert.equal(res.status, 422);
  assert.equal(await code(res), 'EVENT_NOT_QUOTED');
  const ok = await post(env, admin, { ...ev, priceOverride: { finalPrice: 20000, reason: 'Quoted by phone' }, payment: { amount: 10000, method: 'GCASH' } });
  assert.equal(ok.status, 201);
});

test('confirmed with promo redeems', async () => {
  const { raw, env, admin } = await setup();
  await raw.prepare("INSERT INTO promo_codes (code, discount_type, discount_value) VALUES ('TESTPROMO','FIXED',100)").run();
  const res = await post(env, admin, manual({ promoCode: 'TESTPROMO', status: 'CONFIRMED', overrideReason: 'walk-in deal' }));
  assert.equal(res.status, 201);
  assert.equal(await one(raw, "SELECT current_uses n FROM promo_codes WHERE code = 'TESTPROMO'").then((r) => r.n), 1);
  assert.equal(await one(raw, 'SELECT COUNT(*) n FROM promo_redemptions').then((r) => r.n), 1);
});

test('a pending staff booking with a promo holds a use; an overridden price holds none', async () => {
  const raw = createTestDb();
  const { db, counter } = countStatements(raw);
  const env = bookingEnv(db);
  const id = await seedUser(raw, { username: 'owner', password: 'correct-horse-battery' });
  const admin = cookieOf(await sessionFor(raw, id));
  await raw.prepare("INSERT INTO promo_codes (code, discount_type, discount_value) VALUES ('TESTPROMO','FIXED',100)").run();
  counter.n = 0;
  const res = await post(env, admin, manual({ promoCode: 'TESTPROMO', payment: { amount: 5000, method: 'CASH' } }));
  assert.equal(res.status, 201);
  assert.ok(counter.n <= 25, `statements: ${counter.n}`);
  const uses = () => one(raw, "SELECT current_uses n FROM promo_codes WHERE code = 'TESTPROMO'").then((r) => r.n);
  assert.equal(await uses(), 1);
  const res2 = await post(env, admin, manual({ promoCode: 'TESTPROMO', checkInDate: '2026-12-20', priceOverride: { finalPrice: 8000, reason: 'Deal' } }));
  assert.equal(res2.status, 201);
  assert.equal(await uses(), 1);
});

test('slot clash leaves no payment row', async () => {
  const { raw, env, admin } = await setup();
  assert.equal((await post(env, admin, manual())).status, 201);
  const res = await post(env, admin, manual({ status: 'CONFIRMED', payment: { amount: 5000, method: 'CASH' }, overrideReason: 'walk-in' }));
  assert.equal(res.status, 409);
  assert.equal(await code(res), 'SLOT_TAKEN');
  assert.equal(await one(raw, 'SELECT COUNT(*) n FROM payments').then((r) => r.n), 0);
});

test('client price fields are ignored', async () => {
  const { raw, env, admin } = await setup();
  const base = await (await post(env, admin, manual({ checkInDate: '2026-12-20' }))).json();
  const res = await post(env, admin, manual({ finalPrice: 1, requiredDeposit: 1, amountPaid: 99999, paymentStatus: 'PAID' }));
  const out = await res.json();
  const row = await one(raw, 'SELECT * FROM bookings WHERE reference = ?', out.reference);
  assert.equal(row.final_price, base.money.finalPrice);
  assert.equal(row.amount_paid, 0);
  assert.equal(row.payment_status, 'UNPAID');
});

test('idempotent replay and conflict', async () => {
  const { raw, env, admin } = await setup();
  const h = { 'Idempotency-Key': 'manual-key-0001' };
  const first = await post(env, admin, manual(), h);
  assert.equal(first.status, 201);
  const a = await first.json();
  const again = await post(env, admin, manual(), h);
  assert.equal(again.status, 200);
  const b = await again.json();
  assert.equal(b.reference, a.reference);
  assert.equal(b.gatepassCode, a.gatepassCode);
  assert.equal(await one(raw, 'SELECT COUNT(*) n FROM bookings').then((r) => r.n), 1);
  const restoreLate = fixedClock('2026-12-20T02:00:00.000Z'); // check-in is now in the past
  const late = await post(env, admin, manual(), h);
  restoreLate();
  assert.equal(late.status, 200);
  assert.equal((await late.json()).reference, a.reference);
  const other = await staffCookie(raw, ['bookings.create'], 'other');
  const clash = await post(env, other, manual(), h);
  assert.equal(clash.status, 409);
  assert.equal(await code(clash), 'IDEMPOTENCY_CONFLICT');
});

test('validation: payment kind and expiresAt', async () => {
  const { env, admin } = await setup();
  let res = await post(env, admin, manual({ payment: { kind: 'REFUND', amount: 100, method: 'CASH' } }));
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error.details.field, 'payment.kind');
  res = await post(env, admin, manual({ expiresAt: '2026-12-01T00:00:00.000Z' }));
  assert.equal(res.status, 422);
  res = await post(env, admin, manual({ expiresAt: null }));
  assert.equal((await res.json()).expiresAt, null);
});

test('statement budget', async () => {
  const raw = createTestDb();
  const { db, counter } = countStatements(raw);
  const env = bookingEnv(db);
  const id = await seedUser(raw, { username: 'owner', password: 'correct-horse-battery' });
  const admin = cookieOf(await sessionFor(raw, id));
  counter.n = 0;
  const res = await post(env, admin, manual({ status: 'CONFIRMED', payment: { amount: 5000, method: 'CASH' }, priceOverride: { finalPrice: 8000, reason: 'Deal' } }));
  assert.equal(res.status, 201);
  assert.ok(counter.n <= 25, `statements: ${counter.n}`);
});
