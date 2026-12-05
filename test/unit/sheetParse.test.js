import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCsv, SHEET_COLUMNS, readSheetRecords, parseSheetDate, parseSheetTimestamp, parseMoney, extractPaymentRef,
} from '../../scripts/lib/sheetParse.mjs';

test('parseCsv keeps a multi-line quoted Notes cell as one field', () => {
  assert.deepEqual(parseCsv('a,b\r\n1,"line one\nline ""two"", ok"\r\n'), [['a', 'b'], ['1', 'line one\nline "two", ok']]);
});

test('parseCsv strips BOM and trailing blank lines', () => {
  assert.deepEqual(parseCsv('﻿a,b\n1,\n\n\r\n'), [['a', 'b'], ['1', '']]);
});

test('SHEET_COLUMNS are the 16 columns A–P in order', () => {
  assert.deepEqual(SHEET_COLUMNS, ['BookingID', 'Timestamp', 'Status', 'Category', 'PackageID', 'PackageName', 'CheckInDate',
    'CheckOutDate', 'OccupiedDates', 'GuestName', 'GuestEmail', 'GuestPhone', 'GuestCount', 'TotalRate', 'DownPayment50', 'Notes']);
});

const row = (ref, notes = '') => [ref, '12/1/2026 14:05:33', 'Booked', 'resort', 'day-tour', 'Day Tour', '12/10/2026', '12/10/2026',
  '12/10/2026', 'Juan Test', 'juan@example.com', '09171234567', '10', '4500', '2250', notes];
const csv = (rows) => rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');

test('readSheetRecords maps headers in any order and case', () => {
  const header = [...SHEET_COLUMNS].reverse().map((h) => h.toLowerCase().replace('id', ' ID'));
  const data = [...row('FORTS-900001', 'hi\nthere')].reverse();
  const { records, warnings } = readSheetRecords(csv([header, data]), 'main.csv');
  assert.deepEqual(warnings, []);
  assert.equal(records.length, 1);
  assert.deepEqual([records[0].file, records[0].line], ['main.csv', 2]);
  assert.equal(records[0].cells.BookingID, 'FORTS-900001');
  assert.equal(records[0].cells.Notes, 'hi\nthere');
  assert.equal(records[0].cells.GuestCount, '10');
});

test('readSheetRecords falls back to A–P with a warning when the first row is a booking', () => {
  const { records, warnings } = readSheetRecords(csv([row('FORTS-900001', 'a\nb'), row('FORTS-900002')]), 'archive.csv');
  assert.deepEqual(warnings, ['archive.csv: no header row, assumed columns A–P']);
  assert.deepEqual(records.map((r) => [r.line, r.cells.BookingID, r.cells.PackageID]), [[1, 'FORTS-900001', 'day-tour'], [3, 'FORTS-900002', 'day-tour']]);
});

test('parseSheetDate', () => {
  assert.equal(parseSheetDate('12/10/2026'), '2026-12-10');
  assert.equal(parseSheetDate('2026-12-10'), '2026-12-10');
  assert.equal(parseSheetDate('1/5/2027 14:00:00'), '2027-01-05');
  assert.equal(parseSheetDate('2026-02-30'), null);
  assert.equal(parseSheetDate('tomorrow'), null);
  assert.equal(parseSheetDate(''), null);
});

test('parseSheetTimestamp reads Manila wall time, or ISO with Z', () => {
  assert.equal(parseSheetTimestamp('12/1/2026 14:05:33'), '2026-12-01T06:05:33.000Z');
  assert.equal(parseSheetTimestamp('2026-12-01 9:05'), '2026-12-01T01:05:00.000Z');
  assert.equal(parseSheetTimestamp('2026-12-01T06:05:33.000Z'), '2026-12-01T06:05:33.000Z');
  assert.equal(parseSheetTimestamp('12/1/2026'), null);
  assert.equal(parseSheetTimestamp('2/30/2026 10:00'), null);
});

test('parseMoney', () => {
  assert.equal(parseMoney('₱7,999.00'), 7999);
  assert.equal(parseMoney('Php 4,500'), 4500);
  assert.equal(parseMoney('2250.5'), 2251);
  assert.equal(parseMoney(''), null);
  assert.equal(parseMoney('Custom Quote'), null);
});

test('extractPaymentRef', () => {
  assert.equal(extractPaymentRef('Paid. GCash Ref: 1234567890123\nSpecial Notes: none'), '1234567890123');
  assert.equal(extractPaymentRef('gcash/bank ref# ABC-12345'), 'ABC-12345');
  assert.equal(extractPaymentRef('Bank Ref. 9876'), '9876');
  assert.equal(extractPaymentRef('Special Notes: bring towels'), null);
  assert.equal(extractPaymentRef(''), null);
});

test('readSheetRecords refuses a header row that lacks expected columns', () => {
  const header = SHEET_COLUMNS.map((c) => (c === 'Notes' ? 'Special Notes' : c));
  assert.throws(() => readSheetRecords(csv([header, row('FORTS-900001')]), 'main.csv'), /main.csv: header row lacks Notes/);
});

test('an unclosed quote stops the import instead of swallowing the rows after it', () => {
  assert.throws(() => parseCsv('a,b\n1,"oops\n2,fine\n3,fine\n'), /unclosed quote.*line 2/);
  assert.throws(() => readSheetRecords('FORTS-100001,"x\nFORTS-100002,y\n', 'bookings.csv'), /bookings\.csv: unclosed quote.*line 1/);
});
