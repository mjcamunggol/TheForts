import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as addAddon } from '../../functions/api/bookings/[ref]/addons.js';
import { onRequestGet as activity } from '../../functions/api/bookings/[ref]/activity.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { call, staffCookie } from '../helpers/api.js';
import { bookingEnv, fixedClock, seedBooking } from '../helpers/booking.js';

let restore;
beforeEach(() => { restore = fixedClock('2026-12-10T01:00:00.000Z'); });
afterEach(() => restore());

const add = (env, cookies, ref, body) => call(addAddon, { path: `/api/bookings/${ref}/addons`, method: 'POST', body, env, cookies, params: { ref } });
const setup = async (opts = {}, perms = ['pos.add', 'payments.view', 'bookings.view']) => {
  const db = createTestDb();
  const env = bookingEnv(db);
  const b = await seedBooking(db, env, { status: 'CONFIRMED', ...opts });
  return { db, env, b, cookies: await staffCookie(db, perms) };
};
const row = (db, id) => db.prepare('SELECT onsite_addons_total, payment_status FROM bookings WHERE id = ?').bind(id).first();

test('add ice box x2: line and total', async () => {
  const { db, env, b, cookies } = await setup();
  const res = await add(env, cookies, b.reference, { itemKey: 'ice-box', qty: 2 });
  assert.equal(res.status, 201);
  const out = await res.json();
  assert.equal(out.addon.lineTotal, 420);
  assert.equal(out.addon.unitPrice, 210);
  assert.equal(out.addon.addedBy, 'staff1');
  assert.equal(out.paymentStatus, 'UNPAID');
  assert.equal((await row(db, b.id)).onsite_addons_total, 420);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'POS_ADDED'").first('n')), 1);
});

test('a PAID booking becomes PARTIALLY_PAID; collectible-only role sees the balance', async () => {
  const { db, env, b } = await setup({ amountPaid: 1 });
  const due = await db.prepare('SELECT final_price FROM bookings WHERE id = ?').bind(b.id).first('final_price');
  await db.prepare("UPDATE bookings SET amount_paid = final_price, payment_status = 'PAID' WHERE id = ?").bind(b.id).run();
  await db.prepare('DELETE FROM payments WHERE booking_id = ?').bind(b.id).run();
  await db.prepare("INSERT INTO payments (booking_id, kind, amount, method, paid_on, created_at) VALUES (?, 'PAYMENT', ?, 'CASH', '2026-12-10', '2026-12-10T00:00:00.000Z')").bind(b.id, due).run();
  const cookies = await staffCookie(db, ['pos.add', 'operations.collectible'], 'coll');
  const res = await add(env, cookies, b.reference, { itemKey: 'charcoal', qty: 1 });
  assert.equal(res.status, 201);
  const out = await res.json();
  assert.equal(out.collectible, 20);
  assert.ok(!('unitPrice' in out.addon) && !('lineTotal' in out.addon) && !('paymentStatus' in out));
  assert.equal((await row(db, b.id)).payment_status, 'PARTIALLY_PAID');
});

test('client price is ignored', async () => {
  const { db, env, b, cookies } = await setup();
  const res = await add(env, cookies, b.reference, { itemKey: 'charcoal', qty: 1, unitPrice: 1, lineTotal: 1 });
  assert.equal((await res.json()).addon.unitPrice, 20);
  assert.equal((await row(db, b.id)).onsite_addons_total, 20);
});

test('rejections: PENDING 409, unknown 422, qty 51 422, no permission 403, missing 404', async () => {
  const { db, env, b, cookies } = await setup();
  const pending = await seedBooking(db, env, { status: 'PENDING', body: { checkInDate: '2026-12-20' } });
  assert.equal((await add(env, cookies, pending.reference, { itemKey: 'charcoal', qty: 1 })).status, 409);
  const unknown = await add(env, cookies, b.reference, { itemKey: 'nope', qty: 1 });
  assert.equal(unknown.status, 422);
  assert.equal((await unknown.json()).error.code, 'UNKNOWN_ITEM');
  assert.equal((await add(env, cookies, b.reference, { itemKey: 'charcoal', qty: 51 })).status, 422);
  assert.equal((await add(env, cookies, b.reference, { itemKey: 'charcoal', qty: 0 })).status, 422);
  const none = await staffCookie(db, ['payments.view'], 'nopos');
  assert.equal((await add(env, none, b.reference, { itemKey: 'charcoal', qty: 1 })).status, 403);
  assert.equal((await add(env, cookies, 'NOPE', { itemKey: 'charcoal', qty: 1 })).status, 404);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM booking_addons').first('n')), 0);
});

