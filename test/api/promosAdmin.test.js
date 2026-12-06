import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as listPromos, onRequestPost as createPromo } from '../../functions/api/promos/index.js';
import { onRequestPatch as patchPromo, onRequestDelete as deletePromo } from '../../functions/api/promos/[id].js';
import { onRequestPut as putSystem } from '../../functions/api/promos/system.js';
import { onRequestGet as listCards, onRequestPost as createCard } from '../../functions/api/promo-cards/index.js';
import { onRequestPatch as patchCard, onRequestDelete as deleteCard } from '../../functions/api/promo-cards/[id].js';
import { onRequestPost as quote } from '../../functions/api/public/quote.js';
import { onRequestGet as bootstrap } from '../../functions/api/public/bootstrap.js';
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
const o = (db, token, path, method, body, id) => ({ path, method, body, env: makeEnv(db), cookies: token ? cookieOf(token) : {}, params: id ? { id: String(id) } : {} });
const P = (h, method, path) => (db, token, body, id) => call(h, o(db, token, path + (id ? `/${id}` : ''), method, body, id));
const list = P(listPromos, 'GET', '/api/promos');
const create = P(createPromo, 'POST', '/api/promos');
const patch = P(patchPromo, 'PATCH', '/api/promos');
const del = P(deletePromo, 'DELETE', '/api/promos');
const system = P(putSystem, 'PUT', '/api/promos/system');
const cards = P(listCards, 'GET', '/api/promo-cards');
const cCreate = P(createCard, 'POST', '/api/promo-cards');
const cPatch = P(patchCard, 'PATCH', '/api/promo-cards');
const cDel = P(deleteCard, 'DELETE', '/api/promo-cards');
const errOf = async (res) => (await res.json()).error;
const logs = (db, action) => db.prepare('SELECT * FROM activity_log WHERE action = ?').bind(action).all().then((r) => r.results);
const quoteOf = (db, body) => call(quote, { path: '/api/public/quote', body, env: bookingEnv(db) });
const boot = (db) => call(bootstrap, { path: '/api/public/bootstrap', method: 'GET', env: bookingEnv(db) }).then((r) => r.json());
const SUMMER = { code: 'SUMMER20', discountType: 'PERCENT', discountValue: 20 };

async function viewer(db) {
  const id = await seedUser(db, { username: 'viewer', password: PW, roleName: 'Viewer' });
  await db.prepare("INSERT INTO role_permissions (role_id, permission_key) SELECT role_id, 'promos.view' FROM users WHERE id = ?").bind(id).run();
  return sessionFor(db, id);
}

test('permissions: 401 anonymous, view-only role reads (200) but cannot write (403)', async () => {
  const { db, token } = await setup();
  const view = await viewer(db);
  assert.equal((await list(db, null)).status, 401);
  assert.equal((await create(db, null, SUMMER)).status, 401);
  for (const r of [list, cards]) assert.equal((await r(db, view)).status, 200);
  assert.equal((await list(db, token)).status, 200);
  const writes = [
    await create(db, view, SUMMER), await patch(db, view, { isActive: false }, 1), await del(db, view, undefined, 1),
    await system(db, view, { enabled: false }), await cCreate(db, view, { title: 't', description: 'd' }),
    await cPatch(db, view, { title: 't' }, 1), await cDel(db, view, undefined, 1),
  ];
  for (const r of writes) assert.equal(r.status, 403);
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM activity_log').first()).n, 0);
});

