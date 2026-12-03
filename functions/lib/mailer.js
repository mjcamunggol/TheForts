// Immediate email send through Brevo. Only for 2FA codes; booking emails use the
// outbox (Plan 2). Never logs message content except in the local dev branch.
import { ApiError } from './http.js';

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
// A hung Brevo call becomes EMAIL_FAILED instead of stalling the login (recovery codes stay usable).
const SEND_TIMEOUT_MS = 5000;
const failed = () => new ApiError(503, 'EMAIL_FAILED', 'Could not send email');

export async function sendNow(env, { to, toName, subject, html }) {
  if (!env.BREVO_API_KEY) {
    if (env.ENVIRONMENT === 'local') {
      console.log(`[mailer:local] To: ${to}\nSubject: ${subject}\n\n${html}`);
      return;
    }
    console.error('Email not sent: BREVO_API_KEY is not set');
    throw failed();
  }
  let res;
  try {
    res = await fetch(BREVO_URL, {
      method: 'POST',
      headers: { 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { email: env.SENDER_EMAIL, name: env.SENDER_NAME },
        replyTo: { email: env.SENDER_EMAIL },
        to: [{ email: to, name: toName }],
        subject,
        htmlContent: html,
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch {
    console.error('Email not sent: network error or timeout');
    throw failed();
  }
  if (!res.ok) {
    console.error(`Email not sent: Brevo HTTP ${res.status}`);
    throw failed();
  }
}
