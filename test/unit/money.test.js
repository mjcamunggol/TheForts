import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from '../helpers/d1.js';
import { paymentStatusFor, totals, recomputePaidStmts } from '../../functions/lib/money.js';

test('paymentStatusFor', () => {
  for (const [p, d, s] of [[0, 0, 'UNPAID'], [-100, 1000, 'UNPAID'], [500, 1000, 'PARTIALLY_PAID'], [1000, 1000, 'PAID'], [1200, 1000, 'PAID']]) {
    assert.equal(paymentStatusFor(p, d), s);
  }
});

test('totals', () => {
  assert.deepEqual(totals({ final_price: 4000, onsite_addons_total: 500, amount_paid: 1000 }), { due: 4500, paid: 1000, outstanding: 3500 });
});

test('recomputePaidStmts ignores voided rows and subtracts refunds', async () => {
  const db = createTestDb();
  const now = '2026-12-04T00:00:00.000Z';
  await db.prepare(`INSERT INTO bookings (reference, status, category, package_id, time_slot, check_in_date, check_out_date, check_in_time, check_out_time,
    guest_name, guest_phone, guest_count, final_price, created_at, updated_at)
    SELECT 'TF-T1','CONFIRMED','resort', id,'day','2026-12-10','2026-12-10','08:00','17:00','A','1',2,4000,?,? FROM packages LIMIT 1`).bind(now, now).run();
  const { id } = await db.prepare("SELECT id FROM bookings WHERE reference='TF-T1'").first();
  const add = (kind, amount, voided) => db.prepare(`INSERT INTO payments (booking_id, kind, amount, method, paid_on, created_at, voided_at) VALUES (?,?,?,?,?,?,?)`)
    .bind(id, kind, amount, 'CASH', '2026-12-04', now, voided ? now : null).run();
  await add('PAYMENT', 3000); await add('PAYMENT', 2000); await add('REFUND', 1000); await add('PAYMENT', 500, true);
  const run = () => db.batch(recomputePaidStmts(db, { whereSql: 'id = ?', params: [id], now }));
  await run();
  let b = await db.prepare('SELECT amount_paid, payment_status FROM bookings WHERE id=?').bind(id).first();
  assert.deepEqual({ ...b }, { amount_paid: 4000, payment_status: 'PAID' });
  await db.prepare("UPDATE payments SET voided_at=? WHERE amount=2000").bind(now).run();
  await run();
  b = await db.prepare('SELECT amount_paid, payment_status FROM bookings WHERE id=?').bind(id).first();
  assert.deepEqual({ ...b }, { amount_paid: 2000, payment_status: 'PARTIALLY_PAID' });
});