test('create SUMMER20 discounts the next quote by 20%; duplicate (any case) -> 409; log has new id', async () => {
  restore = fixedClock('2026-12-04T02:00:00.000Z');
  const { db, token } = await setup();
  const res = await create(db, token, SUMMER);
  assert.equal(res.status, 201);
  const { id } = await res.json();
  const body = bookingBody();
  const plain = (await (await quoteOf(db, body)).json()).quote;
  const withCode = (await (await quoteOf(db, { ...body, promoCode: 'SUMMER20' })).json()).quote;
  assert.equal(withCode.discountAmount, Math.round(plain.originalPrice * 0.2));
  const dup = await create(db, token, { ...SUMMER, code: 'summer20' });
  assert.equal(dup.status, 409);
  assert.equal((await errOf(dup)).code, 'PROMO_CODE_TAKEN');
  const [log] = await logs(db, 'PROMO_CREATED');
  assert.equal(log.entity_type, 'promo');
  assert.equal(log.entity_id, String(id));
  assert.equal((await logs(db, 'PROMO_CREATED')).length, 1);
  const items = (await (await list(db, token)).json());
  assert.equal(items.systemEnabled, true);
  const row = items.items.find((p) => p.code === 'SUMMER20');
  assert.deepEqual([row.redeemed, row.currentUses, row.minSpend, row.applicableCategory, row.isActive], [false, 0, 0, 'all', true]);
});

test('validation: 422 for out-of-range and cross-field input', async () => {
  const { db, token } = await setup();
  const bad = [
    { ...SUMMER, discountValue: 150 }, { ...SUMMER, discountValue: 0 }, { ...SUMMER, discountType: 'FIXED', discountValue: 1_000_001 },
    { ...SUMMER, code: 'x' }, { ...SUMMER, discountType: 'BOGO' }, { ...SUMMER, minSpend: -1 }, { ...SUMMER, applicableCategory: 'spa' },
    { ...SUMMER, validFrom: '2027-02-01', validUntil: '2027-01-01' }, { ...SUMMER, validFrom: '2027-02-30' },
    { ...SUMMER, maxUses: 0 }, { ...SUMMER, maxUses: 100_001 }, { ...SUMMER, isActive: 'yes' }, { ...SUMMER, description: 'x'.repeat(201) },
    { code: 'ONLYCODE' },
  ];
  for (const b of bad) {
    const res = await create(db, token, b);
    assert.equal(res.status, 422, JSON.stringify(b));
    assert.equal((await errOf(res)).code, 'VALIDATION');
  }
  assert.equal((await db.prepare('SELECT COUNT(*) n FROM promo_codes').first()).n, 2);
});

test('PATCH: partial update logs changed fields only; empty/no-op body writes nothing; unknown id 404', async () => {
  const { db, token } = await setup();
  const { id } = await (await create(db, token, SUMMER)).json();
  assert.equal((await patch(db, token, { discountValue: 25, minSpend: 3000 }, id)).status, 200);
  const [log] = await logs(db, 'PROMO_UPDATED');
  assert.deepEqual(JSON.parse(log.details_json), { before: { discountValue: 20, minSpend: 0 }, after: { discountValue: 25, minSpend: 3000 } });
  assert.equal((await patch(db, token, {}, id)).status, 200);
  assert.equal((await patch(db, token, { discountValue: 25 }, id)).status, 200);
  assert.equal((await logs(db, 'PROMO_UPDATED')).length, 1);
  assert.equal((await patch(db, token, { discountValue: 101 }, id)).status, 422); // merged with stored PERCENT
  assert.equal((await patch(db, token, { code: 'riverside500' }, id)).status, 409);
  for (const r of [await patch(db, token, { isActive: false }, 999), await del(db, token, undefined, 999), await patch(db, token, {}, 'abc')]) {
    assert.equal(r.status, 404);
    assert.equal((await errOf(r)).code, 'NOT_FOUND');
  }
});

test('maxUses below current_uses -> 422 before the UPDATE', async () => {
  const { db, token } = await setup();
  const { id } = await (await create(db, token, SUMMER)).json();
  await db.prepare('UPDATE promo_codes SET current_uses = 5 WHERE id = ?').bind(id).run();
  const res = await patch(db, token, { maxUses: 3 }, id);
  assert.equal(res.status, 422);
  assert.equal((await errOf(res)).code, 'VALIDATION');
  assert.equal((await patch(db, token, { maxUses: 5 }, id)).status, 200);
});

