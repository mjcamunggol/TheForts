import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from '../helpers/d1.js';

const NOW = '2026-12-03T00:00:00.000Z';

async function count(db, table) {
  return (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n;
}

async function insertPackage(db) {
  await db
    .prepare(
      `INSERT OR IGNORE INTO packages (id, category, time_slot, name, check_in_time, check_out_time, min_pax, max_pax, weekday_rate, weekend_rate)
       VALUES ('day-tour','resort','day','Day Tour','08:00','17:00',1,10,100000,120000)`,
    )
    .run();
}

async function insertBooking(db, reference, overrides = {}) {
  await insertPackage(db);
  const row = {
    reference,
    status: 'PENDING',
    category: 'resort',
    package_id: 'day-tour',
    time_slot: 'day',
    check_in_date: '2026-12-20',
    check_out_date: '2026-12-20',
    check_in_time: '08:00',
    check_out_time: '17:00',
    guest_name: 'Guest',
    guest_email: 'g@example.com',
    guest_phone: '09170000000',
    guest_count: 2,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
  const cols = Object.keys(row);
  const res = await db
    .prepare(`INSERT INTO bookings (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`)
    .bind(...Object.values(row))
    .run();
  return res.meta.last_row_id;
}

test('only the Admin role is seeded', async () => {
  const db = createTestDb();
  const { results } = await db.prepare('SELECT name, is_system, requires_2fa FROM roles').all();
  assert.deepEqual(results, [{ name: 'Admin', is_system: 1, requires_2fa: 1 }]);
});

test('booking_slots rejects a second claim on the same date+block', async () => {
  const db = createTestDb();
  const a = await insertBooking(db, 'FORTS-000001');
  const b = await insertBooking(db, 'FORTS-000002');
  const claim = (id) =>
    db.prepare("INSERT INTO booking_slots (slot_date, block, booking_id) VALUES ('2026-12-20','PM',?)").bind(id);
  await assert.rejects(db.batch([claim(a), claim(b)]), /UNIQUE|constraint/i);
  assert.equal(await count(db, 'booking_slots'), 0);
  await assert.rejects(
    db.prepare("INSERT INTO booking_slots (slot_date, block, booking_id) VALUES ('2026-12-21','XX',?)").bind(a).run(),
    /CHECK|constraint/i,
  );
});

test('promo current_uses cannot exceed max_uses', async () => {
  const db = createTestDb();
  await db
    .prepare(
      `INSERT INTO promo_codes (code, discount_type, discount_value, max_uses, current_uses, created_at)
       VALUES ('ONCE','FIXED',100,1,1,?)`,
    )
    .bind(NOW)
    .run();
  await assert.rejects(
    db.prepare("UPDATE promo_codes SET current_uses = current_uses + 1 WHERE code = 'ONCE'").run(),
    /CHECK|constraint/i,
  );
  assert.equal((await db.prepare("SELECT current_uses AS n FROM promo_codes WHERE code='ONCE'").first()).n, 1);
});

test('only one active ACCEPTED admission per booking; reversed one frees the slot', async () => {
  const db = createTestDb();
  const id = await insertBooking(db, 'FORTS-000003');
  const admit = () =>
    db
      .prepare(
        "INSERT INTO gatepass_admissions (booking_id, action, guests_admitted, created_at) VALUES (?, 'ACCEPTED', 2, ?)",
      )
      .bind(id, NOW)
      .run();
  await admit();
  await assert.rejects(admit(), /UNIQUE|constraint/i);
  assert.equal(await count(db, 'gatepass_admissions'), 1);
  await db.prepare('UPDATE gatepass_admissions SET reversed_at = ? WHERE booking_id = ?').bind(NOW, id).run();
  await admit();
  assert.equal(await count(db, 'gatepass_admissions'), 2);
});

test('email_outbox dedupe_key is unique (INSERT OR IGNORE changes=0)', async () => {
  const db = createTestDb();
  const ins = (verb) =>
    db
      .prepare(
        `${verb} INTO email_outbox (dedupe_key, kind, to_email, subject, created_at)
         VALUES ('k1','CONFIRMED','a@example.com','s',?)`,
      )
      .bind(NOW)
      .run();
  const first = await ins('INSERT');
  assert.equal(first.meta.changes, 1);
  await assert.rejects(ins('INSERT'), /UNIQUE|constraint/i);
  const dup = await ins('INSERT OR IGNORE');
  assert.equal(dup.meta.changes, 0);
  assert.equal(await count(db, 'email_outbox'), 1);
});

test('email_outbox has no html column and subject is nullable', async () => {
  const db = createTestDb();
  const cols = (await db.prepare('PRAGMA table_info(email_outbox)').all()).results;
  assert.ok(!cols.some((c) => c.name === 'html'));
  assert.equal(cols.find((c) => c.name === 'subject').notnull, 0);
});

test('usernames are unique case-insensitively', async () => {
  const db = createTestDb();
  const roleId = (await db.prepare("SELECT id FROM roles WHERE name='Admin'").first()).id;
  const ins = (username) =>
    db
      .prepare(
        `INSERT INTO users (username, display_name, role_id, password_hash, password_salt, password_iterations, created_at, updated_at)
         VALUES (?, 'Owner', ?, 'h', 's', 10000, ?, ?)`,
      )
      .bind(username, roleId, NOW, NOW)
      .run();
  await ins('owner');
  await assert.rejects(ins('OWNER'), /UNIQUE|constraint/i);
  assert.equal(await count(db, 'users'), 1);
});

test('bookings.status rejects values outside PENDING/CONFIRMED/CANCELLED/EXPIRED', async () => {
  const db = createTestDb();
  await assert.rejects(insertBooking(db, 'FORTS-000004', { status: 'Booked' }), /CHECK|constraint/i);
  assert.equal(await count(db, 'bookings'), 0);
  await insertBooking(db, 'FORTS-000005', { status: 'CONFIRMED' });
  assert.equal(await count(db, 'bookings'), 1);
});

test('auth_events accepts RECOVERY_CODE_USED', async () => {
  const db = createTestDb();
  await db
    .prepare("INSERT INTO auth_events (username_tried, event, created_at) VALUES ('owner','RECOVERY_CODE_USED',?)")
    .bind(NOW)
    .run();
  assert.equal(await count(db, 'auth_events'), 1);
});

test('a booking without guest_email inserts (manual phone/walk-in)', async () => {
  const db = createTestDb();
  await insertPackage(db);
  await db
    .prepare(
      `INSERT INTO bookings (reference,status,category,package_id,time_slot,check_in_date,check_out_date,check_in_time,check_out_time,guest_name,guest_phone,guest_count,created_at,updated_at)
       VALUES ('FORTS-000010','CONFIRMED','resort','day-tour','day','2026-12-20','2026-12-20','08:00','17:00','Walk In','0917',2,?,?)`,
    )
    .bind(NOW, NOW)
    .run();
  assert.equal(await count(db, 'bookings'), 1);
});

test('column defaults are UTC ISO-8601 (T ... Z)', async () => {
  const db = createTestDb();
  await db.prepare("INSERT INTO promo_codes (code, discount_type, discount_value) VALUES ('X','FIXED',1)").run();
  await db.prepare("INSERT INTO site_config (config_key, config_json) VALUES ('k','1')").run();
  await db.prepare("INSERT INTO inventory_items (item_key, item_name) VALUES ('i','I')").run();
  await db.prepare("INSERT INTO expenses (expense_date, category, amount) VALUES ('2026-12-01','Other',1)").run();
  const iso = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
  for (const [t, c] of [['promo_codes', 'created_at'], ['site_config', 'updated_at'], ['inventory_items', 'updated_at'], ['expenses', 'created_at']]) {
    assert.match((await db.prepare(`SELECT ${c} AS v FROM ${t}`).first()).v, iso, t);
  }
});

test('auth_events accepts 2FA_SEND_FAIL and rejects unknown events', async () => {
  const db = createTestDb();
  await db.prepare("INSERT INTO auth_events (username_tried, event, created_at) VALUES ('owner','2FA_SEND_FAIL',?)").bind(NOW).run();
  assert.equal(await count(db, 'auth_events'), 1);
  await assert.rejects(
    db.prepare("INSERT INTO auth_events (username_tried, event, created_at) VALUES ('owner','NOPE',?)").bind(NOW).run(),
    /CHECK/
  );
});

test('auth_events has an index on (user_id, created_at)', () => {
  const db = createTestDb();
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_auth_events_user_id'").first();
  return row.then((r) => {
    assert.ok(r, 'index missing');
    assert.match(r.sql, /auth_events\(user_id, created_at\)/);
  });
});

test('foreign-key / lookup indexes exist (auth_challenges, sessions, users, booking_slots, expenses)', async () => {
  const db = createTestDb();
  const want = {
    idx_auth_challenges_user: /auth_challenges\(user_id\)/,
    idx_sessions_user: /sessions\(user_id\)/,
    idx_users_role: /users\(role_id\)/,
    idx_booking_slots_booking: /booking_slots\(booking_id\)/,
    idx_expenses_date: /expenses\(expense_date\)/,
  };
  for (const [name, re] of Object.entries(want)) {
    const r = await db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?").bind(name).first();
    assert.ok(r, `${name} missing`);
    assert.match(r.sql, re, name);
  }
});

test('0003 adds outbox payment_id and receipt method/reference', async () => {
  const db = createTestDb();
  const cols = async (t) => (await db.prepare(`PRAGMA table_info(${t})`).all()).results.map((c) => c.name);
  assert.ok((await cols('email_outbox')).includes('payment_id'));
  const rc = await cols('booking_receipts');
  assert.ok(rc.includes('method') && rc.includes('reference'));
  await db.prepare("INSERT INTO bookings (reference, status, category, package_id, time_slot, check_in_date, check_out_date, check_in_time, check_out_time, nights, guest_name, guest_phone, guest_count, required_deposit, final_price, created_at, updated_at) VALUES ('R','PENDING','resort','overnight-family','overnight','2026-12-10','2026-12-12','14:00','12:00',2,'A','1',1,0,0,?,?)").bind(NOW, NOW).run();
  await assert.rejects(
    db.prepare("INSERT INTO booking_receipts (booking_id, mime, size, uploaded_at, method) VALUES (1,'image/png',1,?,'CASH')").bind(NOW).run(),
    /CHECK/
  );
});

test('gatepass_code replaces gatepass_hash/gatepass_enc', async () => {
  const db = createTestDb();
  const cols = (await db.prepare("SELECT name FROM pragma_table_info('bookings')").all()).results.map((r) => r.name);
  assert.ok(cols.includes('gatepass_code'));
  assert.ok(!cols.includes('gatepass_hash') && !cols.includes('gatepass_enc'));
});

// Source: DEFAULT_INVENTORY in src/utils/localStoreFallback.js (not exported, and the module reads browser config), hard-coded here.
test('inventory_items seed equals v2 DEFAULT_INVENTORY', async () => {
  const db = createTestDb({ upTo: '0018_addon_categories.sql' }); // 0019 then removes the pool floater row
  const { results } = await db.prepare('SELECT item_key, item_name, unit_label, stock_count, low_stock_threshold, unit_price FROM inventory_items ORDER BY rowid').all();
  assert.deepEqual(results, [
    { item_key: 'lpg-tank', item_name: 'Filled LPG Cooking Tanks', unit_label: 'tanks', stock_count: 4, low_stock_threshold: 2, unit_price: 400 },
    { item_key: 'ice-box', item_name: 'Ice Box (6 Packs)', unit_label: 'boxes', stock_count: 10, low_stock_threshold: 3, unit_price: 210 },
    { item_key: 'ice-pack', item_name: 'Ice Pack (5kg)', unit_label: 'packs', stock_count: 25, low_stock_threshold: 8, unit_price: 35 },
    { item_key: 'charcoal', item_name: 'Charcoal (Uling)', unit_label: 'packs', stock_count: 30, low_stock_threshold: 10, unit_price: 20 },
    { item_key: 'pool-floater', item_name: 'Pool Floaters', unit_label: 'floaters', stock_count: 8, low_stock_threshold: 2, unit_price: 75 },
  ]);
});

test('pos_catalog seed is not public (dropped by 0014)', async () => {
  const db = createTestDb({ upTo: '0013_promo_holds.sql' });
  const row = await db.prepare("SELECT is_public FROM site_config WHERE config_key = 'pos_catalog'").first();
  assert.equal(row.is_public, 0);
});

test('migration 0004 on existing data: gatepass_code = reference, NULL stays NULL', async () => {
  const db = createTestDb({ upTo: '0003_booking_management.sql' });
  const a = await insertBooking(db, 'FORTS-111111', { gatepass_hash: 'deadbeef', gatepass_enc: 'x' });
  const b = await insertBooking(db, 'FORTS-222222');
  const { readFileSync } = await import('node:fs');
  await db.exec(readFileSync(new URL('../../db/migrations/0004_gatepass_operations.sql', import.meta.url), 'utf8'));
  const get = (id) => db.prepare('SELECT gatepass_code FROM bookings WHERE id = ?').bind(id).first('gatepass_code');
  assert.equal(await get(a), 'FORTS-111111');
  assert.equal(await get(b), null);
});

test('promo_codes has a valid_days column', async () => {
  const db = createTestDb();
  const cols = (await db.prepare('PRAGMA table_info(promo_codes)').all()).results.map((c) => c.name);
  assert.ok(cols.includes('valid_days'));
});

test('migration 0019: no pool floater stock row is left', async () => {
  const db = createTestDb();
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM inventory_items WHERE item_key = 'pool-floater'").first('n'), 0);
});
