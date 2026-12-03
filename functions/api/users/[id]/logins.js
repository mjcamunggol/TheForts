// GET /api/users/:id/logins?page=
// D1 statements: one batch of 3 reads (user exists, count, page) + middleware loadAuth 1-3 = max 6.
import { ApiError, json } from '../../../lib/http.js';
import { requirePermission } from '../../../lib/guard.js';
import { parseUserId } from '../../../lib/users.js';

const PAGE_SIZE = 25;

export async function onRequestGet(context) {
  requirePermission(context, 'users.manage');
  const db = context.env.DB;
  const id = parseUserId(context.params);
  const rawPage = new URL(context.request.url).searchParams.get('page');
  let page = 1;
  if (rawPage !== null) {
    if (!/^[1-9]\d{0,8}$/.test(rawPage)) throw new ApiError(422, 'VALIDATION', 'page must be a positive integer', { field: 'page' });
    page = Number(rawPage);
  }
  const [exists, total, rows] = await db.batch([
    db.prepare('SELECT id FROM users WHERE id = ?').bind(id),
    db.prepare('SELECT COUNT(*) AS n FROM auth_events WHERE user_id = ?').bind(id),
    db.prepare('SELECT event, ip, created_at FROM auth_events WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?')
      .bind(id, PAGE_SIZE, (page - 1) * PAGE_SIZE),
  ]);
  if (!exists.results.length) throw new ApiError(404, 'NOT_FOUND', 'User not found');
  return json({
    items: rows.results.map((r) => ({ event: r.event, ip: r.ip, createdAt: r.created_at })),
    page,
    pageSize: PAGE_SIZE,
    total: total.results[0].n,
  });
}
