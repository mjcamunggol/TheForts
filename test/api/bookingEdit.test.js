import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPatch as patch } from '../../functions/api/bookings/[ref].js';
import { onRequestPost as confirm } from '../../functions/api/bookings/[ref]/confirm.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { seedUser, call, sessionFor, cookieOf, staffCookie } from '../helpers/api.js';
import { bookingEnv, fixedClock, seedBooking } from '../helpers/booking.js';

let restore;
beforeEach(() => { restore = fixedClock('2026-12-04T02:00:00.000Z'); });
afterEach(() => { restore(); });

async function setup() {
  const db = createTestDb();
  const env = bookingEnv(db);
  const adminId = await seedUser(db, { username: 'owner', password: 'correct-horse-battery' });
  return { db, env, admin: cookieOf(await sessionFor(db, adminId)) };
}
const edit = (env, cookies, ref, body) => call(patch, { path: `/api/bookings/${ref}`, method: 'PATCH', body, env, cookies, params: { ref } });
const row = (db, id) => db.prepare('SELECT * FROM bookings WHERE id = ?').bind(id).first();
const slots = (db, id) => db.prepare('SELECT slot_date || \':\' || block AS k FROM booking_slots WHERE booking_id = ? ORDER BY 1').bind(id).all().then((r) => r.results.map((x) => x.k));
const updates = (db, id) => db.prepare("SELECT COUNT(*) n FROM activity_log WHERE booking_id = ? AND action = 'BOOKING_UPDATED'").bind(id).first('n');
const code = async (res) => (await res.json()).error.code;

test('guest count change re-prices with stored promo', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env, { promoCode: 'FORTSEARLY10', body: { packageId: 'overnight-wholeresort', guestCount: 30, nights: 1 } });
  const before = await row(db, b.id);
  assert.equal(before.promo_code, 'FORTSEARLY10');
  await db.prepare("UPDATE promo_codes SET is_active = 0 WHERE code = 'FORTSEARLY10'").run();
  const res = await edit(env, admin, b.reference, { guestCount: 32 });
  assert.equal(res.status, 200);
  const r = await row(db, b.id);
  assert.equal(r.guest_count, 32);
  assert.ok(r.original_price > before.original_price);
  assert.equal(r.discount_amount, Math.round(r.base_amount * 0.1), "the promo discounts the package only");
  assert.equal(r.final_price, r.original_price - r.discount_amount);
  assert.equal(r.promo_code, 'FORTSEARLY10');
  assert.equal(await db.prepare("SELECT current_uses FROM promo_codes WHERE code = 'FORTSEARLY10'").first('current_uses'), 1, 'the use held at create; the edit takes no more');
  assert.equal((await res.json()).booking.money.finalPrice, r.final_price);
  const log = await db.prepare("SELECT details_json FROM activity_log WHERE booking_id = ? AND action = 'BOOKING_UPDATED'").bind(b.id).first();
  const d = JSON.parse(log.details_json);
  assert.equal(d.before.guestCount, 30);
  assert.equal(d.after.guestCount, 32);
});

test('date move re-claims blocks', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env);
  const old = await slots(db, b.id);
  assert.equal(old.length, 6);
  assert.equal((await edit(env, admin, b.reference, { checkInDate: '2026-12-20' })).status, 200);
  const now = await slots(db, b.id);
  assert.equal(now.length, 6);
  assert.ok(now.every((k) => k >= '2026-12-20'));
  const other = await seedBooking(db, env);
  assert.deepEqual(await slots(db, other.id), old);
});

test('date move onto taken blocks', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env);
  await seedBooking(db, env, { body: { checkInDate: '2026-12-20' } });
  const before = await row(db, b.id);
  const old = await slots(db, b.id);
  const res = await edit(env, admin, b.reference, { checkInDate: '2026-12-20' });
  assert.equal(res.status, 409);
  assert.equal(await code(res), 'SLOT_TAKEN');
  assert.deepEqual(await slots(db, b.id), old);
  const after = await row(db, b.id);
  assert.equal(after.final_price, before.final_price);
  assert.equal(after.updated_at, before.updated_at);
  assert.equal(after.check_in_date, before.check_in_date);
});

