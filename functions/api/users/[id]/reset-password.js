// POST /api/users/:id/reset-password { password, requireChange = true }
// D1 statements: read user 1 + batch 3 + middleware loadAuth 1-3 = max 7.
import { ApiError, json, readJson } from '../../../lib/http.js';
import { v } from '../../../lib/validate.js';
import { hashPassword, iterationsFrom } from '../../../lib/crypto.js';
import { clientIp, requirePermission } from '../../../lib/guard.js';
import { logStmt } from '../../../lib/activity.js';
import { revokeUserSessionsStmt } from '../../../lib/session.js';
import { adminOnly, checkPasswordRules, parseUserId } from '../../../lib/users.js';

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'users.manage');
  const { request, env } = context;
  const db = env.DB;
  const id = parseUserId(context.params);
  const body = await readJson(request, { maxBytes: 4096 });
  const requireChange = body.requireChange === undefined ? true : v.bool(body.requireChange, 'requireChange');
  const user = await db.prepare('SELECT u.username, r.is_system FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').bind(id).first();
  if (!user) throw new ApiError(404, 'NOT_FOUND', 'User not found');
  if (user.is_system && !auth.role.is_system) throw adminOnly();
  checkPasswordRules(body.password, user.username);

  const h = await hashPassword(body.password, iterationsFrom(env));
  await db.batch([
    db.prepare('UPDATE users SET password_hash = ?, password_salt = ?, password_iterations = ?, must_change_password = ?, updated_at = ? WHERE id = ?')
      .bind(h.hash, h.salt, h.iterations, requireChange ? 1 : 0, new Date().toISOString(), id),
    revokeUserSessionsStmt(db, id),
    logStmt(db, { entityType: 'user', entityId: id, action: 'PASSWORD_RESET', actor: auth.user, details: { requireChange }, ip: clientIp(request) }),
  ]);
  return json({ ok: true });
}
