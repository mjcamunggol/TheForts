import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allTimeRange, yearRange, roundToMonths, monthsIn, summarize, bars } from '../../src/admin/lib/finance.js';

const sys = (month, o = {}) => ({ month, source: 'system', revenue: 0, upgrades: 0, pos: 0, expenses: 0, expenseCount: 0, bookings: 0, ignoredBookings: 0, packages: [], ...o });
const hand = (month, o = {}) => ({ month, source: 'hand', revenue: 0, upgrades: null, pos: null, expenses: 0, expenseCount: null, bookings: 0, ignoredBookings: 0, packages: [], ...o });

test('net never adds upgrades twice', () => {
  assert.equal(summarize([sys('2026-01', { revenue: 100000, upgrades: 8000, pos: 5000, expenses: 30000 })]).net, 75000);
});

test('all-hand range shows no upgrades', () => {
  const s = summarize([hand('2025-01', { revenue: 10, expenses: 4 })]);
  assert.equal(s.upgradesAndPos, null);
  assert.equal(s.allHand, true);
  assert.equal(s.net, 6);
});

test('mixed range', () => {
  const s = summarize([hand('2025-01', { ignoredBookings: 1 }), sys('2025-02', { upgrades: 200, pos: 300, ignoredBookings: 2 })]);
  assert.equal(s.upgradesAndPos, 500);
  assert.equal(s.ignoredBookings, 3);
  assert.equal(s.allHand, false);
});

test('range helpers', () => {
  assert.deepEqual(yearRange(2026, '2026-12'), { from: '2026-01', to: '2026-12' });
  assert.deepEqual(yearRange(2027, '2027-01'), { from: '2027-01', to: '2027-01' });
  assert.deepEqual(roundToMonths('2025-12-15', '2026-01-10'), { from: '2025-12', to: '2026-01' });
  assert.deepEqual(roundToMonths('2026-01-10', '2025-12-15'), { from: '2025-12', to: '2026-01' });
  assert.deepEqual(roundToMonths('2026-12-01', '2027-03-31', '2026-12'), { from: '2026-12', to: '2026-12' }, 'future months never show');
  assert.deepEqual(roundToMonths('2027-01-01', '2027-03-31', '2026-12'), { from: '2026-12', to: '2026-12' });
  assert.equal(allTimeRange([]), null);
  const ms = [sys('2025-01'), sys('2025-02'), sys('2025-03')];
  assert.deepEqual(allTimeRange(ms), { from: '2025-01', to: '2025-03' });
  assert.deepEqual(monthsIn(ms, { from: '2025-02', to: '2025-03' }).map((m) => m.month), ['2025-02', '2025-03']);
});

test('packages merge across months', () => {
  const s = summarize([
    sys('2025-01', { packages: [{ packageId: 'a', name: 'A', bookings: 1, revenue: 100 }, { packageId: 'b', name: 'B', bookings: 5, revenue: 500 }] }),
    hand('2025-02', { packages: [{ packageId: 'a', name: 'A', bookings: 2, revenue: null }] }),
    sys('2025-03', { packages: [{ packageId: 'b', name: 'B', bookings: 1, revenue: 50 }] }),
  ]);
  assert.deepEqual(s.packages.map(({ name, bookings, revenue }) => ({ name, bookings, revenue })), [{ name: 'B', bookings: 6, revenue: 550 }, { name: 'A', bookings: 3, revenue: null }]);
});

test('expense categories merge across months; hand-entered months count as one total', () => {
  const s = summarize([
    sys('2025-01', { expenses: 900, expenseCategories: [{ category: 'Water', count: 1, total: 400 }, { category: 'Staff', count: 1, total: 500 }] }),
    hand('2025-02', { expenses: 3000 }),
    sys('2025-03', { expenses: 300, expenseCategories: [{ category: 'Water', count: 2, total: 300 }] }),
  ]);
  assert.deepEqual(s.expenseCategories, [{ category: 'Water', count: 3, total: 700 }, { category: 'Staff', count: 1, total: 500 }]);
  assert.equal(s.handExpenses, 3000);
});

