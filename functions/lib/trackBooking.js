import { clock } from './clock.js';
import { gatepassHash, normalizeGatepassCode } from './gatepass.js';
import { ApiError } from './http.js';
import { overdueSql } from './expiry.js';

// Live (PENDING/CONFIRMED, not overdue) booking for a guest's gatepass code, plus its unpurged receipt count; else 404.
export async function liveBookingByCode(db, rawCode) {
  const code = typeof rawCode === 'string' ? normalizeGatepassCode(rawCode) : '';
  const row = code && await db.prepare(
    `SELECT id, waiver_signed_at, (SELECT COUNT(*) FROM booking_receipts WHERE booking_id = bookings.id AND purged_at IS NULL) AS receipts
       FROM bookings WHERE gatepass_hash = ? AND status IN ('PENDING','CONFIRMED')
        AND NOT (${overdueSql('bookings')})`
  ).bind(await gatepassHash(code), clock.now().toISOString()).first();
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Booking not found');
  return row;
}
