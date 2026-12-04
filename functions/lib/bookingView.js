import { ApiError } from './http.js';
import { can } from './permissions.js';
import { clock } from './clock.js';
import { totals } from './money.js';
import { isOverdue } from './expiry.js';

export const BOOKING_SELECT = 'SELECT b.*, p.name AS package_name FROM bookings b JOIN packages p ON p.id = b.package_id';

export async function findBooking(db, ref) {
  const r = String(ref ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{1,40}$/.test(r)) return null;
  return (await db.prepare(`${BOOKING_SELECT} WHERE b.reference = ?`).bind(r).first()) ?? null;
}

export async function bookingOr404(db, ref) {
  const row = await findBooking(db, ref);
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Booking not found');
  return row;
}

const parse = (s) => { try { const v = JSON.parse(s); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

export function bookingOut(row, auth, { now = clock.now().toISOString(), full = true } = {}) {
  const x = parse(row.extras_json);
  const out = {
    reference: row.reference,
    status: row.status,
    overdue: isOverdue(row, now),
    category: row.category,
    packageId: row.package_id,
    packageName: row.package_name,
    timeSlot: row.time_slot,
    roomTierLevel: row.room_tier_level,
    roomTierName: row.room_tier_name,
    checkInDate: row.check_in_date,
    checkOutDate: row.check_out_date,
    checkInTime: row.check_in_time,
    checkOutTime: row.check_out_time,
    nights: row.nights,
    guestName: row.guest_name,
    guestCount: row.guest_count,
    source: row.source,
    expiresAt: row.expires_at,
    confirmedAt: row.confirmed_at,
    cancelledAt: row.cancelled_at,
    cancelReason: row.cancel_reason,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (full) {
    Object.assign(out, {
      customerRemarks: row.customer_remarks,
      waiverSignedAt: row.waiver_signed_at,
      waiverSignerName: row.waiver_signer_name,
      floaterDepositStatus: row.floater_deposit_status,
      extras: pick(x, ['singleMattresses', 'doubleMattresses', 'includeGas', 'extendedHours', 'eventDuration']),
    });
  }
  if (can(auth, 'bookings.view_contact')) Object.assign(out, { guestPhone: row.guest_phone, guestEmail: row.guest_email });
  if (can(auth, 'bookings.view_internal_notes')) out.internalNotes = row.internal_notes;
  const { outstanding } = totals(row);
  if (can(auth, 'payments.view')) {
    out.money = {
      finalPrice: row.final_price,
      amountPaid: row.amount_paid,
      paymentStatus: row.payment_status,
      outstanding,
      onsiteAddonsTotal: row.onsite_addons_total,
    };
    if (full) {
      Object.assign(out.money, {
        baseAmount: row.base_amount,
        upgradeAmount: row.upgrade_amount,
        extrasAmount: row.extras_amount,
        originalPrice: row.original_price,
        promoCode: row.promo_code,
        promoType: row.promo_type,
        promoValue: row.promo_value,
        discountAmount: row.discount_amount,
        priceOverridden: !!row.price_overridden,
        requiredDeposit: row.required_deposit,
        breakdown: pick(x, ['upgradeTiers', 'excessGuests', 'excessAmount', 'mattressAmount', 'gasAmount', 'extendedAmount']),
      });
    }
  } else if (can(auth, 'operations.collectible')) {
    out.collectible = outstanding;
  }
  return out;
}

export const REDACT_KEYS = {
  money: ['baseAmount', 'upgradeAmount', 'extrasAmount', 'originalPrice', 'promoCode', 'promoType', 'promoValue', 'discountAmount',
    'finalPrice', 'calculatedPrice', 'requiredDeposit', 'amountPaid', 'outstanding', 'paymentStatus', 'amount', 'method', 'priceReason',
    'onsiteAddonsTotal', 'priceOverridden', 'collectible', 'upgradeTiers', 'excessAmount', 'mattressAmount', 'gasAmount', 'extendedAmount', 'due', 'unitPrice', 'lineTotal'],
  contact: ['guestPhone', 'guestEmail'],
  notes: ['internalNotes'],
};
const PERM = { money: 'payments.view', contact: 'bookings.view_contact', notes: 'bookings.view_internal_notes' };

export function redactDetails(details, auth) {
  const drop = new Set(Object.keys(REDACT_KEYS).filter((g) => !can(auth, PERM[g])).flatMap((g) => REDACT_KEYS[g]));
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !drop.has(k)).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(details);
}
