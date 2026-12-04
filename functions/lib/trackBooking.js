import { clock } from './clock.js';
import { normalizeGatepassCode } from './gatepass.js';
import { guessCheck, guessMiss } from './rateLimit.js';
import { overdueSql } from './expiry.js';

// Live (PENDING/CONFIRMED, not overdue) booking for a guest's gatepass code, plus its unpurged receipt count; else 404.
export async function liveBookingByCode(db, rawCode, ip) {
  await guessCheck(db, ip);
  const code = typeof rawCode === 'string' ? normalizeGatepassCode(rawCode) : '';
  const row = code && await db.prepare(
    `SELECT id, waiver_signed_at, (SELECT COUNT(*) FROM booking_receipts WHERE booking_id = bookings.id AND purged_at IS NULL) AS receipts
       FROM bookings WHERE gatepass_code = ? AND status IN ('PENDING','CONFIRMED')
        AND NOT (${overdueSql('bookings')})`
  ).bind(code, clock.now().toISOString()).first();
  if (!row) throw await guessMiss(db, ip, 'Booking not found');
  return row;
}
