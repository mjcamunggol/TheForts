import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as getPackages, onRequestPut as putPackages } from '../../functions/api/packages.js';
import { onRequestGet as getSettings, onRequestPut as putSettings } from '../../functions/api/settings.js';
import { onRequestPost as quote } from '../../functions/api/public/quote.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { call, makeEnv, seedUser, sessionFor, cookieOf } from '../helpers/api.js';
import { bookingEnv, bookingBody, fixedClock } from '../helpers/booking.js';

let restore = () => {};
afterEach(() => restore());
const PW = 'a-long-password-1';

async function setup() {
  const db = createTestDb();
  const token = await sessionFor(db, await seedUser(db, { username: 'owner', password: PW }));
  return { db, token };
}
const opts = (db, token, path, method, body) => ({ path, method, body, env: makeEnv(db), cookies: token ? cookieOf(token) : {} });
const getPk = (db, token) => call(getPackages, opts(db, token, '/api/packages', 'GET'));
const putPk = (db, token, packages) => call(putPackages, opts(db, token, '/api/packages', 'PUT', { packages }));
const getSet = (db, token) => call(getSettings, opts(db, token, '/api/settings', 'GET'));
const putSet = (db, token, key, value) => call(putSettings, opts(db, token, '/api/settings', 'PUT', { key, value }));
const errOf = async (res) => (await res.json()).error;
const logs = (db, action) => db.prepare('SELECT * FROM activity_log WHERE action = ?').bind(action).all().then((r) => r.results);
const quoteOf = (db, body) => call(quote, { path: '/api/public/quote', body, env: bookingEnv(db) }).then((r) => r.json());

test('permissions: 401 without session, 403 without site.manage, 200 for Admin', async () => {
  const { db, token } = await setup();
  const staff = await sessionFor(db, await seedUser(db, { username: 'gate', password: PW, roleName: 'Gate' }));
  for (const [h, p] of [[getPackages, '/api/packages'], [getSettings, '/api/settings']]) {
    assert.equal((await call(h, opts(db, null, p, 'GET'))).status, 401);
    assert.equal((await call(h, opts(db, staff, p, 'GET'))).status, 403);
    assert.equal((await call(h, opts(db, token, p, 'GET'))).status, 200);
  }
  assert.equal((await putPk(db, staff, [{ id: 'day-tour', weekdayRate: 1 }])).status, 403);
  assert.equal((await putSet(db, staff, 'room_upgrade_rate', 5)).status, 403);
});

test('package edit changes the next quote, logs before/after, repeat is a no-op', async () => {
  restore = fixedClock('2026-12-04T02:00:00.000Z');
  const { db, token } = await setup();
  const body = bookingBody({ packageId: 'day-tour', nights: 1, guestCount: 4, checkInDate: '2026-12-07' }); // Monday
  assert.equal((await quoteOf(db, body)).quote.nightly[0].rate, 4500);
  const res = await putPk(db, token, [{ id: 'day-tour', weekdayRate: 4800, isActive: true }]);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).items.find((p) => p.id === 'day-tour').weekdayRate, 4800);
  assert.equal((await quoteOf(db, body)).quote.nightly[0].rate, 4800);
  const [log] = await logs(db, 'PACKAGE_UPDATED');
  assert.equal(log.entity_type, 'package');
  assert.equal(log.entity_id, 'day-tour');
  assert.deepEqual(JSON.parse(log.details_json), { before: { weekdayRate: 4500 }, after: { weekdayRate: 4800 } });
  assert.equal((await putPk(db, token, [{ id: 'day-tour', weekdayRate: 4800 }])).status, 200);
  assert.equal((await logs(db, 'PACKAGE_UPDATED')).length, 1);
});

test('display merges key by key; GET lists inactive packages', async () => {
  const { db, token } = await setup();
  await putPk(db, token, [{ id: 'day-tour', isActive: false, display: { badge: 'New badge', gasIncluded: true } }]);
  const items = (await (await getPk(db, token)).json()).items;
  const p = items.find((x) => x.id === 'day-tour');
  assert.equal(p.isActive, false);
  assert.equal(p.badge, 'New badge');
  assert.equal(p.gasIncluded, true);
  assert.equal(p.shortName, 'Day Tour (8AM–5PM)');
  assert.equal(items.length, 9);
});