test('redeemed code: DELETE 409, code change 422, deactivate 200; unredeemed delete works', async () => {
  restore = fixedClock('2026-12-04T02:00:00.000Z');
  const { db, token } = await setup();
  const { id } = await (await create(db, token, SUMMER)).json();
  const { id: spare } = await (await create(db, token, { ...SUMMER, code: 'SPARE5' })).json();
  assert.equal((await del(db, token, undefined, spare)).status, 200);
  assert.equal((await logs(db, 'PROMO_DELETED')).length, 1);
  await db.prepare(
    `INSERT INTO bookings (reference, status, category, package_id, time_slot, check_in_date, check_out_date, check_in_time, check_out_time, guest_name, guest_phone, guest_count, created_at, updated_at)
     VALUES ('FORTS-000001','PENDING','resort','overnight-family','overnight','2026-12-10','2026-12-11','14:00','12:00','G','09170000000',2,'2026-12-04T00:00:00.000Z','2026-12-04T00:00:00.000Z')`
  ).run();
  await db.prepare("INSERT INTO promo_redemptions (booking_id, promo_code_id, redeemed_at) SELECT id, ?, '2026-12-04T00:00:00.000Z' FROM bookings").bind(id).run();
  const d = await del(db, token, undefined, id);
  assert.equal(d.status, 409);
  const e = await errOf(d);
  assert.deepEqual([e.code, e.message], ['PROMO_REDEEMED', 'This code has been used. Deactivate it instead.']);
  const c = await patch(db, token, { code: 'RENAMED' }, id);
  assert.equal(c.status, 422);
  assert.equal((await errOf(c)).code, 'PROMO_REDEEMED');
  assert.equal((await patch(db, token, { isActive: false }, id)).status, 200);
  const row = (await (await list(db, token)).json()).items.find((p) => p.id === id);
  assert.deepEqual([row.redeemed, row.isActive], [true, false]);
  assert.equal(row.heldUses, 1, 'the pending booking holds its use');
  await db.prepare("UPDATE bookings SET status = 'CONFIRMED'").run();
  assert.equal((await (await list(db, token)).json()).items.find((p) => p.id === id).heldUses, 0);
});

test('a PENDING booking holding the code blocks rename and delete; CANCELLED/EXPIRED do not', async () => {
  restore = fixedClock('2026-12-04T02:00:00.000Z');
  const { db, token } = await setup();
  const { id } = await (await create(db, token, SUMMER)).json();
  await db.prepare(
    `INSERT INTO bookings (reference, status, category, package_id, time_slot, check_in_date, check_out_date, check_in_time, check_out_time, guest_name, guest_phone, guest_count, promo_code, created_at, updated_at)
     VALUES ('FORTS-000002','PENDING','resort','overnight-family','overnight','2026-12-10','2026-12-11','14:00','12:00','G','09170000000',2,'SUMMER20','2026-12-04T00:00:00.000Z','2026-12-04T00:00:00.000Z')`
  ).run();
  const c = await patch(db, token, { code: 'RENAMED' }, id);
  assert.equal(c.status, 422);
  assert.equal((await errOf(c)).code, 'PROMO_REDEEMED');
  const d = await del(db, token, undefined, id);
  assert.equal(d.status, 409);
  assert.equal((await errOf(d)).code, 'PROMO_REDEEMED');
  assert.equal((await patch(db, token, { isActive: false }, id)).status, 200);
  await db.prepare("UPDATE bookings SET status = 'CANCELLED'").run();
  assert.equal((await patch(db, token, { code: 'RENAMED' }, id)).status, 200);
  await db.prepare("UPDATE bookings SET status = 'EXPIRED', promo_code = 'RENAMED'").run();
  assert.equal((await del(db, token, undefined, id)).status, 200);
});

