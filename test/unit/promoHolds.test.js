// Promo holds: a use is held from booking creation and given back on expiry (spec 2026-12-06 Part A).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redeemPromoStmts, releasePromoStmts } from '../../functions/lib/lifecycle.js';
import { expireStmts } from '../../functions/lib/expiry.js';
import { loadPricingContext } from '../../functions/lib/catalog.js';
import { createTestDb } from '../helpers/d1.js';

const NOW = '2026-12-04T02:00:00.000Z';
const PAST = '2026-12-04T01:00:00.000Z';
const FUTURE = '2026-12-05T01:00:00.000Z';

async function setup() {
  const db = await createTestDb();
  const promoId = await db.prepare("SELECT id FROM promo_codes WHERE code = 'RIVERSIDE500'").first('id');
  return { db, promoId };
}

// A pending day-tour booking holding RIVERSIDE500 on `date`, with its slot.
async function holder(db, promoId, { ref, date = '2026-12-10', expiresAt = FUTURE, paid = 0 }) {
  await db.prepare(`INSERT INTO bookings (reference, status, category, package_id, time_slot, check_in_date, check_out_date, check_in_time,
    check_out_time, guest_name, guest_phone, guest_count, promo_code, expires_at, amount_paid, required_deposit, created_at, updated_at)
    VALUES (?, 'PENDING', 'resort', 'day-tour', 'day', ?, ?, '08:00', '17:00', 'Juan', '09170000000', 5, 'RIVERSIDE500', ?, ?, 2000, ?, ?)`)
    .bind(ref, date, date, expiresAt, paid, NOW, NOW).run();
  const id = await db.prepare('SELECT id FROM bookings WHERE reference = ?').bind(ref).first('id');
  await db.prepare("INSERT INTO booking_slots (slot_date, block, booking_id) VALUES (?, 'AM', ?), (?, 'PM', ?)").bind(date, id, date, id).run();
  await db.batch(redeemPromoStmts(db, { cond: { sql: 'id = ?', params: [id] }, promoId, now: NOW }));
  return id;
}
const uses = (db) => db.prepare("SELECT current_uses FROM promo_codes WHERE code = 'RIVERSIDE500'").first('current_uses');
const released = (db, id) => db.prepare('SELECT released_at FROM promo_redemptions WHERE booking_id = ?').bind(id).first('released_at');

test('redeeming the same booking twice counts one use', async () => {
  const { db, promoId } = await setup();
  const id = await holder(db, promoId, { ref: 'FORTS-100001' });
  await db.batch(redeemPromoStmts(db, { cond: { sql: 'id = ?', params: [id] }, promoId, now: NOW }));
  assert.equal(await uses(db), 1);
});

test('release then redeem counts one use and the hold is live again', async () => {
  const { db, promoId } = await setup();
  const id = await holder(db, promoId, { ref: 'FORTS-100001' });
  const cond = { sql: 'id = ?', params: [id] };
  await db.batch(releasePromoStmts(db, { bookingId: id, cond, now: NOW }));
  assert.equal(await uses(db), 0);
  await db.batch(redeemPromoStmts(db, { cond, promoId, now: NOW }));
  assert.equal(await uses(db), 1);
  assert.equal(await released(db, id), null);
  await db.batch(releasePromoStmts(db, { bookingId: id, cond, now: NOW }));
  assert.equal(await uses(db), 0);
});

test('expiry gives back an overdue unpaid hold but not one whose deposit is paid', async () => {
  const { db, promoId } = await setup();
  const unpaid = await holder(db, promoId, { ref: 'FORTS-100001', expiresAt: PAST });
  const paid = await holder(db, promoId, { ref: 'FORTS-100002', date: '2026-12-11', expiresAt: PAST, paid: 2000 });
  assert.equal(await uses(db), 2);
  await db.batch(expireStmts(db, { now: NOW, ownerEmail: null }));
  assert.equal(await uses(db), 1);
  assert.equal(await released(db, unpaid), NOW);
  assert.equal(await released(db, paid), null);
});

test('expiry filtered by promo code reaches an overdue holder on other dates', async () => {
  const { db, promoId } = await setup();
  const other = await holder(db, promoId, { ref: 'FORTS-100001', date: '2026-12-20', expiresAt: PAST });
  await db.batch(expireStmts(db, { now: NOW, ownerEmail: null, slotKeys: ['2026-12-10:AM'], promoCode: 'RIVERSIDE500' }));
  assert.equal(await db.prepare('SELECT status FROM bookings WHERE id = ?').bind(other).first('status'), 'EXPIRED');
  assert.equal(await uses(db), 0);
});

test('expiry filtered by slots alone leaves a promo holder on other dates', async () => {
  const { db, promoId } = await setup();
  await holder(db, promoId, { ref: 'FORTS-100001', date: '2026-12-20', expiresAt: PAST });
  await db.batch(expireStmts(db, { now: NOW, ownerEmail: null, slotKeys: ['2026-12-10:AM'] }));
  assert.equal(await uses(db), 1);
});

test('the price check does not count overdue holds', async () => {
  const { db, promoId } = await setup();
  await holder(db, promoId, { ref: 'FORTS-100001', expiresAt: PAST });
  await holder(db, promoId, { ref: 'FORTS-100002', date: '2026-12-11' });
  const ctx = await loadPricingContext(db, { packageId: 'day-tour', promoCode: 'RIVERSIDE500', now: NOW });
  assert.equal(ctx.promo.current_uses, 1);
});