test('package validation', async () => {
  const { db, token } = await setup();
  const cases = [
    [{ id: 'day-tour', minPax: 40, maxPax: 30 }, 'VALIDATION'],
    [{ id: 'day-tour', minPax: 40 }, 'VALIDATION'], // merged with stored maxPax 30
    [{ id: 'day-tour', display: { foo: 'x' } }, 'VALIDATION'],
    [{ id: 'day-tour', display: { badge: 'x'.repeat(501) } }, 'VALIDATION'],
    [{ id: 'day-tour', weekdayRate: -1 }, 'VALIDATION'],
    [{ id: 'day-tour', weekdayRate: 1_000_001 }, 'VALIDATION'],
    [{ id: 'day-tour', weekdayRate: 1.5 }, 'VALIDATION'],
    [{ id: 'day-tour', name: '' }, 'VALIDATION'],
    [{ id: 'day-tour', maxPax: 501 }, 'VALIDATION'],
    [{ id: 'nope', weekdayRate: 1 }, 'UNKNOWN_PACKAGE'],
  ];
  for (const [entry, code] of cases) {
    const res = await putPk(db, token, [entry]);
    assert.equal(res.status, 422, JSON.stringify(entry));
    assert.equal((await errOf(res)).code, code);
  }
  assert.equal((await putPk(db, token, Array(21).fill({ id: 'day-tour' }))).status, 422);
  assert.equal((await logs(db, 'PACKAGE_UPDATED')).length, 0);
});

test('holiday setting makes that Wednesday peak in the next quote', async () => {
  restore = fixedClock('2026-12-04T02:00:00.000Z');
  const { db, token } = await setup();
  const body = bookingBody({ packageId: 'day-tour', nights: 1, guestCount: 4, checkInDate: '2027-02-10' });
  assert.equal((await quoteOf(db, body)).quote.nightly[0].peak, false);
  const res = await putSet(db, token, 'holidays', { '2027-02-10': 'Resort Anniversary' });
  assert.equal(res.status, 200);
  const n = (await quoteOf(db, body)).quote.nightly[0];
  assert.equal(n.peak, true);
  const [log] = await logs(db, 'SETTING_UPDATED');
  assert.equal(log.entity_type, 'setting');
  assert.equal(log.entity_id, 'holidays');
  assert.deepEqual(JSON.parse(log.details_json), { before: {}, after: { '2027-02-10': 'Resort Anniversary' } });
  const row = await db.prepare("SELECT is_public FROM site_config WHERE config_key = 'holidays'").first();
  assert.equal(row.is_public, 1);
  const items = (await (await getSet(db, token)).json()).items;
  assert.deepEqual(items.holidays, { '2027-02-10': 'Resort Anniversary' });
  assert.equal('promo_system_enabled' in items, false);
});

test('setting validation', async () => {
  const { db, token } = await setup();
  const tier = (o) => ({ tierLevel: 1, name: 'T', minPax: 1, maxPax: 4, ...o });
  const bad = [
    ['holidays', { '2027-02-30': 'x' }],
    ['holidays', { '2027-02-10': '' }],
    ['room_tiers', [tier({}), tier({ name: 'Dup' })]],
    ['room_tiers', []],
    ['room_tiers', [tier({ minPax: 5, maxPax: 4 })]],
    ['room_upgrade_rate', 100001],
    ['banner', { a: 1 }],
    ['payment_accounts', 'x'],
    ['faqs', {}],
    ['rooms', [{ pad: 'x'.repeat(33000) }]],
  ];
  for (const [key, value] of bad) {
    const res = await putSet(db, token, key, value);
    assert.equal(res.status, 422, key);
    assert.equal((await errOf(res)).code, 'VALIDATION');
  }
  let res = await putSet(db, token, 'promo_system_enabled', false);
  assert.equal((await errOf(res)).code, 'USE_PROMOS_ENDPOINT');
  res = await putSet(db, token, 'nope', 1);
  assert.equal(res.status, 422);
  assert.equal((await errOf(res)).code, 'UNKNOWN_SETTING');
  assert.equal((await logs(db, 'SETTING_UPDATED')).length, 0);
  assert.equal((await putSet(db, token, 'room_upgrade_rate', 1500)).status, 200);
  assert.equal((await putSet(db, token, 'room_tiers', [tier({ id: 'x', extra: 5 })])).status, 200);
  const stored = JSON.parse((await db.prepare("SELECT config_json FROM site_config WHERE config_key = 'room_tiers'").first()).config_json);
  assert.deepEqual(stored, [{ id: 'x', tierLevel: 1, name: 'T', minPax: 1, maxPax: 4 }]);
});

