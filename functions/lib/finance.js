import { invalid } from './validate.js';
import { manilaToday } from './dates.js';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const monthIndex = (m) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5)) - 1;
const monthAt = (i) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;

// Both params or neither; returns { from, to } (null when neither) or throws 422.
export function parseRange(q) {
  const from = q.get('from');
  const to = q.get('to');
  if (from === null && to === null) return { from: null, to: null };
  if (from === null || to === null) throw invalid('from', 'give both from and to, or neither');
  for (const [k, m] of [['from', from], ['to', to]]) if (!MONTH_RE.test(m)) throw invalid(k, 'must be a month like 2026-11');
  if (from > to) throw invalid('from', 'must not be after to');
  if (monthIndex(to) - monthIndex(from) >= 120) throw invalid('to', 'range is at most 120 months');
  return { from, to };
}

// One db.batch of 5 aggregates, merged in JS. D1: 5 statements.
export async function financeReport(db, { from, to }) {
  const lo = from ? `${from}-01` : '0000-01-01';
  const hi = to ? `${to}-31` : '9999-12-31';
  const [bk, bp, ex, pm, pp] = await db.batch([
    db.prepare(
      `SELECT substr(check_in_date, 1, 7) AS month, COUNT(*) AS n, SUM(final_price) AS revenue, SUM(upgrade_amount) AS upgrades, SUM(onsite_addons_total) AS pos
         FROM bookings WHERE status = 'CONFIRMED' AND check_in_date BETWEEN ? AND ? GROUP BY month`
    ).bind(lo, hi),
    db.prepare(
      `SELECT substr(b.check_in_date, 1, 7) AS month, b.package_id, p.name, COUNT(*) AS n, SUM(b.final_price) AS revenue
         FROM bookings b JOIN packages p ON p.id = b.package_id
        WHERE b.status = 'CONFIRMED' AND b.check_in_date BETWEEN ? AND ? GROUP BY month, b.package_id ORDER BY p.sort_order, p.id`
    ).bind(lo, hi),
    db.prepare(
      'SELECT substr(expense_date, 1, 7) AS month, COUNT(*) AS n, SUM(amount) AS total FROM expenses WHERE expense_date BETWEEN ? AND ? GROUP BY month'
    ).bind(lo, hi),
    db.prepare('SELECT month, revenue, expenses FROM past_months WHERE month BETWEEN ? AND ?').bind(lo.slice(0, 7), hi.slice(0, 7)),
    db.prepare(
      `SELECT m.month, m.package_id, m.bookings, p.name FROM past_month_packages m JOIN packages p ON p.id = m.package_id
        WHERE m.month BETWEEN ? AND ? ORDER BY p.sort_order, p.id`
    ).bind(lo.slice(0, 7), hi.slice(0, 7)),
  ]);
  const byMonth = (r) => new Map(r.results.map((x) => [x.month, x]));
  const bkM = byMonth(bk);
  const exM = byMonth(ex);
  const pmM = byMonth(pm);
  const dataMonths = [...bkM.keys(), ...exM.keys(), ...pmM.keys()].sort();
  if (!dataMonths.length && !from) return { years: [], months: [] };
  const first = from ?? dataMonths[0];
  const last = to ?? manilaToday().slice(0, 7);
  const years = [...new Set(dataMonths.map((m) => Number(m.slice(0, 4))))].sort((a, b) => b - a);

  const months = [];
  for (let i = monthIndex(first); i <= monthIndex(last); i++) {
    const month = monthAt(i);
    const hand = pmM.get(month);
    const b = bkM.get(month);
    if (hand) {
      const packages = pp.results.filter((x) => x.month === month).map((x) => ({ packageId: x.package_id, name: x.name, bookings: x.bookings, revenue: null }));
      months.push({
        month, source: 'hand', revenue: hand.revenue, upgrades: null, pos: null, expenses: hand.expenses, expenseCount: null,
        bookings: packages.reduce((n, p) => n + p.bookings, 0), ignoredBookings: b?.n ?? 0, packages,
      });
    } else {
      const e = exM.get(month);
      months.push({
        month, source: 'system', revenue: b?.revenue ?? 0, upgrades: b?.upgrades ?? 0, pos: b?.pos ?? 0, expenses: e?.total ?? 0, expenseCount: e?.n ?? 0,
        bookings: b?.n ?? 0, ignoredBookings: 0,
        packages: bp.results.filter((x) => x.month === month).map((x) => ({ packageId: x.package_id, name: x.name, bookings: x.n, revenue: x.revenue })),
      });
    }
  }
  return { years, months };
}
