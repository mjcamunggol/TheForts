// GET /api/analytics/finance[?from=YYYY-MM&to=YYYY-MM] -> per-month money report. D1: 5 + middleware loadAuth 1-3 = max 8.
import { json } from '../../lib/http.js';
import { requirePermission } from '../../lib/guard.js';
import { financeReport, parseRange } from '../../lib/finance.js';

export async function onRequestGet(context) {
  requirePermission(context, 'analytics.finance');
  const range = parseRange(new URL(context.request.url).searchParams);
  return json(await financeReport(context.env.DB, range));
}