test('override kept across re-price, cleared on request', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env, { body: { packageId: 'overnight-wholeresort', guestCount: 30, nights: 1 } });
  let res = await edit(env, admin, b.reference, { priceOverride: { finalPrice: 7000, reason: 'Friend of owner' } });
  assert.equal(res.status, 200);
  let r = await row(db, b.id);
  assert.equal(r.final_price, 7000);
  assert.equal(r.required_deposit, 3500);
  assert.equal(r.price_overridden, 1);
  const orig = r.original_price;
  res = await edit(env, admin, b.reference, { guestCount: 32 });
  assert.equal(res.status, 200);
  r = await row(db, b.id);
  assert.equal(r.final_price, 7000);
  assert.equal(r.price_overridden, 1);
  assert.ok(r.original_price > orig);
  assert.equal(JSON.parse(r.extras_json).excessGuests, 2);
  const last = await db.prepare("SELECT details_json FROM activity_log WHERE booking_id = ? AND action = 'BOOKING_UPDATED' ORDER BY id DESC").bind(b.id).first();
  assert.equal(JSON.parse(last.details_json).calculatedPrice, r.original_price - r.discount_amount);
  res = await edit(env, admin, b.reference, { clearPriceOverride: true });
  assert.equal(res.status, 200);
  r = await row(db, b.id);
  assert.equal(r.price_overridden, 0);
  assert.equal(r.final_price, r.original_price - r.discount_amount);
  assert.equal(r.required_deposit, Math.round(r.final_price * 0.5));
  assert.equal(await code(await edit(env, admin, b.reference, { clearPriceOverride: true, priceOverride: { finalPrice: 1, reason: 'abc' } })), 'VALIDATION');
});

test('stale edit', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env);
  const old = await slots(db, b.id);
  const wrapped = Object.create(db);
  wrapped.batch = async (stmts) => {
    wrapped.batch = (s) => db.batch(s);
    await db.prepare("UPDATE bookings SET updated_at = '2000-01-01T00:00:00.000Z' WHERE reference = ?").bind(b.reference).run();
    return db.batch(stmts);
  };
  const res = await edit(bookingEnv(wrapped), admin, b.reference, { guestName: 'Someone Else' });
  assert.equal(res.status, 409);
  assert.equal(await code(res), 'CONFLICT');
  assert.equal((await row(db, b.id)).guest_name, 'Juan Dela Cruz');
  assert.deepEqual(await slots(db, b.id), old);
  assert.equal(await updates(db, b.id), 0);
});

test('permission gates', async () => {
  const { db, env } = await setup();
  const b = await seedBooking(db, env);
  const staff = await staffCookie(db, ['bookings.view', 'bookings.edit']);
  for (const body of [{ guestPhone: '09171112222' }, { guestEmail: 'a@b.co' }, { internalNotes: 'x' }, { priceOverride: { finalPrice: 1, reason: 'abc' } }, { clearPriceOverride: true }]) {
    assert.equal((await edit(env, staff, b.reference, { ...body, guestCount: 'bad' })).status, 403, JSON.stringify(body));
  }
  const viewer = await staffCookie(db, ['bookings.view'], 'staff2');
  assert.equal((await edit(env, viewer, b.reference, { guestName: 'New Name' })).status, 403);
  assert.equal((await edit(env, staff, b.reference, { guestName: 'New Name' })).status, 200);
  assert.equal((await row(db, b.id)).guest_name, 'New Name');
});

