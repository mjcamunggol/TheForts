// POST /api/auth/recovery-code { code } + __Host-forts_2fa cookie
// Using an unused recovery code counts as passing 2FA (spec §9 lockout recovery).
// D1: challenge read (1) + recovery codes read (1) + one batch (1) = 3 queries.
import { ApiError, readJson } from '../../lib/http.js';
import { sha256Hex, timingSafeEqual } from '../../lib/crypto.js';
import { clientIp } from '../../lib/guard.js';
import {
  challengeExpired, challengeUsable, completeChallenge, errorWithCookies, loadChallenge, loggedIn, userAgentOf, wrongCode,
} from '../../lib/authFlow.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const db = env.DB;
  const body = await readJson(request, { maxBytes: 1024 });
  if (typeof body.code !== 'string' || !body.code.trim() || body.code.length > 64) {
    throw new ApiError(422, 'VALIDATION', 'code is required', { field: 'code' });
  }
  const hash = await sha256Hex(body.code.trim().toUpperCase());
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
