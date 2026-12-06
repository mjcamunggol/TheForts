import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as bootstrap } from '../../functions/api/public/bootstrap.js';
import { onRequestGet as availability } from '../../functions/api/public/availability.js';
import { PACKAGE_DISPLAY_KEYS, serializePackage } from '../../functions/lib/catalog.js';
import { clock } from '../../functions/lib/clock.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { makeEnv, call } from '../helpers/api.js';

const realNow = clock.now;
afterEach(() => { clock.now = realNow; });
const setNow = (iso) => { clock.now = () => new Date(iso); };
const NOW_ISO = '2026-12-04T04:00:00.000Z'; // 2026-12-04 12:00 Manila

let seq = 0;
async function seedBooking(db, { status, expiresAt = null, slots, name = 'Juan Dela Cruz' }) {
  const ref = `FORTS-${100000 + ++seq}`;
  const r = await db.prepare(
    `INSERT INTO bookings (reference, status, category, package_id, time_slot, check_in_date, check_out_date,
       check_in_time, check_out_time, guest_name, guest_phone, guest_count, expires_at, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(ref, status, 'resort', 'day-tour', 'day', '2026-12-10', '2026-12-10', '08:00', '17:00', name, '09170000000', 4, expiresAt, NOW_ISO, NOW_ISO).run();
  const id = r.meta.last_row_id;
  for (const [date, block] of slots) {
    await db.prepare('INSERT INTO booking_slots (slot_date, block, booking_id) VALUES (?,?,?)').bind(date, block, id).run();
  }
}

const get = (handler, db, path, extra) => call(handler, { path, method: 'GET', env: makeEnv(db), ...extra });

test('bootstrap returns catalog shape and only public config', async () => {
  setNow(NOW_ISO);
  const db = createTestDb();
  await db.prepare("INSERT INTO site_config (config_key, config_json, is_public) VALUES ('secret_key', '\"x\"', 0)").run();
  const res = await get(bootstrap, db, '/api/public/bootstrap');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.siteConfig.packages.length, 9);
  for (const p of body.siteConfig.packages) {
    for (const k of PACKAGE_DISPLAY_KEYS) assert.ok(k in p, `${p.id} missing ${k}`);
  }
  const row = await db.prepare("SELECT * FROM packages WHERE id = 'day-tour'").first();
  assert.deepEqual(body.siteConfig.packages.find((p) => p.id === 'day-tour'), serializePackage(row));
  assert.equal(body.siteConfig.room_upgrade_rate, 1000);
  assert.equal(body.promosTab.length, 2);
  assert.deepEqual(Object.keys(body.promosTab[0]).sort(),
    ['badge_label', 'description', 'id', 'promo_code', 'sort_order', 'target_package_id', 'title', 'valid_until']);
  assert.equal(body.promoSystemEnabled, true);
  assert.ok(!('secret_key' in body.siteConfig));
  assert.deepEqual(body.takenBlocks, []);
});

test('deactivated package disappears', async () => {
  setNow(NOW_ISO);
  const db = createTestDb();
  await db.prepare("UPDATE packages SET is_active = 0 WHERE id = 'day-tour'").run();
  const body = await (await get(bootstrap, db, '/api/public/bootstrap')).json();
  assert.equal(body.siteConfig.packages.length, 8);
  assert.ok(!body.siteConfig.packages.some((p) => p.id === 'day-tour'));
});

test('takenBlocks counts live bookings only, never past dates, and leaks no guest data', async () => {
  setNow(NOW_ISO);
  const db = createTestDb();
  await seedBooking(db, { status: 'CONFIRMED', slots: [['2026-12-10', 'AM'], ['2026-12-10', 'PM']] });
  await seedBooking(db, { status: 'PENDING', expiresAt: '2026-12-05T00:00:00.000Z', slots: [['2026-12-11', 'NT']] });
  await seedBooking(db, { status: 'PENDING', expiresAt: '2026-12-03T00:00:00.000Z', slots: [['2026-12-12', 'AM']] });
  await seedBooking(db, { status: 'PENDING', expiresAt: null, slots: [['2026-12-13', 'AM']] });
  await seedBooking(db, { status: 'CANCELLED', slots: [['2026-12-14', 'AM']] });
  await seedBooking(db, { status: 'EXPIRED', slots: [['2026-12-15', 'AM']] });
  await seedBooking(db, { status: 'CONFIRMED', slots: [['2026-12-03', 'PM']] });
  const res = await get(bootstrap, db, '/api/public/bootstrap');
  const text = await res.text();
  assert.deepEqual(JSON.parse(text).takenBlocks, ['2026-12-10:AM', '2026-12-10:PM', '2026-12-11:NT', '2026-12-13:AM']);
  assert.ok(!/FORTS-1000[0-9]{2}/.test(text)); // seed FAQ text mentions an example reference
  assert.ok(!text.includes('Juan'));
});

test('bootstrap runs exactly 4 statements and never touches sessions', async () => {
  setNow(NOW_ISO);
  const { db, counter } = countStatements(createTestDb());
  const res = await call(bootstrap, { path: '/api/public/bootstrap', method: 'GET', env: makeEnv(db) });
  assert.equal(res.status, 200);
  assert.equal(counter.n, 4);
  assert.ok(!counter.sql.some((s) => /sessions/i.test(s)));
});

test('availability returns takenBlocks for the range with 1 statement', async () => {
  setNow(NOW_ISO);
  const raw = createTestDb();
  await seedBooking(raw, { status: 'CONFIRMED', slots: [['2026-12-10', 'PM'], ['2026-12-20', 'AM']] });
  const { db, counter } = countStatements(raw);
  const res = await call(availability, { path: '/api/public/availability?from=2026-12-09&to=2026-12-12', method: 'GET', env: makeEnv(db) });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { takenBlocks: ['2026-12-10:PM'] });
  assert.equal(counter.n, 1);
  assert.ok(!counter.sql.some((s) => /sessions/i.test(s)));
});

for (const [name, qs] of [
  ['invalid date', '?from=2026-13-01&to=2026-12-12'],
  ['to before from', '?from=2026-12-12&to=2026-12-11'],
  ['span over 548 days', '?from=2026-01-01&to=2028-01-01'],
  ['missing params', ''],
]) {
  test(`availability 422 on ${name}`, async () => {
    setNow(NOW_ISO);
    const res = await get(availability, createTestDb(), `/api/public/availability${qs}`);
    assert.equal(res.status, 422);
    assert.equal((await res.json()).error.code, 'VALIDATION');
  });
}

test('bootstrap publishes only bookable add-ons, without staff notes', async () => {
  setNow(NOW_ISO);
  const db = createTestDb();
  const body = await (await get(bootstrap, db, '/api/public/bootstrap')).json();
  const keys = body.siteConfig.addons.map((i) => i.itemKey);
  assert.ok(keys.includes('charcoal'));
  assert.equal(keys.includes('pool-floater'), false); // walk-in only
  for (const i of body.siteConfig.addons) assert.deepEqual(Object.keys(i), ['itemKey', 'label', 'unitPrice', 'per', 'maxQty', 'mattress']);
});
