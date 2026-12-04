import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as pay } from '../../functions/api/bookings/[ref]/payments.js';
import { onRequestPost as voidPay } from '../../functions/api/payments/[id]/void.js';
import { onRequestPost as confirm } from '../../functions/api/bookings/[ref]/confirm.js';
import { deliverDue } from '../../functions/lib/outbox.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { seedUser, callWithTasks, sessionFor, cookieOf, staffCookie } from '../helpers/api.js';
import { bookingEnv, fixedClock, seedBooking } from '../helpers/booking.js';
import { stubFetch } from '../helpers/fetchStub.js';

let restore;
let stub;
beforeEach(() => {
  restore = fixedClock('2026-12-04T02:00:00.000Z');
  stub = stubFetch(async () => new Response('{}', { status: 201 }));
});
afterEach(() => { restore(); stub.restore(); });

async function setup() {
  const db = createTestDb();
  const env = bookingEnv(db);
  const adminId = await seedUser(db, { username: 'owner', password: 'correct-horse-battery' });
  const admin = cookieOf(await sessionFor(db, adminId));
  return { db, env, admin };
}
const postPay = async (db, ref, cookies, body, { env = bookingEnv(db), headers = {} } = {}) => {
  const { res, settle } = await callWithTasks(pay, { path: `/api/bookings/${ref}/payments`, body, env, cookies, headers, params: { ref } });
  await settle();
  return res;
};
const postVoid = async (db, id, cookies, body = { reason: 'Entered by mistake' }, env = bookingEnv(db)) => {
  const { res, settle } = await callWithTasks(voidPay, { path: `/api/payments/${id}/void`, body, env, cookies, params: { id: String(id) } });
  await settle();
  return res;
};
const row = (db, id) => db.prepare('SELECT * FROM bookings WHERE id = ?').bind(id).first();
const outbox = (db, id) => db.prepare('SELECT * FROM email_outbox WHERE booking_id = ? ORDER BY id').bind(id).all().then((r) => r.results);
const code = async (res) => (await res.json()).error.code;

test('record payment updates totals and emails', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env);
  const res = await postPay(db, b.reference, admin, { amount: 2000, method: 'GCASH', reference: 'GC123' });
  assert.equal(res.status, 201);
  const out = await res.json();
  assert.equal(out.amountPaid, 2000);
  assert.equal(out.paymentStatus, 'PARTIALLY_PAID');
  assert.equal(out.payment.amount, 2000);
  assert.equal(out.payment.kind, 'PAYMENT');
  assert.equal(out.payment.paidOn, '2026-12-04');
  const guest = (await outbox(db, b.id)).find((o) => o.kind === 'GUEST_PAYMENT');
  assert.equal(guest.payment_id, out.payment.id);
  assert.ok((await outbox(db, b.id)).some((o) => o.kind === 'OWNER_PAYMENT'));
  const log = await db.prepare("SELECT * FROM activity_log WHERE action = 'PAYMENT_RECORDED'").first();
  assert.equal(log.entity_type, 'payment');
  assert.equal(log.entity_id, String(out.payment.id));
  await deliverDue(env, { bookingId: b.id });
  const mails = stub.calls.filter((c) => c.url.startsWith('https://api.brevo.com/')).map((c) => JSON.parse(c.init.body));
  const m = mails.find((x) => x.subject.startsWith('Payment received'));
  assert.ok(m.htmlContent.includes('₱2,000'));
});

test('full payment is PAID, refund reduces and is emailed as a refund', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env);
  const due = (await row(db, b.id)).final_price;
  let out = await (await postPay(db, b.reference, admin, { amount: due, method: 'BDO' })).json();
  assert.equal(out.paymentStatus, 'PAID');
  assert.equal(out.outstanding, 0);
  const res = await postPay(db, b.reference, admin, { kind: 'REFUND', amount: 500, method: 'GCASH' });
  assert.equal(res.status, 201);
  out = await res.json();
  assert.equal(out.amountPaid, due - 500);
  assert.equal(out.paymentStatus, 'PARTIALLY_PAID');
  await deliverDue(env, { bookingId: b.id });
  const subjects = stub.calls.map((x) => JSON.parse(x.init.body).subject);
  assert.ok(subjects.some((x) => x.startsWith('Refund recorded')), subjects.join('|'));
});

