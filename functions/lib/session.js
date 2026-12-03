// Server-side sessions behind an HttpOnly cookie. The cookie carries a random token;
// only its SHA-256 is stored (sessions.id), so a DB leak does not leak live sessions.
import { randomToken, sha256Hex } from './crypto.js';
import { effectivePermissions } from './permissions.js';

export const SESSION_COOKIE = '__Host-forts_session';
export const SESSION_HOURS = 12;
const TOUCH_MS = 5 * 60 * 1000;

export const cookieHeader = (name, value, maxAgeSeconds) =>
  `${name}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}`;

export function readCookie(request, name) {
  const header = request.headers.get('Cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

// Returns statements (not executed) so callers can batch them with auth_events rows.
export async function createSessionStmts(db, { userId, twofaVerified, ip, userAgent }) {
  const token = randomToken(32);
  const id = await sha256Hex(token);
  const now = new Date();
  const created = now.toISOString();
  const expires = new Date(now.getTime() + SESSION_HOURS * 3600 * 1000).toISOString();
  const stmts = [
    db.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, twofa_verified, ip, user_agent) VALUES (?,?,?,?,?,?,?,?)')
      .bind(id, userId, created, expires, created, twofaVerified ? 1 : 0, ip ?? null, userAgent ?? null),
  ];
  return { token, stmts };
}

// 1 JOIN query, +1 for role permissions when the role is not system, +1 throttled touch.
export async function loadAuth(db, request) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const id = await sha256Hex(token);
  const nowIso = new Date().toISOString();
  const row = await db.prepare(
    `SELECT s.id AS session_id, s.expires_at, s.last_seen_at, s.revoked_at, s.twofa_verified,
            u.id AS user_id, u.username, u.display_name, u.email, u.must_change_password, u.is_active,
            r.id AS role_id, r.name AS role_name, r.is_system, r.requires_2fa
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN roles r ON r.id = u.role_id
      WHERE s.id = ?`
  ).bind(id).first();
  if (!row) return null;
  if (row.revoked_at || row.expires_at <= nowIso || !row.is_active) return null;
  if ((row.requires_2fa || row.is_system) && !row.twofa_verified) return null;

  const role = { id: row.role_id, name: row.role_name, is_system: row.is_system, requires_2fa: row.requires_2fa };
  let keys = [];
  if (!role.is_system) {
    const res = await db.prepare('SELECT permission_key FROM role_permissions WHERE role_id = ?').bind(role.id).all();
    keys = res.results.map((x) => x.permission_key);
  }
  if (Date.parse(nowIso) - Date.parse(row.last_seen_at) >= TOUCH_MS) {
    await db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').bind(nowIso, id).run();
  }
  return {
    sessionId: row.session_id,
    user: { id: row.user_id, username: row.username, display_name: row.display_name, email: row.email, must_change_password: row.must_change_password },
    role,
    permissions: effectivePermissions(role, keys),
  };
}

export const revokeUserSessionsStmt = (db, userId) =>
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
    .bind(new Date().toISOString(), userId);
