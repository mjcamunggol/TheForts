import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { stubFetch } from '../helpers/fetchStub.js';
import { fixedClock } from '../helpers/booking.js';
import { TOKEN_URL, SEND_URL, GMAIL_ENV, gmailOk, sendCalls, decodeMail } from '../helpers/gmail.js';
import { sendNow, _resetTokenCache } from '../../functions/lib/mailer.js';

let stub;
let restoreClock = () => {};
let logs;
const origErr = console.error;
const origLog = console.log;
const env = { ...GMAIL_ENV, ENVIRONMENT: 'production' };
const msg = { to: 'a@b.co', toName: 'Ana', subject: 'Hello', html: '<p>hi</p>' };
const failed = (e) => e.status === 503 && e.code === 'EMAIL_FAILED';

beforeEach(() => {
  _resetTokenCache();
  logs = [];
  console.error = (...a) => logs.push(a.join(' '));
  console.log = (...a) => logs.push(a.join(' '));
  restoreClock = fixedClock('2026-12-04T03:00:00.000Z');
});
afterEach(() => { stub?.restore(); restoreClock(); console.error = origErr; console.log = origLog; });

test('token and send call shapes', async () => {
  stub = stubFetch(gmailOk());
  await sendNow(env, msg);
  assert.equal(stub.calls.length, 2);
  const [tok, send] = stub.calls;
  assert.equal(tok.url, TOKEN_URL);
  assert.equal(tok.init.method, 'POST');
  assert.equal(new Headers(tok.init.headers).get('content-type'), 'application/x-www-form-urlencoded');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(tok.init.body)),
    { client_id: 'cid', client_secret: 'csecret', refresh_token: 'rtoken', grant_type: 'refresh_token' });
  assert.equal(send.url, SEND_URL);
  assert.equal(send.init.method, 'POST');
  const h = new Headers(send.init.headers);
  assert.equal(h.get('authorization'), 'Bearer at');
  assert.equal(h.get('content-type'), 'application/json');
  assert.ok(tok.init.signal instanceof AbortSignal && send.init.signal instanceof AbortSignal);
});

