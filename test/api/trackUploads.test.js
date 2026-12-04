import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as receipt } from '../../functions/api/public/track/receipt.js';
import { onRequestPost as waiver } from '../../functions/api/public/track/waiver.js';
import { onRequestGet as track } from '../../functions/api/public/track/index.js';
import { onRequestGet as view } from '../../functions/api/bookings/[ref]/receipts/[id].js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { call, staffCookie } from '../helpers/api.js';
import { gatepassHash } from '../../functions/lib/gatepass.js';
import { bookingEnv, fixedClock, seedBooking } from '../helpers/booking.js';

let restore;
beforeEach(() => { restore = fixedClock('2026-12-04T02:00:00.000Z'); });
afterEach(() => restore());

const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const PNG = [0x89, 0x50, 0x4e, 0x47];
const dataUrl = (head, size, mime = 'jpeg') => `data:image/${mime};base64,` + Buffer.from(Uint8Array.from({ length: size }, (_, i) => head[i] ?? 7)).toString('base64');

async function setup(opts) {
  const db = createTestDb();
  const env = bookingEnv(db);
  const b = await seedBooking(db, env, opts);
  return { db, env, b };
}
let n = 0; // fresh IP per call keeps the rate limit out of the way
const up = (env, body) => call(receipt, { path: '/api/public/track/receipt', body, env, ip: `9.9.9.${++n}` });
const ok = (b, over = {}) => ({ code: b.code, image: dataUrl(JPEG, 1024), method: 'GCASH', reference: 'ref1', ...over });

test('receipt upload stores the image', async () => {
  const { db, env, b } = await setup();
  const { db: cdb, counter } = countStatements(db);
  const res = await up({ ...env, DB: cdb }, ok(b));
  assert.equal(res.status, 201);
  assert.ok(counter.n <= 15, `statements: ${counter.n}`);
  assert.deepEqual(await res.json(), { receiptsUploaded: 1 });
  const cookies = await staffCookie(db, ['bookings.view', 'payments.view']);
  const id = await db.prepare('SELECT id FROM booking_receipts').first('id');
  const g = countStatements(db);
  const r = await call(view, { path: '/x', method: 'GET', env: { ...env, DB: g.db }, cookies, params: { ref: b.reference, id: String(id) } });
  assert.equal(r.status, 200);
  assert.ok(g.counter.n <= 10, `statements: ${g.counter.n}`);
  assert.equal(r.headers.get('Content-Type'), 'image/jpeg');
  assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [...Buffer.from(dataUrl(JPEG, 1024).split(',')[1], 'base64')]);
  const t = await (await call(track, { path: `/api/public/track?code=${b.code}`, method: 'GET', env })).json();
  assert.equal(t.receiptsUploaded, 1);
});

test('receipt rejects', async () => {
  const { db, env, b } = await setup();
  assert.equal((await up(env, ok(b, { image: dataUrl(JPEG, 153601) }))).status, 413);
  assert.equal((await up(env, ok(b, { image: dataUrl(PNG, 100) }))).status, 422);
  assert.equal((await up(env, ok(b, { image: 'data:text/html;base64,PGI+' }))).status, 422);
  assert.equal((await up(env, ok(b, { method: 'CASH' }))).status, 422);
  assert.equal((await up(env, ok(b, { code: 'AAAA-AAAA-AAAA' }))).status, 404);
  for (let i = 0; i < 5; i++) assert.equal((await up(env, ok(b))).status, 201);
  const sixth = await up(env, ok(b));
  assert.equal(sixth.status, 409);
  assert.equal((await sixth.json()).error.code, 'RECEIPT_LIMIT');
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM booking_receipts').first('n'), 5);
});

test('receipt on cancelled booking', async () => {
  const { env, b } = await setup({ status: 'CANCELLED' });
  assert.equal((await up(env, ok(b))).status, 404);
});

