import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as arrivals } from '../../functions/api/operations/arrivals.js';
import { onRequestPatch as patchOps } from '../../functions/api/bookings/[ref]/operations.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { call, staffCookie } from '../helpers/api.js';
import { bookingEnv, fixedClock, seedBooking } from '../helpers/booking.js';

let restore;
beforeEach(() => { restore = fixedClock('2026-12-10T01:00:00.000Z'); }); // 2026-12-10 09:00 Manila
afterEach(() => restore());

const on = (checkInDate, extra = {}) => ({ status: 'CONFIRMED', ...extra, body: { packageId: 'day-tour', checkInDate, nights: 1, guestCount: 4, ...extra.body } });
const get = (db, env, cookies, q = '', over = {}) => call(arrivals, { path: `/api/operations/arrivals${q}`, method: 'GET', env: { ...env, ...over }, cookies });
const patch = (env, cookies, ref, body) => call(patchOps, { path: `/api/bookings/${ref}/operations`, method: 'PATCH', body, env, cookies, params: { ref } });
const uid = (db, name) => db.prepare('SELECT id FROM users WHERE username = ?').bind(name).first('id');

test('arrivals window', async () => {
  const db = createTestDb();
  const env = bookingEnv(db);
  const cookies = await staffCookie(db, ['operations.view']);
  const back = fixedClock('2026-12-04T01:00:00.000Z'); // seed a stay that began before today
  const prev = await seedBooking(db, env, on('2026-12-09', { body: { packageId: 'overnight-family', nights: 1 } })); // checks out on from
  back();
  restore = fixedClock('2026-12-10T01:00:00.000Z');
  const edge = await seedBooking(db, env, on('2026-12-16'));
  await seedBooking(db, env, on('2026-12-17'));
  await seedBooking(db, env, on('2026-12-11', { status: 'CANCELLED' }));
  const overdue = await seedBooking(db, env, on('2026-12-12', { status: 'PENDING' }));
  await db.prepare("UPDATE bookings SET expires_at = '2026-12-09T00:00:00.000Z' WHERE id = ?").bind(overdue.id).run();
  const live = await seedBooking(db, env, on('2026-12-13', { status: 'PENDING' }));
  const out = await (await get(db, env, cookies, '?from=2026-12-10')).json();
  assert.deepEqual(out.items.map((i) => i.reference), [prev.reference, live.reference, edge.reference]);
  assert.equal((await get(db, env, cookies)).status, 200);
  assert.equal((await get(db, env, cookies, '?from=nope')).status, 422);
  assert.equal((await get(db, env, await staffCookie(db, ['bookings.view'], 'x'))).status, 403);
});

test('arrivals shows checklist, admission and add-ons; money only with payments.view', async () => {
  const db = createTestDb();
  const env = bookingEnv(db);
  const cookies = await staffCookie(db, ['operations.view', 'payments.view']);
  const b = await seedBooking(db, env, on('2026-12-10'));
  const u = await uid(db, 'staff1');
  await db.prepare("UPDATE bookings SET turnover_checklist_json = '{\"pool_skimmed\":true}' WHERE id = ?").bind(b.id).run();
  await db.prepare("INSERT INTO gatepass_admissions (booking_id, action, guests_admitted, staff_user_id, created_at) VALUES (?, 'ACCEPTED', 3, ?, '2026-12-10T00:30:00.000Z')").bind(b.id, u).run();
  await db.prepare("INSERT INTO booking_addons (booking_id, item_key, label, qty, unit_price, line_total, added_by_user_id, created_at) VALUES (?, 'ice', 'Ice', 2, 50, 100, ?, '2026-12-10T00:40:00.000Z')").bind(b.id, u).run();
  const item = (await (await get(db, env, cookies)).json()).items[0];
  assert.equal(item.checklist.pool_skimmed, true);
  assert.equal(item.checklist.cr_sanitized, false);
  assert.deepEqual(item.admission, { id: 1, staffUsername: 'staff1', at: '2026-12-10T00:30:00.000Z', guestsAdmitted: 3 });
  assert.deepEqual(item.addons, [{ id: 1, itemKey: 'ice', label: 'Ice', qty: 2, addedBy: 'staff1', createdAt: '2026-12-10T00:40:00.000Z', unitPrice: 50, lineTotal: 100 }]);
  assert.ok(item.money);

  const c2 = await staffCookie(db, ['operations.view', 'operations.collectible'], 'coll');
  const raw = await (await get(db, env, c2)).text();
  const low = JSON.parse(raw).items[0];
  assert.ok('collectible' in low);
  assert.ok(!('money' in low));
  assert.ok(!raw.includes('unitPrice') && !raw.includes('lineTotal'));
  assert.equal(low.addons[0].qty, 2);
});

test('arrivals budget', async () => {
  const db = createTestDb();
  const env = bookingEnv(db);
  const cookies = await staffCookie(db, ['operations.view']);
  await seedBooking(db, env, on('2026-12-10'));
  const { db: cdb, counter } = countStatements(db);
  assert.equal((await get(db, env, cookies, '', { DB: cdb })).status, 200);
  assert.ok(counter.n <= 10, String(counter.n));
});

