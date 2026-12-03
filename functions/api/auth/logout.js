// POST /api/auth/logout — idempotent: always 200 and clears the cookie.
// D1 statements: batch of 1-2 when a session cookie is present, else 0, + middleware loadAuth 0-3 = max 5.
import { json } from '../../lib/http.js';
import { sha256Hex } from '../../lib/crypto.js';
import { SESSION_COOKIE, readCookie } from '../../lib/session.js';
import { clientIp } from '../../lib/guard.js';
import { authEventStmt, clearCookie } from '../../lib/authFlow.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const db = env.DB;
  const token = readCookie(request, SESSION_COOKIE);
  if (token) {
    const at = new Date().toISOString();
    const stmts = [
      db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').bind(at, await sha256Hex(token)),
    ];
    const auth = context.data?.auth;
    if (auth) stmts.push(authEventStmt(db, { userId: auth.user.id, username: auth.user.username, ip: clientIp(request), event: 'LOGOUT', at }));
    await db.batch(stmts);
  }
  return json({ ok: true }, 200, { 'Set-Cookie': clearCookie(SESSION_COOKIE) });
}
