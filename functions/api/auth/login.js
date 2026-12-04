// POST /api/auth/login { username, password }
// D1 statements (each batch statement counts): lock check 1 + user lookup 1 + batch 1-2
// (locked: 1 + 1) = at most 4, + middleware loadAuth 0-3 (only with a session cookie) = max 7.
// The 2FA path adds up to two Gmail subrequests (token, if not cached, and send).
import { ApiError, json, readJson } from '../../lib/http.js';
import { v } from '../../lib/validate.js';
import { iterationsFrom, randomToken, sha256Hex, sixDigitCode, verifyPassword } from '../../lib/crypto.js';
import { cookieHeader, createSessionStmts } from '../../lib/session.js';
import { loginLocked } from '../../lib/rateLimit.js';
import { clientIp } from '../../lib/guard.js';
import { sendNow } from '../../lib/mailer.js';
import {
  CHALLENGE_SECONDS, TWOFA_COOKIE, authEventStmt, errorWithCookies, loggedIn, userAgentOf,
} from '../../lib/authFlow.js';

// At most this many unconsumed, unexpired challenges per user: caps 2FA emails
// (Gmail quota) and code guesses for someone who has the password.
const MAX_LIVE_CHALLENGES = 3;

const BAD_CREDENTIALS = () => new ApiError(401, 'INVALID_CREDENTIALS', 'Wrong username or password');

// Unknown and inactive users are checked against this record so the response time
// does not reveal whether a username exists. No password matches it.
const dummyRecord = (env) => ({
  password_hash: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  password_salt: 'AAAAAAAAAAAAAAAAAAAAAA==',
  password_iterations: iterationsFrom(env),
});

const maskEmail = (email) => {
  const at = email.lastIndexOf('@');
  return `${email[0]}***@${email.slice(at + 1)}`;
};

const codeEmail = (code) =>
  `<p>Your login code for The Forts is:</p>` +
  `<p style="font-size:24px;font-weight:bold;letter-spacing:4px">${code}</p>` +
  `<p>It is valid for 10 minutes.</p>` +
  `<p>If this wasn't you, change your password.</p>`;

export async function onRequestPost(context) {
  const { request, env } = context;
  const db = env.DB;
  const body = await readJson(request, { maxBytes: 4096 });
  const username = v.string(body.username, 'username', { max: 64 }).toLowerCase();
  const password = body.password;
  if (typeof password !== 'string' || password.length === 0 || password.length > 1024) {
    throw new ApiError(422, 'VALIDATION', 'password is required', { field: 'password' });
  }
  const ip = clientIp(request);

  if (await loginLocked(db, username, ip)) {
    // Logged as LOCKED, not LOGIN_FAIL, so attempts during a lock do not extend it.
    await db.batch([authEventStmt(db, { username, ip, event: 'LOCKED' })]);
    throw new ApiError(429, 'LOCKED', 'Too many failed attempts. Try again in 15 minutes.');
  }

  const user = await db.prepare(
    `SELECT u.id, u.username, u.display_name, u.email, u.password_hash, u.password_salt, u.password_iterations,
            u.is_active, u.must_change_password, r.is_system, r.requires_2fa,
            (SELECT COUNT(*) FROM auth_challenges c
              WHERE c.user_id = u.id AND c.consumed_at IS NULL AND c.expires_at > ?) AS live_challenges
       FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.username = ?`
  ).bind(new Date().toISOString(), username).first();

  const known = !!user && !!user.is_active;
  const ok = await verifyPassword(password, known ? user : dummyRecord(env));
  if (!known || !ok) {
    await db.batch([authEventStmt(db, { userId: user?.id ?? null, username, ip, event: 'LOGIN_FAIL' })]);
    throw BAD_CREDENTIALS();
  }

  if (!user.requires_2fa && !user.is_system) {
    const { token, stmts } = await createSessionStmts(db, { userId: user.id, twofaVerified: false, ip, userAgent: userAgentOf(request) });
    await db.batch([...stmts, authEventStmt(db, { userId: user.id, username, ip, event: 'LOGIN_OK' })]);
    return loggedIn(user, token);
  }

  // Checked only after the password, so it reveals nothing to someone who lacks it.
  // The browser keeps its latest 2FA cookie, so the owner can still use the last code.
  if (user.live_challenges >= MAX_LIVE_CHALLENGES) {
    await db.batch([authEventStmt(db, { userId: user.id, username, ip, event: 'LOCKED' })]);
    throw new ApiError(429, 'LOCKED', 'Too many login codes requested. Use the latest code or try again in 10 minutes.');
  }

  // 2FA: email first, then store the challenge + 2FA_SENT / 2FA_SEND_FAIL in one batch.
  const code = sixDigitCode();
  const token = randomToken(32);
  const to = user.is_system ? env.ADMIN_2FA_EMAIL : user.email;
  let sent = false;
  if (to) {
    try {
      await sendNow(env, { to, toName: user.display_name, subject: 'The Forts — your login code', html: codeEmail(code) });
      sent = true;
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
    }
  }
  const now = Date.now();
  const stmts = [
    db.prepare('INSERT INTO auth_challenges (user_id, token_hash, code_hash, expires_at, attempts) VALUES (?,?,?,?,0)')
      .bind(user.id, await sha256Hex(token), await sha256Hex(code), new Date(now + CHALLENGE_SECONDS * 1000).toISOString()),
  ];
  stmts.push(authEventStmt(db, { userId: user.id, username, ip, event: sent ? '2FA_SENT' : '2FA_SEND_FAIL' }));
  await db.batch(stmts);

  // The cookie is set even when the email failed, so a recovery code can finish the login.
  const cookie = cookieHeader(TWOFA_COOKIE, token, CHALLENGE_SECONDS);
  if (!sent) return errorWithCookies(503, 'EMAIL_FAILED', 'Could not send email', [cookie]);
  return json({ step: '2fa', sentTo: maskEmail(to) }, 200, { 'Set-Cookie': cookie });
}
