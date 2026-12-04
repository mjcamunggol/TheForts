// GET /api/bookings/:ref/activity?page= -> the booking's log, details redacted per permission.
// D1 statements: booking 1 + rows/COUNT 2 + middleware loadAuth 1-3 = max 6.
import { ApiError, json } from '../../../lib/http.js';
import { requirePermission } from '../../../lib/guard.js';
import { activityItem, parseDetails } from '../../../lib/activity.js';
import { bookingOr404, redactDetails } from '../../../lib/bookingView.js';

const PAGE_SIZE = 25;

export async function onRequestGet(context) {
  const auth = requirePermission(context, 'bookings.view');
  const rawPage = new URL(context.request.url).searchParams.get('page');
  if (rawPage !== null && !/^[1-9]\d{0,8}$/.test(rawPage)) throw new ApiError(422, 'VALIDATION', 'page is invalid', { field: 'page' });
  const page = rawPage === null ? 1 : Number(rawPage);
  const db = context.env.DB;
  const { id } = await bookingOr404(db, context.params.ref);
  const [rows, total] = await Promise.all([
    db.prepare(
      `SELECT id, action, actor_label, entity_type, entity_id, booking_id, details_json, created_at
         FROM activity_log WHERE booking_id = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
    ).bind(id, PAGE_SIZE, (page - 1) * PAGE_SIZE).all(),
    db.prepare('SELECT COUNT(*) AS n FROM activity_log WHERE booking_id = ?').bind(id).first('n'),
  ]);
  return json({ items: rows.results.map((r) => activityItem(r, redactDetails(parseDetails(r.details_json), auth))), page, pageSize: PAGE_SIZE, total });
}
