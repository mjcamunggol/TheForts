import { test } from 'node:test';
import assert from 'node:assert/strict';
import { admissionWindow, verdictFor } from '../../functions/lib/gate.js';

const base = { status: 'CONFIRMED', amount_paid: 0, required_deposit: 0, expires_at: null, admission_id: null,
  check_in_date: '2026-12-10', check_in_time: '08:00', check_out_date: '2026-12-10', check_out_time: '17:00' };
const at = '2026-12-10T01:00:00.000Z'; // 09:00 Manila

test('window is check-in minus 2h to check-out, Manila time', () => {
  assert.deepEqual(admissionWindow(base), { opensAt: '2026-12-09T22:00:00.000Z', closesAt: '2026-12-10T09:00:00.000Z' });
});
test('NOT_FOUND when no row', () => assert.equal(verdictFor(null, at), 'NOT_FOUND'));
test('CANCELLED', () => assert.equal(verdictFor({ ...base, status: 'CANCELLED' }, at), 'CANCELLED'));
test('EXPIRED, and overdue PENDING', () => {
  assert.equal(verdictFor({ ...base, status: 'EXPIRED' }, at), 'EXPIRED');
  assert.equal(verdictFor({ ...base, status: 'PENDING', expires_at: '2026-12-10T00:00:00.000Z' }, at), 'EXPIRED');
});
test('NOT_CONFIRMED for a live PENDING', () => {
  assert.equal(verdictFor({ ...base, status: 'PENDING', expires_at: '2026-12-11T00:00:00.000Z' }, at), 'NOT_CONFIRMED');
});
test('ALREADY_ADMITTED beats OUTSIDE_WINDOW', () => {
  assert.equal(verdictFor({ ...base, admission_id: 1 }, '2026-12-20T00:00:00.000Z'), 'ALREADY_ADMITTED');
});
test('OUTSIDE_WINDOW before opening and after closing; ends included', () => {
  assert.equal(verdictFor(base, '2026-12-09T21:59:59.999Z'), 'OUTSIDE_WINDOW');
  assert.equal(verdictFor(base, '2026-12-09T22:00:00.000Z'), 'OK');
  assert.equal(verdictFor(base, '2026-12-10T09:00:00.000Z'), 'OK');
  assert.equal(verdictFor(base, '2026-12-10T09:00:00.001Z'), 'OUTSIDE_WINDOW');
});
test('night tour crosses midnight: 20:00 to 05:00 next day', () => {
  const night = { ...base, check_in_time: '20:00', check_out_date: '2026-12-11', check_out_time: '05:00' };
  assert.equal(verdictFor(night, '2026-12-10T09:59:00.000Z'), 'OUTSIDE_WINDOW'); // 17:59 Manila
  assert.equal(verdictFor(night, '2026-12-10T10:00:00.000Z'), 'OK'); // 18:00 Manila
  assert.equal(verdictFor(night, '2026-12-10T21:00:00.000Z'), 'OK'); // 05:00 Manila
  assert.equal(verdictFor(night, '2026-12-10T21:01:00.000Z'), 'OUTSIDE_WINDOW');
});
