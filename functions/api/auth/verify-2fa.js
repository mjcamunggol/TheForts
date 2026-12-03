// POST /api/auth/verify-2fa { code } + __Host-forts_2fa cookie
// D1 statements: challenge read 1 + batch 0-3 (expired 0-1, wrong code 2, success 3) = at most 4,
// + middleware loadAuth 0-3 (only with a session cookie) = max 7.
import { ApiError, readJson } from '../../lib/http.js';
import { sha256Hex, timingSafeEqual } from '../../lib/crypto.js';
import { clientIp } from '../../lib/guard.js';
import {
  challengeExpired, challengeUsable, completeChallenge, loadChallenge, loggedIn, userAgentOf, wrongCode,
} from '../../lib/authFlow.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const db = env.DB;
  const body = await readJson(request, { maxBytes: 1024 });
  const code = typeof body.code === 'string' ? body.code.replace(/\s+/g, '') : '';
  if (!/^\d{6}$/.test(code)) throw new ApiError(422, 'VALIDATION', 'code must be 6 digits', { field: 'code' });
  const ip = clientIp(request);

  const ch = await loadChallenge(db, request);
  if (!challengeUsable(ch, new Date().toISOString())) return challengeExpired(db, ch, ip);

  if (!timingSafeEqual(await sha256Hex(code), ch.code_hash)) return wrongCode(db, ch, ip);

  const token = await completeChallenge(db, { ch, ip, userAgent: userAgentOf(request) });
  if (!token) return challengeExpired(db, null, ip); // lost a race with a concurrent request
  return loggedIn(ch, token);
}
