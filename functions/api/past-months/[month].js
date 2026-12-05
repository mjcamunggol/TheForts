// PUT    /api/past-months/:month -> create or replace. D1: read 1-2 + package check 1 + bookings check 1 + batch 3+N (N = packages) + re-read 2 + middleware 1-3 = worst case ~42 at 30 packages, under the free-tier 50.
// DELETE /api/past-months/:month -> D1: read 2 + batch 2 + middleware 1-3 = max 7.
import { ApiError, json, readJson } from '../../lib/http.js';
import { clientIp, requirePermission } from '../../lib/guard.js';
import { logStmt } from '../../lib/activity.js';
import { listMonths, MONTH_HAS_BOOKINGS, monthHasBookings, parseBody, parseMonth } from '../../lib/pastMonths.js';
import { clock } from '../../lib/clock.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Month not found');
const plain = (m) => m && { revenue: m.revenue, expenses: m.expenses, packages: m.packages.map(({ packageId, bookings }) => ({ packageId, bookings })) };

export async function onRequestPut(context) {
  const auth = requirePermission(context, 'analytics.past_months');
  const { request, env } = context;
  const db = env.DB;
  const month = parseMonth(context.params.month);
  const { revenue, expenses, packages } = parseBody(await readJson(request, { maxBytes: 8192 }));
  const [before] = await listMonths(db, month);
  const known = new Set((await db.prepare('SELECT id FROM packages').all()).results.map((p) => p.id));
  if (packages.some((p) => !known.has(p.packageId))) throw new ApiError(422, 'VALIDATION', 'packages contains an unknown package', { field: 'packages' });
  if (await monthHasBookings(db, month)) throw MONTH_HAS_BOOKINGS();
  const now = clock.now().toISOString();
  const uid = auth.user.id;
  await db.batch([
    db.prepare(
      `INSERT INTO past_months (month, revenue, expenses, created_by_user_id, updated_by_user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(month) DO UPDATE SET revenue = excluded.revenue, expenses = excluded.expenses, updated_by_user_id = excluded.updated_by_user_id, updated_at = excluded.updated_at`
    ).bind(month, revenue, expenses, uid, uid, now, now),
    db.prepare('DELETE FROM past_month_packages WHERE month = ?').bind(month),
    ...packages.map((p) => db.prepare('INSERT INTO past_month_packages (month, package_id, bookings) VALUES (?, ?, ?)').bind(month, p.packageId, p.bookings)),
    logStmt(db, {
      entityType: 'past_month', entityId: month, action: 'PAST_MONTH_SAVED', actor: auth.user, ip: clientIp(request),
      details: { before: plain(before) ?? null, after: { revenue, expenses, packages } },
    }),
  ]);
  return json({ item: (await listMonths(db, month))[0] });
}

export async function onRequestDelete(context) {
  const auth = requirePermission(context, 'analytics.past_months');
  const { request, env } = context;
  const db = env.DB;
  const month = parseMonth(context.params.month);
  const [before] = await listMonths(db, month);
  if (!before) throw notFound();
  const results = await db.batch([
    db.prepare('DELETE FROM past_months WHERE month = ?').bind(month),
    logStmt(db, {
      entityType: 'past_month', entityId: month, action: 'PAST_MONTH_DELETED', actor: auth.user, details: { before: plain(before) }, ip: clientIp(request),
      when: { sql: 'changes() > 0', params: [] },
    }),
  ]);
  if (results[0].meta.changes === 0) throw notFound();
  return json({ ok: true });
}
