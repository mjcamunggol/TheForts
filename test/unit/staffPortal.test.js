import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PERMISSIONS } from '../../functions/lib/permissions.js';
import { visibleTabs, groupPermissions, toggleGroup, needsSignIn, errorText, manilaMonth } from '../../src/admin/lib/portal.js';
import {
  stayBadge, payBadge, paidLine, completeWarning, gateAmountError, rejectReason, listQuery, kindOf, todoOf, cartSet,
} from '../../src/admin/lib/bookings.js';
import { monthGrid, shiftMonth, monthLabel, monthBars } from '../../src/admin/lib/calendar.js';
import { promoSummary, usedLabel } from '../../src/admin/lib/promos.js';

test('portal tabs and permissions', () => {
  const CARETAKER = ['operations.view', 'operations.update', 'operations.collectible', 'operations.complete', 'gatepass.validate', 'gatepass.accept', 'gatepass.reject', 'inventory.view', 'pos.add', 'payments.record_gate'];
  assert.deepEqual(visibleTabs(CARETAKER).map((t) => t.id), ['gatepass', 'arrivals', 'inventory']);
  assert.deepEqual(visibleTabs(PERMISSIONS.map((p) => p.key)).map((t) => t.id), ['reservations', 'gatepass', 'arrivals', 'inventory', 'promos', 'builder', 'analytics', 'users']);
  assert.equal(needsSignIn({ status: 401 }), true); assert.equal(needsSignIn({ status: 403 }), false);
  // Role editor sections follow the dashboard tabs; walk-in add-ons and gate payments sit with Arrivals, where they are used.
  const groups = groupPermissions(PERMISSIONS);
  assert.deepEqual(groups.map((g) => g.tab), ['Reservations', 'Reservations: Payments', 'Gatepass', 'Arrivals & Checklists', 'Add-ons & POS', 'Promo Codes & Promos', 'Website Builder', 'Financial Analytics & Reports', 'Users & Roles', 'Settings']);
  const arrivals = groups.find((g) => g.tab === 'Arrivals & Checklists').items.map((p) => p.key);
  assert.ok(arrivals.includes('pos.add') && arrivals.includes('payments.record_gate'));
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
  assert.equal(listQuery({ status: 'CONFIRMED', q: '', page: 2 }), '?status=CONFIRMED&page=2');
  assert.equal(listQuery({ status: 'COMPLETED' }), '?completed=1');
  assert.equal(listQuery({ status: 'PENDING', q: 'Reyes' }), '?status=PENDING&q=Reyes');
});

test('booking kinds and the pending to-do list', () => {
  assert.equal(kindOf({ status: 'CONFIRMED' }), 'booked');
  assert.equal(kindOf({ status: 'CONFIRMED', completedAt: 'x' }), 'completed');
  assert.equal(kindOf({ status: 'PENDING', category: 'resort' }), 'reserved');
  assert.equal(kindOf({ status: 'PENDING', category: 'events' }), 'inquiry');
  assert.equal(kindOf({ status: 'CANCELLED' }), 'cancelled');
  const now = Date.parse('2026-12-04T02:00:00Z');
  const hold = (ref, hours, more = {}) => ({ reference: ref, status: 'PENDING', category: 'resort', checkInDate: '2026-12-09', expiresAt: new Date(now + hours * 36e5).toISOString(), ...more });
  const todo = todoOf([
    { reference: 'BOOKED', status: 'CONFIRMED' },
    { reference: 'EVENT', status: 'PENDING', category: 'events', checkInDate: '2026-12-28', expiresAt: null, money: { priceOverridden: false } },
    { reference: 'QUOTED', status: 'PENDING', category: 'events', checkInDate: '2026-12-20', expiresAt: null, money: { priceOverridden: true } },
    hold('LATER', 21.5), hold('SOON', 16), hold('LATE', -1, { overdue: true }), hold('NOW', 0.5),
  ], now);
  assert.deepEqual(todo.map((t) => t.reference), ['LATE', 'NOW', 'SOON', 'LATER', 'QUOTED', 'EVENT']);
  assert.deepEqual(todo.map((t) => t.action), ['Hold ended · confirm or cancel', 'Deposit due · hold ends in under 1h', 'Deposit due · hold ends in 16h',
    'Deposit due · hold ends in 21h', 'Deposit due', 'Set the event price']);
  assert.deepEqual(todo.map((t) => t.urgent), [true, true, true, false, false, false]);
});