test('system switch: quote says codes are off, bootstrap flag follows, repeat is a no-op, log has before/after', async () => {
  restore = fixedClock('2026-12-04T02:00:00.000Z');
  const { db, token } = await setup();
  await create(db, token, SUMMER);
  assert.equal((await boot(db)).promoSystemEnabled, true);
  assert.equal((await system(db, token, { enabled: false })).status, 200);
  const q = await quoteOf(db, { ...bookingBody(), promoCode: 'SUMMER20' });
  assert.equal(q.status, 422);
  const e = await errOf(q);
  assert.deepEqual([e.code, e.message], ['PROMO_INVALID', 'Promo codes are currently turned off.']);
  assert.equal((await boot(db)).promoSystemEnabled, false);
  assert.equal((await (await list(db, token)).json()).systemEnabled, false);
  assert.equal((await system(db, token, { enabled: false })).status, 200);
  const all = await logs(db, 'PROMO_SYSTEM_TOGGLED');
  assert.equal(all.length, 1);
  assert.deepEqual([all[0].entity_type, all[0].entity_id, JSON.parse(all[0].details_json)], ['promo', 'system', { before: true, after: false }]);
  assert.equal((await system(db, token, { enabled: 'no' })).status, 422);
  assert.equal((await system(db, token, { enabled: true })).status, 200);
  assert.equal((await boot(db)).promoSystemEnabled, true);
  assert.equal((await db.prepare("SELECT is_public FROM site_config WHERE config_key = 'promo_system_enabled'").first()).is_public, 1);
});

test('promo cards: CRUD round-trip, refs validated, bootstrap reflects isActive', async () => {
  const { db, token } = await setup();
  const before = (await (await cards(db, token)).json()).items;
  assert.equal(before.length, 2);
  assert.equal((await boot(db)).promosTab.length, 2);
  const res = await cCreate(db, token, { title: 'Summer', description: 'Hot deal', promoCode: 'riverside500', targetPackageId: 'overnight-family', sortOrder: 5 });
  assert.equal(res.status, 201);
  const { id } = await res.json();
  const card = (await (await cards(db, token)).json()).items.find((c) => c.id === id);
  assert.deepEqual(card, { id, title: 'Summer', badgeLabel: 'Special Promo', description: 'Hot deal', promoCode: 'RIVERSIDE500', targetPackageId: 'overnight-family', validUntil: null, isActive: true, sortOrder: 5 });
  const [clog] = await logs(db, 'PROMO_CARD_CREATED');
  assert.deepEqual([clog.entity_type, clog.entity_id], ['promo_card', String(id)]);
  assert.equal((await boot(db)).promosTab.length, 3);

  assert.equal((await cPatch(db, token, { isActive: false, validUntil: '2027-01-31' }, id)).status, 200);
  assert.equal((await boot(db)).promosTab.length, 2);
  assert.equal((await cPatch(db, token, {}, id)).status, 200);
  assert.equal((await logs(db, 'PROMO_CARD_UPDATED')).length, 1);

  const unk = await cPatch(db, token, { targetPackageId: 'nope' }, id);
  assert.equal(unk.status, 422);
  assert.equal((await errOf(unk)).code, 'UNKNOWN_PACKAGE');
  const unkP = await cCreate(db, token, { title: 't', description: 'd', promoCode: 'NOPE99' });
  assert.equal((await errOf(unkP)).code, 'UNKNOWN_PROMO');
  assert.equal((await errOf(await cCreate(db, token, { title: 't', description: 'd', promoCode: '!!' }))).code, 'UNKNOWN_PROMO');
  for (const b of [{ title: '' }, { title: 't', description: 'd', badgeLabel: 'x'.repeat(41) }, { title: 't', description: 'd', sortOrder: 1001 }, { title: 't', description: 'd', validUntil: 'soon' }, { title: 't' }]) {
    assert.equal((await cCreate(db, token, b)).status, 422, JSON.stringify(b));
  }

  assert.equal((await cDel(db, token, undefined, id)).status, 200);
  assert.equal((await cDel(db, token, undefined, id)).status, 404);
  assert.equal((await cPatch(db, token, { title: 'x' }, id)).status, 404);
  assert.equal((await logs(db, 'PROMO_CARD_DELETED')).length, 1);
  assert.equal((await cards(db, token)).status, 200);
});