test('confirmed stays confirmed; paid booking whose price rises is partially paid', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env, { status: 'CONFIRMED', body: { packageId: 'overnight-wholeresort', guestCount: 30, nights: 1 } });
  const due = (await row(db, b.id)).final_price;
  await db.prepare("INSERT INTO payments (booking_id, kind, amount, method, paid_on, created_at) VALUES (?, 'PAYMENT', ?, 'CASH', '2026-12-04', '2026-12-04T02:00:00.000Z')").bind(b.id, due).run();
  await db.prepare("UPDATE bookings SET amount_paid = ?, payment_status = 'PAID' WHERE id = ?").bind(due, b.id).run();
  const res = await edit(env, admin, b.reference, { guestCount: 32 });
  assert.equal(res.status, 200);
  const r = await row(db, b.id);
  assert.equal(r.status, 'CONFIRMED');
  assert.ok(r.final_price > due);
  assert.equal(r.payment_status, 'PARTIALLY_PAID');
});

test('validation and state', async () => {
  const { db, env, admin } = await setup();
  const c = await seedBooking(db, env, { status: 'CONFIRMED' });
  let res = await edit(env, admin, c.reference, { expiresAt: '2026-12-10T00:00:00.000Z' });
  assert.equal(res.status, 422);
  assert.equal(await code(res), 'VALIDATION');
  res = await edit(env, admin, c.reference, {});
  assert.equal(res.status, 422);
  assert.equal(await code(res), 'NO_CHANGES');
  res = await edit(env, admin, c.reference, { guestName: 'Juan Dela Cruz' });
  assert.equal(await code(res), 'NO_CHANGES');
  const p = await seedBooking(db, env, { body: { checkInDate: '2026-12-20' } });
  for (const bad of ['2026-12-10', '2026-12-10T00:00:00', '2026-12-01T00:00:00Z', 5]) {
    assert.equal(await code(await edit(env, admin, p.reference, { expiresAt: bad })), 'VALIDATION', String(bad));
  }
  assert.equal((await edit(env, admin, p.reference, { expiresAt: '2026-12-10T08:00:00+08:00' })).status, 200);
  assert.equal((await row(db, p.id)).expires_at, '2026-12-10T00:00:00.000Z');
  assert.equal((await edit(env, admin, p.reference, { expiresAt: null })).status, 200);
  assert.equal((await row(db, p.id)).expires_at, null);
  await db.prepare("UPDATE bookings SET status = 'CANCELLED' WHERE id = ?").bind(p.id).run();
  res = await edit(env, admin, p.reference, { guestName: 'Another Name' });
  assert.equal(res.status, 409);
  assert.equal(await code(res), 'INVALID_STATE');
  assert.equal((await edit(env, admin, 'FORTS-000000', { guestName: 'Another Name' })).status, 404);
});

test('statement budget', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env, { promoCode: 'RIVERSIDE500' });
  const { db: counted, counter } = countStatements(db);
  const res = await edit(bookingEnv(counted), admin, b.reference, { checkInDate: '2026-12-20', guestCount: 6, guestName: 'New Name' });
  assert.equal(res.status, 200);
  assert.ok(counter.n <= 25, `used ${counter.n}`);
});

test('overdue unswept booking moved onto its own blocks: conflict, no slots or log for the expired row', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env);
  await db.prepare("UPDATE bookings SET expires_at = '2026-12-03T00:00:00.000Z' WHERE id = ?").bind(b.id).run();
  const old = await slots(db, b.id);
  const res = await edit(env, admin, b.reference, { checkInDate: '2026-12-11' });
  assert.equal(res.status, 409);
  assert.equal(await code(res), 'CONFLICT');
  assert.deepEqual(await slots(db, b.id), []);
  assert.equal(old.length, 6);
  assert.equal(await updates(db, b.id), 0);
  assert.equal((await row(db, b.id)).status, 'EXPIRED');
});

