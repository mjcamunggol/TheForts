import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSheetRecords } from '../../scripts/lib/sheetParse.mjs';
import { planImport } from '../../scripts/lib/sheetImport.mjs';
import { slotKeysFor } from '../../functions/lib/blocks.js';
import { FIXTURE, NOW, allPackages } from '../helpers/sheet.js';

const plan = async (text = FIXTURE) => planImport(readSheetRecords(text, 'sample.csv').records, { packages: await allPackages(), now: NOW });
const byRef = (p, ref) => p.rows.find((r) => r.reference === ref);

test('maps each Sheet status per spec §15', async () => {
  const p = await plan();
  const fresh = byRef(p, 'FORTS-900001');
  assert.deepEqual([fresh.status, fresh.expiresAt, fresh.createdAt], ['PENDING', '2026-12-06T02:00:00.000Z', '2026-12-05T02:00:00.000Z']);
  const stale = byRef(p, 'FORTS-900002');
  assert.equal(stale.status, 'EXPIRED');
  const booked = byRef(p, 'FORTS-900003');
  assert.deepEqual([booked.status, booked.confirmedAt, booked.completedAt], ['CONFIRMED', booked.createdAt, null]);
  assert.deepEqual([booked.nights, booked.checkInDate, booked.checkOutDate, booked.checkInTime, booked.checkOutTime], [2, '2026-12-24', '2026-12-26', '14:00', '12:00']);
  const done = byRef(p, 'FORTS-900004');
  assert.deepEqual([done.status, done.checkOutDate, done.completedAt], ['CONFIRMED', '2026-11-16', '2026-11-15T21:00:00.000Z']);
  const inquiry = byRef(p, 'FORTS-900005');
  assert.deepEqual([inquiry.status, inquiry.expiresAt, inquiry.category, inquiry.timeSlot], ['PENDING', null, 'events', 'event']);
  const cancelled = byRef(p, 'FORTS-900006');
  assert.deepEqual([cancelled.status, cancelled.cancelReason, cancelled.cancelledAt], ['CANCELLED', 'migrated, original status Canceled', cancelled.createdAt]);
  assert.equal(byRef(p, 'FORTS-900007').category, 'resort');
});

test('migrated payment amounts follow §18', async () => {
  const p = await plan();
  const pay = (ref) => { const r = byRef(p, ref); return [r.totalRate, r.deposit, r.amountPaid, r.paymentStatus]; };
  assert.deepEqual(pay('FORTS-900001'), [4500, 2250, 0, 'UNPAID']);
  assert.deepEqual(pay('FORTS-900003'), [15998, 7999, 7999, 'PARTIALLY_PAID']);
  assert.deepEqual(pay('FORTS-900004'), [7000, 3500, 7000, 'PAID']);
  assert.deepEqual(pay('FORTS-900005'), [0, 0, 0, 'UNPAID']);
  assert.deepEqual(pay('FORTS-900006'), [3000, 1500, 0, 'UNPAID']);
});

test('second staycation on the same night is a conflict and claims nothing', async () => {
  const p = await plan();
  assert.deepEqual(byRef(p, 'FORTS-900007').slotKeys, ['2026-12-30:PM', '2026-12-30:NT', '2026-12-31:AM']);
  assert.deepEqual(byRef(p, 'FORTS-900008').slotKeys, []);
  assert.deepEqual(p.conflicts, ['2026-12-30:PM', '2026-12-30:NT', '2026-12-31:AM'].map((slotKey) => ({ reference: 'FORTS-900008', slotKey, heldBy: 'FORTS-900007' })));
});

test('past and inactive rows claim no blocks; future active rows do', async () => {
  const p = await plan();
  for (const ref of ['FORTS-900002', 'FORTS-900004', 'FORTS-900006']) assert.deepEqual(byRef(p, ref).slotKeys, [], ref);
  assert.deepEqual(byRef(p, 'FORTS-900001').slotKeys, slotKeysFor('day', '2026-12-20', 1));
  assert.deepEqual(byRef(p, 'FORTS-900003').slotKeys, slotKeysFor('overnight', '2026-12-24', 2));
  assert.deepEqual(byRef(p, 'FORTS-900005').slotKeys, slotKeysFor('event', '2027-01-10', 1));
});

test('unknown package is unparseable with its file and line', async () => {
  const p = await plan();
  assert.equal(byRef(p, 'FORTS-900009'), undefined);
  assert.deepEqual(p.unparseable, [{ file: 'sample.csv', line: 11, reason: 'unknown PackageID "bogus"' }]);
});