test('statement counts stay within budget', async () => {
  const { db, token } = await setup();
  const run = async (h, path, method, body) => {
    const { db: counted, counter } = countStatements(db);
    const res = await call(h, { path, method, body, env: makeEnv(counted), cookies: cookieOf(token) });
    assert.equal(res.status, 200);
    return counter.n;
  };
  const counts = {
    getPackages: await run(getPackages, '/api/packages', 'GET'),
    putPackages: await run(putPackages, '/api/packages', 'PUT', { packages: [{ id: 'day-tour', weekdayRate: 4700 }] }),
    getSettings: await run(getSettings, '/api/settings', 'GET'),
    putSettings: await run(putSettings, '/api/settings', 'PUT', { key: 'room_upgrade_rate', value: 1200 }),
  };
  for (const [k, n] of Object.entries(counts)) assert.ok(n <= 10, `${k}: ${n}`);
});

test('PUT accepts what GET returns: round-trip changes only the edited price; unknown keys 422', async () => {
  const { db, token } = await setup();
  const item = (await (await getPk(db, token)).json()).items.find((x) => x.id === 'day-tour');
  const res = await putPk(db, token, [{ ...item, weekdayRate: item.weekdayRate + 100 }]);
  assert.equal(res.status, 200);
  const rows = await logs(db, 'PACKAGE_UPDATED');
  assert.equal(rows.length, 1);
  const d = JSON.parse(rows[0].details_json);
  assert.deepEqual(d, { before: { weekdayRate: item.weekdayRate }, after: { weekdayRate: item.weekdayRate + 100 } });
  const after = (await (await res.json()).items.find((x) => x.id === 'day-tour'));
  assert.deepEqual(after, { ...item, weekdayRate: item.weekdayRate + 100 });

  // top-level display key is folded into display; gasFeeOption is editable
  assert.equal((await putPk(db, token, [{ id: 'day-tour', includedRooms: 'Two rooms', gasFeeOption: 77 }])).status, 200);
  const p = (await (await getPk(db, token)).json()).items.find((x) => x.id === 'day-tour');
  assert.deepEqual([p.includedRooms, p.gasFeeOption], ['Two rooms', 77]);

  for (const entry of [{ id: 'day-tour', bogus: 1 }, { id: 'day-tour', badge: 'a', display: { badge: 'b' } }]) {
    const r = await putPk(db, token, [entry]);
    assert.equal(r.status, 422);
    assert.equal((await errOf(r)).code, 'VALIDATION');
  }
});

const storedOf = async (db, key) => JSON.parse((await db.prepare('SELECT config_json FROM site_config WHERE config_key = ?').bind(key).first()).config_json);
const codeOf = async (res) => { assert.equal(res.status, 422); return (await errOf(res)).code; };

test('rooms PUT changes only the text fields, beds, bathroom, features and note', async () => {
  const { db, token } = await setup();
  const before = (await (await getSet(db, token)).json()).items.rooms;
  const vista = before.find((r) => r.id === 'room-vista');
  const sent = before.map((r) => (r.id === 'room-vista' ? { ...r, name: 'THE VISTA SUITE', tierLevel: 9, minPax: 99, beds: ['1 Queen Bed', '2 Floor Mattresses'], cr: 'Shared Bathroom', features: ['Aircon'], extraMattressNote: '', hack: 1 } : r));
  assert.equal((await putSet(db, token, 'rooms', sent)).status, 200);
  const after = await storedOf(db, 'rooms');
  assert.deepEqual(after.map((r) => r.id), before.map((r) => r.id));
  const got = after.find((r) => r.id === 'room-vista');
  assert.equal(got.name, 'THE VISTA SUITE');
  assert.deepEqual([got.tierLevel, got.minPax], [vista.tierLevel, vista.minPax]);
  assert.deepEqual([got.beds, got.cr, got.features, got.extraMattressNote], [['1 Queen Bed', '2 Floor Mattresses'], 'Shared Bathroom', ['Aircon'], '']);
  const hideout = before.find((r) => r.id === 'room-hideout');
  assert.deepEqual(after.find((r) => r.id === 'room-hideout').beds, hideout.beds);
  assert.equal('hack' in got, false);
});

