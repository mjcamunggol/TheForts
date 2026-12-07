// GET/PUT /api/addons: the one add-on list (spec 2026-12-06 Part B).
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as list, onRequestPut as put } from '../../functions/api/addons.js';
import { createTestDb } from '../helpers/d1.js';
import { call, staffCookie } from '../helpers/api.js';
import { bookingEnv, fixedClock } from '../helpers/booking.js';

let restore;
beforeEach(() => { restore = fixedClock('2026-12-10T01:00:00.000Z'); });
afterEach(() => restore());

const setup = async (perms = ['inventory.view', 'inventory.manage']) => {
  const db = createTestDb();
  return { db, env: bookingEnv(db), cookies: await staffCookie(db, perms) };
};
const get = (env, cookies) => call(list, { path: '/api/addons', method: 'GET', env, cookies });
const save = (env, cookies, items) => call(put, { path: '/api/addons', method: 'PUT', body: { items }, env, cookies });

test('list returns the seeded items in order', async () => {
  const { env, cookies } = await setup(['inventory.view']);
  const res = await get(env, cookies);
  assert.equal(res.status, 200);
  const { items } = await res.json();
  assert.equal(items[0].itemKey, 'lpg-cooking');
  assert.equal(items.length, 9, 'pool floater removed (0018)');
});

test('items come grouped: Kitchen and Beds, the rest uncategorized (Other); excess-guest items match the package fees', async () => {
  const { env, cookies } = await setup(['inventory.view']);
  const { items, categories } = await (await get(env, cookies)).json();
  assert.deepEqual(categories, ['Kitchen', 'Beds']);
  const cat = Object.fromEntries(items.map((i) => [i.itemKey, i.category]));
  assert.deepEqual(cat, {
    'lpg-cooking': 'Kitchen', 'ice-pack': 'Kitchen', 'ice-box': 'Kitchen', charcoal: 'Kitchen',
    'mattress-single': 'Beds', 'mattress-double': 'Beds',
    'extra-guest-day': '', 'extra-guest-night': '', 'extended-hour': '',
  });
  const price = Object.fromEntries(items.map((i) => [i.itemKey, i.unitPrice]));
  assert.deepEqual([price['extra-guest-day'], price['extra-guest-night']], [100, 150]);
});

test('save creates and removes categories; an item must use a known category', async () => {
  const { db, env, cookies } = await setup();
  const { items } = await (await get(env, cookies)).json();
  const store = [...items, { itemKey: 'chips', label: 'Chips', description: '', unitPrice: 25, per: 'stay', maxQty: 20, online: false, walkIn: true, enabled: true, mattress: false, category: 'Sari-sari Store' }];
  const put2 = (body) => call(put, { path: '/api/addons', method: 'PUT', body, env, cookies });
  const ok = await put2({ items: store, categories: ['Kitchen', 'Beds', 'Sari-sari Store'] });
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).categories, ['Kitchen', 'Beds', 'Sari-sari Store']);
  assert.deepEqual(JSON.parse(await db.prepare("SELECT config_json FROM site_config WHERE config_key = 'addon_categories'").first('config_json')), ['Kitchen', 'Beds', 'Sari-sari Store']);
  assert.equal((await put2({ items: store, categories: ['Kitchen', 'Beds'] })).status, 422, 'Chips still uses the store category');
  for (const categories of [['Kitchen', 'kitchen'], ['x'.repeat(41)], [''], 'Kitchen', Array.from({ length: 21 }, (_, i) => `C${i}`)]) {
    assert.equal((await put2({ items, categories })).status, 422, JSON.stringify(categories));
  }
  assert.equal((await put2({ items })).status, 200, 'categories may be left out: the saved list is kept');
  assert.deepEqual((await (await get(env, cookies)).json()).categories, ['Kitchen', 'Beds', 'Sari-sari Store']);
});

test('save needs inventory.manage', async () => {
  const { env, cookies } = await setup(['inventory.view']);
  const { items } = await (await get(env, cookies)).json();
  assert.equal((await save(env, cookies, items)).status, 403);
});

test('save stores the list, logs it, and syncs mattress fees and every package gas fee', async () => {
  const { db, env, cookies } = await setup();
  const { items } = await (await get(env, cookies)).json();
  const next = items.map((i) => ({ ...i, unitPrice: { 'lpg-cooking': 450, 'mattress-single': 160, 'mattress-double': 220 }[i.itemKey] ?? i.unitPrice }));
  next.push({ itemKey: 'towel', category: '', label: 'Towel', description: 'Fold by the pool', unitPrice: 50, per: 'stay', maxQty: 10, online: true, walkIn: true, enabled: true, mattress: false });
  const res = await save(env, cookies, next);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).items.length, 10);
  assert.equal(JSON.parse(await db.prepare("SELECT config_json FROM site_config WHERE config_key = 'addons'").first('config_json')).length, 10);
  assert.deepEqual(JSON.parse(await db.prepare("SELECT config_json FROM site_config WHERE config_key = 'mattress_fees'").first('config_json')), { single: 160, double: 220 });
  assert.deepEqual((await db.prepare('SELECT DISTINCT gas_fee FROM packages').all()).results.map((r) => r.gas_fee), [450]);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'ADDONS_UPDATED'").first('n'), 1);
});

test('save rejects bad items', async () => {
  const { env, cookies } = await setup();
  const { items } = await (await get(env, cookies)).json();
  for (const broken of [
    [...items, { ...items[0] }],
    [{ ...items[0], per: 'hour' }],
    [{ ...items[0], maxQty: 0 }],
    [{ ...items[0], itemKey: 'Bad Key' }],
    [{ ...items[0], online: 'yes' }],
  ]) {
    const res = await save(env, cookies, broken);
    assert.equal(res.status, 422, JSON.stringify(broken[0]));
  }
});
