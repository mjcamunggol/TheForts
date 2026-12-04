// GET /api/calendar?month=YYYY-MM  (calendar.view)
// D1 statements: 1 + middleware loadAuth 1-3 = max 4.
import { ApiError, json } from '../lib/http.js';
import { requirePermission } from '../lib/guard.js';
import { addDays } from '../lib/dates.js';
import { BOOKING_SELECT, bookingOut } from '../lib/bookingView.js';

export async function onRequestGet(context) {
  const auth = requirePermission(context, 'calendar.view');
  const month = new URL(context.request.url).searchParams.get('month') ?? '';
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new ApiError(422, 'VALIDATION', 'month is invalid', { field: 'month' });
  const start = `${month}-01`;
  const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  const monthEnd = `${month}-${String(lastDay).padStart(2, '0')}`;
  const { results } = await context.env.DB.prepare(
    `${BOOKING_SELECT} WHERE b.check_in_date <= ? AND b.check_out_date >= ? ORDER BY b.check_in_date, b.check_in_time LIMIT 500`
  ).bind(monthEnd, start).all();
  const byDate = new Map();
  const bookings = {};
  for (const row of results) {
    bookings[row.reference] = bookingOut(row, auth, { full: false });
    for (let d = row.check_in_date < start ? start : row.check_in_date; d <= row.check_out_date && d <= monthEnd; d = addDays(d, 1)) {
      if (!byDate.has(d)) byDate.set(d, []);
      byDate.get(d).push(row.reference);
    }
  }
  const days = [...byDate].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, refs]) => ({ date, refs }));
  return json({ month, days, bookings });
}
