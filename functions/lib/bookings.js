// Booking creation as one batch: lazy expiry of overdue holds on the same blocks, the booking row,
// its slots (PK(slot_date, block) is the double-booking guard), the log row and the outbox rows.
import { expireStmts } from './expiry.js';
import { redeemPromoStmts } from './lifecycle.js';
import { enqueueStmt } from './outbox.js';
import { KINDS } from './emailTemplates.js';

export const refs = {
  next: () => `FORTS-${100000 + (globalThis.crypto.getRandomValues(new Uint32Array(1))[0] % 900000)}`,
};

// Which UNIQUE/PK constraint a failed batch hit. Matches node:sqlite and D1 (which wraps the same SQLite text).
export function constraintOf(err) {
  const msg = String(err?.message ?? '') + String(err?.cause?.message ?? '');
  if (msg.includes('booking_slots.')) return 'slot';
  if (msg.includes('bookings.reference') || msg.includes('bookings.gatepass_code')) return 'reference'; // gatepass_code = reference
  if (msg.includes('bookings.idempotency_key')) return 'idempotency';
  if (msg.includes('payments.idempotency_key')) return 'payment_idempotency';
  if (msg.includes('ux_admission_active') || msg.includes('gatepass_admissions.booking_id')) return 'admission_active';
  if (msg.includes('current_uses')) return 'promo_limit'; // promo_codes CHECK (max_uses IS NULL OR current_uses <= max_uses)
  return null;
}

const BOOKING_COLUMNS = [
  'reference', 'status', 'category', 'package_id', 'time_slot', 'room_tier_level', 'room_tier_name',
  'check_in_date', 'check_out_date', 'check_in_time', 'check_out_time', 'nights',
  'guest_name', 'guest_email', 'guest_phone', 'guest_count', 'customer_remarks', 'extras_json',
  'base_amount', 'upgrade_amount', 'extras_amount', 'original_price', 'promo_code', 'promo_type', 'promo_value',
  'discount_amount', 'final_price', 'required_deposit', 'amount_paid', 'payment_status', 'source', 'expires_at',
  'gatepass_code', 'gatepass_issued_at', 'idempotency_key', 'created_by_user_id', 'created_at', 'updated_at',
  'internal_notes', 'price_overridden', 'confirmed_at',
];

// Booking columns that come from a priceBooking() quote.
export function quoteColumns(quote) {
  return {
    category: quote.category,
    package_id: quote.packageId,
    time_slot: quote.timeSlot,
    room_tier_level: quote.roomTierLevel,
    room_tier_name: quote.roomTierName,
    check_in_date: quote.checkInDate,
    check_out_date: quote.checkOutDate,
    check_in_time: quote.checkInTime,
    check_out_time: quote.checkOutTime,
    nights: quote.nights,
    // The inputs (rooms, addons, extendedHours, eventDuration) plus the priced lines, as they were when booked.
    extras_json: JSON.stringify({
      ...quote.extras,
      includedRooms: quote.includedRooms,
      roomLines: quote.roomLines,
      addonLines: quote.addonLines,
      excessGuests: quote.excessGuests,
      excessAmount: quote.excessAmount,
      extendedAmount: quote.extendedAmount,
    }),
    base_amount: quote.baseAmount,
    upgrade_amount: quote.upgradeAmount,
    extras_amount: quote.extrasAmount,
    original_price: quote.originalPrice,
    promo_code: quote.promo?.code ?? null,
    promo_type: quote.promo?.type ?? null,
    promo_value: quote.promo?.value ?? null,
    discount_amount: quote.discountAmount,
    final_price: quote.finalPrice,
    required_deposit: quote.requiredDeposit,
  };
}

// `booking` is a full row keyed by column name (only BOOKING_COLUMNS are written). `promo` ({ id, code }) takes one
// use of that code for the booking (the promo_codes CHECK fails the batch when none is left). Returns the statements;
// `.bookingIndex` is the position of the booking INSERT (its meta.last_row_id is the new id).
export function createBookingStmts(db, { booking, slotKeys, now, ownerEmail, actor = null, ip = null, guestKind = null, extraStmts = [], logDetails = {}, promo = null }) {
  const cols = BOOKING_COLUMNS.filter((c) => booking[c] !== undefined);
  const ref = booking.reference;
  const byRef = { whereSql: 'b.reference = ?', params: [ref], now };
  const stmts = [...expireStmts(db, { now, ownerEmail, slotKeys, promoCode: promo?.code ?? null })];
  const bookingIndex = stmts.length;
  stmts.push(
    db.prepare(`INSERT INTO bookings (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
      .bind(...cols.map((c) => booking[c])),
    db.prepare(`INSERT INTO booking_slots (slot_date, block, booking_id)
      SELECT substr(value, 1, 10), substr(value, 12), (SELECT id FROM bookings WHERE reference = ?) FROM json_each(?)`)
      .bind(ref, JSON.stringify(slotKeys)),
    db.prepare(`INSERT INTO activity_log (booking_id, entity_type, entity_id, action, actor_user_id, actor_label, details_json, ip, created_at)
      SELECT b.id, 'booking', CAST(b.id AS TEXT), 'BOOKING_CREATED', ?, ?, ?, ?, ? FROM bookings b WHERE b.reference = ?`)
      .bind(
        actor?.id ?? null,
        actor ? actor.username : 'guest',
        JSON.stringify({ source: booking.source, status: booking.status, finalPrice: booking.final_price, ...logDetails }),
        ip,
        now,
        ref,
      ),
    enqueueStmt(db, { kind: guestKind ?? (booking.category === 'events' ? KINDS.GUEST_INQUIRY : KINDS.GUEST_RECEIVED), recipient: 'guest', ...byRef }),
  );
  const owner = enqueueStmt(db, { kind: KINDS.OWNER_NEW_BOOKING, recipient: 'owner', ownerEmail, ...byRef });
  if (owner) stmts.push(owner);
  if (promo) stmts.push(...redeemPromoStmts(db, { cond: { sql: 'reference = ?', params: [ref] }, promoId: promo.id, now }));
  stmts.push(...extraStmts);
  stmts.bookingIndex = bookingIndex;
  return stmts;
}