const confirmAs = (env, cookies, ref) => call(confirm, { path: `/api/bookings/${ref}/confirm`, body: { overrideReason: 'Trusted guest' }, env, cookies, params: { ref } });
const uses = (db) => db.prepare("SELECT current_uses FROM promo_codes WHERE code = 'FULL'").first('current_uses');
const redemptions = (db, id) => db.prepare('SELECT COUNT(*) AS n FROM promo_redemptions WHERE booking_id = ? AND released_at IS NULL').bind(id).first('n');
async function promoBooking(db, env, admin, { maxUses, status }) {
  await db.prepare("INSERT INTO promo_codes (code, discount_type, discount_value, max_uses, current_uses) VALUES ('FULL', 'FIXED', 500, ?, 0)").bind(maxUses).run();
  const b = await seedBooking(db, env, { promoCode: 'FULL' });
  assert.equal(await uses(db), 1);
  assert.equal((await edit(env, admin, b.reference, { priceOverride: { finalPrice: 9000, reason: 'Promo is full' } })).status, 200);
  assert.equal(await uses(db), 0, 'an override gives the held use back');
  assert.equal(await redemptions(db, b.id), 0);
  if (status === 'CONFIRMED') assert.equal((await confirmAs(env, admin, b.reference)).status, 200);
  return b;
}

test('clearing an override on a confirmed promo booking redeems the promo (P13)', async () => {
  const { db, env, admin } = await setup();
  const b = await promoBooking(db, env, admin, { maxUses: 5, status: 'CONFIRMED' });
  assert.equal(await uses(db), 0);
  const { db: counted, counter } = countStatements(db);
  const res = await edit(bookingEnv(counted), admin, b.reference, { clearPriceOverride: true, checkInDate: '2026-12-20' });
  assert.equal(res.status, 200);
  assert.ok(counter.n <= 25, `used ${counter.n}`);
  assert.equal(await uses(db), 1);
  assert.equal(await redemptions(db, b.id), 1);
  assert.equal((await row(db, b.id)).discount_amount, 500);
  // A later override and clear does not redeem twice.
  assert.equal((await edit(env, admin, b.reference, { priceOverride: { finalPrice: 9000, reason: 'Again' } })).status, 200);
  assert.equal((await edit(env, admin, b.reference, { clearPriceOverride: true })).status, 200);
  assert.equal(await uses(db), 1);
  assert.equal(await redemptions(db, b.id), 1);
});

test('clearing an override on a confirmed booking whose promo is used up: 409 PROMO_LIMIT, nothing changes', async () => {
  const { db, env, admin } = await setup();
  const b = await promoBooking(db, env, admin, { maxUses: 1, status: 'CONFIRMED' });
  await db.prepare("UPDATE promo_codes SET current_uses = 1 WHERE code = 'FULL'").run();
  const before = await row(db, b.id);
  const logs = await updates(db, b.id);
  const res = await edit(env, admin, b.reference, { clearPriceOverride: true });
  assert.equal(res.status, 409);
  assert.equal(await code(res), 'PROMO_LIMIT');
  assert.deepEqual(await row(db, b.id), before);
  assert.equal(await uses(db), 1);
  assert.equal(await redemptions(db, b.id), 0);
  assert.equal(await updates(db, b.id), logs);
});

test('clearing an override frees a use held by an overdue unpaid booking of the same promo on other dates', async () => {
  const { db, env, admin } = await setup();
  const b = await promoBooking(db, env, admin, { maxUses: 1, status: 'PENDING' });
  const other = await seedBooking(db, env, { promoCode: 'FULL', body: { checkInDate: '2026-12-20' } });
  await db.prepare('UPDATE bookings SET expires_at = ? WHERE id = ?').bind('2026-12-01T00:00:00.000Z', other.id).run();
  const res = await edit(env, admin, b.reference, { clearPriceOverride: true });
  assert.equal(res.status, 200);
  assert.equal((await row(db, other.id)).status, 'EXPIRED');
  assert.equal(await uses(db), 1);
  assert.equal(await redemptions(db, b.id), 1);
});