test('raw message has CRLF headers, encoded words, and round-trips UTF-8', async () => {
  stub = stubFetch(gmailOk());
  const subject = 'The Forts — ₱1,000';
  const html = '<p>Salamat ₱1,000 — ' + 'x'.repeat(200) + '</p>';
  await sendNow(env, { to: 'a@b.co', toName: 'Ana Reyes', subject, html });
  const raw = JSON.parse(sendCalls(stub)[0].init.body).raw;
  assert.match(raw, /^[A-Za-z0-9_-]+$/); // base64url, no padding
  const m = decodeMail(sendCalls(stub)[0]);
  assert.equal(m.headers.From, '"The Forts Riverside" <sender@example.com>');
  assert.equal(m.headers.To, '"Ana Reyes" <a@b.co>');
  assert.equal(m.headers['Reply-To'], 'sender@example.com');
  assert.match(m.headers.Subject, /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
  assert.equal(m.subject, subject);
  assert.equal(m.headers['MIME-Version'], '1.0');
  assert.equal(m.headers['Content-Type'], 'text/html; charset=UTF-8');
  assert.equal(m.headers['Content-Transfer-Encoding'], 'base64');
  assert.ok(!m.text.replace(/\r\n/g, '').includes('\n'));
  assert.ok(m.text.split('\r\n\r\n')[1].split('\r\n').every((l) => l.length <= 76));
  assert.equal(m.html, html);
});

test('empty toName gives a bare address; non-ASCII name is encoded', async () => {
  stub = stubFetch(gmailOk());
  await sendNow(env, { ...msg, toName: '' });
  assert.equal(decodeMail(sendCalls(stub)[0]).headers.To, 'a@b.co');
  await sendNow(env, { ...msg, toName: 'José Ñ' });
  const m = decodeMail(sendCalls(stub)[1]);
  assert.match(m.headers.To, /^=\?UTF-8\?B\?.+\?= <a@b.co>$/);
  assert.equal(m.to, 'José Ñ <a@b.co>');
});

test('token is cached across sends and refetched after expiry', async () => {
  stub = stubFetch(gmailOk());
  await sendNow(env, msg);
  await sendNow(env, msg);
  assert.equal(stub.calls.filter((c) => c.url === TOKEN_URL).length, 1);
  assert.equal(sendCalls(stub).length, 2);
  restoreClock();
  restoreClock = fixedClock('2026-12-04T03:59:30.000Z'); // within 60 s of the 1 h expiry
  await sendNow(env, msg);
  assert.equal(stub.calls.filter((c) => c.url === TOKEN_URL).length, 2);
});

test('401 on send clears the cache, throws, and does not retry', async () => {
  stub = stubFetch(gmailOk(401));
  await assert.rejects(sendNow(env, msg), failed);
  assert.equal(stub.calls.length, 2);
  assert.ok(logs.some((l) => l.includes('Gmail HTTP 401')));
  stub.restore();
  stub = stubFetch(gmailOk());
  await sendNow(env, msg);
  assert.equal(stub.calls.filter((c) => c.url === TOKEN_URL).length, 1);
});

test('send 500 -> EMAIL_FAILED', async () => {
  stub = stubFetch(gmailOk(500));
  await assert.rejects(sendNow(env, msg), failed);
  assert.ok(logs.some((l) => l.includes('Email not sent: Gmail HTTP 500')));
});

test('token invalid_grant -> EMAIL_FAILED, logs the error code but not secrets', async () => {
  stub = stubFetch(() => Response.json({ error: 'invalid_grant', error_description: 'rtoken csecret' }, { status: 400 }));
  await assert.rejects(sendNow(env, msg), failed);
  assert.equal(stub.calls.length, 1);
  const out = logs.join('\n');
  assert.ok(out.includes('Gmail token HTTP 400') && out.includes('invalid_grant'));
  assert.ok(!out.includes('csecret') && !out.includes('rtoken'));
});

test('network error -> EMAIL_FAILED', async () => {
  stub = stubFetch(() => { throw new TypeError('boom'); });
  await assert.rejects(sendNow(env, msg), failed);
});

test('CR/LF or a bad address is rejected before any fetch', async () => {
  stub = stubFetch(gmailOk());
  for (const bad of [{ subject: 'a\r\nBcc: x@y.z' }, { toName: 'A\nB' }, { to: 'a@b.co\r\nBcc: x@y.z' }, { to: 'not-an-email' }]) {
    await assert.rejects(sendNow(env, { ...msg, ...bad }), failed);
  }
  await assert.rejects(sendNow({ ...env, SENDER_NAME: 'N\r\nX: y' }, msg), failed);
  await assert.rejects(sendNow({ ...env, SENDER_EMAIL: 's@x.co\nX: y' }, msg), failed);
  assert.equal(stub.calls.length, 0);
  assert.ok(logs.some((l) => l.includes('Email not sent: invalid header')));
});

test('missing credentials: local logs, otherwise EMAIL_FAILED', async () => {
  stub = stubFetch(gmailOk());
  await sendNow({ ENVIRONMENT: 'local' }, { ...msg, html: '<p>code 123456</p>' });
  assert.ok(logs.join('\n').includes('123456'));
  logs.length = 0;
  for (const missing of ['GMAIL_CLIENT_ID', 'GMAIL_CLIENT_SECRET', 'GMAIL_REFRESH_TOKEN']) {
    await assert.rejects(sendNow({ ...env, [missing]: undefined }, msg), failed);
  }
  assert.ok(logs.some((l) => l.includes('Email not sent: Gmail credentials are not set')));
  assert.equal(stub.calls.length, 0);
});
