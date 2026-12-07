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

// One db.batch of 5 aggregates, merged in JS. D1: 5 statements. Month totals are summed from the per-package rows.
export async function financeReport(db, { from, to }) {
  const lo = from ? `${from}-01` : '0000-01-01';
  const hi = to ? `${to}-31` : '9999-12-31';
  const [bp, ex, pm, pp, yr] = await db.batch([
    db.prepare(
      `SELECT substr(b.check_in_date, 1, 7) AS month, b.package_id, p.name, COUNT(*) AS n, SUM(b.final_price) AS revenue,
              SUM(b.upgrade_amount) AS upgrades, SUM(b.onsite_addons_total) AS pos,
              SUM(CASE WHEN b.promo_code IS NOT NULL AND b.promo_code <> '' THEN 1 ELSE 0 END) AS promos, SUM(b.discount_amount) AS discount,
              group_concat(DISTINCT b.promo_code) AS codes, SUM(b.guest_count) AS guests, SUM(b.nights) AS nights
         FROM bookings b JOIN packages p ON p.id = b.package_id
        WHERE b.status = 'CONFIRMED' AND b.check_in_date BETWEEN ? AND ? GROUP BY month, b.package_id ORDER BY p.sort_order, p.id`
    ).bind(lo, hi),
    db.prepare(
      'SELECT substr(expense_date, 1, 7) AS month, category, COUNT(*) AS n, ROUND(SUM(amount), 2) AS total FROM expenses WHERE expense_date BETWEEN ? AND ? GROUP BY month, category ORDER BY total DESC, category'
    ).bind(lo, hi),
    db.prepare('SELECT month, revenue, expenses FROM past_months WHERE month BETWEEN ? AND ?').bind(lo.slice(0, 7), hi.slice(0, 7)),
    db.prepare(
      `SELECT m.month, m.package_id, m.bookings, p.name FROM past_month_packages m JOIN packages p ON p.id = m.package_id
        WHERE m.month BETWEEN ? AND ? ORDER BY p.sort_order, p.id`
    ).bind(lo.slice(0, 7), hi.slice(0, 7)),
    // Unbounded on purpose: `years` lists every year with data, whatever range was asked for.
    db.prepare(
      `SELECT substr(check_in_date, 1, 4) AS y FROM bookings WHERE status = 'CONFIRMED' UNION SELECT substr(expense_date, 1, 4) FROM expenses UNION SELECT substr(month, 1, 4) FROM past_months`
    ),
  ]);
  const byMonth = (r) => new Map(r.results.map((x) => [x.month, x]));
  const bkM = new Map();
  for (const x of bp.results) {
    const t = bkM.get(x.month) ?? { n: 0, revenue: 0, upgrades: 0, pos: 0 };
    for (const k of ['n', 'revenue', 'upgrades', 'pos']) t[k] += x[k];
    bkM.set(x.month, t);
  }
  const exM = new Map();
  for (const x of ex.results) {
    const t = exM.get(x.month) ?? { n: 0, total: 0, categories: [] };
    t.n += x.n;
    t.total = Math.round((t.total + x.total) * 100) / 100; // expense centavos: keep sums exact to the centavo
    t.categories.push({ category: x.category, count: x.n, total: x.total });
    exM.set(x.month, t);
  }
  const pmM = byMonth(pm);
  const dataMonths = [...bkM.keys(), ...exM.keys(), ...pmM.keys()].sort();
  if (!yr.results.length && !from) return { years: [], months: [] };
  const first = from ?? dataMonths[0];
  const last = to ?? manilaToday().slice(0, 7);
  const years = yr.results.map((x) => Number(x.y)).sort((a, b) => b - a);

  const months = [];
  for (let i = monthIndex(first); i <= monthIndex(last); i++) {
    const month = monthAt(i);
    const hand = pmM.get(month);
    const b = bkM.get(month);
    if (hand) {
      const packages = pp.results.filter((x) => x.month === month).map((x) => ({ packageId: x.package_id, name: x.name, bookings: x.bookings, revenue: null }));
      months.push({
        month, source: 'hand', revenue: hand.revenue, upgrades: null, pos: null, expenses: hand.expenses, expenseCount: null, expenseCategories: [],
        bookings: packages.reduce((n, p) => n + p.bookings, 0), ignoredBookings: b?.n ?? 0, packages,
      });
    } else {
      const e = exM.get(month);
      months.push({
        month, source: 'system', revenue: b?.revenue ?? 0, upgrades: b?.upgrades ?? 0, pos: b?.pos ?? 0, expenses: e?.total ?? 0, expenseCount: e?.n ?? 0,
        expenseCategories: e?.categories ?? [],
        bookings: b?.n ?? 0, ignoredBookings: 0,
        packages: bp.results.filter((x) => x.month === month).map((x) => ({
          packageId: x.package_id, name: x.name, bookings: x.n, revenue: x.revenue,
          promoBookings: x.promos, discount: x.discount, promoCodes: x.codes ? x.codes.split(',').sort() : [],
          guests: x.guests, nights: x.nights, extraRooms: x.upgrades, pos: x.pos,
        })),
      });
    }
  }
  return { years, months };
}
