// POST /api/auth/change-password { currentPassword, newPassword }
// D1: lock check (1) + password read (1) + one batch (1) = 3 (+ middleware loadAuth, ≤3).
import { ApiError, json, readJson } from '../../lib/http.js';
import { hashPassword, iterationsFrom, verifyPassword } from '../../lib/crypto.js';
import { clientIp, requireAuth } from '../../lib/guard.js';
import { loginLocked } from '../../lib/rateLimit.js';
import { logStmt } from '../../lib/activity.js';
import { authEventStmt } from '../../lib/authFlow.js';

const invalid = (field, message) => new ApiError(422, 'VALIDATION', message, { field });

export async function onRequestPost(context) {
  const { request, env } = context;
  const db = env.DB;
  const auth = requireAuth(context);
  const body = await readJson(request, { maxBytes: 4096 });
  const { currentPassword, newPassword } = body;
  if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 1024) {
    throw invalid('currentPassword', 'currentPassword is required');
  }
  if (typeof newPassword !== 'string' || newPassword.length < 10) {
    throw invalid('newPassword', 'newPassword must be at least 10 characters');
  }
  if (newPassword.length > 1024) throw invalid('newPassword', 'newPassword must be at most 1024 characters');
  const username = auth.user.username;
  if (newPassword.toLowerCase().includes(username.toLowerCase())) {
    throw invalid('newPassword', 'newPassword must not contain your username');
  }
  const ip = clientIp(request);

  // A wrong current password counts as a failed login, so a stolen session cannot be
  // used to guess the password without hitting the same lock as the login page.
  if (await loginLocked(db, username, ip)) {
    await db.batch([authEventStmt(db, { userId: auth.user.id, username, ip, event: 'LOCKED' })]);
    throw new ApiError(429, 'LOCKED', 'Too many failed attempts. Try again in 15 minutes.');
  }
  const rec = await db.prepare('SELECT password_hash, password_salt, password_iterations FROM users WHERE id = ?')
    .bind(auth.user.id).first();
  if (!rec || !(await verifyPassword(currentPassword, rec))) {
    await db.batch([authEventStmt(db, { userId: auth.user.id, username, ip, event: 'LOGIN_FAIL' })]);
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Current password is wrong');
  }

  const h = await hashPassword(newPassword, iterationsFrom(env));
  const at = new Date().toISOString();
  await db.batch([
    db.prepare(
      'UPDATE users SET password_hash = ?, password_salt = ?, password_iterations = ?, must_change_password = 0, updated_at = ? WHERE id = ?'
    ).bind(h.hash, h.salt, h.iterations, at, auth.user.id),
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL')
      .bind(at, auth.user.id, auth.sessionId),
    logStmt(db, { entityType: 'user', entityId: auth.user.id, action: 'PASSWORD_CHANGED', actor: auth.user, details: { otherSessionsRevoked: true }, ip }),
  ]);
  return json({ ok: true });
}
