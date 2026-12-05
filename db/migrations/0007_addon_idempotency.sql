-- POS add-ons: a retried request (lost response, re-tap) replays the first sale instead of charging twice.
ALTER TABLE booking_addons ADD COLUMN idempotency_key TEXT;
CREATE UNIQUE INDEX idx_booking_addons_idempotency ON booking_addons(idempotency_key);
