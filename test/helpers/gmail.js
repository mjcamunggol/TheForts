// Gmail API stubs and decoders for tests.
import { _resetTokenCache } from '../../functions/lib/mailer.js';

export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
export const GMAIL_ENV = {
  GMAIL_CLIENT_ID: 'cid', GMAIL_CLIENT_SECRET: 'csecret', GMAIL_REFRESH_TOKEN: 'rtoken',
  SENDER_EMAIL: 'sender@example.com', SENDER_NAME: 'The Forts Riverside',
};

// fetch handler: token call -> access token, send call -> `sendStatus`.
export function gmailOk(sendStatus = 200) {
  return (url) => {
    if (url === TOKEN_URL) return Response.json({ access_token: 'at', expires_in: 3600 });
    if (url === SEND_URL) return new Response('{"id":"m1"}', { status: sendStatus });
    throw new Error(`unexpected fetch ${url}`);
  };
}

export const sendCalls = (stub) => stub.calls.filter((c) => c.url === SEND_URL);

const b64 = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const word = (v) => v.replace(/=\?UTF-8\?B\?([^?]*)\?=/g, (_, x) => b64(x).toString('utf8'));

// Decodes a send call into { headers, subject, to, html, text }.
export function decodeMail(call) {
  const text = b64(JSON.parse(call.init.body).raw).toString('utf8');
  const [head, ...rest] = text.split('\r\n\r\n');
  const headers = Object.fromEntries(head.split('\r\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 2)]));
  const html = Buffer.from(rest.join('\r\n\r\n').replace(/\r\n/g, ''), 'base64').toString('utf8');
  return { text, headers, subject: word(headers.Subject), to: word(headers.To), html };
}

export const resetGmail = _resetTokenCache;