test('activity: POS_ADDED money hidden without payments.view', async () => {
  const { db, env, b, cookies } = await setup();
  await add(env, cookies, b.reference, { itemKey: 'ice-box', qty: 2 });
  const low = await staffCookie(db, ['bookings.view'], 'low');
  const res = await call(activity, { path: `/api/bookings/${b.reference}/activity`, method: 'GET', env, cookies: low, params: { ref: b.reference } });
  const raw = await res.text();
  assert.equal(res.status, 200);
  assert.ok(raw.includes('POS_ADDED'));
  assert.ok(!raw.includes('unitPrice') && !raw.includes('lineTotal'));
  const full = await call(activity, { path: `/api/bookings/${b.reference}/activity`, method: 'GET', env, cookies, params: { ref: b.reference } });
  assert.ok((await full.text()).includes('lineTotal'));
});

test('only enabled walk-in items sell, priced from the add-on list, and no stock moves', async () => {
  const { db, env, b, cookies } = await setup();
  const stockBefore = (await db.prepare('SELECT item_key, stock_count FROM inventory_items ORDER BY item_key').all()).results;
  assert.equal((await add(env, cookies, b.reference, { itemKey: 'mattress-single', qty: 1 })).status, 422);
  const items = JSON.parse(await db.prepare("SELECT config_json FROM site_config WHERE config_key = 'addons'").first('config_json'));
  const next = items.map((i) => (i.itemKey === 'charcoal' ? { ...i, unitPrice: 35 } : i.itemKey === 'ice-box' ? { ...i, enabled: false } : i));
  await db.prepare("UPDATE site_config SET config_json = ? WHERE config_key = 'addons'").bind(JSON.stringify(next)).run();
  assert.equal((await add(env, cookies, b.reference, { itemKey: 'ice-box', qty: 1 })).status, 422);
  assert.equal((await (await add(env, cookies, b.reference, { itemKey: 'charcoal', qty: 1 })).json()).addon.unitPrice, 35);
  assert.equal((await add(env, cookies, b.reference, { itemKey: 'lpg-cooking', qty: 5 })).status, 201);
  assert.deepEqual((await db.prepare('SELECT item_key, stock_count FROM inventory_items ORDER BY item_key').all()).results, stockBefore);
});

test('budget', async () => {
  const { db, env, b, cookies } = await setup();
  const { db: cdb, counter } = countStatements(db);
  assert.equal((await add({ ...env, DB: cdb }, cookies, b.reference, { itemKey: 'ice-box', qty: 1 })).status, 201);
  assert.ok(counter.n <= 15, String(counter.n));
});

test('Idempotency-Key: a retry returns the first sale once; a new key adds again; reuse elsewhere is refused', async () => {
  const { db, env, b, cookies } = await setup();
  const addKey = (ref, key, body = { itemKey: 'ice-box', qty: 1 }) =>
    call(addAddon, { path: `/api/bookings/${ref}/addons`, method: 'POST', body, env, cookies, params: { ref }, headers: { 'Idempotency-Key': key } });
  const first = await addKey(b.reference, 'pos-key-0001');
  assert.equal(first.status, 201);
  const firstId = (await first.json()).addon.id;
  const again = await addKey(b.reference, 'pos-key-0001');
  assert.equal(again.status, 200);
  assert.equal((await again.json()).addon.id, firstId);
  assert.equal((await row(db, b.id)).onsite_addons_total, 210);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'POS_ADDED'").first('n'), 1);
  assert.equal((await addKey(b.reference, 'pos-key-0002')).status, 201);
  assert.equal((await row(db, b.id)).onsite_addons_total, 420);
  const other = await seedBooking(db, env, { status: 'CONFIRMED', body: { checkInDate: '2026-12-20' } });
  const clash = await addKey(other.reference, 'pos-key-0001');
  assert.equal(clash.status, 409);
  assert.equal((await clash.json()).error.code, 'IDEMPOTENCY_CONFLICT');
  assert.equal((await addKey(b.reference, 'bad key!')).status, 422);
});

test('LPG already in the booking cannot be sold again at the gate; other items still sell', async () => {
  for (const extras of ['{"addons":{"lpg-cooking":1}}', '{"includeGas":true}']) {
    const { db, env, b, cookies } = await setup();
    await db.prepare('UPDATE bookings SET extras_json = ? WHERE id = ?').bind(extras, b.id).run();
    const res = await add(env, cookies, b.reference, { itemKey: 'lpg-cooking', qty: 1 });
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error.code, 'ALREADY_BOOKED');
    assert.equal((await row(db, b.id)).onsite_addons_total, 0);
    assert.equal((await add(env, cookies, b.reference, { itemKey: 'charcoal', qty: 1 })).status, 201);
  }
});