test('rooms PUT rejects a missing, duplicate or unknown id, a 201-character tagline, and bad beds, features or bathroom', async () => {
  const { db, token } = await setup();
  const rooms = (await (await getSet(db, token)).json()).items.rooms;
  const cases = [
    rooms.slice(1),
    [...rooms.slice(0, 3), rooms[0]],
    [...rooms.slice(0, 3), { ...rooms[3], id: 'room-nope' }],
    rooms.map((r, i) => (i === 0 ? { ...r, tagline: 'x'.repeat(201) } : r)),
    rooms.map((r, i) => (i === 0 ? { ...r, beds: '1 Queen Bed' } : r)),
    rooms.map((r, i) => (i === 0 ? { ...r, beds: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] } : r)),
    rooms.map((r, i) => (i === 0 ? { ...r, beds: [''] } : r)),
    rooms.map((r, i) => (i === 0 ? { ...r, features: Array(13).fill('x') } : r)),
    rooms.map((r, i) => (i === 0 ? { ...r, cr: 'x'.repeat(81) } : r)),
  ];
  for (const c of cases) assert.equal(await codeOf(await putSet(db, token, 'rooms', c)), 'VALIDATION');
});

test('amenities PUT stores title/tag/description only; rejects 5 items, unknown id, an 81-character title or a 501-character description', async () => {
  const { db, token } = await setup();
  const items = (await (await getSet(db, token)).json()).items.amenities;
  assert.equal((await putSet(db, token, 'amenities', items.map((a) => ({ ...a, title: 'New', extra: 1 })))).status, 200);
  const stored = await storedOf(db, 'amenities');
  assert.deepEqual(stored[0], { id: items[0].id, title: 'New', tag: items[0].tag, description: items[0].description });
  const cases = [
    items.slice(1),
    items.map((a, i) => (i === 0 ? { ...a, id: 'amenity-nope' } : a)),
    items.map((a, i) => (i === 0 ? { ...a, title: 'x'.repeat(81) } : a)),
    items.map((a, i) => (i === 0 ? { ...a, description: 'x'.repeat(501) } : a)),
  ];
  for (const c of cases) assert.equal(await codeOf(await putSet(db, token, 'amenities', c)), 'VALIDATION');
});

test('mattress_fees PUT: {single:175,double:250} ok; -1, 10001, 1.5, "150" rejected', async () => {
  const { db, token } = await setup();
  assert.equal((await putSet(db, token, 'mattress_fees', { single: 175, double: 250, x: 1 })).status, 200);
  assert.deepEqual(await storedOf(db, 'mattress_fees'), { single: 175, double: 250 });
  for (const bad of [-1, 10001, 1.5, '150']) assert.equal(await codeOf(await putSet(db, token, 'mattress_fees', { single: bad, double: 200 })), 'VALIDATION');
});

test('site_photos cannot be written through settings', async () => {
  const { db, token } = await setup();
  assert.equal(await codeOf(await putSet(db, token, 'site_photos', { 'room-vista': 'x' })), 'UNKNOWN_SETTING');
});

test('room prices set in the Builder change the next quote', async () => {
  restore = fixedClock('2026-12-04T02:00:00.000Z');
  const { db, token } = await setup();
  const body = bookingBody({ packageId: 'overnight-barkada', nights: 1, guestCount: 12, checkInDate: '2026-12-10', extras: { rooms: ['room-vista'] } });
  assert.equal((await quoteOf(db, body)).quote.upgradeAmount, 1500);
  const rooms = JSON.parse(await db.prepare("SELECT config_json FROM site_config WHERE config_key = 'rooms'").first('config_json'));
  const sent = rooms.map((r) => ({ id: r.id, name: r.name, subtitle: r.subtitle, tagline: r.tagline, capacity: r.capacity, addonPrice: r.id === 'room-vista' ? 1700 : r.addonPrice }));
  assert.equal((await putSet(db, token, 'rooms', sent)).status, 200);
  assert.equal((await quoteOf(db, body)).quote.upgradeAmount, 1700);
  assert.equal((await putSet(db, token, 'rooms', sent.map((r) => ({ ...r, addonPrice: -1 })))).status, 422);
});