test('other unparseable rows: bad reference, status and check-in date', async () => {
  const head = FIXTURE.split('\n')[0];
  const base = 'FORTS-900099,12/1/2026 10:00:00,Booked,resort,day-tour,Day Tour,12/20/2026,12/20/2026,12/20/2026,Z Sample,z@example.com,09171230099,5,4500,2250,';
  const rows = [base.replace('FORTS-900099', 'X-1'), base.replace('Booked', 'Maybe'), base.replace('12/20/2026,12/20', '12/40/2026,12/20')];
  const p = await plan([head, ...rows].join('\n'));
  assert.equal(p.rows.length, 0);
  assert.deepEqual(p.unparseable.map((u) => u.line), [2, 3, 4]);
  assert.match(p.unparseable[0].reason, /BookingID/);
  assert.match(p.unparseable[1].reason, /Status/);
  assert.match(p.unparseable[2].reason, /CheckInDate/);
});

test('"Cancelled" spelling is accepted', async () => {
  const p = await plan(FIXTURE.replace(',Canceled,', ',cancelled,'));
  assert.equal(byRef(p, 'FORTS-900006').status, 'CANCELLED');
});

test('duplicate reference keeps the last occurrence and is reported', async () => {
  const p = await plan();
  assert.equal(p.rows.filter((r) => r.reference === 'FORTS-900010').length, 1);
  assert.equal(byRef(p, 'FORTS-900010').guestName, 'New Copy');
  assert.deepEqual(p.duplicates, [{ reference: 'FORTS-900010', kept: { file: 'sample.csv', line: 13 }, dropped: { file: 'sample.csv', line: 12 } }]);
});

test('extracts the GCash reference from multi-line notes', async () => {
  const r = byRef(await plan(), 'FORTS-900003');
  assert.equal(r.paymentRef, '1234567890123');
  assert.equal(r.customerRemarks, 'Paid. GCash Ref: 1234567890123\nSpecial Notes: early check-in please');
  assert.equal(byRef(await plan(), 'FORTS-900001').customerRemarks, null);
});

test('bad guest count, phone, email and money become warnings, not rejections', async () => {
  const p = await plan();
  const fe = byRef(p, 'FORTS-900006');
  assert.deepEqual([fe.guestCount, fe.guestPhone, fe.guestEmail], [1, '12345', null]);
  assert.equal(fe.warnings.length, 3);
  const eva = byRef(p, 'FORTS-900005');
  assert.deepEqual(eva.warnings, ['TotalRate "Custom Quote" is not an amount; used 0', 'DownPayment50 is blank; used 0']);
  assert.deepEqual(byRef(p, 'FORTS-900003').warnings, []);
  assert.equal(byRef(p, 'FORTS-900003').guestPhone, '09171230003');
});

test('unparseable Timestamp falls back to check-in midnight Manila with a warning', async () => {
  const p = await plan(FIXTURE.replace('11/20/2026 9:00:00', 'sometime'));
  const r = byRef(p, 'FORTS-900003');
  assert.equal(r.createdAt, '2026-12-23T16:00:00.000Z');
  assert.ok(r.warnings.some((w) => /Timestamp/.test(w)));
});

test('a Reserved row with an unreadable Timestamp gets a 24 h hold from the import, not one lasting until its stay', async () => {
  const p = await plan(FIXTURE.replace('12/1/2026 10:00:00', 'Dec 1 10am'));
  const r = byRef(p, 'FORTS-900002');
  assert.equal(r.status, 'PENDING');
  assert.equal(r.expiresAt, new Date(NOW.getTime() + 24 * 3600 * 1000).toISOString());
  assert.ok(r.warnings.some((w) => /hold runs 24 h from the import/.test(w)), r.warnings.join('; '));
});

test('a Sheet email v2 would reject is left empty with a warning, and line breaks in GuestName collapse', async () => {
  const p = await plan(FIXTURE.replace('Cora Sample,cora@example.com', '"Cora\n  Sample",cora@example.com; ben@example.com'));
  const r = byRef(p, 'FORTS-900003');
  assert.deepEqual([r.guestName, r.guestEmail], ['Cora Sample', null]);
  assert.ok(r.warnings.some((w) => /GuestEmail .* is not an email/.test(w)), r.warnings.join('; '));
  assert.equal(byRef(await plan(FIXTURE.replace('cora@example.com', ' Cora@Example.com ')), 'FORTS-900003').guestEmail, 'cora@example.com');
});
