import { ApiError } from './http.js';
import { v, invalid } from './validate.js';
import { manilaToday } from './dates.js';

export const isHandMonth = async (db, month) => !!(await db.prepare('SELECT 1 FROM past_months WHERE month = ?').bind(month).first());

// Throws unless `month` is a real 'YYYY-MM' before the current Manila month.
export function parseMonth(month) {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw invalid('month', 'must be a month like 2025-07');
  if (month >= manilaToday().slice(0, 7)) throw invalid('month', 'must be before the current month');
  return month;
}

export function parseBody(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw invalid('body', 'must be an object');
  const revenue = v.int(body.revenue, 'revenue', { min: 0, max: 100_000_000 });
  const expenses = v.int(body.expenses, 'expenses', { min: 0, max: 100_000_000 });
  if (!Array.isArray(body.packages) || body.packages.length > 30) throw invalid('packages', 'must be a list of at most 30 packages');
  const seen = new Set();
  const packages = body.packages.map((p) => {
    if (p === null || typeof p !== 'object') throw invalid('packages', 'must contain objects');
    const packageId = v.string(p.packageId, 'packages');
    if (seen.has(packageId)) throw invalid('packages', 'must not repeat a package');
    seen.add(packageId);
    return { packageId, bookings: v.int(p.bookings, 'packages', { min: 1, max: 10_000 }) };
  });
  return { revenue, expenses, packages };
}

const shape = (r, pkgs) => ({
  month: r.month, revenue: r.revenue, expenses: r.expenses,
  bookings: pkgs.reduce((n, p) => n + p.bookings, 0), packages: pkgs, updatedAt: r.updated_at,
});

// Every entered month, newest first. D1: 2 statements.
export async function listMonths(db, month = null) {
  const [rows, pk] = await Promise.all([
    db.prepare(`SELECT * FROM past_months ${month ? 'WHERE month = ?' : ''} ORDER BY month DESC`).bind(...(month ? [month] : [])).all(),
    db.prepare(
      `SELECT m.month, m.package_id, m.bookings, p.name FROM past_month_packages m JOIN packages p ON p.id = m.package_id
        ${month ? 'WHERE m.month = ?' : ''} ORDER BY p.sort_order, p.id`
    ).bind(...(month ? [month] : [])).all(),
  ]);
  return rows.results.map((r) => shape(r, pk.results.filter((x) => x.month === r.month).map((x) => ({ packageId: x.package_id, name: x.name, bookings: x.bookings }))));
}

export const monthHasBookings = async (db, month) =>
  !!(await db.prepare("SELECT 1 FROM bookings WHERE status = 'CONFIRMED' AND check_in_date BETWEEN ? AND ? LIMIT 1").bind(`${month}-01`, `${month}-31`).first());

export const MONTH_HAS_BOOKINGS = () => new ApiError(409, 'MONTH_HAS_BOOKINGS', 'This month already has bookings in the system');
