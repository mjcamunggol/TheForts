-- The Forts v2 backend: D1 schema 0001 (spec section 7). Money is integer centavos.
-- Timestamps are ISO-8601 UTC text; paid_on / *_date columns are local (Manila) dates.

-- 7.1 Accounts and access
CREATE TABLE roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  is_system INTEGER NOT NULL DEFAULT 0,
  requires_2fa INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE role_permissions (
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_key TEXT NOT NULL,
  PRIMARY KEY (role_id, permission_key)
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  email TEXT,
  role_id INTEGER NOT NULL REFERENCES roles(id),
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_iterations INTEGER NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY, -- SHA-256(token), hex
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at TEXT,
  twofa_verified INTEGER NOT NULL DEFAULT 0,
  ip TEXT,
  user_agent TEXT
);

CREATE TABLE auth_challenges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE, -- SHA-256(__Host-forts_2fa cookie token), hex
  code_hash TEXT NOT NULL,         -- SHA-256(6-digit code), hex
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at TEXT
);

CREATE TABLE recovery_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  code_hash TEXT NOT NULL UNIQUE,
  used_at TEXT
);

CREATE TABLE auth_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  username_tried TEXT,
  ip TEXT,
  event TEXT NOT NULL CHECK (event IN ('LOGIN_OK','LOGIN_FAIL','LOCKED','2FA_SENT','2FA_OK','2FA_FAIL','LOGOUT','REVOKED','RECOVERY_CODE_USED','2FA_SEND_FAIL')),
  created_at TEXT NOT NULL
);

CREATE TABLE rate_limits (
  bucket TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, window_start)
);

-- 7.2 Catalog and settings
CREATE TABLE packages (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('resort','events')),
  time_slot TEXT NOT NULL CHECK (time_slot IN ('day','night','overnight','event')),
  name TEXT NOT NULL,
  check_in_time TEXT NOT NULL,
  check_out_time TEXT NOT NULL,
  min_pax INTEGER NOT NULL DEFAULT 1,
  max_pax INTEGER NOT NULL,
  weekday_rate INTEGER NOT NULL DEFAULT 0,
  weekend_rate INTEGER NOT NULL DEFAULT 0,
  excess_fee_per_head INTEGER NOT NULL DEFAULT 0,
  default_room_tier INTEGER,
  allow_room_upgrade INTEGER NOT NULL DEFAULT 0,
  extended_hour_rate INTEGER NOT NULL DEFAULT 0,
  max_extended_hours INTEGER NOT NULL DEFAULT 0,
  gas_fee INTEGER NOT NULL DEFAULT 0,
  allow_extra_mattress INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  display_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE site_config (
  config_key TEXT PRIMARY KEY,
  config_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  is_public INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE inventory_items (
  item_key TEXT PRIMARY KEY,
  item_name TEXT NOT NULL,
  unit_label TEXT NOT NULL DEFAULT 'pcs',
  stock_count INTEGER NOT NULL DEFAULT 0,
  low_stock_threshold INTEGER NOT NULL DEFAULT 5,
  unit_price INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- 7.4 Promos (before bookings: promo_redemptions references both)
CREATE TABLE promo_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  description TEXT,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('FIXED','PERCENT')),
  discount_value INTEGER NOT NULL,
  min_spend INTEGER NOT NULL DEFAULT 0,
  applicable_category TEXT NOT NULL DEFAULT 'all',
  valid_from TEXT,
  valid_until TEXT,
  max_uses INTEGER,
  current_uses INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (max_uses IS NULL OR current_uses <= max_uses)
);

CREATE TABLE promos_tab (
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

-- 7.3 Bookings and availability
CREATE TABLE bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('PENDING','CONFIRMED','CANCELLED','EXPIRED')),
  category TEXT NOT NULL CHECK (category IN ('resort','events')),
  package_id TEXT NOT NULL REFERENCES packages(id),
  time_slot TEXT NOT NULL CHECK (time_slot IN ('day','night','overnight','event')),
  room_tier_level INTEGER,
  room_tier_name TEXT,
  check_in_date TEXT NOT NULL,
  check_out_date TEXT NOT NULL,
  check_in_time TEXT NOT NULL,
  check_out_time TEXT NOT NULL,
  nights INTEGER NOT NULL DEFAULT 1,
  guest_name TEXT NOT NULL,
  guest_email TEXT,
  guest_phone TEXT NOT NULL,
  guest_count INTEGER NOT NULL,
  customer_remarks TEXT,
  internal_notes TEXT,
  extras_json TEXT NOT NULL DEFAULT '{}',
  base_amount INTEGER NOT NULL DEFAULT 0,
  upgrade_amount INTEGER NOT NULL DEFAULT 0,
  extras_amount INTEGER NOT NULL DEFAULT 0,
  original_price INTEGER NOT NULL DEFAULT 0,
  promo_code TEXT,
  promo_type TEXT CHECK (promo_type IS NULL OR promo_type IN ('FIXED','PERCENT')),
  promo_value INTEGER,
  discount_amount INTEGER NOT NULL DEFAULT 0,
  final_price INTEGER NOT NULL DEFAULT 0,
  price_overridden INTEGER NOT NULL DEFAULT 0,
  required_deposit INTEGER NOT NULL DEFAULT 0,
  amount_paid INTEGER NOT NULL DEFAULT 0,
  onsite_addons_total INTEGER NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'UNPAID' CHECK (payment_status IN ('UNPAID','PARTIALLY_PAID','PAID')),
  source TEXT NOT NULL DEFAULT 'WEBSITE' CHECK (source IN ('WEBSITE','FACEBOOK','PHONE','WALK_IN','ADMIN','OTHER')),
  expires_at TEXT,
  confirmed_at TEXT,
  cancelled_at TEXT,
  cancel_reason TEXT,
  gatepass_hash TEXT UNIQUE,
  gatepass_enc TEXT,
  gatepass_issued_at TEXT,
  completed_at TEXT,
  completed_by_user_id INTEGER REFERENCES users(id),
  waiver_signed_at TEXT,
  waiver_signer_name TEXT,
  floater_deposit_status TEXT NOT NULL DEFAULT 'none',
  turnover_checklist_json TEXT NOT NULL DEFAULT '{}',
  idempotency_key TEXT UNIQUE,
  created_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE booking_slots (
  slot_date TEXT NOT NULL,
  block TEXT NOT NULL CHECK (block IN ('AM','PM','NT')),
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  PRIMARY KEY (slot_date, block)
);

