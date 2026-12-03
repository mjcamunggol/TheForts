import { verifyRoleRequest } from '../../lib/auth.js';

export async function onRequestGet({ request, env }) {
  const auth = await verifyRoleRequest(request, env, ['admin']);
  if (!auth) return Response.json({ status: 'error', message: 'Unauthorized' }, { status: 401 });

  const url = new URL(request.url);
  const year = url.searchParams.get('year') || String(new Date().getFullYear());
  const month = url.searchParams.get('month') || 'all';
  const prefix = month === 'all' ? `${year}-` : `${year}-${String(month).padStart(2, '0')}`;

  const summary = await env.DB.prepare(
    `SELECT
      COUNT(*) FILTER (WHERE status IN ('Booked', 'Done')) AS confirmed_count,
      COUNT(*) FILTER (WHERE status = 'Reserved') AS pending_holds,
      COUNT(*) FILTER (WHERE status = 'Inquiry') AS event_inquiries,
      COUNT(*) FILTER (WHERE status = 'Canceled') AS canceled_count,
      COALESCE(SUM(total_rate) FILTER (WHERE status IN ('Booked', 'Done')), 0) AS package_revenue,
      COALESCE(SUM(on_site_addons_total) FILTER (WHERE status IN ('Booked', 'Done')), 0) AS addons_pos_revenue,
      COALESCE(SUM(room_upgrade_fee) FILTER (WHERE status IN ('Booked', 'Done')), 0) AS room_upgrade_revenue,
      COALESCE(SUM(discount_amount) FILTER (WHERE status IN ('Booked', 'Done')), 0) AS promo_discounts_given,
      COALESCE(SUM(down_payment_50) FILTER (WHERE status IN ('Booked', 'Done')), 0) AS deposits_collected,
      COALESCE(SUM(guest_count) FILTER (WHERE status IN ('Booked', 'Done')), 0) AS total_guests_hosted
     FROM bookings
     WHERE check_in_date LIKE ? || '%'`
  )
    .bind(prefix)
    .first();

  const expenseSummary = await env.DB.prepare(
    `SELECT COALESCE(SUM(amount), 0) AS total_expenses
     FROM expenses
     WHERE expense_date LIKE ? || '%'`
  )
    .bind(prefix)
    .first();

  const byPackage = await env.DB.prepare(
    `SELECT package_name, category,
            COUNT(*) AS bookings_count,
            SUM(total_rate + on_site_addons_total) AS revenue
     FROM bookings
     WHERE status IN ('Booked', 'Done') AND check_in_date LIKE ? || '%'
     GROUP BY package_name, category
     ORDER BY revenue DESC`
  )
    .bind(prefix)
    .all();

  const monthlySeries = await env.DB.prepare(
    `SELECT substr(check_in_date, 1, 7) AS ym,
            COUNT(*) AS bookings_count,
            SUM(total_rate + on_site_addons_total) AS gross_revenue
     FROM bookings
     WHERE status IN ('Booked', 'Done') AND check_in_date LIKE ? || '-%'
     GROUP BY ym
     ORDER BY ym ASC`
  )
    .bind(year)
    .all();

  const grossRevenue = Number(summary?.package_revenue || 0) + Number(summary?.addons_pos_revenue || 0);
  const totalExpenses = Number(expenseSummary?.total_expenses || 0);

  return Response.json({
    status: 'success',
    period: { year, month },
    kpis: {
      ...summary,
      gross_revenue: grossRevenue,
      total_expenses: totalExpenses,
      net_profit: grossRevenue - totalExpenses
    },
    byPackage: byPackage.results || [],
    monthlySeries: monthlySeries.results || []
  });
}
