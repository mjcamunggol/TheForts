// GET /api/exports/backup.json -> { tables }; ?table=&cursor=<last rowid> -> { table, rows, nextCursor }. Admin (system role) only.
import { ApiError, json } from '../../lib/http.js';
import { requireAuth } from '../../lib/guard.js';

const PAGE = 500;
// Never add sessions, recovery_codes, auth_challenges or rate_limits: they hold secrets.
const TABLES = ['roles', 'role_permissions', 'users', 'auth_events', 'packages', 'site_config', 'inventory_items', 'promo_codes', 'promos_tab',
  'bookings', 'booking_slots', 'booking_addons', 'booking_receipts', 'payments', 'promo_redemptions', 'expenses', 'past_months',
  'past_month_packages', 'gatepass_admissions', 'activity_log', 'email_outbox'];
const COLUMNS = {
  users: 'id, username, display_name, email, role_id, password_salt, password_iterations, is_active, must_change_password, created_at, updated_at',
  booking_receipts: 'id, booking_id, mime, size, uploaded_at, purged_at',
};

export async function onRequestGet(context) {
  const auth = requireAuth(context);
  if (!auth.role.is_system) throw new ApiError(403, 'FORBIDDEN', 'You do not have permission');
  const q = new URL(context.request.url).searchParams;
  const table = q.get('table');
  if (table === null) return json({ tables: TABLES });
  if (!TABLES.includes(table)) throw new ApiError(422, 'VALIDATION', 'table is invalid', { field: 'table' });
  const cursor = Number(q.get('cursor')) || 0;
  const { results } = await context.env.DB.prepare(
    `SELECT rowid AS _rowid, ${COLUMNS[table] ?? '*'} FROM ${table} WHERE rowid > ? ORDER BY rowid LIMIT ${PAGE + 1}`,
  ).bind(cursor).all();
  const rows = results.slice(0, PAGE);
  return json({ table, rows: rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== '_rowid'))), nextCursor: results.length > PAGE ? rows[PAGE - 1]._rowid : null });
}