test('every endpoint stays within 10 D1 statements', async () => {
  const { db: raw, token } = await setup();
  const { id } = await (await create(raw, token, SUMMER)).json();
  const { id: cid } = await (await cCreate(raw, token, { title: 'a', description: 'b' })).json();
  const run = async (name, fn) => {
    const { db, counter } = countStatements(raw);
    const res = await call(fn.h, { ...fn.opts, env: makeEnv(db) });
    assert.ok(res.status < 300, `${name} ${res.status}`);
    assert.ok(counter.n <= 10, `${name}: ${counter.n}`);
  };
  const t = (h, method, path, body, pid) => ({ h, opts: o(raw, token, path, method, body, pid) });
  await run('GET promos', t(listPromos, 'GET', '/api/promos'));
  await run('POST promos', t(createPromo, 'POST', '/api/promos', { ...SUMMER, code: 'ANOTHER1' }));
  await run('PATCH promos', t(patchPromo, 'PATCH', '/api/promos/1', { discountValue: 30, isActive: false }, id));
  await run('PUT system', t(putSystem, 'PUT', '/api/promos/system', { enabled: false }));
  await run('GET cards', t(listCards, 'GET', '/api/promo-cards'));
  await run('POST cards', t(createCard, 'POST', '/api/promo-cards', { title: 'c', description: 'd', promoCode: 'SUMMER20', targetPackageId: 'day-tour' }));
  await run('PATCH cards', t(patchCard, 'PATCH', '/api/promo-cards/1', { promoCode: 'SUMMER20', targetPackageId: 'day-tour' }, cid));
  await run('DELETE cards', t(deleteCard, 'DELETE', '/api/promo-cards/1', undefined, cid));
  await run('DELETE promos', t(deletePromo, 'DELETE', '/api/promos/1', undefined, id));
});

test('validDays: created, listed as array, logged; PATCH null clears; resend is a no-op; [] -> 422', async () => {
  const { db, token } = await setup();
  const { id } = await (await create(db, token, { ...SUMMER, validDays: [7, 5, 6] })).json();
  const row = () => list(db, token).then((r) => r.json()).then((j) => j.items.find((p) => p.id === id));
  assert.deepEqual((await row()).validDays, [5, 6, 7]);
  assert.equal(JSON.parse((await logs(db, 'PROMO_CREATED'))[0].details_json).after.validDays, '5,6,7');
  assert.equal((await patch(db, token, { validDays: [5, 6, 7] }, id)).status, 200);
  assert.equal((await logs(db, 'PROMO_UPDATED')).length, 0);
  assert.equal((await patch(db, token, { validDays: null }, id)).status, 200);
  assert.equal((await row()).validDays, null);
  const res = await create(db, token, { ...SUMMER, code: 'EMPTYDAYS', validDays: [] });
  assert.equal(res.status, 422);
  assert.equal((await errOf(res)).code, 'VALIDATION');
});

test('quote checks validDays against the check-in weekday, not today', async () => {
  restore = fixedClock('2026-12-04T02:00:00.000Z'); // a Friday
  const { db, token } = await setup();
  await create(db, token, { ...SUMMER, validDays: [1] });
  const tue = (await quoteOf(db, { ...bookingBody({ checkInDate: '2026-12-08' }), promoCode: 'SUMMER20' }));
  assert.equal(tue.status, 422);
  const e = await errOf(tue);
  assert.equal(e.code, 'PROMO_INVALID');
  assert.equal(e.message, "This promo code isn't valid for that day.");
  const mon = await quoteOf(db, { ...bookingBody({ checkInDate: '2026-12-14' }), promoCode: 'SUMMER20' });
  assert.equal(mon.status, 200);
});
