import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as get } from '../../functions/api/analytics/finance.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { call, staffCookie } from '../helpers/api.js';
import { bookingEnv, fixedClock, seedBooking } from '../helpers/booking.js';
import { addDays } from '../../functions/lib/dates.js';

let restore = () => {};
afterEach(() => restore());

async function setup(perms = ['analytics.finance'], now = '2026-12-06T02:00:00.000Z') {
  restore = fixedClock(now);
  const db = createTestDb();
  return { db, cookies: await staffCookie(db, perms), env: bookingEnv(db) };
}
const GET = ({ env, cookies }, qs = '') => call(get, { path: `/api/analytics/finance${qs}`, method: 'GET', env, cookies });
const row = (db, id) => db.prepare('SELECT final_price, upgrade_amount, onsite_addons_total FROM bookings WHERE id = ?').bind(id).first();
// Past dates are not bookable, so book a free future day, then move the check-in date back.
let day = 0;
async function seed(s, checkInDate, status = 'CONFIRMED', extra = {}) {
  const b = await seedBooking(s.db, s.env, { status, body: { checkInDate: addDays('2026-12-03', (day += 4)), nights: 1, guestCount: 4, ...extra } });
  await s.db.prepare('UPDATE bookings SET check_in_date = ? WHERE id = ?').bind(checkInDate, b.id).run();
  return b;
}
const expense = (db, date, amount, category = 'Other') =>
  db.prepare('INSERT INTO expenses (expense_date, category, amount) VALUES (?, ?, ?)').bind(date, category, amount).run();

test('system month sums confirmed bookings by check-in month', async () => {
  const s = await setup();
  const a = await seed(s, '2026-11-10', 'CONFIRMED', { packageId: 'overnight-family', nights: 2, guestCount: 8 });
  const b = await seed(s, '2026-11-18', 'CONFIRMED', { packageId: 'day-tour' });
  await seed(s, '2026-11-20', 'PENDING');
  await s.db.prepare('UPDATE bookings SET upgrade_amount = 300, onsite_addons_total = 150 WHERE id = ?').bind(a.id).run();
  await s.db.prepare('UPDATE bookings SET upgrade_amount = 200, onsite_addons_total = 50 WHERE id = ?').bind(b.id).run();
  const ra = await row(s.db, a.id);
  const rb = await row(s.db, b.id);
  const m = (await (await GET(s, '?from=2026-11&to=2026-11')).json()).months[0];
  assert.equal(m.source, 'system');
  assert.equal(m.revenue, ra.final_price + rb.final_price);
  assert.equal(m.bookings, 2);
  assert.equal(m.upgrades, 500);
  assert.equal(m.pos, 200);
  assert.equal(m.ignoredBookings, 0);
  assert.deepEqual(m.packages.map((p) => p.packageId).sort(), ['day-tour', 'overnight-family']);
  assert.equal(m.packages.find((p) => p.packageId === 'day-tour').revenue, rb.final_price);
  assert.ok(m.packages.every((p) => p.name && p.bookings === 1));
});

test('each package carries its detail figures for the pop-up', async () => {
  const s = await setup();
  const a = await seed(s, '2026-11-10', 'CONFIRMED', { packageId: 'day-tour', guestCount: 4 });
  const b = await seed(s, '2026-11-12', 'CONFIRMED', { packageId: 'day-tour', guestCount: 6 });
  await s.db.prepare("UPDATE bookings SET promo_code = 'SAVE10', discount_amount = 500, upgrade_amount = 1500, onsite_addons_total = 75 WHERE id = ?").bind(a.id).run();
  await s.db.prepare('UPDATE bookings SET onsite_addons_total = 25 WHERE id = ?').bind(b.id).run();
  const [m] = (await (await GET(s, '?from=2026-11&to=2026-11')).json()).months;
  const p = m.packages.find((x) => x.packageId === 'day-tour');
  assert.deepEqual(
    { promoBookings: p.promoBookings, discount: p.discount, promoCodes: p.promoCodes, guests: p.guests, nights: p.nights, extraRooms: p.extraRooms, pos: p.pos },
    { promoBookings: 1, discount: 500, promoCodes: ['SAVE10'], guests: 10, nights: 2, extraRooms: 1500, pos: 100 },
  );
});

test('expenses land in their expense_date month', async () => {
  const s = await setup();
  await expense(s.db, '2026-10-31', 1000);
  await expense(s.db, '2026-11-01', 2500);
  await expense(s.db, '2026-11-30', 500);
  const { months } = await (await GET(s, '?from=2026-10&to=2026-11')).json();
  assert.deepEqual(months.map((m) => [m.month, m.expenses, m.expenseCount]), [['2026-10', 1000, 1], ['2026-11', 3000, 2]]);
});

