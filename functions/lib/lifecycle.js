// Booking lifecycle statements shared by confirm/cancel.

// Atomic promo redemption: both statements are guarded by `cond` (a WHERE over bookings), so they
// only apply if the booking is still in the state the caller checked. The promo_codes CHECK
// (current_uses <= max_uses) aborts the whole batch if another booking took the last use.
export function redeemPromoStmts(db, { cond, promoId, now }) {
  return [
    db.prepare(`UPDATE promo_codes SET current_uses = current_uses + 1 WHERE id = ? AND EXISTS (SELECT 1 FROM bookings WHERE ${cond.sql})`)
      .bind(promoId, ...cond.params),
    db.prepare(`INSERT INTO promo_redemptions (booking_id, promo_code_id, redeemed_at) SELECT id, ?, ? FROM bookings WHERE ${cond.sql}
      ON CONFLICT(booking_id) DO NOTHING`).bind(promoId, now, ...cond.params),
  ];
}