test('refund over paid', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env, { amountPaid: 1000 });
  const res = await postPay(db, b.reference, admin, { kind: 'REFUND', amount: 1001, method: 'CASH' });
  assert.equal(res.status, 422);
  assert.equal(await code(res), 'REFUND_EXCEEDS_PAID');
});

test('void recomputes and keeps CONFIRMED', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env);
  const dep = (await row(db, b.id)).required_deposit;
  const p = await (await postPay(db, b.reference, admin, { amount: dep, method: 'GCASH' })).json();
  const { res, settle } = await callWithTasks(confirm, { path: '/x', body: {}, env, cookies: admin, params: { ref: b.reference } });
  assert.equal(res.status, 200);
  await settle();
  const before = (await outbox(db, b.id)).length;
  const res2 = await postVoid(db, p.payment.id, admin);
  assert.equal(res2.status, 200);
  const out = await res2.json();
  assert.equal(out.amountPaid, 0);
  assert.equal(out.paymentStatus, 'UNPAID');
  assert.equal(out.reference, b.reference);
  assert.equal((await row(db, b.id)).status, 'CONFIRMED');
  assert.equal((await outbox(db, b.id)).length, before);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'PAYMENT_VOIDED'").first()).n, 1);
  const again = await postVoid(db, p.payment.id, admin);
  assert.equal(again.status, 409);
  assert.equal(await code(again), 'ALREADY_VOIDED');
  assert.equal((await postVoid(db, 99999, admin)).status, 404);
  assert.equal((await postVoid(db, 'abc', admin)).status, 404);
  assert.equal((await postVoid(db, p.payment.id, admin, { reason: 'x' })).status, 422);
});

test('gate-only role', async () => {
  const { db, env } = await setup();
  const b = await seedBooking(db, env, { status: 'CONFIRMED' });
  const gate = await staffCookie(db, ['bookings.view', 'payments.record_gate', 'operations.collectible']);
  const outstanding = (await row(db, b.id)).final_price;
  let res = await postPay(db, b.reference, gate, { amount: 100, method: 'BDO' });
  assert.equal(res.status, 422);
  assert.equal(await code(res), 'METHOD_NOT_ALLOWED');
  res = await postPay(db, b.reference, gate, { amount: outstanding + 1, method: 'CASH' });
  assert.equal(res.status, 422);
  assert.equal(await code(res), 'AMOUNT_EXCEEDS_BALANCE');
  res = await postPay(db, b.reference, gate, { kind: 'REFUND', amount: 10, method: 'CASH' });
  assert.equal(res.status, 403);
  res = await postPay(db, b.reference, gate, { amount: outstanding, method: 'CASH' });
  assert.equal(res.status, 201);
  const out = await res.json();
  assert.equal(out.collectible, 0);
  assert.ok(!('amountPaid' in out));
  const log = await db.prepare("SELECT details_json FROM activity_log WHERE action = 'PAYMENT_RECORDED'").first();
  assert.equal(JSON.parse(log.details_json).gate, true);
});

test('no permission and unauthenticated', async () => {
  const { db, env } = await setup();
  const b = await seedBooking(db, env);
  const none = await staffCookie(db, ['bookings.view']);
  assert.equal((await postPay(db, b.reference, none, { amount: 100, method: 'CASH' })).status, 403);
  assert.equal((await postPay(db, b.reference, {}, { amount: 100, method: 'CASH' })).status, 401);
});

