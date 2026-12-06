import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTestDb } from '../helpers/d1.js';

const SQL = readFileSync(new URL('../../db/migrations/0013_promo_holds.sql', import.meta.url), 'utf8');

async function booking(db, ref, { status = 'PENDING', created, overridden = 0, expires = '2999-01-01T00:00:00.000Z' }) {
  await db.prepare(`INSERT INTO bookings (reference, status, category, package_id, time_slot, check_in_date, check_out_date, check_in_time,
    check_out_time, guest_name, guest_phone, guest_count, promo_code, price_overridden, expires_at, required_deposit, created_at, updated_at)
    VALUES (?, ?, 'resort', 'day-tour', 'day', '2026-12-10', '2026-12-10', '08:00', '17:00', 'Juan', '09170000000', 5, 'ONE', ?, ?, 2000, ?, ?)`)
    .bind(ref, status, overridden, expires, created, created).run();
  return db.prepare('SELECT id FROM bookings WHERE reference = ?').bind(ref).first('id');
}

test('0013 holds a use for live pending promo bookings, oldest first, up to the limit', async () => {
  const db = createTestDb({ upTo: '0012_banner_price_token.sql' });
  await db.prepare("INSERT INTO promo_codes (code, discount_type, discount_value, max_uses, current_uses) VALUES ('ONE', 'FIXED', 100, 2, 1)").run();
  const newer = await booking(db, 'FORTS-100002', { created: '2026-12-02T00:00:00.000Z' });
  const older = await booking(db, 'FORTS-100001', { created: '2026-12-01T00:00:00.000Z' });
  await booking(db, 'FORTS-100003', { created: '2026-11-30T00:00:00.000Z', overridden: 1 });
  await booking(db, 'FORTS-100004', { status: 'CANCELLED', created: '2026-11-29T00:00:00.000Z' });
  await booking(db, 'FORTS-100005', { created: '2026-11-28T00:00:00.000Z', expires: '2026-11-29T00:00:00.000Z' }); // overdue, unpaid
  await db.exec(SQL);
  assert.equal(await db.prepare("SELECT current_uses FROM promo_codes WHERE code = 'ONE'").first('current_uses'), 2);
  const rows = (await db.prepare('SELECT booking_id, redeemed_at, released_at FROM promo_redemptions').all()).results;
  assert.deepEqual(rows, [{ booking_id: older, redeemed_at: '2026-12-01T00:00:00.000Z', released_at: null }]);
  assert.ok(newer);
});
