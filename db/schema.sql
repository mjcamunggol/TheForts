-- ============================================================================
-- THE FORTS RIVERSIDE PRIVATE RESORT — CLOUDFLARE D1 SQLITE SCHEMA
-- Run: npx wrangler d1 execute theforts-db --remote --file=./db/schema.sql
-- ============================================================================

-- 1. Central Bookings Table
CREATE TABLE IF NOT EXISTS bookings (
  booking_id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  status TEXT NOT NULL CHECK (status IN ('Reserved', 'Booked', 'Inquiry', 'Done', 'Canceled')),
  category TEXT NOT NULL CHECK (category IN ('resort', 'events')),
  package_id TEXT NOT NULL,
  package_name TEXT NOT NULL,
  time_slot TEXT NOT NULL CHECK (time_slot IN ('day', 'night', 'overnight', 'event')),
  room_tier_id TEXT,
  room_tier_name TEXT,
  room_upgrade_tiers INTEGER NOT NULL DEFAULT 0,
  room_upgrade_fee INTEGER NOT NULL DEFAULT 0,
  check_in_date TEXT NOT NULL,
  check_out_date TEXT NOT NULL,
  check_in_time TEXT NOT NULL,
  check_out_time TEXT NOT NULL,
  occupied_dates TEXT NOT NULL,
  guest_name TEXT NOT NULL,
  guest_email TEXT NOT NULL,
  guest_phone TEXT NOT NULL,
  guest_count INTEGER NOT NULL,
  subtotal_rate INTEGER NOT NULL DEFAULT 0,
  promo_code TEXT,
  discount_amount INTEGER NOT NULL DEFAULT 0,
  total_rate INTEGER NOT NULL DEFAULT 0,
  down_payment_50 INTEGER NOT NULL DEFAULT 0,
  on_site_addons_total INTEGER NOT NULL DEFAULT 0,
  on_site_addons_json TEXT NOT NULL DEFAULT '[]',
  payment_method TEXT DEFAULT 'GCash',
  payment_ref TEXT,
  receipt_url TEXT,
  floater_deposit_status TEXT NOT NULL DEFAULT 'none',
  waiver_signed_at TEXT,
  waiver_signer_name TEXT,
  checked_in_at TEXT,
  actual_guest_count INTEGER,
  turnover_checklist_json TEXT NOT NULL DEFAULT '{}',
  notes TEXT,
  reminder_email_sent INTEGER NOT NULL DEFAULT 0,
  review_email_sent INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);
CREATE INDEX IF NOT EXISTS idx_bookings_checkin ON bookings(check_in_date);
CREATE INDEX IF NOT EXISTS idx_bookings_checkout ON bookings(check_out_date);

-- 2. Promo Codes (With Individual ON/OFF Toggle)
CREATE TABLE IF NOT EXISTS promo_codes (
  code TEXT PRIMARY KEY,
  description TEXT,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('FIXED', 'PERCENT')),
  discount_value INTEGER NOT NULL,
  min_spend INTEGER NOT NULL DEFAULT 0,
  applicable_category TEXT NOT NULL DEFAULT 'all',
  valid_from TEXT,
  valid_until TEXT,
  max_uses INTEGER,
  current_uses INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 3. Public Promos Tab Cards (#promos Section)
CREATE TABLE IF NOT EXISTS promos_tab (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  badge_label TEXT NOT NULL DEFAULT 'Special Promo',
  description TEXT NOT NULL,
  promo_code TEXT,
  target_package_id TEXT,
  valid_until TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- 4. Site Builder CMS Configuration Store
CREATE TABLE IF NOT EXISTS site_config (
  config_key TEXT PRIMARY KEY,
  config_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO site_config (config_key, config_json) VALUES
  ('promo_system_enabled', 'true'),
  ('paymongo_enabled', 'false');

-- 5. Resort Consumables & Add-On Inventory (Caretaker Operations)
CREATE TABLE IF NOT EXISTS inventory_items (
  item_key TEXT PRIMARY KEY,
  item_name TEXT NOT NULL,
  unit_label TEXT NOT NULL DEFAULT 'pcs',
  stock_count INTEGER NOT NULL DEFAULT 0,
  low_stock_threshold INTEGER NOT NULL DEFAULT 5,
  unit_price INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO inventory_items (item_key, item_name, unit_label, stock_count, low_stock_threshold, unit_price) VALUES
  ('lpg-tank', 'Filled LPG Cooking Tanks', 'tanks', 4, 2, 400),
  ('ice-box', 'Ice Box (6 Packs)', 'boxes', 10, 3, 210),
  ('ice-pack', 'Ice Pack (5kg)', 'packs', 25, 8, 35),
  ('charcoal', 'Charcoal (Uling)', 'packs', 30, 10, 20),
  ('pool-floater', 'Pool Floaters', 'floaters', 8, 2, 75);

-- 6. Monthly / Yearly Operational Expenses (For Net Profit Reporting)
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_date TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT,
  amount INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