test('clearing an override on a pending promo booking holds the use again', async () => {
  const { db, env, admin } = await setup();
  const b = await promoBooking(db, env, admin, { maxUses: 5, status: 'PENDING' });
  assert.equal((await edit(env, admin, b.reference, { clearPriceOverride: true })).status, 200);
  assert.equal((await row(db, b.id)).price_overridden, 0);
  assert.equal(await uses(db), 1);
  assert.equal(await redemptions(db, b.id), 1);
});

test('notes and remarks can be edited on cancelled and expired bookings; nothing else', async () => {
  const { db, env, admin } = await setup();
  for (const status of ['CANCELLED', 'EXPIRED']) {
    const b = await seedBooking(db, env, { status, body: { checkInDate: status === 'EXPIRED' ? '2026-12-20' : '2026-12-10' } });
    const res = await edit(env, admin, b.reference, { internalNotes: 'Refund sent by GCash', customerRemarks: 'Asked to rebook' });
    assert.equal(res.status, 200, status);
    const r = await row(db, b.id);
    assert.equal(r.status, status);
    assert.equal(r.internal_notes, 'Refund sent by GCash');
    assert.equal(r.customer_remarks, 'Asked to rebook');
    assert.equal(await updates(db, b.id), 1);
    for (const body of [{ internalNotes: 'x', guestName: 'Other Name' }, { guestCount: 6 }, { clearPriceOverride: true }]) {
      const bad = await edit(env, admin, b.reference, body);
      assert.equal(bad.status, 409, `${status} ${JSON.stringify(body)}`);
      assert.equal(await code(bad), 'INVALID_STATE');
    }
  }
});

test('an event inquiry can be priced in the drawer, then confirmed', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env, { body: { packageId: 'event-birthday', nights: 1, guestCount: 40 } });
  const res = await edit(env, admin, b.reference, { priceOverride: { finalPrice: 25000, reason: 'Quoted by phone' } });
  assert.equal(res.status, 200);
  const r = await row(db, b.id);
  assert.equal(r.final_price, 25000);
  assert.equal(r.required_deposit, 12500);
  assert.equal(r.price_overridden, 1);
  await db.prepare('UPDATE bookings SET amount_paid = required_deposit WHERE id = ?').bind(b.id).run();
  const ok = await call(confirm, { path: `/api/bookings/${b.reference}/confirm`, body: {}, env, cookies: admin, params: { ref: b.reference } });
  assert.equal(ok.status, 200);
});

test('a stay edit on a booking made before Part B keeps its mattresses and LPG as add-ons', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env, { body: { packageId: 'overnight-barkada', guestCount: 12, nights: 1 } });
  await db.prepare('UPDATE bookings SET extras_json = ? WHERE id = ?')
    .bind(JSON.stringify({ singleMattresses: 2, doubleMattresses: 0, includeGas: true, extendedHours: 0, mattressAmount: 300, gasAmount: 400 }), b.id).run();
  const res = await edit(env, admin, b.reference, { guestCount: 13 });
  assert.equal(res.status, 200);
  const x = JSON.parse((await row(db, b.id)).extras_json);
  assert.deepEqual(x.addons, { 'mattress-single': 2, 'lpg-cooking': 1 });
  assert.deepEqual(x.addonLines.map((l) => [l.key, l.amount]), [['lpg-cooking', 400], ['mattress-single', 300]]);
});

test('an edit can add extra rooms and add-ons, priced by the server', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env, { body: { packageId: 'overnight-barkada', guestCount: 12, nights: 1 } });
  const before = await row(db, b.id);
  const res = await edit(env, admin, b.reference, { extras: { rooms: ['room-vista'], addons: { charcoal: 2 } } });
  assert.equal(res.status, 200);
  const r = await row(db, b.id);
  assert.equal(r.upgrade_amount, 1500);
  assert.equal(r.final_price, before.final_price + 1500 + 40);
  assert.equal((await edit(env, admin, b.reference, { extras: { rooms: ['room-river-loft'] } })).status, 422, 'an included room cannot be added');
});
