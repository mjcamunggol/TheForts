-- Promo uses are now held from booking creation (spec 2026-12-06 Part A). Live pending bookings made before this
-- take their hold here, oldest first, up to each promo's remaining limit; one that doesn't fit still fails at confirm.
WITH cand AS (
  SELECT b.id AS booking_id, pc.id AS promo_id, pc.max_uses, pc.current_uses,
    ROW_NUMBER() OVER (PARTITION BY pc.id ORDER BY b.created_at, b.id) AS n
  FROM bookings b JOIN promo_codes pc ON pc.code = b.promo_code
  WHERE b.status = 'PENDING' AND b.price_overridden = 0
    -- an overdue unpaid hold (functions/lib/expiry.js overdueSql) is about to expire: it takes no use
    AND NOT (b.expires_at IS NOT NULL AND b.expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now') AND (b.amount_paid <= 0 OR b.amount_paid < b.required_deposit))
    AND NOT EXISTS (SELECT 1 FROM promo_redemptions r WHERE r.booking_id = b.id AND r.released_at IS NULL)
)
INSERT INTO promo_redemptions (booking_id, promo_code_id, redeemed_at)
  SELECT booking_id, promo_id, 'migration-0013' FROM cand WHERE max_uses IS NULL OR n <= max_uses - current_uses
  ON CONFLICT(booking_id) DO UPDATE SET promo_code_id = excluded.promo_code_id, redeemed_at = excluded.redeemed_at, released_at = NULL;

UPDATE promo_codes SET current_uses = current_uses
  + (SELECT COUNT(*) FROM promo_redemptions r WHERE r.promo_code_id = promo_codes.id AND r.redeemed_at = 'migration-0013');

UPDATE promo_redemptions SET redeemed_at = (SELECT created_at FROM bookings WHERE id = promo_redemptions.booking_id)
  WHERE redeemed_at = 'migration-0013';