test('staff receipt view needs payments.view; purged row is 404', async () => {
  const { db, env, b } = await setup();
  await up(env, ok(b));
  const id = String(await db.prepare('SELECT id FROM booking_receipts').first('id'));
  const get = (cookies) => call(view, { path: '/x', method: 'GET', env, cookies, params: { ref: b.reference, id } });
  assert.equal((await get(await staffCookie(db, ['bookings.view'], 'a'))).status, 403);
  const cookies = await staffCookie(db, ['payments.view'], 'b');
  const lower = await call(view, { path: '/x', method: 'GET', env, cookies, params: { ref: ` ${b.reference.toLowerCase()} `, id } });
  assert.equal(lower.status, 200);
  await db.prepare("UPDATE booking_receipts SET data = NULL, purged_at = 'x'").run();
  assert.equal((await get(cookies)).status, 404);
});

test('waiver signs once', async () => {
  const { env, b } = await setup();
  const sign = (signerName) => call(waiver, { path: '/api/public/track/waiver', body: { code: b.code, signerName }, env });
  assert.equal((await sign('J')).status, 422);
  const { db: cdb, counter } = countStatements(env.DB);
  const res = await call(waiver, { path: '/api/public/track/waiver', body: { code: b.code, signerName: 'Juan Dela Cruz' }, env: { ...env, DB: cdb } });
  assert.equal(res.status, 200);
  assert.ok(counter.n <= 15, `statements: ${counter.n}`);
  assert.equal((await res.json()).waiverSignedAt, '2026-12-04T02:00:00.000Z');
  const t = await (await call(track, { path: `/api/public/track?code=${b.code}`, method: 'GET', env })).json();
  assert.equal(t.waiverSignerName, 'Juan Dela Cruz');
  const again = await sign('Someone Else');
  assert.equal(again.status, 409);
  assert.equal((await again.json()).error.code, 'ALREADY_SIGNED');
});

test('guest actor label', async () => {
  const { db, env, b } = await setup();
  await up(env, ok(b));
  const l = await db.prepare("SELECT * FROM activity_log WHERE action = 'RECEIPT_UPLOADED'").first();
  assert.equal(l.actor_label, 'guest');
  assert.equal(l.actor_user_id, null);
  assert.ok(!l.details_json.includes('data:'));
});

// Ruling P10: the gate itself, with the gatepass hash still present (seedBooking NULLs it for CANCELLED).
test('cancelled or overdue booking with a live hash is 404', async () => {
  const { db, env, b } = await setup();
  const hash = await gatepassHash(b.code);
  const sign = () => call(waiver, { path: '/api/public/track/waiver', body: { code: b.code, signerName: 'Juan' }, env });
  await db.prepare("UPDATE bookings SET status = 'CANCELLED', gatepass_hash = ? WHERE id = ?").bind(hash, b.id).run();
  assert.equal((await up(env, ok(b))).status, 404);
  assert.equal((await sign()).status, 404);
  await db.prepare("UPDATE bookings SET status = 'PENDING', expires_at = '2026-12-04T02:00:00.000Z' WHERE id = ?").bind(b.id).run();
  assert.equal((await up(env, ok(b))).status, 404);
  assert.equal((await sign()).status, 404);
  await db.prepare("UPDATE bookings SET expires_at = '2026-12-04T02:00:01.000Z' WHERE id = ?").bind(b.id).run();
  assert.equal((await up(env, ok(b))).status, 201); // not yet overdue
});

test('receipt cap holds when a concurrent upload takes the last slot', async () => {
  const { db, env, b } = await setup();
  for (let i = 0; i < 4; i++) await up(env, ok(b));
  const racing = { prepare: (q) => db.prepare(q), batch: async (stmts) => {
    await db.prepare("INSERT INTO booking_receipts (booking_id, mime, data, size, method, uploaded_at) VALUES (?, 'image/png', x'00', 1, 'BDO', 'now')").bind(b.id).run();
    return db.batch(stmts);
  } };
  const res = await up({ ...env, DB: racing }, ok(b));
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error.code, 'RECEIPT_LIMIT');
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM booking_receipts').first('n'), 5);
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM activity_log WHERE action = 'RECEIPT_UPLOADED'").first('n'), 4);
});
