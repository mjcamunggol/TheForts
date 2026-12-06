// GET /api/public/track?code=FORTS-######: a guest views their booking by gatepass code (the reference).
import { clock } from '../../../lib/clock.js';
import { clientIp } from '../../../lib/guard.js';
import { normalizeGatepassCode } from '../../../lib/gatepass.js';
import { ApiError, json } from '../../../lib/http.js';
import { guessCheck, guessMiss, hit } from '../../../lib/rateLimit.js';
import { isOverdue } from '../../../lib/expiry.js';
import { prepOf, priceLines } from '../../../lib/priceLines.js';

export async function onRequestGet({ request, env }) {
  const ip = clientIp(request);
  if (!(await hit(env.DB, `pub-track:${ip}`, 3600, 120)).allowed) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.');
  }
  await guessCheck(env.DB, ip);
  const code = normalizeGatepassCode(new URL(request.url).searchParams.get('code') || '');
  const row = code && await env.DB.prepare(
    `SELECT b.*, p.name AS package_name,
       (SELECT COUNT(*) FROM booking_receipts r WHERE r.booking_id = b.id AND r.purged_at IS NULL) AS receipts FROM bookings b JOIN packages p ON p.id = b.package_id WHERE b.gatepass_code = ?`
  ).bind(code).first();
  if (!row) throw await guessMiss(env.DB, ip, 'Booking not found');

  const overdue = isOverdue(row, clock.now().toISOString());
  return json({
    reference: row.reference,
    status: overdue ? 'EXPIRED' : row.status,
    packageName: row.package_name,
    category: row.category,
    timeSlot: row.time_slot,
    checkInDate: row.check_in_date,
    checkOutDate: row.check_out_date,
    checkInTime: row.check_in_time,
    checkOutTime: row.check_out_time,
    nights: row.nights,
    guestName: row.guest_name,
    guestCount: row.guest_count,
    roomTierName: row.room_tier_name,
    breakdown: {
      baseAmount: row.base_amount,
      upgradeAmount: row.upgrade_amount,
      extrasAmount: row.extras_amount,
      originalPrice: row.original_price,
      discountAmount: row.discount_amount,
      finalPrice: row.final_price,
      requiredDeposit: row.required_deposit,
      lines: priceLines(row),
    },
    prep: { ...prepOf(row), addons: prepOf(row).addons.map(({ label, qty }) => ({ label, qty })) }, // no staff notes
    promoCode: row.promo_code,
    amountPaid: row.amount_paid,
    balance: row.final_price + row.onsite_addons_total - row.amount_paid,
    paymentStatus: row.payment_status,
    expiresAt: row.expires_at,
    gatepassCode: row.gatepass_code,
    waiverSignedAt: row.waiver_signed_at,
    waiverSignerName: row.waiver_signer_name,
    receiptsUploaded: row.receipts,
  });
}
