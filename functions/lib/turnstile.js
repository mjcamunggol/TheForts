// Cloudflare Turnstile server-side check (Siteverify).
import { ApiError } from './http.js';

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TIMEOUT_MS = 5000;
let warnedLocal = false;

export async function verifyTurnstile(env, token, ip) {
  const secret = env?.TURNSTILE_SECRET_KEY;
  if (!secret) {
    if (env?.ENVIRONMENT === 'local') {
      if (!warnedLocal) {
        warnedLocal = true;
        console.warn('[turnstile:local] TURNSTILE_SECRET_KEY is not set; bot check skipped');
      }
      return;
    }
    throw new ApiError(503, 'CONFIG', 'Bot check is not configured');
  }
  const form = new FormData();
  form.append('secret', secret);
  form.append('response', String(token ?? ''));
  if (ip) form.append('remoteip', ip);
  let ok = false;
  try {
    const res = await fetch(SITEVERIFY_URL, { method: 'POST', body: form, signal: AbortSignal.timeout(TIMEOUT_MS) });
    ok = (await res.json())?.success === true;
  } catch {
    ok = false;
  }
  if (!ok) throw new ApiError(403, 'BOT_CHECK_FAILED', 'Please complete the security check and try again');
}
