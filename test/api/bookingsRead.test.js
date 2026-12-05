import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as list } from '../../functions/api/bookings/index.js';
import { onRequestGet as detail } from '../../functions/api/bookings/[ref].js';
import { onRequestGet as activity } from '../../functions/api/bookings/[ref]/activity.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { seedUser, call, sessionFor, cookieOf, staffCookie } from '../helpers/api.js';
import { bookingEnv, fixedClock, seedBooking } from '../helpers/booking.js';

let restore;
beforeEach(() => { restore = fixedClock('2026-12-04T02:00:00.000Z'); });
afterEach(() => restore());

const get = (handler, db, path, cookies, params = {}, env = bookingEnv(db)) => call(handler, { path, method: 'GET', env, cookies, params });

const noMoney = (o) => !['money', 'collectible', 'finalPrice', 'amountPaid', 'outstanding'].some((k) => k in o);

async function setup() {
  const db = createTestDb();
  const env = bookingEnv(db);
  const adminId = await seedUser(db, { username: 'owner', password: 'correct-horse-battery' });
  const admin = cookieOf(await sessionFor(db, adminId));
  const a = await seedBooking(db, env, { body: { checkInDate: '2026-12-10' } });
  const b = await seedBooking(db, env, { body: { checkInDate: '2026-12-20', guestName: 'Maria Clara' } });
  const c = await seedBooking(db, env, { body: { checkInDate: '2026-12-15' } });
  return { db, env, admin, a, b, c };
}

test('list requires bookings.view', async () => {
  const { db } = await setup();
  assert.equal((await get(list, db, '/api/bookings')).status, 401);
  assert.equal((await get(list, db, '/api/bookings', await staffCookie(db, ['calendar.view']))).status, 403);
});

test('list filters and pages', async () => {
  const { db, a } = await setup();
  const view = await staffCookie(db, ['bookings.view']);
  let body = await (await get(list, db, '/api/bookings?status=PENDING&pageSize=2', view)).json();
  assert.equal(body.total, 3);
  assert.equal(body.items.length, 2);
  assert.deepEqual(body.items.map((i) => i.checkInDate), ['2026-12-10', '2026-12-15'], 'nearest stay first');
  assert.ok(body.items.every(noMoney), 'no money keys without payments.view');
  body = await (await get(list, db, `/api/bookings?q=${a.reference.toLowerCase()}`, view)).json();
  assert.equal(body.items.length, 1);
  body = await (await get(list, db, '/api/bookings?q=juan', view)).json();
  assert.equal(body.total, 2);
  for (const wild of ['%25', '_', '100%25']) {
    body = await (await get(list, db, `/api/bookings?q=${wild}`, view)).json();
    assert.equal(body.total, 0, `q=${wild} is matched literally`);
  }
  await db.prepare("UPDATE bookings SET check_in_date = '2026-11-01', check_out_date = '2026-11-02' WHERE id = ?").bind(a.id).run();
  body = await (await get(list, db, '/api/bookings', view)).json();
  assert.deepEqual(body.items.map((i) => i.checkInDate), ['2026-12-15', '2026-12-20', '2026-11-01'], 'past stays after upcoming ones');
  await db.prepare("UPDATE bookings SET status = 'EXPIRED' WHERE id = ?").bind(a.id).run();
  body = await (await get(list, db, '/api/bookings?status=EXPIRED', view)).json();
  assert.deepEqual(body.items.map((i) => i.reference), [a.reference]);
  assert.equal((await get(list, db, '/api/bookings?q=09170000000', view)).status, 403);
  assert.equal((await get(list, db, '/api/bookings?q=juan@example.com', view)).status, 403);
  const contact = await staffCookie(db, ['bookings.view', 'bookings.view_contact'], 'staff2');
  body = await (await get(list, db, '/api/bookings?q=09170000000', contact)).json();
  assert.equal(body.total, 3);
  body = await (await get(list, db, '/api/bookings?q=JUAN@example.com', contact)).json();
  assert.equal(body.total, 3);
});

test('list rejects bad filters', async () => {
  const { db, admin } = await setup();
  for (const qs of ['status=DONE', 'status=COMPLETED', 'pageSize=101', 'from=2026-13-01', 'paymentStatus=X', 'source=Y', 'category=z', 'page=0']) {
    const res = await get(list, db, `/api/bookings?${qs}`, admin);
    assert.equal(res.status, 422, qs);
    assert.equal((await res.json()).error.code, 'VALIDATION');
  }
});