test('each month lists its expenses by category, biggest first', async () => {
  const s = await setup();
  await expense(s.db, '2026-11-02', 500, 'Water');
  await expense(s.db, '2026-11-03', 4000, 'Electricity');
  await expense(s.db, '2026-11-20', 700, 'Water');
  const [m] = (await (await GET(s, '?from=2026-11&to=2026-11')).json()).months;
  assert.deepEqual(m.expenseCategories, [{ category: 'Electricity', count: 1, total: 4000 }, { category: 'Water', count: 2, total: 1200 }]);
  assert.equal(m.expenses, 5200);
  assert.equal(m.expenseCount, 3);
});

test('hand month wins and reports ignoredBookings', async () => {
  const s = await setup(['analytics.finance', 'analytics.past_months']);
  const { onRequestPut: put } = await import('../../functions/api/past-months/[month].js');
  const res = await call(put, {
    path: '/api/past-months/2025-07', method: 'PUT', env: s.env, cookies: s.cookies, params: { month: '2025-07' },
    body: { revenue: 182000, expenses: 41000, packages: [{ packageId: 'overnight-family', bookings: 6 }] },
  });
  assert.equal(res.status, 200);
  const b = await seed(s, '2025-07-20'); // a later backdated booking
  assert.ok(b.id);
  await expense(s.db, '2025-07-05', 999);
  const m = (await (await GET(s, '?from=2025-07&to=2025-07')).json()).months[0];
  assert.equal(m.source, 'hand');
  assert.equal(m.revenue, 182000);
  assert.equal(m.expenses, 41000);
  assert.equal(m.upgrades, null);
  assert.equal(m.pos, null);
  assert.equal(m.expenseCount, null);
  assert.deepEqual(m.expenseCategories, []);
  assert.equal(m.bookings, 6);
  assert.equal(m.ignoredBookings, 1);
  assert.equal(m.packages[0].revenue, null);
  assert.ok(m.packages[0].name);
});

test('fills empty months and lists years', async () => {
  const s = await setup();
  await seed(s, '2026-11-10');
  await s.db.prepare("INSERT INTO past_months (month, revenue, expenses, created_at, updated_at) VALUES ('2025-07', 1, 1, 'x', 'x')").run();
  const r = await (await GET(s)).json();
  assert.equal(r.months.length, 18);
  assert.equal(r.months[0].month, '2025-07');
  assert.equal(r.months[17].month, '2026-12');
  assert.deepEqual(r.years, [2026, 2025]);
  assert.deepEqual(r.months[1], { month: '2025-08', source: 'system', revenue: 0, upgrades: 0, pos: 0, expenses: 0, expenseCount: 0, expenseCategories: [], bookings: 0, ignoredBookings: 0, packages: [] });
});

test('years ignores the requested range', async () => {
  const s = await setup();
  await expense(s.db, '2024-03-05', 100);
  await seed(s, '2026-11-10');
  const r = await (await GET(s, '?from=2026-11&to=2026-11')).json();
  assert.equal(r.months.length, 1);
  assert.deepEqual(r.years, [2026, 2024]);
});

test('range ends at the Manila month', async () => {
  const s = await setup(['analytics.finance'], '2026-12-31T17:00:00.000Z');
  await expense(s.db, '2026-12-01', 100);
  const r = await (await GET(s)).json();
  assert.equal(r.months.at(-1).month, '2027-01');
});

test('no data', async () => {
  const s = await setup();
  assert.deepEqual(await (await GET(s)).json(), { years: [], months: [] });
});

test('validates params', async () => {
  const s = await setup();
  for (const qs of ['?from=2026-01', '?to=2026-01', '?from=2026-05&to=2026-04', '?from=2026-13&to=2026-14', '?from=2016-01&to=2026-01', '?from=2026-1&to=2026-02']) {
    assert.equal((await GET(s, qs)).status, 422, qs);
  }
  assert.equal((await GET(s, '?from=2016-12&to=2026-11')).status, 200); // exactly 120 months
});

test('needs analytics.finance', async () => {
  const s = await setup(['analytics.bookings']);
  assert.equal((await GET(s)).status, 403);
});

test('queryCount: at most 8 D1 statements including middleware', async (t) => {
  const s = await setup();
  await s.db.prepare('UPDATE sessions SET last_seen_at = ?').bind('2000-01-01T00:00:00.000Z').run();
  const { db, counter } = countStatements(s.db);
  const res = await call(get, { path: '/api/analytics/finance', method: 'GET', env: bookingEnv(db), cookies: s.cookies });
  t.diagnostic(`finance: ${counter.n} statements`);
  assert.equal(res.status, 200);
  assert.ok(counter.n <= 8, `${counter.n} statements\n${counter.sql.join('\n')}`);
});

test('expense centavos add up exactly', async () => {
  const s = await setup();
  await expense(s.db, '2026-11-05', 0.1, 'Water');
  await expense(s.db, '2026-11-05', 0.2, 'Other');
  const [m] = (await (await GET(s, '?from=2026-11&to=2026-11')).json()).months;
  assert.equal(m.expenses, 0.3);
});