test('calendar bars run from check-in to check-out and stack in lanes', () => {
  const b = (reference, ci, co, more = {}) => ({ reference, status: 'CONFIRMED', checkInDate: ci[0], checkInTime: ci[1], checkOutDate: co[0], checkOutTime: co[1], ...more });
  const weeks = monthBars('2026-12', [
    b('A', ['2026-12-02', '14:00'], ['2026-12-03', '12:00']),
    b('B', ['2026-12-03', '14:00'], ['2026-12-04', '12:00'], { status: 'PENDING', category: 'resort' }),
    b('X', ['2026-12-03', '08:00'], ['2026-12-03', '17:00'], { status: 'CANCELLED' }),
    b('C', ['2026-11-29', '14:00'], ['2026-12-01', '12:00']),
    b('D', ['2026-12-05', '14:00'], ['2026-12-08', '12:00']),
    b('E', ['2026-12-31', '20:00'], ['2027-01-01', '05:00']),
  ]);
  // Dec 1 is a Tuesday: column 1 of week 0.
  assert.deepEqual(weeks[0].bars.map((x) => [x.ref, x.kind, x.lane, x.from, x.to, x.roundL, x.roundR]), [
    ['A', 'booked', 0, 2 + 14 / 24, 3.5, true, true],
    ['B', 'reserved', 1, 3 + 14 / 24, 4.5, true, true],
    ['C', 'booked', 0, 1, 1.5, false, true],
    ['D', 'booked', 0, 5 + 14 / 24, 7, true, false],
  ]);
  assert.deepEqual(weeks[1].bars.map((x) => [x.ref, x.from, x.to, x.roundL, x.roundR]), [['D', 0, 1.5, false, true]]);
  assert.equal(weeks[0].lanes, 2); assert.equal(weeks[1].lanes, 1);
  assert.deepEqual(weeks[4].bars.map((x) => [x.ref, +x.from.toFixed(4), x.to, x.roundR]), [['E', 3.8333, 4, false]]);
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
  assert.equal(usedLabel({ currentUses: 3, heldUses: 1, maxUses: 5 }), 'Used 2 of 5 · 1 on hold'); assert.equal(usedLabel({ currentUses: 2, heldUses: 2, maxUses: null }), 'Used 0× · 2 on hold');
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

test('stays past their check-out time join the to-do list until completed', () => {
  const now = Date.parse('2026-12-10T05:00:00Z'); // 1 PM in Manila
  const stay = (ref, out, more = {}) => ({ reference: ref, status: 'CONFIRMED', category: 'resort', checkInDate: '2026-12-09', checkOutDate: out[0], checkOutTime: out[1], completedAt: null, ...more });
  const todo = todoOf([
    stay('LEFT', ['2026-12-10', '12:00']),
    stay('STAYING', ['2026-12-10', '17:00']),
    stay('DONE', ['2026-12-09', '12:00'], { completedAt: 'x' }),
    stay('OLD', ['2026-12-08', '12:00'], { checkInDate: '2026-12-07' }),
    { reference: 'HOLD', status: 'PENDING', category: 'resort', checkInDate: '2026-12-20', expiresAt: new Date(now + 5 * 36e5).toISOString() },
  ], now);
  assert.deepEqual(todo.map((t) => [t.reference, t.action, t.ended]), [
    ['HOLD', 'Deposit due · hold ends in 5h', false],
    ['OLD', 'Stay ended · mark it completed', true],
    ['LEFT', 'Stay ended · mark it completed', true],
  ]);
});

test('newKey makes a valid idempotency key, also on phones without crypto.randomUUID', async () => {
  const { newKey } = await import('../../src/admin/lib/portal.js');
  const { IDEMPOTENCY_RE } = await import('../../functions/lib/payments.js');
  const real = crypto.randomUUID;
  try {
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
    const a = newKey();
    assert.match(a, IDEMPOTENCY_RE);
    assert.notEqual(a, newKey());
  } finally {
    Object.defineProperty(crypto, 'randomUUID', { value: real, configurable: true });
  }
  assert.match(newKey(), IDEMPOTENCY_RE);
});

test('cartSet adds, changes and removes walk-in add-on lines before saving', () => {
  let c = cartSet({}, 'FORTS-1', 'charcoal', 1);
  c = cartSet(c, 'FORTS-1', 'ice-pack', 2);
  assert.deepEqual(c, { 'FORTS-1': { charcoal: 1, 'ice-pack': 2 } });
  assert.deepEqual(cartSet(c, 'FORTS-1', 'charcoal', 99)['FORTS-1'].charcoal, 50);
  c = cartSet(c, 'FORTS-1', 'charcoal', 0);
  assert.deepEqual(c, { 'FORTS-1': { 'ice-pack': 2 } });
  assert.deepEqual(cartSet(c, 'FORTS-1', 'ice-pack', 0), {});
});
