// POST /api/users/:id/revoke-sessions
// D1: read user (1) + one batch (1) = 2.
import { ApiError, json } from '../../../lib/http.js';
import { clientIp, requirePermission } from '../../../lib/guard.js';
import { logStmt } from '../../../lib/activity.js';
import { revokeUserSessionsStmt } from '../../../lib/session.js';
import { parseUserId } from '../../../lib/users.js';

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'users.manage');
  const db = context.env.DB;
  const id = parseUserId(context.params);
  const user = await db.prepare('SELECT id FROM users WHERE id = ?').bind(id).first();
  if (!user) throw new ApiError(404, 'NOT_FOUND', 'User not found');
  const results = await db.batch([
    revokeUserSessionsStmt(db, id),
    logStmt(db, { entityType: 'user', entityId: id, action: 'SESSIONS_REVOKED', actor: auth.user, ip: clientIp(context.request) }),
  ]);
  return json({ revoked: results[0].meta.changes });
}