test('patch checklist: saved, merged and logged (floater deposits removed 2026-12-07)', async () => {
  const db = createTestDb();
  const env = bookingEnv(db);
  const cookies = await staffCookie(db, ['operations.update']);
  const b = await seedBooking(db, env, on('2026-12-10'));
  const { db: cdb, counter } = countStatements(db);
  const res = await patch({ ...env, DB: cdb }, cookies, b.reference, { checklist: { pool_skimmed: true } });
  assert.equal(res.status, 200);
  assert.ok(counter.n <= 15, String(counter.n));
  const out = await res.json();
  assert.equal('floaterDepositStatus' in out, false);
  assert.equal(out.checklist.pool_skimmed, true);
  const again = await (await patch(env, cookies, b.reference, { checklist: { cr_sanitized: true } })).json();
  assert.deepEqual([again.checklist.pool_skimmed, again.checklist.cr_sanitized], [true, true]);
  const logs = (await db.prepare("SELECT details_json, actor_label FROM activity_log WHERE action = 'OPERATIONS_UPDATED' ORDER BY id").all()).results;
  assert.equal(logs.length, 2);
  assert.deepEqual(JSON.parse(logs[0].details_json), { before: { checklist: { pool_skimmed: false } }, after: { checklist: { pool_skimmed: true } } });
  // a no-op logs nothing
  assert.equal((await patch(env, cookies, b.reference, { checklist: { pool_skimmed: true } })).status, 200);
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM activity_log WHERE action = 'OPERATIONS_UPDATED'").first('n')), 2);
});

test('patch validation and state', async () => {
  const db = createTestDb();
  const env = bookingEnv(db);
  const cookies = await staffCookie(db, ['operations.update']);
  const b = await seedBooking(db, env, on('2026-12-10'));
  const c = await seedBooking(db, env, on('2026-12-11', { status: 'CANCELLED' }));
  for (const body of [{}, { checklist: { nope: true } }, { checklist: { pool_skimmed: 'yes' } }, { checklist: [] }, { floaterDepositStatus: 'held' }]) {
    assert.equal((await patch(env, cookies, b.reference, body)).status, 422, JSON.stringify(body));
  }
  const res = await patch(env, cookies, c.reference, { checklist: { pool_skimmed: true } });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error.code, 'INVALID_STATE');
  assert.equal((await patch(env, await staffCookie(db, ['operations.view'], 'v'), b.reference, { checklist: { pool_skimmed: true } })).status, 403);
});

const rivalDb = (db, before) => ({ prepare: (s) => db.prepare(s), exec: (s) => db.exec(s), batch: async (st) => { await before(); return db.batch(st); } });

test('patch: a checklist PATCH keeps ticks a rival wrote after our read', async () => {
  const db = createTestDb();
  const env = bookingEnv(db);
  const cookies = await staffCookie(db, ['operations.update']);
  const b = await seedBooking(db, env, on('2026-12-10'));
  const rival = () => db.prepare(`UPDATE bookings SET turnover_checklist_json = '{"pool_skimmed":true}' WHERE id = ?`).bind(b.id).run();
  const res = await patch({ ...env, DB: rivalDb(db, rival) }, cookies, b.reference, { checklist: { cr_sanitized: true } });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.deepEqual([out.checklist.pool_skimmed, out.checklist.cr_sanitized], [true, true]);
  const row = await db.prepare('SELECT turnover_checklist_json j FROM bookings WHERE id = ?').bind(b.id).first();
  assert.deepEqual(JSON.parse(row.j), { pool_skimmed: true, cr_sanitized: true });
});

test('patch: a booking cancelled between read and write is 409 INVALID_STATE, nothing logged', async () => {
  const db = createTestDb();
  const env = bookingEnv(db);
  const cookies = await staffCookie(db, ['operations.update']);
  const b = await seedBooking(db, env, on('2026-12-10'));
  const rival = () => db.prepare("UPDATE bookings SET status = 'CANCELLED' WHERE id = ?").bind(b.id).run();
  const res = await patch({ ...env, DB: rivalDb(db, rival) }, cookies, b.reference, { checklist: { pool_skimmed: true } });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error.code, 'INVALID_STATE');
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM activity_log WHERE action = 'OPERATIONS_UPDATED'").first('n'), 0);
});

test('arrivals posCatalog only with pos.add', async () => {
  const db = createTestDb();
  const env = bookingEnv(db);
  await seedBooking(db, env, on('2026-12-10'));
  const seeded = JSON.parse(await db.prepare("SELECT config_json FROM site_config WHERE config_key = 'addons'").first('config_json')).filter((i) => i.enabled && i.walkIn);
  const withPos = await (await get(db, env, await staffCookie(db, ['operations.view', 'pos.add']))).json();
  assert.deepEqual(withPos.posCatalog, seeded.map(({ itemKey, label, unitPrice, category }) => ({ itemKey, label, unitPrice, category })));
  assert.deepEqual(withPos.posCategories, ['Kitchen', 'Beds'], 'the gate groups walk-in items by these, then Other');
  assert.ok(!withPos.posCatalog.some((i) => i.itemKey === 'pool-floater'));
  const without = await (await get(db, env, await staffCookie(db, ['operations.view'], 'staff2'))).json();
  assert.ok(!('posCatalog' in without));
  assert.ok(!('posCategories' in without));
});

test('arrivals says which bookings already have LPG, so the gate list can hide it', async () => {
  const db = createTestDb();
  const env = bookingEnv(db);
  const withLpg = await seedBooking(db, env, on('2026-12-10'));
  const without = await seedBooking(db, env, on('2026-12-11'));
  await db.prepare('UPDATE bookings SET extras_json = ? WHERE id = ?').bind('{"addons":{"lpg-cooking":1}}', withLpg.id).run();
  const out = await (await get(db, env, await staffCookie(db, ['operations.view', 'pos.add']))).json();
  const by = Object.fromEntries(out.items.map((i) => [i.reference, i.lpgBooked]));
  assert.deepEqual(by, { [withLpg.reference]: true, [without.reference]: false });
});
