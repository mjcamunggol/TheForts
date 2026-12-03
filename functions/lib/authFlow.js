// Shared pieces of the login / 2FA endpoints: auth_events rows, the 2FA challenge
// cookie, and finishing a challenge into a verified session in ONE guarded batch.
import { json } from './http.js';
import { randomToken, sha256Hex } from './crypto.js';
import { SESSION_COOKIE, SESSION_HOURS, cookieHeader, readCookie } from './session.js';

export const TWOFA_COOKIE = '__Host-forts_2fa';
export const CHALLENGE_SECONDS = 600;
export const MAX_ATTEMPTS = 5;
export const SESSION_SECONDS = SESSION_HOURS * 3600;

export const sessionCookie = (token) => cookieHeader(SESSION_COOKIE, token, SESSION_SECONDS);
export const clearCookie = (name) => cookieHeader(name, '', 0);

export const userAgentOf = (request) => request.headers.get('User-Agent')?.slice(0, 256) ?? null;

export const userView = (u) => ({
  id: u.id,
  username: u.username,
  displayName: u.display_name,
  mustChangePassword: !!u.must_change_password,
});

export const authEventStmt = (db, { userId = null, username = null, ip, event, at = new Date().toISOString() }) =>
  db.prepare('INSERT INTO auth_events (user_id, username_tried, ip, event, created_at) VALUES (?,?,?,?,?)')
    .bind(userId, username, ip, event, at);

// Error response that also sets cookies (errorResponse cannot carry headers).
export const errorWithCookies = (status, code, message, cookies = []) =>
  json({ error: { code, message, details: {} } }, status, cookies.map((c) => ['Set-Cookie', c]));

// 1 query. Returns the challenge joined with its user, or null.
export async function loadChallenge(db, request) {
  const token = readCookie(request, TWOFA_COOKIE);
  if (!token) return null;
  return db.prepare(
    `SELECT c.id AS challenge_id, c.user_id, c.code_hash, c.expires_at, c.attempts, c.consumed_at,
            u.id, u.username, u.display_name, u.must_change_password, u.is_active
       FROM auth_challenges c JOIN users u ON u.id = c.user_id
      WHERE c.token_hash = ?`
  ).bind(await sha256Hex(token)).first();
}

export const challengeUsable = (ch, nowIso) =>
  !!ch && !ch.consumed_at && ch.expires_at > nowIso && ch.attempts < MAX_ATTEMPTS && !!ch.is_active;

// 0 or 1 query: logs 2FA_FAIL when the challenge exists, clears the cookie.
export async function challengeExpired(db, ch, ip) {
  if (ch) await db.batch([authEventStmt(db, { userId: ch.user_id, username: ch.username, ip, event: '2FA_FAIL' })]);
  return errorWithCookies(401, 'CHALLENGE_EXPIRED', 'Your login code has expired. Please log in again.', [clearCookie(TWOFA_COOKIE)]);
}

// 1 query: a wrong code (or recovery code) costs one attempt.
export async function wrongCode(db, ch, ip) {
  await db.batch([
    db.prepare('UPDATE auth_challenges SET attempts = attempts + 1 WHERE id = ? AND consumed_at IS NULL').bind(ch.challenge_id),
    authEventStmt(db, { userId: ch.user_id, username: ch.username, ip, event: '2FA_FAIL' }),
  ]);
  return errorWithCookies(401, 'INVALID_CODE', 'That code is not correct');
}

// 1 query (one batch). Consumes the challenge (and the recovery code, if any) and creates
// the verified session atomically. Every write is guarded in SQL, so if a concurrent
// request consumed the challenge, used the recovery code or exhausted the attempts after
// our read, the batch writes nothing and this returns null.
export async function completeChallenge(db, { ch, ip, userAgent, recoveryCodeId = null }) {
  const now = new Date();
  const at = now.toISOString();
  const expires = new Date(now.getTime() + SESSION_SECONDS * 1000).toISOString();
  const token = randomToken(32);
  const sid = await sha256Hex(token);
  const live = 'consumed_at IS NULL AND attempts < ? AND expires_at > ?';
  const recovery = recoveryCodeId != null;
  const stmts = [];

  if (recovery) {
    stmts.push(db.prepare(
      `UPDATE recovery_codes SET used_at = ?
        WHERE id = ? AND user_id = ? AND used_at IS NULL
          AND EXISTS (SELECT 1 FROM auth_challenges WHERE id = ? AND ${live})`
    ).bind(at, recoveryCodeId, ch.user_id, ch.challenge_id, MAX_ATTEMPTS, at));
  }
  stmts.push(db.prepare(
    `UPDATE auth_challenges SET consumed_at = ? WHERE id = ? AND ${live}` +
      (recovery ? ' AND EXISTS (SELECT 1 FROM recovery_codes WHERE id = ? AND used_at = ?)' : '')
  ).bind(at, ch.challenge_id, MAX_ATTEMPTS, at, ...(recovery ? [recoveryCodeId, at] : [])));

  const sessionIndex = stmts.length;
  // Same columns as session.createSessionStmts, but only inserted if WE consumed the challenge.
  stmts.push(db.prepare(
    `INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, twofa_verified, ip, user_agent)
     SELECT ?, user_id, ?, ?, ?, 1, ?, ? FROM auth_challenges WHERE id = ? AND consumed_at = ?`
  ).bind(sid, at, expires, at, ip, userAgent, ch.challenge_id, at));

  const eventIfSession = (event) => db.prepare(
    `INSERT INTO auth_events (user_id, username_tried, ip, event, created_at)
     SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM sessions WHERE id = ?)`
  ).bind(ch.user_id, ch.username, ip, event, at, sid);
  if (recovery) stmts.push(eventIfSession('RECOVERY_CODE_USED'));
  stmts.push(eventIfSession('2FA_OK'));

  const results = await db.batch(stmts);
  return results[sessionIndex].meta.changes === 1 ? token : null;
}

export const loggedIn = (user, token) =>
  json({ step: 'done', user: userView(user) }, 200, [
    ['Set-Cookie', sessionCookie(token)],
    ['Set-Cookie', clearCookie(TWOFA_COOKIE)],
  ]);