test('detail gates money, contact and notes', async () => {
  const { db, admin, a } = await setup();
  await db.prepare('UPDATE bookings SET internal_notes = ? WHERE id = ?').bind('vip', a.id).run();
  const final = await db.prepare('SELECT final_price FROM bookings WHERE id = ?').bind(a.id).first('final_price');
  const view = await staffCookie(db, ['bookings.view']);
  let body = await (await get(detail, db, `/api/bookings/${a.reference}`, view, { ref: a.reference })).json();
  for (const k of ['money', 'guestPhone', 'internalNotes']) assert.equal(k in body.booking, false, k);
  assert.equal('payments' in body, false);
  body = await (await get(detail, db, `/api/bookings/${a.reference}`, admin, { ref: a.reference })).json();
  assert.equal(body.booking.money.finalPrice, final);
  assert.equal(body.booking.guestPhone, '09170000000');
  assert.equal(body.booking.internalNotes, 'vip');
  assert.deepEqual(body.payments, []);
  assert.deepEqual(body.receipts, []);
  assert.equal(body.redemption, null);
});

test('detail lists payments with username', async () => {
  const { db, env, admin } = await setup();
  const p = await seedBooking(db, env, { amountPaid: 500, body: { checkInDate: '2027-01-10' } });
  const body = await (await get(detail, db, `/api/bookings/${p.reference}`, admin, { ref: p.reference })).json();
  assert.equal(body.payments.length, 1);
  assert.equal(body.payments[0].amount, 500);
  assert.equal(body.booking.money.amountPaid, 500);
});

test('activity redacts details', async () => {
  const { db, admin, a } = await setup();
  const view = await staffCookie(db, ['bookings.view']);
  let body = await (await get(activity, db, `/api/bookings/${a.reference}/activity`, view, { ref: a.reference })).json();
  const created = body.items.find((i) => i.action === 'BOOKING_CREATED');
  assert.equal('finalPrice' in created.details, false);
  assert.equal(created.details.source, 'WEBSITE');
  body = await (await get(activity, db, `/api/bookings/${a.reference}/activity`, admin, { ref: a.reference })).json();
  assert.ok(body.items.find((i) => i.action === 'BOOKING_CREATED').details.finalPrice > 0);
  assert.equal(body.pageSize, 25);
});

test('unknown reference is 404', async () => {
  const { db, admin } = await setup();
  for (const h of [detail, activity]) {
    const res = await get(h, db, '/api/bookings/FORTS-000000', admin, { ref: 'FORTS-000000' });
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'NOT_FOUND');
  }
});

test('statement budgets', async () => {
  const { db, env, admin, a } = await setup();
  const run = async (h, path, params) => {
    const { db: cdb, counter } = countStatements(db);
    const res = await get(h, db, path, admin, params, { ...env, DB: cdb });
    assert.equal(res.status, 200);
    assert.ok(counter.n <= 10, `${path}: ${counter.n}`);
  };
  await run(list, '/api/bookings?q=juan');
  await run(detail, `/api/bookings/${a.reference}`, { ref: a.reference });
  await run(activity, `/api/bookings/${a.reference}/activity`, { ref: a.reference });
});

test('detail includes addons and admissions, money only with payments.view', async () => {
  const { db, env, admin, a } = await setup();
  const uid = await db.prepare('SELECT id FROM users WHERE username = ?').bind('owner').first('id');
  await db.prepare("INSERT INTO booking_addons (booking_id, item_key, label, qty, unit_price, line_total, added_by_user_id, created_at) VALUES (?, 'ice', 'Ice', 2, 50, 100, ?, '2026-12-04T01:00:00.000Z')").bind(a.id, uid).run();
  await db.batch([
    db.prepare("INSERT INTO gatepass_admissions (booking_id, action, guests_admitted, staff_user_id, created_at, reversed_at, reversed_by_user_id, reverse_reason) VALUES (?, 'ACCEPTED', 3, ?, '2026-12-04T01:00:00.000Z', '2026-12-04T01:05:00.000Z', ?, 'wrong pass')").bind(a.id, uid, uid),
    db.prepare("INSERT INTO gatepass_admissions (booking_id, action, guests_admitted, staff_user_id, created_at) VALUES (?, 'ACCEPTED', 4, ?, '2026-12-04T01:10:00.000Z')").bind(a.id, uid),
  ]);
  const body = await (await get(detail, db, `/api/bookings/${a.reference}`, admin, { ref: a.reference })).json();
  assert.deepEqual(body.addons, [{ id: 1, itemKey: 'ice', label: 'Ice', qty: 2, addedBy: 'owner', createdAt: '2026-12-04T01:00:00.000Z', unitPrice: 50, lineTotal: 100 }]);
  assert.deepEqual(body.admissions.map((x) => x.guestsAdmitted), [4, 3]);
  assert.equal(body.admissions[1].reversedBy, 'owner');
  assert.equal(body.admissions[1].reverseReason, 'wrong pass');
  const plain = await (await get(detail, db, `/api/bookings/${a.reference}`, await staffCookie(db, ['bookings.view']), { ref: a.reference })).json();
  assert.deepEqual(Object.keys(plain.addons[0]).sort(), ['addedBy', 'createdAt', 'id', 'itemKey', 'label', 'qty']);
  assert.equal(plain.admissions.length, 2);
});

