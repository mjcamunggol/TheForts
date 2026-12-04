// Immediate email send through the Gmail API (OAuth refresh token). Used for 2FA codes and by the
// outbox for booking emails. Never logs message content except in the local dev branch.
import { ApiError } from './http.js';
import { clock } from './clock.js';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
// A hung Google call becomes EMAIL_FAILED instead of stalling the login (recovery codes stay usable).
const SEND_TIMEOUT_MS = 5000;
const failed = () => new ApiError(503, 'EMAIL_FAILED', 'Could not send email');

// One access token per warm isolate / cron run, keyed by client id.
let cache = null;
export const _resetTokenCache = () => { cache = null; };

const b64 = (s) => {
  let bin = '';
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin);
};
const b64url = (s) => b64(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
// shortcut: no 75-char folding of long encoded words, Gmail accepts them; fold if a provider ever rejects.
const word = (v) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${b64(v)}?=`);
const name = (v) => (/^[\x20-\x7e]*$/.test(v) ? `"${v.replace(/[\\"]/g, (c) => `\\${c}`)}"` : word(v));
const addr = (n, email) => (n ? `${name(n)} <${email}>` : email);

async function accessToken(env) {
  const now = clock.now().getTime();
  if (cache?.clientId === env.GMAIL_CLIENT_ID && now < cache.expiresAtMs - 60_000) return cache.token;
  let res;
  try {
    res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.GMAIL_CLIENT_ID, client_secret: env.GMAIL_CLIENT_SECRET,
        refresh_token: env.GMAIL_REFRESH_TOKEN, grant_type: 'refresh_token',
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch {
    console.error('Email not sent: network error or timeout');
    throw failed();
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const code = typeof data.error === 'string' ? ` ${data.error}` : '';
    console.error(`Email not sent: Gmail token HTTP ${res.status}${code}`);
    throw failed();
  }
  cache = { clientId: env.GMAIL_CLIENT_ID, token: data.access_token, expiresAtMs: now + (Number(data.expires_in) || 0) * 1000 };
  return cache.token;
}

export async function sendNow(env, { to, toName = '', subject, html }) {
  if (!env.GMAIL_CLIENT_ID || !env.GMAIL_CLIENT_SECRET || !env.GMAIL_REFRESH_TOKEN) {
    if (env.ENVIRONMENT === 'local') {
      console.log(`[mailer:local] To: ${to}\nSubject: ${subject}\n\n${html}`);
      return;
    }
    console.error('Email not sent: Gmail credentials are not set');
    throw failed();
  }
  const fields = [to, toName, subject, env.SENDER_EMAIL, env.SENDER_NAME];
  if (fields.some((v) => /[\r\n]/.test(v ?? '')) || !/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(to)) {
    console.error('Email not sent: invalid header');
    throw failed();
  }
  const body = b64(html).match(/.{1,76}/g)?.join('\r\n') ?? '';
  const raw = b64url([
    `From: ${addr(env.SENDER_NAME, env.SENDER_EMAIL)}`,
    `To: ${addr(toName, to)}`,
    `Reply-To: ${env.SENDER_EMAIL}`,
    `Subject: ${word(subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n'));
  const token = await accessToken(env);
  let res;
  try {
    res = await fetch(SEND_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ raw }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch {
    console.error('Email not sent: network error or timeout');
    throw failed();
  }
  if (!res.ok) {
    if (res.status === 401) cache = null;
    console.error(`Email not sent: Gmail HTTP ${res.status}`);
    throw failed();
  }
}
