import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readSheetRecords } from '../../scripts/lib/sheetParse.mjs';
import { planImport } from '../../scripts/lib/sheetImport.mjs';
import { buildImportSql, buildPlanReport, MIGRATED_NOTE_PREFIX } from '../../scripts/lib/sheetSql.mjs';
import { createTestDb } from '../helpers/d1.js';
import { bookingEnv, fixedClock, seedBooking } from '../helpers/booking.js';
import { FIXTURE, NOW, allPackages } from '../helpers/sheet.js';

let restore = () => {};
afterEach(() => restore());

const planOf = async (db, text = FIXTURE) => planImport(readSheetRecords(text, 'sample.csv').records, { packages: await allPackages(db), now: NOW });
const apply = async (db, text) => { const p = await planOf(db, text); await db.exec(buildImportSql(p, { now: NOW })); return p; };
const one = (db, sql, ...args) => db.prepare(sql).bind(...args).first();
const count = async (db, sql, ...args) => (await one(db, `SELECT COUNT(*) AS n FROM (${sql})`, ...args)).n;
const counts = async (db) => ({
  bookings: await count(db, 'SELECT 1 FROM bookings'),
  payments: await count(db, 'SELECT 1 FROM payments'),
  slots: await count(db, 'SELECT 1 FROM booking_slots'),
  logs: await count(db, "SELECT 1 FROM activity_log WHERE action = 'MIGRATED'"),
});
const bookingOf = (db, ref) => one(db, 'SELECT * FROM bookings WHERE reference = ?', ref);
const slotsOf = async (db, ref) => (await db.prepare(
  "SELECT s.slot_date || ':' || s.block AS k FROM booking_slots s JOIN bookings b ON b.id = s.booking_id WHERE b.reference = ? ORDER BY s.slot_date, s.block"
).bind(ref).all()).results.map((r) => r.k);

test('import creates one booking, payment and log row per reference', async () => {
  const db = createTestDb();
  const p = await apply(db);
  const c = await counts(db);
  assert.equal(c.bookings, p.rows.length);
  assert.equal(c.logs, p.rows.length);
  assert.equal(c.payments, p.rows.filter((r) => r.amountPaid > 0).length);
  assert.equal(c.slots, p.rows.reduce((n, r) => n + r.slotKeys.length, 0));
  for (const r of p.rows) {
    const b = await bookingOf(db, r.reference);
    assert.deepEqual(
      [b.status, b.package_id, b.check_in_date, b.check_out_date, b.nights, b.final_price, b.original_price, b.base_amount, b.discount_amount,
        b.required_deposit, b.amount_paid, b.payment_status, b.guest_name, b.completed_at, b.expires_at, b.source],
      [r.status, r.packageId, r.checkInDate, r.checkOutDate, r.nights, r.totalRate, r.totalRate, r.totalRate, 0,
        r.deposit, r.amountPaid, r.paymentStatus, r.guestName, r.completedAt, r.expiresAt, 'WEBSITE'], r.reference);
    assert.ok(b.internal_notes.startsWith(`${MIGRATED_NOTE_PREFIX} (original status ${r.sheetStatus}, sample.csv line ${r.line})`), r.reference);
    const live = ['PENDING', 'CONFIRMED'].includes(r.status) && !r.completedAt; // v2 clears the code on cancel, expiry and complete
    assert.equal(b.gatepass_code, live ? r.reference : null, r.reference);
  }
  const pay = await one(db, "SELECT * FROM payments WHERE idempotency_key = 'migrated:FORTS-900003'");
  assert.deepEqual([pay.amount, pay.method, pay.kind, pay.reference, pay.notes, pay.paid_on], [7999, 'MIGRATED', 'PAYMENT', '1234567890123', 'assumed from Sheet status', '2026-11-20']);
  assert.deepEqual(await slotsOf(db, 'FORTS-900007'), ['2026-12-30:NT', '2026-12-30:PM', '2026-12-31:AM']);
  assert.deepEqual(await slotsOf(db, 'FORTS-900008'), []);
});

test('applying the same SQL twice changes nothing', async () => {
  const db = createTestDb();
  const p = await planOf(db);
  const sql = buildImportSql(p, { now: NOW });
  await db.exec(sql);
  const first = await counts(db);
  await db.exec(sql);
  assert.deepEqual(await counts(db), first);
});

