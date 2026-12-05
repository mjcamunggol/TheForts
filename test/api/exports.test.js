import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as bookingsCsv } from '../../functions/api/exports/bookings.csv.js';
import { onRequestGet as backup } from '../../functions/api/exports/backup.json.js';
import { createTestDb } from '../helpers/d1.js';
import { call, seedUser, sessionFor, cookieOf, staffCookie } from '../helpers/api.js';
import { bookingEnv, seedBooking } from '../helpers/booking.js';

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
  assert.ok(users.length > 0 && users.every((u) => !('password_hash' in u)));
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
