// Booking lifecycle statements shared by create/confirm/cancel/edit.

// Atomic promo hold. Both statements are guarded by `cond` (a WHERE over bookings) and by "no live hold yet",
// so they only apply once per booking while it is in the state the caller checked. The promo_codes CHECK
// (current_uses <= max_uses) aborts the whole batch if another booking took the last use.
export function redeemPromoStmts(db, { cond, promoId, now }) {
  const where = `${cond.sql} AND NOT EXISTS (SELECT 1 FROM promo_redemptions r WHERE r.booking_id = bookings.id AND r.released_at IS NULL)`;
  return [
    db.prepare(`UPDATE promo_codes SET current_uses = current_uses + 1 WHERE id = ? AND EXISTS (SELECT 1 FROM bookings WHERE ${where})`)
      .bind(promoId, ...cond.params),
    // A released row (cancelled override, earlier release) is taken again rather than left released.
    db.prepare(`INSERT INTO promo_redemptions (booking_id, promo_code_id, redeemed_at) SELECT id, ?, ? FROM bookings WHERE ${where}
      ON CONFLICT(booking_id) DO UPDATE SET promo_code_id = excluded.promo_code_id, redeemed_at = excluded.redeemed_at, released_at = NULL`)
      .bind(promoId, now, ...cond.params),
  ];
}

// Give a hold back (cancel, price override). Both statements are guarded by `cond` and key off the still-unreleased
// redemption row, so a booking that never redeemed (or was already released) changes nothing.
export function releasePromoStmts(db, { bookingId, cond, now }) {
  return [
    db.prepare(`UPDATE promo_codes SET current_uses = current_uses - 1
      WHERE id = (SELECT promo_code_id FROM promo_redemptions WHERE booking_id = ? AND released_at IS NULL)
      AND EXISTS (SELECT 1 FROM bookings WHERE ${cond.sql})`).bind(bookingId, ...cond.params),
    db.prepare(`UPDATE promo_redemptions SET released_at = ? WHERE booking_id = ? AND released_at IS NULL
      AND EXISTS (SELECT 1 FROM bookings WHERE ${cond.sql})`).bind(now, bookingId, ...cond.params),
  ];
}
