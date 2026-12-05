import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as list } from '../../functions/api/inventory/index.js';
import { onRequestPatch as patch } from '../../functions/api/inventory/[key].js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { call, staffCookie } from '../helpers/api.js';
import { bookingEnv, fixedClock } from '../helpers/booking.js';

let restore;
beforeEach(() => { restore = fixedClock('2026-12-10T01:00:00.000Z'); });
afterEach(() => restore());

const get = (env, cookies) => call(list, { path: '/api/inventory', method: 'GET', env, cookies });
const upd = (env, cookies, key, body) => call(patch, { path: `/api/inventory/${key}`, method: 'PATCH', body, env, cookies, params: { key } });
const setup = async (perms = ['inventory.view', 'inventory.manage']) => {
  const db = createTestDb();
  return { db, env: bookingEnv(db), cookies: await staffCookie(db, perms) };
};

test('list: 5 seeded items by name with low computed', async () => {
  const { db, env, cookies } = await setup();
  await db.prepare("UPDATE inventory_items SET stock_count = low_stock_threshold WHERE item_key = 'charcoal'").run();
  const res = await get(env, cookies);
  assert.equal(res.status, 200);
  const { items } = await res.json();
  assert.equal(items.length, 5);
  const names = items.map((i) => i.itemName);
  assert.deepEqual(names, [...names].sort());
  const c = items.find((i) => i.itemKey === 'charcoal');
  assert.equal(c.low, true);
  assert.deepEqual(Object.keys(c).sort(), ['itemKey', 'itemName', 'low', 'lowStockThreshold', 'stockCount', 'unitLabel', 'updatedAt']);
  assert.ok(items.every((i) => i.low === (i.stockCount <= i.lowStockThreshold)));
});

test('patch stock: updated, logged with only-changed before/after', async () => {
  const { db, env, cookies } = await setup();
  const res = await upd(env, cookies, 'ice-box', { stockCount: 42, itemName: 'Ice Box XL' });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.stockCount, 42);
  assert.equal(out.itemName, 'Ice Box XL');
  assert.equal(out.updatedAt, '2026-12-10T01:00:00.000Z');
  const log = await db.prepare("SELECT * FROM activity_log WHERE action = 'INVENTORY_UPDATED'").all();
  assert.equal(log.results.length, 1);
  const r = log.results[0];
  assert.equal(r.entity_type, 'inventory');
  assert.equal(r.entity_id, 'ice-box');
  assert.equal(r.booking_id, null);
  const d = JSON.parse(r.details_json);
  assert.deepEqual(Object.keys(d.after).sort(), ['itemName', 'stockCount']);
  assert.equal(d.after.stockCount, 42);
  assert.equal(d.before.stockCount, 10);
});

test('no-op patch writes no log', async () => {
  const { db, env, cookies } = await setup();
  const cur = (await (await get(env, cookies)).json()).items.find((i) => i.itemKey === 'ice-box');
  assert.equal((await upd(env, cookies, 'ice-box', { stockCount: cur.stockCount })).status, 200);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM activity_log').first('n'), 0);
});

test('rejections: 422 ranges/shape, 404 unknown or malformed key, 403 without permission', async () => {
  const { db, env, cookies } = await setup();
  for (const body of [{}, { stockCount: -1 }, { stockCount: 100001 }, { stockCount: 1.5 }, { lowStockThreshold: -1 },
    { itemName: '' }, { itemName: 'x'.repeat(81) }, { unitLabel: '' }, { unitLabel: 'x'.repeat(21) }]) {
    assert.equal((await upd(env, cookies, 'ice-box', body)).status, 422, JSON.stringify(body));
  }
  assert.equal((await upd(env, cookies, 'ice-box', { stockCount: 0, lowStockThreshold: 100000 })).status, 200);
  assert.equal((await upd(env, cookies, 'nope', { stockCount: 1 })).status, 404);
  assert.equal((await upd(env, cookies, 'Bad%20Key', { stockCount: 1 })).status, 404);
  const pos = await staffCookie(db, ['pos.add'], 'posonly');
  assert.equal((await get(env, pos)).status, 403);
  assert.equal((await upd(env, pos, 'ice-box', { stockCount: 1 })).status, 403);
});

test('budgets', async () => {
  const { db, env, cookies } = await setup();
  const a = countStatements(db);
  assert.equal((await get({ ...env, DB: a.db }, cookies)).status, 200);
  assert.ok(a.counter.n <= 10, String(a.counter.n));
  const b = countStatements(db);
  assert.equal((await upd({ ...env, DB: b.db }, cookies, 'ice-box', { stockCount: 3 })).status, 200);
  assert.ok(b.counter.n <= 15, String(b.counter.n));
});

test('stockChange adds to the current count, so a stale screen cannot undo another change', async () => {
  const { db, env, cookies } = await setup();
  const start = await db.prepare("SELECT stock_count FROM inventory_items WHERE item_key = 'ice-pack'").first('stock_count');
  // Someone logs an add-on in Arrivals after this screen loaded: the stock drops by 1 behind its back.
  await db.prepare("UPDATE inventory_items SET stock_count = stock_count - 1 WHERE item_key = 'ice-pack'").run();
  const res = await upd(env, cookies, 'ice-pack', { stockChange: 1 });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).stockCount, start);
  const log = await db.prepare("SELECT details_json FROM activity_log WHERE entity_id = 'ice-pack' AND action = 'INVENTORY_UPDATED'").first('details_json');
  assert.deepEqual(JSON.parse(log), { before: { stockCount: start - 1 }, after: { stockCount: start } });
  await db.prepare("UPDATE inventory_items SET stock_count = 0 WHERE item_key = 'ice-pack'").run();
  assert.equal((await (await upd(env, cookies, 'ice-pack', { stockChange: -1 })).json()).stockCount, 0, 'never below zero');
  for (const body of [{ stockChange: 0 }, { stockChange: 1.5 }, { stockChange: 1001 }, { stockChange: 1, stockCount: 5 }]) {
    assert.equal((await upd(env, cookies, 'ice-pack', body)).status, 422, JSON.stringify(body));
  }
});