CREATE TABLE booking_addons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  item_key TEXT NOT NULL,
  label TEXT NOT NULL,
  qty INTEGER NOT NULL,
  unit_price INTEGER NOT NULL,
  line_total INTEGER NOT NULL,
  added_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE booking_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  mime TEXT NOT NULL,
  data BLOB, -- NULL once purged
  size INTEGER NOT NULL,
  uploaded_at TEXT NOT NULL,
  purged_at TEXT
);

-- 7.4 Money
CREATE TABLE payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  idempotency_key TEXT UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('PAYMENT','REFUND')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL CHECK (method IN ('GCASH','BDO','CASH','OTHER','MIGRATED')),
  reference TEXT,
  paid_on TEXT NOT NULL,
  notes TEXT,
  recorded_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  voided_at TEXT,
  voided_by_user_id INTEGER REFERENCES users(id),
  void_reason TEXT
);

CREATE TABLE promo_redemptions (
  booking_id INTEGER PRIMARY KEY REFERENCES bookings(id),
  promo_code_id INTEGER NOT NULL REFERENCES promo_codes(id),
  redeemed_at TEXT NOT NULL,
  released_at TEXT
);

CREATE TABLE expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_date TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT,
  amount INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  is_recurring INTEGER NOT NULL DEFAULT 0,
  created_by_user_id INTEGER REFERENCES users(id)
);

-- 7.5 Gatepass
CREATE TABLE gatepass_admissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  action TEXT NOT NULL CHECK (action IN ('ACCEPTED','REJECTED')),
  guests_admitted INTEGER,
  staff_user_id INTEGER REFERENCES users(id),
  reason TEXT,
  created_at TEXT NOT NULL,
  reversed_at TEXT,
  reversed_by_user_id INTEGER REFERENCES users(id),
  reverse_reason TEXT
);

-- 7.6 Logs and email
CREATE TABLE activity_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER REFERENCES bookings(id),
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  action TEXT NOT NULL,
  actor_user_id INTEGER REFERENCES users(id),
  actor_label TEXT,
  details_json TEXT,
  ip TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE email_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dedupe_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  booking_id INTEGER REFERENCES bookings(id),
  to_email TEXT NOT NULL,
  to_name TEXT,
  subject TEXT NOT NULL,
  html TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENT','FAILED','DEAD')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_error TEXT,
  sent_at TEXT,
  created_at TEXT NOT NULL
);

-- Indexes (7.6) and the active-admission guard (7.5)
CREATE UNIQUE INDEX ux_admission_active ON gatepass_admissions(booking_id) WHERE action = 'ACCEPTED' AND reversed_at IS NULL;
CREATE INDEX idx_bookings_status_checkin ON bookings(status, check_in_date);
CREATE INDEX idx_bookings_checkin ON bookings(check_in_date);
CREATE INDEX idx_bookings_phone ON bookings(guest_phone);
CREATE INDEX idx_bookings_email ON bookings(guest_email);
CREATE INDEX idx_bookings_pending_expiry ON bookings(expires_at) WHERE status = 'PENDING';
CREATE INDEX idx_payments_booking ON payments(booking_id);
CREATE INDEX idx_payments_paid_on ON payments(paid_on);
CREATE INDEX idx_activity_booking ON activity_log(booking_id, created_at);
CREATE INDEX idx_auth_events_user ON auth_events(username_tried, created_at);
CREATE INDEX idx_auth_events_user_id ON auth_events(user_id, created_at);
CREATE INDEX idx_auth_events_ip ON auth_events(ip, created_at);
CREATE INDEX idx_outbox_status ON email_outbox(status, next_attempt_at);
CREATE INDEX idx_auth_challenges_user ON auth_challenges(user_id);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_users_role ON users(role_id);
CREATE INDEX idx_booking_slots_booking ON booking_slots(booking_id);
CREATE INDEX idx_expenses_date ON expenses(expense_date);

-- Seed: the only pre-created role.
INSERT INTO roles (name, is_system, requires_2fa, created_at, updated_at) VALUES ('Admin', 1, 1, strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
