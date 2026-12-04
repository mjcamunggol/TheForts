// Task 16: a PENDING hold whose deposit is recorded never auto-expires (owner decision, 2026-12-04).
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as create } from '../../functions/api/public/bookings.js';
import { onRequestPost as quote } from '../../functions/api/public/quote.js';
import { onRequestPost as confirm } from '../../functions/api/bookings/[ref]/confirm.js';
import { onRequestPatch as patch, onRequestGet as detail } from '../../functions/api/bookings/[ref].js';
import { onRequestGet as track } from '../../functions/api/public/track/index.js';
import { onRequestPost as receipt } from '../../functions/api/public/track/receipt.js';
import { onRequestPost as waiver } from '../../functions/api/public/track/waiver.js';
import { expireStmts, isOverdue } from '../../functions/lib/expiry.js';
import { stubFetch } from '../helpers/fetchStub.js';
import { createTestDb } from '../helpers/d1.js';
import { seedUser, call, sessionFor, cookieOf } from '../helpers/api.js';
import { bookingEnv, bookingBody, fixedClock, seedBooking } from '../helpers/booking.js';

const NOW = '2026-12-04T02:00:00.000Z';
const PAST = '2026-12-04T01:00:00.000Z';
let restore;
beforeEach(() => { restore = fixedClock(NOW); });
afterEach(() => restore());

// An overdue PENDING hold; `short` pesos below its required deposit is recorded.
async function setup(short = 0) {
  const db = createTestDb();
  const env = bookingEnv(db);
  const adminId = await seedUser(db, { username: 'owner', password: 'correct-horse-battery' });
  const admin = cookieOf(await sessionFor(db, adminId));
  const b = await seedBooking(db, env);
  const dep = (await db.prepare('SELECT required_deposit d FROM bookings WHERE id = ?').bind(b.id).first()).d;
  await db.prepare("INSERT INTO payments (booking_id, kind, amount, method, paid_on, created_at) VALUES (?, 'PAYMENT', ?, 'CASH', '2026-12-04', ?)").bind(b.id, dep - short, NOW).run();
  await db.prepare('UPDATE bookings SET amount_paid = ?, expires_at = ? WHERE id = ?').bind(dep - short, PAST, b.id).run();
  return { db, env, admin, b };
}
const status = async (db, id) => (await db.prepare('SELECT status FROM bookings WHERE id = ?').bind(id).first()).status;
const slotCount = async (db, id) => (await db.prepare('SELECT COUNT(*) c FROM booking_slots WHERE booking_id = ?').bind(id).first()).c;
const JPG = 'data:image/jpeg;base64,' + Buffer.from(Uint8Array.from({ length: 1024 }, (_, i) => [0xff, 0xd8, 0xff, 0xe0][i] ?? 7)).toString('base64');

test('isOverdue: covered deposit, short deposit, zero deposit', () => {
  const r = { status: 'PENDING', expires_at: PAST, amount_paid: 0, required_deposit: 100 };
  assert.equal(isOverdue(r, NOW), true);
  assert.equal(isOverdue({ ...r, amount_paid: 100 }, NOW), false);
  assert.equal(isOverdue({ ...r, amount_paid: 99 }, NOW), true);
  assert.equal(isOverdue({ ...r, amount_paid: 0, required_deposit: 0 }, NOW), true); // nothing recorded: not covered, even at zero deposit
});

test('sweep: covered hold is kept, one peso short is expired', async () => {
  const { db, b } = await setup(0);
  await db.batch(expireStmts(db, { now: NOW, ownerEmail: 'o@example.com' }));
  assert.equal(await status(db, b.id), 'PENDING');
  assert.equal(await slotCount(db, b.id), 6);
  assert.equal((await db.prepare("SELECT COUNT(*) c FROM email_outbox WHERE kind LIKE '%EXPIRED'").first()).c, 0);
  assert.equal((await db.prepare("SELECT COUNT(*) c FROM activity_log WHERE action = 'BOOKING_EXPIRED'").first()).c, 0);

  await db.prepare('UPDATE bookings SET amount_paid = required_deposit - 1 WHERE id = ?').bind(b.id).run();
  await db.batch(expireStmts(db, { now: NOW, ownerEmail: 'o@example.com' }));
  assert.equal(await status(db, b.id), 'EXPIRED');
  assert.equal(await slotCount(db, b.id), 0);
});

test('zero-deposit hold with nothing paid expires', async () => {
  const { db, b } = await setup(0);
  await db.prepare('UPDATE bookings SET amount_paid = 0, required_deposit = 0 WHERE id = ?').bind(b.id).run();
  await db.batch(expireStmts(db, { now: NOW, ownerEmail: null }));
  assert.equal(await status(db, b.id), 'EXPIRED');
});

test('paid overdue hold keeps its dates taken; a short one frees them', async () => {
  for (const [short, taken] of [[0, true], [1, false]]) {
    const { db, b } = await setup(short);
    const row = await db.prepare('SELECT check_in_date, nights FROM bookings WHERE id = ?').bind(b.id).first();
    const body = bookingBody({ checkInDate: row.check_in_date, nights: row.nights });
    const q = await (await call(quote, { path: '/api/public/quote', body, env: bookingEnv(db) })).json();
    assert.equal(q.available, !taken);
    const net = stubFetch(async () => Response.json({ success: true }));
    const res = await call(create, { path: '/api/public/bookings', body, env: bookingEnv(db) });
    net.restore();
    if (taken) assert.equal(res.status, 409);
    else assert.equal(res.status, 201);
  }
});

test('track: paid overdue hold is not overdue; receipt and waiver accepted', async () => {
  const { db, env, b } = await setup(0);
  const t = await (await call(track, { path: `/api/public/track?code=${b.code}`, method: 'GET', env })).json();
  assert.equal(t.status, 'PENDING');
  assert.equal((await call(receipt, { path: '/api/public/track/receipt', body: { code: b.code, image: JPG, method: 'GCASH', reference: 'r1' }, env, ip: '9.9.9.1' })).status, 201);
  assert.equal((await call(waiver, { path: '/api/public/track/waiver', body: { code: b.code, signerName: 'Juan' }, env })).status, 200);
  assert.equal(await status(db, b.id), 'PENDING');
});

test('staff detail: overdue false when covered, true when short', async () => {
  for (const [short, overdue] of [[0, false], [1, true]]) {
    const { env, admin, b } = await setup(short);
    const d = await (await call(detail, { path: `/api/bookings/${b.reference}`, method: 'GET', env, cookies: admin, params: { ref: b.reference } })).json();
    assert.equal((d.booking ?? d).overdue, overdue);
  }
});

// 12-11 overlaps the booking's own 12-10..12-12 blocks, so the inline expiry sweep considers it. The re-price raises the deposit, but amount_paid stays recorded.
test('edit moves a paid overdue hold onto overlapping blocks without self-expiry', async () => {
  const { db, env, admin, b } = await setup(0);
  const res = await call(patch, { path: `/api/bookings/${b.reference}`, method: 'PATCH', body: { checkInDate: '2026-12-11' }, env, cookies: admin, params: { ref: b.reference } });
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  assert.equal(await status(db, b.id), 'PENDING');
  assert.equal(await slotCount(db, b.id), 6);
});

test('confirm works on a paid overdue hold', async () => {
  const { db, env, admin, b } = await setup(0);
  const c = await call(confirm, { path: `/api/bookings/${b.reference}/confirm`, body: {}, env, cookies: admin, params: { ref: b.reference } });
  assert.equal(c.status, 200, JSON.stringify(await c.clone().json()));
  assert.equal(await status(db, b.id), 'CONFIRMED');
});
