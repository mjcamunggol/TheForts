import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as list } from '../../functions/api/past-months/index.js';
import { onRequestPut as put, onRequestDelete as del } from '../../functions/api/past-months/[month].js';
import { isHandMonth } from '../../functions/lib/pastMonths.js';
import { createTestDb } from '../helpers/d1.js';
import { call, staffCookie } from '../helpers/api.js';
import { bookingEnv, fixedClock, seedBooking } from '../helpers/booking.js';

let restore = () => {};
afterEach(() => restore());

async function setup(perms = ['analytics.past_months']) {
  restore = fixedClock('2026-12-06T02:00:00.000Z');
  const db = createTestDb();
  return { db, cookies: await staffCookie(db, perms), env: bookingEnv(db) };
}
const PK = ['overnight-family', 'day-tour'];
const body = (extra = {}) => ({ revenue: 182000, expenses: 41000, packages: [{ packageId: PK[0], bookings: 6 }, { packageId: PK[1], bookings: 3 }], ...extra });
const PUT = ({ env, cookies }, month, b) => call(put, { path: `/api/past-months/${month}`, method: 'PUT', body: b, env, cookies, params: { month } });
const GET = ({ env, cookies }) => call(list, { path: '/api/past-months', method: 'GET', env, cookies });
const DEL = ({ env, cookies }, month) => call(del, { path: `/api/past-months/${month}`, method: 'DELETE', env, cookies, params: { month } });
const rows = (db, sql) => db.prepare(sql).all().then((r) => r.results);

test('PUT creates a month and GET lists it', async () => {
  const s = await setup();
  const ids = (await rows(s.db, 'SELECT id FROM packages ORDER BY id')).map((r) => r.id);
  await s.db.prepare('UPDATE packages SET is_active = 0 WHERE id = ?').bind(ids[2]).run();
  assert.equal((await PUT(s, '2025-07', body())).status, 200);
  const res = await (await GET(s)).json();
  assert.equal(res.items[0].month, '2025-07');
  assert.equal(res.items[0].bookings, 9);
  assert.equal(res.items[0].packages.length, 2);
  assert.ok(res.items[0].packages.every((p) => p.name));
  assert.equal(res.packages.find((p) => p.id === ids[2]).isActive, false);
  assert.equal(await isHandMonth(s.db, '2025-07'), true);
  assert.equal(await isHandMonth(s.db, '2025-06'), false);
});

test('PUT again replaces the month and keeps the creator', async () => {
  const s = await setup();
  await PUT(s, '2025-07', body());
  await s.db.prepare('UPDATE past_months SET created_by_user_id = NULL').run();
  const r = await PUT(s, '2025-07', body({ packages: [{ packageId: PK[0], bookings: 2 }] }));
  assert.equal(r.status, 200);
  assert.equal((await rows(s.db, 'SELECT * FROM past_month_packages')).length, 1);
  assert.equal((await rows(s.db, 'SELECT created_by_user_id FROM past_months'))[0].created_by_user_id, null);
});

test('PUT refuses current, future, malformed and impossible months', async () => {
  const s = await setup();
  const cur = await PUT(s, '2026-12', body());
  assert.equal(cur.status, 422);
  const j = await cur.json();
  assert.equal(j.error.code, 'VALIDATION');
  assert.equal(j.error.details.field, 'month');
  for (const m of ['2027-01', '2025-13', 'July']) assert.equal((await PUT(s, m, body())).status, 422, m);
});

test('PUT refuses MONTH_HAS_BOOKINGS only for CONFIRMED bookings', async () => {
  const s = await setup();
  const { id } = await seedBooking(s.db, s.env);
  await s.db.prepare("UPDATE bookings SET check_in_date = '2025-08-10'").run();
  assert.equal((await PUT(s, '2025-08', body())).status, 200);
  await s.db.prepare("UPDATE bookings SET status = 'CANCELLED' WHERE id = ?").bind(id).run();
  assert.equal((await PUT(s, '2025-08', body())).status, 200);
  await s.db.prepare("UPDATE bookings SET status = 'CONFIRMED' WHERE id = ?").bind(id).run();
  const r = await PUT(s, '2025-08', body());
  assert.equal(r.status, 409);
  const j = await r.json();
  assert.equal(j.error.code, 'MONTH_HAS_BOOKINGS');
  assert.equal(j.error.message, 'This month already has bookings in the system');
});

test('PUT validates numbers and packages', async () => {
  const s = await setup();
  const ids = (await rows(s.db, 'SELECT id FROM packages ORDER BY id')).map((r) => r.id);
  for (const b of [body({ revenue: -1 }), body({ revenue: 1.5 }), body({ packages: [{ packageId: ids[0], bookings: 0 }] }),
    body({ packages: [{ packageId: ids[0], bookings: 1 }, { packageId: ids[0], bookings: 2 }] })]) {
    assert.equal((await PUT(s, '2025-07', b)).status, 422);
  }
  const unk = await PUT(s, '2025-07', body({ packages: [{ packageId: 'nope', bookings: 1 }] }));
  assert.equal(unk.status, 422);
  assert.equal((await unk.json()).error.details.field, 'packages');
  await s.db.prepare('UPDATE packages SET is_active = 0 WHERE id = ?').bind(ids[0]).run();
  assert.equal((await PUT(s, '2025-07', body({ packages: [{ packageId: ids[0], bookings: 1 }] }))).status, 200);
});

test('DELETE removes the month and logs it; missing month is 404', async () => {
  const s = await setup();
  await PUT(s, '2025-07', body());
  assert.equal((await DEL(s, '2025-07')).status, 200);
  assert.equal((await rows(s.db, 'SELECT * FROM past_months')).length, 0);
  assert.equal((await rows(s.db, 'SELECT * FROM past_month_packages')).length, 0);
  assert.equal((await rows(s.db, "SELECT * FROM activity_log WHERE action = 'PAST_MONTH_DELETED'")).length, 1);
  assert.equal((await DEL(s, '2025-07')).status, 404);
});

test('PUT logs before and after', async () => {
  const s = await setup();
  await PUT(s, '2025-07', body());
  await PUT(s, '2025-07', body({ revenue: 5 }));
  const logs = (await rows(s.db, "SELECT details_json FROM activity_log WHERE action = 'PAST_MONTH_SAVED' ORDER BY id")).map((r) => JSON.parse(r.details_json));
  assert.equal(logs.length, 2);
  assert.equal(logs[0].before, null);
  assert.equal(logs[0].after.revenue, 182000);
  assert.equal(logs[1].before.revenue, 182000);
  assert.equal(logs[1].after.revenue, 5);
});

test('needs analytics.past_months', async () => {
  const s = await setup(['analytics.finance']);
  assert.equal((await GET(s)).status, 403);
  assert.equal((await PUT(s, '2025-07', body())).status, 403);
  assert.equal((await DEL(s, '2025-07')).status, 403);
});
