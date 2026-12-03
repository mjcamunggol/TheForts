// POST /api/users/:id/revoke-sessions
// D1 statements: read user 1 + batch 2 + middleware loadAuth 1-3 = max 6.
import { ApiError, json } from '../../../lib/http.js';
import { clientIp, requirePermission } from '../../../lib/guard.js';
import { logStmt } from '../../../lib/activity.js';
import { revokeUserSessionsStmt } from '../../../lib/session.js';
import { adminOnly, parseUserId } from '../../../lib/users.js';

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'users.manage');
  const db = context.env.DB;
  const id = parseUserId(context.params);
  const user = await db.prepare('SELECT r.is_system FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').bind(id).first();
  if (!user) throw new ApiError(404, 'NOT_FOUND', 'User not found');
  if (user.is_system && !auth.role.is_system) throw adminOnly();
  const results = await db.batch([
    revokeUserSessionsStmt(db, id),
    logStmt(db, { entityType: 'user', entityId: id, action: 'SESSIONS_REVOKED', actor: auth.user, ip: clientIp(context.request) }),
  ]);
  return json({ revoked: results[0].meta.changes });
}