test('re-import after Booked→Canceled releases blocks and removes the payment', async () => {
  const db = createTestDb();
  await apply(db);
  assert.equal((await slotsOf(db, 'FORTS-900003')).length, 6);
  await apply(db, FIXTURE.replace(',Booked,resort,overnight-family,', ',Canceled,resort,overnight-family,'));
  const b = await bookingOf(db, 'FORTS-900003');
  assert.deepEqual([b.status, b.amount_paid, b.gatepass_code], ['CANCELLED', 0, null]);
  assert.deepEqual(await slotsOf(db, 'FORTS-900003'), []);
  assert.equal(await one(db, "SELECT * FROM payments WHERE idempotency_key = 'migrated:FORTS-900003'"), null);
  assert.equal(await count(db, "SELECT 1 FROM activity_log WHERE action = 'MIGRATED' AND entity_id = 'FORTS-900003'"), 1);
});

test('a v2 booking with the same reference is not overwritten', async () => {
  restore = fixedClock('2026-12-04T02:00:00.000Z');
  const db = createTestDb();
  const v2 = await seedBooking(db, bookingEnv(db));
  const before = await bookingOf(db, v2.reference);
  const beforeSlots = await slotsOf(db, v2.reference);
  await apply(db, FIXTURE.replace('FORTS-900001', v2.reference));
  const after = await bookingOf(db, v2.reference);
  assert.deepEqual(after, before);
  assert.deepEqual(await slotsOf(db, v2.reference), beforeSlots);
  assert.equal(await count(db, "SELECT 1 FROM activity_log WHERE action = 'MIGRATED' AND entity_id = ?", v2.reference), 0);
});

test('generated SQL has no BEGIN or COMMIT', async () => {
  const sql = buildImportSql(await planOf(createTestDb()), { now: NOW });
  assert.doesNotMatch(sql, /\b(BEGIN|COMMIT)\b/i);
  assert.match(sql, /^-- /);
});

test('plan report lists conflicts and unparseable rows and contains no guest names', async () => {
  const report = buildPlanReport(await planOf(createTestDb()));
  assert.match(report, /FORTS-900008.*2026-12-30:PM.*FORTS-900007/);
  assert.match(report, /sample\.csv.*11.*unknown PackageID "bogus"/);
  assert.match(report, /FORTS-900010/);
  assert.match(report, /\| Booked \| 4 \|/);
  assert.match(report, /\| CONFIRMED \| 5 \|/);
  assert.match(report, /TotalRate.*44,298/);
  assert.doesNotMatch(report, /Sample|Copy/);
});

test('re-import moves a block from one migrated booking to another even when the new holder comes first in the file', async () => {
  const db = createTestDb();
  const head = FIXTURE.split('\n')[0];
  const a = (status) => `FORTS-900101,11/21/2026 10:00:00,${status},resort,day-tour,Day Tour,12/20/2026,12/20/2026,12/20/2026,A Sample,a@example.com,09171230101,5,4500,2250,`;
  const b = 'FORTS-900102,11/22/2026 10:00:00,Booked,resort,day-tour,Day Tour,12/20/2026,12/20/2026,12/20/2026,B Sample,b@example.com,09171230102,5,4500,2250,';
  await apply(db, [head, b, a('Booked')].join('\n'));
  assert.deepEqual(await slotsOf(db, 'FORTS-900101'), ['2026-12-20:AM', '2026-12-20:PM']);
  assert.deepEqual(await slotsOf(db, 'FORTS-900102'), []);
  await apply(db, [head, b, a('Canceled')].join('\n'));
  assert.deepEqual(await slotsOf(db, 'FORTS-900101'), []);
  assert.deepEqual(await slotsOf(db, 'FORTS-900102'), ['2026-12-20:AM', '2026-12-20:PM']);
});

test('scrubContact leaves guest emails empty for a rehearsal on preview', async () => {
  const db = createTestDb();
  const p = await planOf(db);
  await db.exec(buildImportSql(p, { now: NOW, scrubContact: true }));
  assert.equal(await count(db, 'SELECT 1 FROM bookings WHERE guest_email IS NOT NULL'), 0);
  assert.equal((await bookingOf(db, 'FORTS-900003')).guest_phone, '09171230003');
  assert.match(buildImportSql(p, { now: NOW, scrubContact: true }), /guest emails left empty/);
});
