// POST /api/auth/recovery-code { code } + __Host-forts_2fa cookie
// Using an unused recovery code counts as passing 2FA (spec §9 lockout recovery).
// D1 statements: challenge read 1 + recovery codes read 1 + batch 2-5 (wrong code 2, success 5)
// = at most 7, + middleware loadAuth 0-3 (only with a session cookie) = max 10 (test/api/queryCount.test.js).
import { ApiError, readJson } from '../../lib/http.js';
import { normalizeRecoveryCode, sha256Hex, timingSafeEqual } from '../../lib/crypto.js';
import { clientIp } from '../../lib/guard.js';
import {
  challengeExpired, challengeUsable, completeChallenge, errorWithCookies, loadChallenge, loggedIn, userAgentOf, wrongCode,
} from '../../lib/authFlow.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const db = env.DB;
  const body = await readJson(request, { maxBytes: 1024 });
  // Checked before the challenge is read, so a malformed code costs no attempt.
  const code = typeof body.code === 'string' && body.code.length <= 64 ? normalizeRecoveryCode(body.code) : null;
  if (!code) throw new ApiError(422, 'VALIDATION', 'code must be a 16-character recovery code', { field: 'code' });
  const hash = await sha256Hex(code);
  const ip = clientIp(request);

  const ch = await loadChallenge(db, request);
  if (!challengeUsable(ch, new Date().toISOString())) return challengeExpired(db, ch, ip);

  // Compare against every unused code of this user in constant time (at most 10 rows).
  const { results } = await db.prepare('SELECT id, code_hash FROM recovery_codes WHERE user_id = ? AND used_at IS NULL')
    .bind(ch.user_id).all();
  let matchId = null;
  for (const row of results) if (timingSafeEqual(hash, row.code_hash)) matchId = row.id;
  if (matchId == null) return wrongCode(db, ch, ip);

  const token = await completeChallenge(db, { ch, ip, userAgent: userAgentOf(request), recoveryCodeId: matchId });
  if (!token) return errorWithCookies(401, 'INVALID_CODE', 'That code is not correct'); // lost a race
  return loggedIn(ch, token);
}
