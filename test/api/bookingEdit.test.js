import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPatch as patch } from '../../functions/api/bookings/[ref].js';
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
  assert.equal(r.discount_amount, Math.round(r.original_price * 0.1));
  assert.equal(r.final_price, r.original_price - r.discount_amount);
  assert.equal(r.promo_code, 'FORTSEARLY10');
  assert.equal(await db.prepare("SELECT current_uses FROM promo_codes WHERE code = 'FORTSEARLY10'").first('current_uses'), 0);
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
