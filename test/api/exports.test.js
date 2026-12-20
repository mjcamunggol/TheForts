import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as bookingsCsv } from '../../functions/api/exports/bookings.csv.js';
import { onRequestGet as backup } from '../../functions/api/exports/backup.json.js';
import { createTestDb } from '../helpers/d1.js';
import { call, seedUser, sessionFor, cookieOf, staffCookie } from '../helpers/api.js';
import { bookingEnv, seedBooking, fixedClock } from '../helpers/booking.js';

// seedBooking books 2026-12-10; freeze "today" before it so the fixture never falls out of the booking window.
let restore;
beforeEach(() => { restore = fixedClock('2026-12-04T02:00:00.000Z'); });
afterEach(() => restore());

async function setup() {
  const db = createTestDb();
  const env = bookingEnv(db);
  return { db, env };
}
const csv = (env, cookies, cursor) => call(bookingsCsv, { path: `/api/exports/bookings.csv${cursor ? `?cursor=${cursor}` : ''}`, method: 'GET', env, cookies });
const bk = (env, cookies, qs = '') => call(backup, { path: `/api/exports/backup.json${qs}`, method: 'GET', env, cookies });
const adminCookie = async (db) => cookieOf(await sessionFor(db, await seedUser(db, { username: 'owner', password: 'a-long-password-1' })));
const lines = (t) => t.split('\r\n').filter(Boolean);

test('bookings.csv pages at 500', async () => {
  const { db, env } = await setup();
  const { id } = await seedBooking(db, env);
  const cols = (await db.prepare('PRAGMA table_info(bookings)').all()).results.map((c) => c.name).filter((n) => !['id', 'reference', 'gatepass_code', 'idempotency_key'].includes(n));
  await db.prepare(`INSERT INTO bookings (reference, ${cols.join(',')}) SELECT 'REF-' || ?, ${cols.join(',')} FROM bookings WHERE id = ?`).bind('x', id).run();
  for (let i = 0; i < 499; i++) {
    await db.prepare(`INSERT INTO bookings (reference, ${cols.join(',')}) SELECT 'REF-' || ?, ${cols.join(',')} FROM bookings WHERE id = ?`).bind(i, id).run();
  }
  const cookies = await staffCookie(db, ['exports.download']);
  const r1 = await csv(env, cookies);
  assert.equal(r1.headers.get('Content-Type'), 'text/csv; charset=utf-8');
  const l1 = lines(await r1.text());
  assert.equal(l1.length, 501);
  assert.match(l1[0], /^reference,guest_name,status/);
  const next = r1.headers.get('X-Next-Cursor');
  assert.ok(next);
  const r2 = await csv(env, cookies, next);
  assert.equal(lines(await r2.text()).length, 1);
  assert.equal(r2.headers.get('X-Next-Cursor'), null);
});

test('bookings.csv omits contact and money without permission', async () => {
  const { db, env } = await setup();
  await seedBooking(db, env);
  const head = lines(await (await csv(env, await staffCookie(db, ['exports.download']))).text())[0];
  assert.ok(head.includes('guest_name'));
  assert.ok(!head.includes('guest_phone') && !head.includes('final_price'));
  const full = await staffCookie(db, ['exports.download', 'bookings.view_contact', 'payments.view'], 'staff2');
  const [h, row] = lines(await (await csv(env, full)).text());
  assert.match(h, /guest_phone,guest_email,final_price,amount_paid,outstanding,payment_status,promo_code,discount_amount$/);
  assert.match(row, /09170000000,juan@example.com,\d+,0,\d+,UNPAID,,0$/);
});

test('bookings.csv neutralises a formula guest name', async () => {
  const { db, env } = await setup();
  await seedBooking(db, env, { body: { guestName: '=1+1' } });
  const row = lines(await (await csv(env, await staffCookie(db, ['exports.download']))).text())[1];
  assert.ok(row.split(',')[1] === "'=1+1");
});

test('bookings.csv needs exports.download', async () => {
  const { db, env } = await setup();
  assert.equal((await csv(env, await staffCookie(db, ['bookings.view']))).status, 403);
});

test('backup.json never returns secrets', async () => {
  const { db, env } = await setup();
  const cookies = await adminCookie(db);
  const { id } = await seedBooking(db, env);
  await db.prepare("INSERT INTO booking_receipts (booking_id, mime, data, size, uploaded_at) VALUES (?, 'image/png', x'0102', 2, '2026-01-01')").bind(id).run();
  for (const t of ['sessions', 'recovery_codes', 'auth_challenges', 'rate_limits']) {
    const res = await bk(env, cookies, `?table=${t}`);
    assert.equal(res.status, 422);
    assert.equal((await res.json()).error.details.field, 'table');
  }
  const users = (await (await bk(env, cookies, '?table=users')).json()).rows;
  assert.ok(users.length > 0);
  for (const u of users) for (const k of ['password_hash', 'password_salt', 'password_iterations']) assert.ok(!(k in u), k);
  const rec = (await (await bk(env, cookies, '?table=booking_receipts')).json()).rows;
  assert.equal(rec.length, 1);
  assert.deepEqual(Object.keys(rec[0]).sort(), ['booking_id', 'id', 'mime', 'purged_at', 'size', 'uploaded_at']);
});

test('backup.json is Admin only', async () => {
  const { db, env } = await setup();
  const cookies = await staffCookie(db, ['exports.download']);
  assert.equal((await bk(env, cookies, '?table=roles')).status, 403);
  assert.equal((await bk(env, cookies)).status, 403);
});

