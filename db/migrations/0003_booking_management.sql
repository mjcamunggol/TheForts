-- Plan 3: payment-linked outbox rows (P3-D2) and receipt method/reference (P3-D3).
ALTER TABLE email_outbox ADD COLUMN payment_id INTEGER REFERENCES payments(id);
ALTER TABLE booking_receipts ADD COLUMN method TEXT CHECK (method IS NULL OR method IN ('GCASH','BDO','OTHER'));
ALTER TABLE booking_receipts ADD COLUMN reference TEXT;
