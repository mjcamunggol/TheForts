import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as getPackages, onRequestPut as putPackages } from '../../functions/api/packages.js';
import { onRequestGet as bootstrap } from '../../functions/api/public/bootstrap.js';
import { onRequestGet as getBooking, onRequestPatch as patchBooking } from '../../functions/api/bookings/[ref].js';
import { onRequestGet as listBookings } from '../../functions/api/bookings/index.js';
import { createTestDb } from '../helpers/d1.js';
import { call, seedUser, sessionFor, cookieOf } from '../helpers/api.js';
import { bookingEnv, fixedClock, seedBooking } from '../helpers/booking.js';

const RETIRED = ['staycation-cozy-den', 'staycation-vista', 'staycation-hideout', 'staycation-river-loft', 'night-tour-short'];

let restore;
beforeEach(() => { restore = fixedClock('2026-12-04T02:00:00.000Z'); });
afterEach(() => restore());

async function setup() {
  const db = createTestDb();
  const env = bookingEnv(db);
  const admin = cookieOf(await sessionFor(db, await seedUser(db, { username: 'owner', password: 'correct-horse-battery' })));
  return { db, env, admin };
}

test('retired packages exist, inactive, with v1 rates', async () => {
  const db = createTestDb();
  const rows = (await db.prepare(`SELECT * FROM packages WHERE id IN (${RETIRED.map(() => '?').join(',')})`).bind(...RETIRED).all()).results;
  assert.equal(rows.length, 5);
  for (const r of rows) {
    assert.equal(r.is_active, 0, r.id);
    assert.equal(JSON.parse(r.display_json).retired, true, r.id);
  }
  const loft = rows.find((r) => r.id === 'staycation-river-loft');
  assert.deepEqual([loft.weekday_rate, loft.weekend_rate, loft.time_slot, loft.category], [5000, 6000, 'overnight', 'resort']);
  const shortNight = rows.find((r) => r.id === 'night-tour-short');
  assert.deepEqual([shortNight.time_slot, shortNight.check_in_time], ['night', '19:00']);
});

test('admin package list and public catalog hide retired packages', async () => {
  const { db, env, admin } = await setup();
  const staff = await (await call(getPackages, { path: '/api/packages', method: 'GET', env, cookies: admin })).json();
  assert.ok(staff.items.length > 0);
  assert.ok(staff.items.every((p) => !RETIRED.includes(p.id)));
  const pub = await (await call(bootstrap, { path: '/api/public/bootstrap', method: 'GET', env })).json();
  assert.ok(pub.siteConfig.packages.length > 0);
  assert.ok(pub.siteConfig.packages.every((p) => !RETIRED.includes(p.id)));
  const res = await call(putPackages, { path: '/api/packages', method: 'PUT', body: { packages: [{ id: 'staycation-vista', isActive: true }] }, env, cookies: admin });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error.code, 'UNKNOWN_PACKAGE');
  assert.equal(await db.prepare("SELECT is_active FROM packages WHERE id = 'staycation-vista'").first('is_active'), 0);
});

test('a migrated booking on a retired package loads and its guest details can be edited', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env, { status: 'CONFIRMED' });
  await db.prepare("UPDATE bookings SET package_id = 'staycation-hideout' WHERE id = ?").bind(b.id).run();
  const ref = b.reference;
  assert.equal((await call(getBooking, { path: `/api/bookings/${ref}`, method: 'GET', env, cookies: admin, params: { ref } })).status, 200);
  const list = await (await call(listBookings, { path: '/api/bookings', method: 'GET', env, cookies: admin })).json();
  assert.ok(list.items.some((x) => x.reference === ref));
  const res = await call(patchBooking, { path: `/api/bookings/${ref}`, method: 'PATCH', body: { guestName: 'New Name', guestPhone: '09171112222' }, env, cookies: admin, params: { ref } });
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  const row = await db.prepare('SELECT guest_name, guest_phone, package_id FROM bookings WHERE id = ?').bind(b.id).first();
  assert.deepEqual(row, { guest_name: 'New Name', guest_phone: '09171112222', package_id: 'staycation-hideout' });
});