test('package details add up across months; hand-entered bookings are counted apart', () => {
  const d = (o) => ({ promoBookings: 0, discount: 0, promoCodes: [], guests: 0, nights: 0, extraRooms: 0, pos: 0, ...o });
  const s = summarize([
    sys('2025-01', { packages: [{ packageId: 'a', name: 'A', bookings: 2, revenue: 200, ...d({ promoBookings: 1, discount: 50, promoCodes: ['X'], guests: 9, nights: 2, extraRooms: 1500, pos: 40 }) }] }),
    hand('2025-02', { packages: [{ packageId: 'a', name: 'A', bookings: 3, revenue: null }] }),
    sys('2025-03', { packages: [{ packageId: 'a', name: 'A', bookings: 1, revenue: 100, ...d({ promoBookings: 1, discount: 20, promoCodes: ['X', 'Y'], guests: 4, nights: 1 }) }] }),
  ]);
  const [a] = s.packages;
  assert.deepEqual(
    { bookings: a.bookings, handBookings: a.handBookings, sysRevenue: a.sysRevenue, promoBookings: a.promoBookings, discount: a.discount, promoCodes: a.promoCodes, guests: a.guests, nights: a.nights, extraRooms: a.extraRooms, pos: a.pos },
    { bookings: 6, handBookings: 3, sysRevenue: 300, promoBookings: 2, discount: 70, promoCodes: ['X', 'Y'], guests: 13, nights: 3, extraRooms: 1500, pos: 40 },
  );
});

test('bars carry the four card figures per month; net uses POS only (extra rooms are inside revenue)', () => {
  assert.deepEqual(bars([hand('2025-07', { revenue: 9, expenses: 4 })]), [{ month: '2025-07', label: 'Jul', yearLabel: '2025', revenue: 9, addons: null, expenses: 4, net: 5, hand: true }]);
  assert.deepEqual(bars([sys('2025-08', { revenue: 1000, upgrades: 300, pos: 50, expenses: 1200 })]), [{ month: '2025-08', label: 'Aug', yearLabel: '2025', revenue: 1000, addons: 350, expenses: 1200, net: -150, hand: false }]);
});

test('reportHeading is safe before load and covers every view', async () => {
  const { reportHeading } = await import('../../src/admin/lib/finance.js');
  assert.equal(reportHeading(null, null, []), '');
  assert.equal(reportHeading({ kind: 'year', year: 2026 }, null, []), 'Annual Financial Report — 2026');
  assert.equal(reportHeading({ kind: 'all' }, null, ['2025-07', '2026-03']), 'All-Time Financial Report (Jul 2025 – Mar 2026)');
  assert.equal(reportHeading({ kind: 'all' }, null, []), 'All-Time Financial Report');
  assert.equal(reportHeading({ kind: 'year', year: 2026 }, '2026-03', []), 'March 2026 Financial Report');
  assert.equal(reportHeading({ kind: 'custom', from: '2025-12', to: '2026-01' }, null, []), 'Dec 2025 – Jan 2026 Financial Report');
  assert.equal(reportHeading({ kind: 'custom', from: '2025-12', to: '2025-12' }, null, []), 'Dec 2025 Financial Report');
});

test('periodName: the picked year or range when no month is clicked, the month when one is', async () => {
  const { periodName } = await import('../../src/admin/lib/finance.js');
  assert.equal(periodName(null, null, []), '');
  assert.equal(periodName({ kind: 'year', year: 2026 }, null, ['2026-12']), '2026');
  assert.equal(periodName({ kind: 'year', year: 2026 }, '2026-12', ['2026-12']), 'December 2026');
  assert.equal(periodName({ kind: 'all' }, null, ['2025-07', '2026-03']), 'All time');
  assert.equal(periodName({ kind: 'custom', from: '2025-12', to: '2026-01' }, null, []), 'Dec 2025 – Jan 2026');
  assert.equal(periodName({ kind: 'custom', from: '2025-12', to: '2025-12' }, null, []), 'Dec 2025');
});