test('idempotent retry', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env);
  const other = await seedBooking(db, env, { body: { checkInDate: '2026-12-20' } });
  const headers = { 'Idempotency-Key': 'key-12345678' };
  const r1 = await postPay(db, b.reference, admin, { amount: 700, method: 'CASH' }, { headers });
  const r2 = await postPay(db, b.reference, admin, { amount: 700, method: 'CASH' }, { headers });
  assert.equal(r1.status, 201);
  assert.equal(r2.status, 200);
  assert.equal((await r2.json()).payment.id, (await r1.json()).payment.id);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM payments WHERE booking_id = ?').bind(b.id).first()).n, 1);
  assert.equal((await outbox(db, b.id)).filter((o) => o.kind === 'GUEST_PAYMENT').length, 1);
  const r3 = await postPay(db, other.reference, admin, { amount: 700, method: 'CASH' }, { headers });
  assert.equal(r3.status, 409);
  assert.equal(await code(r3), 'IDEMPOTENCY_CONFLICT');
  const bad = await postPay(db, b.reference, admin, { amount: 700, method: 'CASH' }, { headers: { 'Idempotency-Key': 'short' } });
  assert.equal(bad.status, 422);
});

test('invalid state and input', async () => {
  const { db, env, admin } = await setup();
  const c = await seedBooking(db, env, { status: 'CANCELLED' });
  let res = await postPay(db, c.reference, admin, { amount: 100, method: 'CASH' });
  assert.equal(res.status, 409);
  assert.equal(await code(res), 'INVALID_STATE');
  const b = await seedBooking(db, env);
  for (const body of [
    { amount: 100, method: 'CASH', paidOn: '2026-12-05' },
    { amount: 100, method: 'CASH', paidOn: '2025-12-01' },
    { amount: 0, method: 'CASH' },
    { amount: 10000001, method: 'CASH' },
    { amount: 100, method: 'MIGRATED' },
    { amount: 100, method: 'CASH', kind: 'BOGUS' },
  ]) {
    res = await postPay(db, b.reference, admin, body);
    assert.equal(res.status, 422, JSON.stringify(body));
  }
  assert.equal((await postPay(db, 'FORTS-000000', admin, { amount: 100, method: 'CASH' })).status, 404);
});

test('budgets', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env);
  const { db: counted, counter } = countStatements(db);
  assert.equal((await postPay(db, b.reference, admin, { amount: 500, method: 'CASH' }, { env: bookingEnv(counted) })).status, 201);
  assert.ok(counter.n <= 15, `pay used ${counter.n}`);
  const id = (await db.prepare('SELECT MAX(id) AS id FROM payments').first()).id;
  const c2 = countStatements(db);
  assert.equal((await postVoid(db, id, admin, undefined, bookingEnv(c2.db))).status, 200);
  assert.ok(c2.counter.n <= 15, `void used ${c2.counter.n}`);
});

test('retry after cap or state would now fail still returns the original', async () => {
  const { db, env, admin } = await setup();
  const b = await seedBooking(db, env, { status: 'CONFIRMED' });
  const gate = await staffCookie(db, ['bookings.view', 'payments.record_gate', 'operations.collectible']);
  const due = (await row(db, b.id)).final_price;
  const headers = { 'Idempotency-Key': 'gate-key-1234' };
  const r1 = await postPay(db, b.reference, gate, { amount: due, method: 'CASH' }, { headers });
  const r2 = await postPay(db, b.reference, gate, { amount: due, method: 'CASH' }, { headers });
  assert.equal(r1.status, 201);
  assert.equal(r2.status, 200);
  const o2 = await r2.json();
  assert.equal(o2.payment.id, (await r1.json()).payment.id);
  assert.equal(o2.collectible, 0);
  assert.ok(!('amountPaid' in o2));
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM payments WHERE booking_id = ?').bind(b.id).first()).n, 1);

  const rh = { 'Idempotency-Key': 'refund-key-1234' };
  const f1 = await postPay(db, b.reference, admin, { kind: 'REFUND', amount: due, method: 'CASH' }, { headers: rh });
  const f2 = await postPay(db, b.reference, admin, { kind: 'REFUND', amount: due, method: 'CASH' }, { headers: rh });
  assert.equal(f1.status, 201);
  assert.equal(f2.status, 200);
  assert.equal((await f2.json()).payment.id, (await f1.json()).payment.id);

  const other = await staffCookie(db, ['payments.record', 'payments.view'], 'staff2');
  const c = await postPay(db, b.reference, other, { amount: due, method: 'CASH' }, { headers });
  assert.equal(c.status, 409);
  assert.equal(await code(c), 'IDEMPOTENCY_CONFLICT');
});