test('completed and unpaid filters', async () => {
  let restoreDay = () => {};
  try {
    const db = createTestDb();
    const env = bookingEnv(db);
    const mk = async (checkInDate, finalPrice, paid, completed) => {
      const r = await seedBooking(db, env, { status: 'CONFIRMED', body: { checkInDate } });
      await db.prepare('UPDATE bookings SET final_price = ?, amount_paid = ?, onsite_addons_total = 0, completed_at = ? WHERE id = ?')
        .bind(finalPrice, paid, completed ? '2026-12-09T10:00:00.000Z' : null, r.id).run();
      return r.reference;
    };
    const A = await mk('2026-12-05', 2250, 0, true);
    const B = await mk('2026-12-09', 1000, 0, false);
    const C = await mk('2026-12-20', 2000, 1000, false);
    const D = await mk('2026-12-07', 1500, 1500, true);
    const refs = async (qs, cookies) => (await (await get(list, db, `/api/bookings?${qs}`, cookies)).json()).items.map((i) => i.reference).sort();
    restoreDay = fixedClock('2026-12-10T02:00:00.000Z'); // Manila 2026-12-10; seeded earlier because past dates are not bookable
    const pay = await staffCookie(db, ['bookings.view', 'payments.view']);
    assert.deepEqual(await refs('completed=1', pay), [A, D].sort());
    assert.deepEqual(await refs('unpaid=1', pay), [A, B].sort());
    assert.equal((await refs('completed=', pay)).length, 4);
    const listed = (await (await get(list, db, '/api/bookings', pay)).json()).items;
    assert.ok(listed.every((i) => i.money.priceOverridden === false), 'the to-do tells an unpriced event from one awaiting its deposit');
    const view = await staffCookie(db, ['bookings.view'], 'staff2');
    const res = await get(list, db, '/api/bookings?unpaid=1', view);
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error.code, 'FORBIDDEN');
    const bad = await get(list, db, '/api/bookings?completed=2', pay);
    assert.equal(bad.status, 422);
    const err = (await bad.json()).error;
    assert.equal(err.code, 'VALIDATION');
    assert.equal(err.details?.field ?? err.field, 'completed');
  } finally { restoreDay(); }
});

test('ended=1 lists confirmed stays checked out by today that are not completed', async () => {
  let restoreDay = () => {};
  try {
    const db = createTestDb();
    const env = bookingEnv(db);
    const mk = async (checkInDate, { status = 'CONFIRMED', completed = false } = {}) => {
      const r = await seedBooking(db, env, { status, body: { checkInDate, nights: 1 } });
      if (completed) await db.prepare("UPDATE bookings SET completed_at = '2026-12-09T10:00:00.000Z' WHERE id = ?").bind(r.id).run();
      return r.reference;
    };
    const past = await mk('2026-12-05');
    await mk('2026-12-07', { completed: true });
    const today = await mk('2026-12-09'); // overnight: checks out today, and the client compares the time
    const pending = await mk('2026-12-11', { status: 'PENDING' });
    await db.prepare("UPDATE bookings SET check_in_date = '2026-12-01', check_out_date = '2026-12-02' WHERE reference = ?").bind(pending).run();
    await mk('2026-12-13');
    restoreDay = fixedClock('2026-12-10T02:00:00.000Z');
    const view = await staffCookie(db, ['bookings.view']);
    const body = await (await get(list, db, '/api/bookings?ended=1&pageSize=100', view)).json();
    assert.deepEqual(body.items.map((i) => i.reference).sort(), [past, today].sort());
    assert.equal((await get(list, db, '/api/bookings?ended=2', view)).status, 422);
  } finally { restoreDay(); }
});
