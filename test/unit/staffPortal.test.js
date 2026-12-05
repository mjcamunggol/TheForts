import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PERMISSIONS } from '../../functions/lib/permissions.js';
import { visibleTabs, groupPermissions, toggleGroup, needsSignIn, errorText, manilaMonth } from '../../src/admin/lib/portal.js';
import {
  stayBadge, payBadge, paidLine, completeWarning, gateAmountError, rejectReason, listQuery,
} from '../../src/admin/lib/bookings.js';
import { monthGrid, shiftMonth, monthLabel } from '../../src/admin/lib/calendar.js';
import { promoSummary, usedLabel } from '../../src/admin/lib/promos.js';

test('portal tabs and permissions', () => {
  const CARETAKER = ['operations.view', 'operations.update', 'operations.collectible', 'operations.complete', 'gatepass.validate', 'gatepass.accept', 'gatepass.reject', 'inventory.view', 'pos.add', 'payments.record_gate'];
  assert.deepEqual(visibleTabs(CARETAKER).map((t) => t.id), ['gatepass', 'arrivals', 'inventory']);
  assert.deepEqual(visibleTabs(PERMISSIONS.map((p) => p.key)).map((t) => t.id), ['reservations', 'gatepass', 'arrivals', 'inventory', 'promos', 'builder', 'analytics', 'users']);
  assert.equal(needsSignIn({ status: 401 }), true); assert.equal(needsSignIn({ status: 403 }), false);
  assert.deepEqual(groupPermissions(PERMISSIONS).map((g) => g.tab).slice(0, 3), ['Reservations', 'Calendar', 'Payments']);
});

test('booking helpers', () => {
  const done = { completedAt: 'x', money: { amountPaid: 4750, outstanding: 2250 } };
  assert.deepEqual(stayBadge(done), { label: 'Completed', tone: 'done' });
  assert.deepEqual(stayBadge({ admission: { guestsAdmitted: 18 } }), { label: 'Arrived · 18 guests', tone: 'in' });
  assert.deepEqual(payBadge(done), { label: 'Partially paid · ₱2,250 due', tone: 'due' });
  assert.deepEqual(payBadge({ collectible: 0 }), { label: 'Paid', tone: 'ok' });
  assert.equal(payBadge({}), null);
  assert.equal(paidLine(done), 'Paid ₱4,750 · ₱2,250 unpaid');
  assert.equal(paidLine({ completedAt: 'x', collectible: 2250 }), null);
  assert.equal(completeWarning(done), '₱2,250 is still unpaid. Complete anyway?');
  assert.equal(completeWarning({ collectible: 0 }), null);
  for (const t of ['', '0', '-5', '2250.50', 'abc']) assert.equal(gateAmountError(t, 2250), 'Enter an amount in whole pesos.');
  assert.equal(gateAmountError('2251', 2250), 'The most you can record is ₱2,250.');
  assert.equal(gateAmountError('1000', 2250), null);
  assert.equal(rejectReason('Wrong date', '  Came on Dec 13.  '), 'Wrong date: Came on Dec 13.');
  assert.equal(rejectReason('Other', ''), 'Other');
  assert.equal(rejectReason('Other', 'x'.repeat(600)).length, 500);
  assert.equal(listQuery({ status: 'UNPAID', q: '', page: 2 }), '?unpaid=1&page=2');
  assert.equal(listQuery({ status: 'COMPLETED' }), '?completed=1');
  assert.equal(listQuery({ status: 'PENDING', q: 'Reyes' }), '?status=PENDING&q=Reyes');
});

test('calendar helpers', () => {
  const dec = monthGrid('2026-12');
  assert.equal(dec.length, 5); assert.deepEqual(dec[0], [null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
  assert.deepEqual(dec[4], ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', null, null, null]);
  assert.equal(monthGrid('2027-02').flat().filter(Boolean).length, 28);
  assert.equal(monthGrid('2026-11')[0][6], '2026-11-01'); // month starting on a Sunday
  assert.equal(shiftMonth('2026-12', 1), '2027-01'); assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.equal(monthLabel('2026-12'), 'December 2026');
});

test('promo helpers', () => {
  assert.equal(promoSummary({ maxUses: 50, validFrom: '2026-12-01', validUntil: '2026-12-31', validDays: [1, 2, 3, 4] }),
    'This code works for: first 50 bookings · stays checking in Dec 1–31, 2026 · check-in on Monday, Tuesday, Wednesday, Thursday.');
  assert.equal(promoSummary({ maxUses: null, validFrom: '2026-04-01', validUntil: '2026-05-31', validDays: null }), 'This code works for: stays checking in Apr 1 – May 31, 2026.');
  assert.equal(promoSummary({ maxUses: null, validFrom: '2026-12-01', validUntil: '2027-01-31', validDays: null }), 'This code works for: stays checking in Dec 1, 2026 – Jan 31, 2027.');
  assert.equal(promoSummary({ maxUses: null, validFrom: null, validUntil: '2027-03-31', validDays: null }), 'This code works for: stays checking in until Mar 31, 2027.');
  assert.equal(promoSummary({ maxUses: null, validFrom: null, validUntil: null, validDays: null }), 'No limits: this code works any day until you turn it off.');
  assert.equal(promoSummary({ maxUses: null, validFrom: '2026-12-01', validUntil: null, validDays: [3, 0, 9, 1] }), 'This code works for: stays checking in from Dec 1, 2026 · check-in on Monday, Wednesday.');
  assert.equal(usedLabel({ currentUses: 12, maxUses: null }), 'Used 12×'); assert.equal(usedLabel({ currentUses: 40, maxUses: 40 }), 'Used 40 of 40');
});

test('errorText follows the 403 ruling', () => {
  const err = (status, code, message) => ({ ok: false, status, error: { code, message } });
  assert.equal(errorText(err(403, 'FORBIDDEN', 'nope')), "You don't have permission to do that.");
  assert.equal(errorText(err(403, 'PROMO_USED', 'Code is in use')), 'Code is in use');
  assert.equal(errorText(err(422, 'INVALID_INPUT', 'Bad field')), 'Bad field');
});

test('manilaMonth uses the Manila calendar', () => {
  assert.equal(manilaMonth(new Date('2026-12-31T17:00:00Z')), '2027-01');
  assert.equal(manilaMonth(new Date('2026-12-31T15:59:00Z')), '2026-12');
});

test('toggleGroup checks every box in a category, or clears them when all are checked', () => {
  const keys = ['bookings.view', 'bookings.create'];
  assert.deepEqual(toggleGroup(['users.manage', 'bookings.view'], keys), ['users.manage', 'bookings.view', 'bookings.create']);
  assert.deepEqual(toggleGroup(['users.manage', 'bookings.view', 'bookings.create'], keys), ['users.manage']);
  assert.deepEqual(toggleGroup([], keys), keys);
});