test('backup.json lists its tables', async () => {
  const { db, env } = await setup();
  const { tables } = await (await bk(env, await adminCookie(db))).json();
  assert.equal(tables[0], 'roles');
  assert.equal(tables.length, 21);
  assert.ok(tables.includes('past_month_packages') && !tables.includes('sessions'));
});

test('backup.json pages by rowid', async () => {
  const { db, env } = await setup();
  const cookies = await adminCookie(db);
  for (let i = 0; i < 501; i++) await db.prepare("INSERT INTO auth_events (event, created_at) VALUES ('LOGOUT', '2026-01-01')").run();
  const p1 = await (await bk(env, cookies, '?table=auth_events')).json();
  assert.equal(p1.rows.length, 500);
  assert.ok(p1.nextCursor);
  const p2 = await (await bk(env, cookies, `?table=auth_events&cursor=${p1.nextCursor}`)).json();
  assert.ok(p2.rows.length >= 1 && p2.rows.length < 500);
  assert.equal(p2.nextCursor, null);
  assert.equal(p1.rows.length + p2.rows.length, (await db.prepare('SELECT COUNT(*) AS n FROM auth_events').first('n')));
});

// Pinned export columns. A migration that adds a column to an allowed table fails here until you decide if it belongs in backups.
const EXPORT_COLUMNS = {
  roles: ["id","name","is_system","requires_2fa","created_at","updated_at"],
  role_permissions: ["role_id","permission_key"],
  users: ["id","username","display_name","email","role_id","is_active","must_change_password","created_at","updated_at"],
  auth_events: ["id","user_id","username_tried","ip","event","created_at"],
  packages: ["id","category","time_slot","name","check_in_time","check_out_time","min_pax","max_pax","weekday_rate","weekend_rate","excess_fee_per_head","default_room_tier","allow_room_upgrade","extended_hour_rate","max_extended_hours","gas_fee","allow_extra_mattress","is_active","sort_order","display_json"],
  site_config: ["config_key","config_json","updated_at","is_public"],
  inventory_items: ["item_key","item_name","unit_label","stock_count","low_stock_threshold","unit_price","updated_at"],
  promo_codes: ["id","code","description","discount_type","discount_value","min_spend","applicable_category","valid_from","valid_until","max_uses","current_uses","is_active","created_at","valid_days"],
  promos_tab: ["id","title","badge_label","description","promo_code","target_package_id","valid_until","is_active","sort_order"],
  bookings: ["id","reference","status","category","package_id","time_slot","room_tier_level","room_tier_name","check_in_date","check_out_date","check_in_time","check_out_time","nights","guest_name","guest_email","guest_phone","guest_count","customer_remarks","internal_notes","extras_json","base_amount","upgrade_amount","extras_amount","original_price","promo_code","promo_type","promo_value","discount_amount","final_price","price_overridden","required_deposit","amount_paid","onsite_addons_total","payment_status","source","expires_at","confirmed_at","cancelled_at","cancel_reason","gatepass_code","gatepass_issued_at","completed_at","completed_by_user_id","waiver_signed_at","waiver_signer_name","floater_deposit_status","turnover_checklist_json","idempotency_key","created_by_user_id","created_at","updated_at"],
  booking_slots: ["slot_date","block","booking_id"],
  booking_addons: ["id","booking_id","item_key","label","qty","unit_price","line_total","added_by_user_id","created_at","idempotency_key"],
  booking_receipts: ["id","booking_id","mime","size","uploaded_at","purged_at"],
  payments: ["id","booking_id","idempotency_key","kind","amount","method","reference","paid_on","notes","recorded_by_user_id","created_at","voided_at","voided_by_user_id","void_reason"],
  promo_redemptions: ["booking_id","promo_code_id","redeemed_at","released_at"],
  expenses: ["id","expense_date","category","description","amount","created_at","is_recurring","created_by_user_id"],
  past_months: ["month","revenue","expenses","created_by_user_id","updated_by_user_id","created_at","updated_at"],
  past_month_packages: ["month","package_id","bookings"],
  gatepass_admissions: ["id","booking_id","action","guests_admitted","staff_user_id","reason","created_at","reversed_at","reversed_by_user_id","reverse_reason"],
  activity_log: ["id","booking_id","entity_type","entity_id","action","actor_user_id","actor_label","details_json","ip","created_at"],
  email_outbox: ["id","dedupe_key","kind","booking_id","to_email","to_name","subject","status","attempts","next_attempt_at","last_error","sent_at","created_at","payment_id"],
};

test('backup.json exports exactly the pinned columns of every allowed table', async () => {
  const { db, env } = await setup();
  const cookies = await adminCookie(db);
  const { id } = await seedBooking(db, env);
  await db.prepare("INSERT INTO booking_receipts (booking_id, mime, data, size, uploaded_at) VALUES (?, 'image/png', x'0102', 2, '2026-01-01')").bind(id).run();
  const { tables } = await (await bk(env, cookies)).json();
  assert.deepEqual([...tables].sort(), Object.keys(EXPORT_COLUMNS).sort());
  for (const t of tables) {
    if (!['users', 'booking_receipts'].includes(t)) {
      const actual = (await db.prepare(`PRAGMA table_info(${t})`).all()).results.map((c) => c.name);
      assert.deepEqual(actual, EXPORT_COLUMNS[t], `${t} columns changed`);
    }
    const rows = (await (await bk(env, cookies, `?table=${t}`)).json()).rows;
    if (rows.length) assert.deepEqual(Object.keys(rows[0]), EXPORT_COLUMNS[t], `${t} export`);
  }
});
