// GET /api/activity?entityType=&entityId=&bookingId=&page=
// D1 statements: 2 (rows + COUNT) + middleware loadAuth 1-3 = max 5.
import { ApiError, json } from '../lib/http.js';
import { requirePermission } from '../lib/guard.js';

const PAGE_SIZE = 25;
const bad = (field) => new ApiError(422, 'VALIDATION', `${field} is invalid`, { field });

export async function onRequestGet(context) {
  requirePermission(context, 'audit.view');
  const q = new URL(context.request.url).searchParams;
  const where = [];
  const params = [];
  const text = (name, column) => {
    const val = q.get(name);
    if (val === null || val === '') return;
    if (val.length > 100) throw bad(name);
    where.push(`${column} = ?`);
    params.push(val);
  };
  text('entityType', 'entity_type');
  text('entityId', 'entity_id');
  const booking = q.get('bookingId');
  if (booking !== null && booking !== '') {
    if (!/^[1-9]\d{0,14}$/.test(booking)) throw bad('bookingId');
    where.push('booking_id = ?');
    params.push(Number(booking));
  }
  const rawPage = q.get('page');
  if (rawPage !== null && !/^[1-9]\d{0,8}$/.test(rawPage)) throw bad('page');
  const page = rawPage === null ? 1 : Number(rawPage);

  const clause = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const db = context.env.DB;
  const [rows, total] = await Promise.all([
    db.prepare(
      `SELECT id, action, actor_label, entity_type, entity_id, booking_id, details_json, created_at
         FROM activity_log${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
    ).bind(...params, PAGE_SIZE, (page - 1) * PAGE_SIZE).all(),
    db.prepare(`SELECT COUNT(*) AS n FROM activity_log${clause}`).bind(...params).first('n'),
  ]);
  return json({
    items: rows.results.map((r) => ({
      id: r.id,
      action: r.action,
      actorLabel: r.actor_label,
      entityType: r.entity_type,
      entityId: r.entity_id,
      bookingId: r.booking_id,
      details: parseDetails(r.details_json),
      createdAt: r.created_at,
    })),
    page,
    pageSize: PAGE_SIZE,
    total,
  });
}

function parseDetails(s) {
  try {
    return s ? JSON.parse(s) : {};
  } catch {
    return {};
  }
}
