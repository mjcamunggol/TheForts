CREATE TABLE past_months (
  month TEXT PRIMARY KEY,                -- 'YYYY-MM'
  revenue INTEGER NOT NULL CHECK (revenue >= 0),
  expenses INTEGER NOT NULL CHECK (expenses >= 0),
  created_by_user_id INTEGER REFERENCES users(id),
  updated_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE past_month_packages (
  month TEXT NOT NULL REFERENCES past_months(month) ON DELETE CASCADE,
  package_id TEXT NOT NULL REFERENCES packages(id),
  bookings INTEGER NOT NULL CHECK (bookings > 0),
  PRIMARY KEY (month, package_id)
);
