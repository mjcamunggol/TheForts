import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as login } from '../../functions/api/auth/login.js';
import { onRequestPost as verify2fa } from '../../functions/api/auth/verify-2fa.js';
import { onRequestPost as recoveryCode } from '../../functions/api/auth/recovery-code.js';
import { onRequestPost as logout } from '../../functions/api/auth/logout.js';
import { onRequestGet as me } from '../../functions/api/auth/me.js';
import { onRequestPost as changePassword } from '../../functions/api/auth/change-password.js';
import { sendNow } from '../../functions/lib/mailer.js';
import { createTestDb } from '../helpers/d1.js';
import { BASE, NOW, makeEnv, seedUser, call } from '../helpers/api.js';
import { stubFetch } from '../helpers/fetchStub.js';
import { GMAIL_ENV, TOKEN_URL, SEND_URL, gmailOk, sendCalls, decodeMail, resetGmail } from '../helpers/gmail.js';
import { sha256Hex, verifyPassword } from '../../functions/lib/crypto.js';
import { PERMISSIONS } from '../../functions/lib/permissions.js';
import { SESSION_COOKIE } from '../../functions/lib/session.js';

const TWOFA_COOKIE = '__Host-forts_2fa';
const ADMIN_PW = 'correct-horse-battery';
const CLERK_PW = 'clerk-password-1';
const RECOVERY = 'ABCD-EFGH-JKMN-PQRS';

// ---------- helpers ----------

let fetchStub;
// Default: any network call fails the test loudly. Tests that need Gmail install their own handler.
const useFetch = (handler) => {
  fetchStub?.restore();
  fetchStub = stubFetch(handler);
  return fetchStub;
};
beforeEach(() => { resetGmail(); useFetch(() => { throw new Error('unexpected network call'); }); });
afterEach(() => { fetchStub?.restore(); fetchStub = undefined; });

const gmailStub = () => useFetch(gmailOk());

async function seedRecoveryCode(db, userId, code = RECOVERY) {
  await db.prepare('INSERT INTO recovery_codes (user_id, code_hash) VALUES (?,?)').bind(userId, await sha256Hex(code)).run();
}

const doLogin = (env, username, password, opts = {}) => call(login, { path: '/api/auth/login', body: { username, password }, env, ...opts });
const doVerify = (env, token, code, opts = {}) => call(verify2fa, { path: '/api/auth/verify-2fa', body: { code }, env, cookies: token ? { [TWOFA_COOKIE]: token } : {}, ...opts });
const doRecovery = (env, token, code, opts = {}) => call(recoveryCode, { path: '/api/auth/recovery-code', body: { code }, env, cookies: token ? { [TWOFA_COOKIE]: token } : {}, ...opts });
const doMe = (env, sessionToken) => call(me, { path: '/api/auth/me', method: 'GET', env, cookies: sessionToken ? { [SESSION_COOKIE]: sessionToken } : {} });

// Parses Set-Cookie headers into { name: { value, attrs } }.
function setCookies(res) {
  const out = {};
  for (const line of res.headers.getSetCookie()) {
    const [pair, ...attrs] = line.split(';').map((s) => s.trim());
    const eq = pair.indexOf('=');
    out[pair.slice(0, eq)] = { value: pair.slice(eq + 1), attrs, raw: line };
  }
  return out;
}

const errorOf = async (res) => (await res.json()).error;
const count = (db, sql, ...args) => db.prepare(sql).bind(...args).first('n');
const events = async (db) => (await db.prepare('SELECT event FROM auth_events ORDER BY id').all()).results.map((r) => r.event);

// Logs the Admin in with a stubbed Gmail and returns the emailed code and the 2FA cookie token.
async function adminPasswordStep(env, opts = {}) {
  const stub = gmailStub();
  const res = await doLogin(env, 'owner', ADMIN_PW, opts);
  assert.equal(res.status, 200);
  const sent = decodeMail(sendCalls(stub).at(-1));
  const code = sent.html.match(/\b\d{6}\b/)[0];
  return { res, code, token: setCookies(res)[TWOFA_COOKIE].value, sent, stub };
}

async function adminFullLogin(env) {
  const { code, token } = await adminPasswordStep(env);
  const res = await doVerify(env, token, code);
  assert.equal(res.status, 200);
  return setCookies(res)[SESSION_COOKIE].value;
}

const wrongCode = (code) => String((Number(code) + 1) % 1000000).padStart(6, '0');

// ---------- login ----------

test('non-2FA role logs in directly with case/space-variant username', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  const id = await seedUser(db, { username: 'clerk1', password: CLERK_PW, roleName: 'Front Desk' });
  const res = await doLogin(env, ' CLERK1 ', CLERK_PW);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    step: 'done',
    user: { id, username: 'clerk1', displayName: 'Name of clerk1', mustChangePassword: false },
  });
  const c = setCookies(res)[SESSION_COOKIE];
  assert.ok(c && c.value.length >= 40);
  for (const a of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/', 'Max-Age=43200']) assert.ok(c.attrs.includes(a), a);
  const s = await db.prepare('SELECT * FROM sessions').first();
  assert.equal(s.id, await sha256Hex(c.value));
  assert.equal(s.twofa_verified, 0);
  assert.equal(s.ip, '1.1.1.1');
  assert.deepEqual(await events(db), ['LOGIN_OK']);
  assert.equal(fetchStub.calls.length, 0);
  assert.equal((await doMe(env, c.value)).status, 200);
});

test('wrong password -> 401 same message as unknown user', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  await seedUser(db, { username: 'clerk1', password: CLERK_PW, roleName: 'Front Desk' });
  await seedUser(db, { username: 'gone', password: CLERK_PW, roleName: 'Front Desk', active: false });
  const bodies = [];
  for (const [u, p] of [['clerk1', 'wrong-password-1'], ['nobody', CLERK_PW], ['gone', CLERK_PW]]) {
    const res = await doLogin(env, u, p);
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('Set-Cookie'), null);
    bodies.push(await res.json());
  }
  for (const b of bodies) {
    assert.deepEqual(b, { error: { code: 'INVALID_CREDENTIALS', message: 'Wrong username or password', details: {} } });
  }
  assert.equal(await count(db, 'SELECT COUNT(*) n FROM sessions'), 0);
  assert.deepEqual(await events(db), ['LOGIN_FAIL', 'LOGIN_FAIL', 'LOGIN_FAIL']);
  const tried = (await db.prepare('SELECT username_tried FROM auth_events ORDER BY id').all()).results.map((r) => r.username_tried);
  assert.deepEqual(tried, ['clerk1', 'nobody', 'gone']);
});

test('Admin login sends code to ADMIN_2FA_EMAIL and returns step 2fa', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  await seedUser(db, { username: 'owner', password: ADMIN_PW, email: 'not-this@x.com' });
  const before = Date.now();
  const { res, code, token, sent, stub } = await adminPasswordStep(env);
  assert.deepEqual(await res.json(), { step: '2fa', sentTo: 'o***@gmail.com' });

  assert.equal(stub.calls.length, 2); // token + send
  assert.deepEqual(stub.calls.map((c) => c.url), [TOKEN_URL, SEND_URL]);
  const { init } = stub.calls[1];
  assert.equal(init.method, 'POST');
  const h = new Headers(init.headers);
  assert.equal(h.get('authorization'), 'Bearer at');
  assert.equal(h.get('content-type'), 'application/json');
  assert.ok(sent.to.endsWith(`<${env.ADMIN_2FA_EMAIL}>`), sent.to);
  assert.equal(sent.headers.From, '"The Forts Riverside" <sender@example.com>');
  assert.equal(sent.headers['Reply-To'], 'sender@example.com');
  assert.equal(sent.subject, 'The Forts — your login code');
  assert.match(sent.html, /valid for 10 minutes/);
  assert.ok(sent.html.includes("If this wasn't you, change your password."));
  assert.match(code, /^\d{6}$/);

  const c = setCookies(res)[TWOFA_COOKIE];
  for (const a of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/', 'Max-Age=600']) assert.ok(c.attrs.includes(a), a);
  assert.equal(setCookies(res)[SESSION_COOKIE], undefined);
  assert.equal(await count(db, 'SELECT COUNT(*) n FROM sessions'), 0);

  const ch = await db.prepare('SELECT * FROM auth_challenges').first();
  assert.equal(ch.code_hash, await sha256Hex(code));
  assert.equal(ch.token_hash, await sha256Hex(token));
  assert.equal(ch.attempts, 0);
  assert.equal(ch.consumed_at, null);
  const ttl = Date.parse(ch.expires_at) - before;
  assert.ok(ttl >= 600_000 && ttl < 605_000, `ttl ${ttl}`);
  assert.ok(!JSON.stringify(ch).includes(code) && !JSON.stringify(ch).includes(token), 'raw code/token stored');
  assert.deepEqual(await events(db), ['2FA_SENT']);
});

test('unknown and inactive users still run one PBKDF2 at the configured iterations (timing parity)', async () => {
  const db = createTestDb();
  const env = makeEnv(db, { PBKDF2_ITERATIONS: '1234' });
  await seedUser(db, { username: 'gone', password: CLERK_PW, roleName: 'Front Desk', active: false });
  const subtle = globalThis.crypto.subtle;
  const seen = [];
  const orig = subtle.deriveBits;
  subtle.deriveBits = function (params, ...rest) {
    seen.push(params.iterations);
    return orig.call(this, params, ...rest);
  };
  try {
    for (const u of ['nobody', 'gone']) {
      seen.length = 0;
      assert.equal((await doLogin(env, u, CLERK_PW)).status, 401);
      assert.deepEqual(seen, [1234], u);
    }
  } finally {
    delete subtle.deriveBits; // own property removed -> prototype method again
  }
});

test('Admin wrong password -> 401, no email, no challenge', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  await seedUser(db, { username: 'owner', password: ADMIN_PW });
  const stub = gmailStub();
  const res = await doLogin(env, 'owner', 'not-the-admin-password');
  assert.equal(res.status, 401);
  assert.equal((await errorOf(res)).code, 'INVALID_CREDENTIALS');
  assert.equal(res.headers.get('Set-Cookie'), null);
  assert.equal(stub.calls.length, 0);
  assert.equal(await count(db, 'SELECT COUNT(*) n FROM auth_challenges'), 0);
  assert.deepEqual(await events(db), ['LOGIN_FAIL']);
});

test('non-system role with 2FA sends the code to the user\'s own email', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  await seedUser(db, { username: 'manager', password: CLERK_PW, roleName: 'Manager', requires2fa: true, email: 'mgr@yahoo.com' });
  const stub = gmailStub();
  const res = await doLogin(env, 'manager', CLERK_PW);
  assert.deepEqual(await res.json(), { step: '2fa', sentTo: 'm***@yahoo.com' });
  assert.ok(decodeMail(sendCalls(stub)[0]).to.endsWith('<mgr@yahoo.com>'));
});

test('verify-2fa with right code creates verified session', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  const id = await seedUser(db, { username: 'owner', password: ADMIN_PW });
  const { code, token } = await adminPasswordStep(env);
  const res = await doVerify(env, token, code);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    step: 'done',
    user: { id, username: 'owner', displayName: 'Name of owner', mustChangePassword: false },
  });
  const ck = setCookies(res);
  assert.ok(ck[SESSION_COOKIE].attrs.includes('Max-Age=43200'));
  assert.equal(ck[TWOFA_COOKIE].value, '');
  assert.ok(ck[TWOFA_COOKIE].attrs.includes('Max-Age=0'));

  const s = await db.prepare('SELECT * FROM sessions').first();
  assert.equal(s.id, await sha256Hex(ck[SESSION_COOKIE].value));
  assert.equal(s.twofa_verified, 1);
  assert.equal(s.user_id, id);
  assert.notEqual((await db.prepare('SELECT consumed_at FROM auth_challenges').first()).consumed_at, null);
  assert.deepEqual(await events(db), ['2FA_SENT', '2FA_OK']);
  assert.equal((await doMe(env, ck[SESSION_COOKIE].value)).status, 200);

  // single use: replaying the same cookie + code fails and creates nothing
  const again = await doVerify(env, token, code);
  assert.equal(again.status, 401);
  assert.equal((await errorOf(again)).code, 'CHALLENGE_EXPIRED');
  assert.equal(await count(db, 'SELECT COUNT(*) n FROM sessions'), 1);
});

test('6th attempt fails even with the correct code', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  await seedUser(db, { username: 'owner', password: ADMIN_PW });
  const { code, token } = await adminPasswordStep(env);
  for (let i = 1; i <= 5; i++) {
    const res = await doVerify(env, token, wrongCode(code));
    assert.equal(res.status, 401);
    assert.equal((await errorOf(res)).code, 'INVALID_CODE');
    assert.equal(await count(db, 'SELECT attempts n FROM auth_challenges'), i);
  }
  const res = await doVerify(env, token, code);
  assert.equal(res.status, 401);
  assert.equal((await errorOf(res)).code, 'CHALLENGE_EXPIRED');
  assert.equal(await count(db, 'SELECT COUNT(*) n FROM sessions'), 0);
  assert.equal(await count(db, "SELECT COUNT(*) n FROM auth_events WHERE event = '2FA_FAIL'"), 6);
  assert.equal(await count(db, "SELECT COUNT(*) n FROM auth_events WHERE event = '2FA_OK'"), 0);
});

test('verify-2fa: missing cookie, unknown cookie or expired challenge -> CHALLENGE_EXPIRED', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  await seedUser(db, { username: 'owner', password: ADMIN_PW });
  let res = await doVerify(env, null, '123456');
  assert.equal(res.status, 401);
  assert.equal((await errorOf(res)).code, 'CHALLENGE_EXPIRED');
  res = await doVerify(env, 'made-up-token', '123456');
  assert.equal((await errorOf(res)).code, 'CHALLENGE_EXPIRED');

  const { code, token } = await adminPasswordStep(env);
  await db.prepare('UPDATE auth_challenges SET expires_at = ?').bind('2020-01-01T00:00:00.000Z').run();
  res = await doVerify(env, token, code);
  assert.equal(res.status, 401);
  assert.equal((await errorOf(res)).code, 'CHALLENGE_EXPIRED');
  assert.ok(setCookies(res)[TWOFA_COOKIE].attrs.includes('Max-Age=0'));
  assert.equal(await count(db, 'SELECT COUNT(*) n FROM sessions'), 0);

  // a challenge cookie never authenticates by itself
  assert.equal((await call(me, { path: '/api/auth/me', method: 'GET', env, cookies: { [TWOFA_COOKIE]: token } })).status, 401);
});

test('Gmail failure -> 503 EMAIL_FAILED, no session; recovery code completes login', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  const id = await seedUser(db, { username: 'owner', password: ADMIN_PW });
  await seedRecoveryCode(db, id);
  const origErr = console.error;
  const logged = [];
  console.error = (...a) => logged.push(a.join(' '));
  let res;
  try {
    useFetch(gmailOk(500));
    res = await doLogin(env, 'owner', ADMIN_PW);
  } finally {
    console.error = origErr;
  }
  assert.equal(res.status, 503);
  assert.equal((await errorOf(res)).code, 'EMAIL_FAILED');
  const token = setCookies(res)[TWOFA_COOKIE].value;
  assert.ok(token);
  assert.equal(await count(db, 'SELECT COUNT(*) n FROM auth_challenges'), 1);
  assert.equal(await count(db, 'SELECT COUNT(*) n FROM sessions'), 0);
  assert.deepEqual(await events(db), ['2FA_SEND_FAIL']); // no 2FA_SENT
  const code = (await db.prepare('SELECT code_hash FROM auth_challenges').first()).code_hash;
  assert.ok(!logged.join('\n').includes(code));

  // a wrong recovery code costs an attempt
  res = await doRecovery(env, token, 'ZZZZ-ZZZZ-ZZZZ-ZZZZ');
  assert.equal(res.status, 401);
  assert.equal((await errorOf(res)).code, 'INVALID_CODE');
  assert.equal(await count(db, 'SELECT attempts n FROM auth_challenges'), 1);

  // a malformed code (wrong length / not in the alphabet) is a 422 and costs no attempt
  for (const bad of ['ABCD-EFGH', 'ABCD-EFGH-JKMN-PQRS-T', 'ABCD-EFGH-JKMN-PQRU']) {
    res = await doRecovery(env, token, bad);
    assert.equal(res.status, 422, bad);
    assert.equal((await errorOf(res)).code, 'VALIDATION');
  }
  assert.equal(await count(db, 'SELECT attempts n FROM auth_challenges'), 1);

  // the right one, typed in lowercase with spaces instead of hyphens
  res = await doRecovery(env, token, '  abcd efgh jkmn pqrs ');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    step: 'done',
    user: { id, username: 'owner', displayName: 'Name of owner', mustChangePassword: false },
  });
  const ck = setCookies(res);
  assert.ok(ck[TWOFA_COOKIE].attrs.includes('Max-Age=0'));
  const s = await db.prepare('SELECT * FROM sessions').first();
  assert.equal(s.twofa_verified, 1);
  assert.equal(s.id, await sha256Hex(ck[SESSION_COOKIE].value));
  assert.notEqual((await db.prepare('SELECT used_at FROM recovery_codes').first()).used_at, null);
  assert.notEqual((await db.prepare('SELECT consumed_at FROM auth_challenges').first()).consumed_at, null);
  assert.deepEqual(await events(db), ['2FA_SEND_FAIL', '2FA_FAIL', 'RECOVERY_CODE_USED', '2FA_OK']);

  // reuse on a fresh challenge -> INVALID_CODE
  useFetch(() => { throw new TypeError('network down'); });
  console.error = () => {};
  try {
    res = await doLogin(env, 'owner', ADMIN_PW);
  } finally {
    console.error = origErr;
  }
  assert.equal(res.status, 503);
  res = await doRecovery(env, setCookies(res)[TWOFA_COOKIE].value, RECOVERY);
  assert.equal(res.status, 401);
  assert.equal((await errorOf(res)).code, 'INVALID_CODE');
  assert.equal(await count(db, 'SELECT COUNT(*) n FROM sessions'), 1);
});

test('recovery code cannot finish another user\'s challenge', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  await seedUser(db, { username: 'owner', password: ADMIN_PW });
  const otherId = await seedUser(db, { username: 'owner2', password: 'second-admin-pass' });
  await seedRecoveryCode(db, otherId);
  const { token } = await adminPasswordStep(env);
  const res = await doRecovery(env, token, RECOVERY);
  assert.equal(res.status, 401);
  assert.equal((await errorOf(res)).code, 'INVALID_CODE');
  assert.equal((await db.prepare('SELECT used_at FROM recovery_codes').first()).used_at, null);
});

test('5 failures lock the username from that IP only', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  await seedUser(db, { username: 'clerk1', password: CLERK_PW, roleName: 'Front Desk' });
  for (let i = 0; i < 5; i++) assert.equal((await doLogin(env, 'clerk1', 'wrong-password-x', { ip: '1.1.1.1' })).status, 401);
  for (let i = 0; i < 2; i++) {
    const res = await doLogin(env, 'clerk1', CLERK_PW, { ip: '1.1.1.1' });
    assert.equal(res.status, 429);
    assert.equal((await errorOf(res)).code, 'LOCKED');
    assert.equal(res.headers.get('Set-Cookie'), null);
  }
  assert.equal(await count(db, 'SELECT COUNT(*) n FROM sessions'), 0);
  // locked attempts are logged as LOCKED, not LOGIN_FAIL, so the lock does not extend itself
  assert.equal(await count(db, "SELECT COUNT(*) n FROM auth_events WHERE event = 'LOGIN_FAIL'"), 5);
  assert.equal(await count(db, "SELECT COUNT(*) n FROM auth_events WHERE event = 'LOCKED'"), 2);
  const ok = await doLogin(env, 'clerk1', CLERK_PW, { ip: '2.2.2.2' });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).step, 'done');
});

test('wrong 2FA codes count toward the username+IP lockout', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  const id = await seedUser(db, { username: 'owner', password: ADMIN_PW });
  const { code, token } = await adminPasswordStep(env, { ip: '1.1.1.1' });
  for (let i = 0; i < 3; i++) assert.equal((await doVerify(env, token, wrongCode(code), { ip: '1.1.1.1' })).status, 401);
  const rows = (await db.prepare("SELECT user_id, username_tried, ip FROM auth_events WHERE event = '2FA_FAIL'").all()).results;
  assert.deepEqual(rows, Array(3).fill({ user_id: id, username_tried: 'owner', ip: '1.1.1.1' }));
  for (let i = 0; i < 2; i++) assert.equal((await doLogin(env, 'owner', 'wrong-password-q', { ip: '1.1.1.1' })).status, 401);
  // 3 wrong codes + 2 wrong passwords = 5 failures -> locked, no email
  const stub = gmailStub();
  const res = await doLogin(env, 'owner', ADMIN_PW, { ip: '1.1.1.1' });
  assert.equal(res.status, 429);
  assert.equal((await errorOf(res)).code, 'LOCKED');
  assert.equal(stub.calls.length, 0);
  // other IPs are unaffected
  assert.equal((await adminPasswordStep(env, { ip: '2.2.2.2' })).res.status, 200);
});

test('a 4th login while 3 challenges are live is 429 with no email sent', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  await seedUser(db, { username: 'owner', password: ADMIN_PW });
  for (let i = 0; i < 3; i++) await adminPasswordStep(env, { ip: `5.5.5.${i}` });
  const stub = gmailStub();
  let res = await doLogin(env, 'owner', ADMIN_PW, { ip: '6.6.6.6' });
  assert.equal(res.status, 429);
  assert.equal((await errorOf(res)).code, 'LOCKED');
  assert.equal(res.headers.get('Set-Cookie'), null);
  assert.equal(stub.calls.length, 0);
  assert.equal(await count(db, 'SELECT COUNT(*) n FROM auth_challenges'), 3);
  assert.equal((await events(db)).at(-1), 'LOCKED');
  // the cap is only revealed to someone who knows the password
  res = await doLogin(env, 'owner', 'wrong-password-r', { ip: '6.6.6.6' });
  assert.equal(res.status, 401);
  // also applies on the Gmail-down (503) path; consumed or expired challenges do not count
  await db.prepare('UPDATE auth_challenges SET consumed_at = ? WHERE id = (SELECT MIN(id) FROM auth_challenges)').bind(NOW).run();
  useFetch(gmailOk(500));
  const origErr = console.error;
  console.error = () => {};
  try {
    res = await doLogin(env, 'owner', ADMIN_PW, { ip: '6.6.6.6' });
    assert.equal(res.status, 503); // 2 live -> allowed, now 3 live
    res = await doLogin(env, 'owner', ADMIN_PW, { ip: '6.6.6.6' });
    assert.equal(res.status, 429);
  } finally {
    console.error = origErr;
  }
  await db.prepare("UPDATE auth_challenges SET expires_at = '2020-01-01T00:00:00.000Z'").run();
  assert.equal((await adminPasswordStep(env, { ip: '6.6.6.6' })).res.status, 200);
});

test('malformed JSON body -> 400, overlong username -> 422/401 not 500', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  let res = await call(login, { path: '/api/auth/login', body: '{bad', env });
  assert.equal(res.status, 400);
  res = await doLogin(env, 'x'.repeat(500), 'whatever-password');
  assert.ok([401, 422].includes(res.status), String(res.status));
  res = await call(login, { path: '/api/auth/login', body: { username: 'clerk1' }, env });
  assert.equal(res.status, 422);
  res = await call(login, { path: '/api/auth/login', body: { username: 42, password: 'x' }, env });
  assert.equal(res.status, 422);
  res = await call(verify2fa, { path: '/api/auth/verify-2fa', body: '{bad', env });
  assert.equal(res.status, 400);
  assert.equal(await count(db, 'SELECT COUNT(*) n FROM sessions'), 0);
});

// ---------- session endpoints ----------

test('logout revokes the session', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  await seedUser(db, { username: 'clerk1', password: CLERK_PW, roleName: 'Front Desk' });
  const token = setCookies(await doLogin(env, 'clerk1', CLERK_PW))[SESSION_COOKIE].value;
  assert.equal((await doMe(env, token)).status, 200);
  const res = await call(logout, { path: '/api/auth/logout', env, cookies: { [SESSION_COOKIE]: token } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  const ck = setCookies(res)[SESSION_COOKIE];
  assert.equal(ck.value, '');
  assert.ok(ck.attrs.includes('Max-Age=0'));
  assert.notEqual((await db.prepare('SELECT revoked_at FROM sessions').first()).revoked_at, null);
  assert.deepEqual(await events(db), ['LOGIN_OK', 'LOGOUT']);
  const after = await doMe(env, token);
  assert.equal(after.status, 401);

  // idempotent: no or dead cookie still 200 and clears the cookie
  for (const cookies of [{}, { [SESSION_COOKIE]: token }]) {
    const r = await call(logout, { path: '/api/auth/logout', env, cookies });
    assert.equal(r.status, 200);
    assert.ok(setCookies(r)[SESSION_COOKIE].attrs.includes('Max-Age=0'));
  }
});

test('change-password enforces rules and clears must_change_password', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  const id = await seedUser(db, { username: 'clerk1', password: CLERK_PW, roleName: 'Front Desk', mustChange: true });
  const other = setCookies(await doLogin(env, 'clerk1', CLERK_PW, { ip: '3.3.3.3' }))[SESSION_COOKIE].value;
  const loginRes = await doLogin(env, 'clerk1', CLERK_PW);
  assert.equal((await loginRes.json()).user.mustChangePassword, true);
  const token = setCookies(loginRes)[SESSION_COOKIE].value;
  const meRes = await doMe(env, token);
  assert.equal(meRes.status, 200); // allowed while must_change_password
  assert.equal((await meRes.json()).user.mustChangePassword, true);

  const change = (body, t = token) => call(changePassword, { path: '/api/auth/change-password', body, env, cookies: t ? { [SESSION_COOKIE]: t } : {} });
  let res = await change({ currentPassword: CLERK_PW, newPassword: 'brand-new-password' }, null);
  assert.equal(res.status, 401); // requires a session
  assert.equal((await errorOf(res)).code, 'UNAUTHENTICATED');
  res = await change({ currentPassword: CLERK_PW, newPassword: 'short' });
  assert.equal(res.status, 422);
  let err = await errorOf(res);
  assert.equal(err.code, 'VALIDATION');
  // staff read this message: plain words, never the API field name
  assert.equal(err.message, 'New password must be at least 10 characters');
  res = await change({ currentPassword: CLERK_PW, newPassword: 'my-CLERK1-password' });
  assert.equal(res.status, 422);
  assert.equal((await errorOf(res)).message, 'New password must not contain the username');
  res = await change({ currentPassword: '', newPassword: 'brand-new-password' });
  assert.equal((await errorOf(res)).message, 'Current password is required');
  res = await change({ currentPassword: 'not-the-password', newPassword: 'brand-new-password' });
  assert.equal(res.status, 401);
  assert.equal((await errorOf(res)).code, 'INVALID_CREDENTIALS');
  assert.equal(await count(db, 'SELECT must_change_password n FROM users WHERE id = ?', id), 1);

  res = await change({ currentPassword: CLERK_PW, newPassword: 'brand-new-password' });
  assert.equal(res.status, 200);
  const u = await db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  assert.equal(u.must_change_password, 0);
  assert.equal(u.password_iterations, 1000);
  assert.ok(await verifyPassword('brand-new-password', u));
  assert.ok(!(await verifyPassword(CLERK_PW, u)));

  // current session kept, the other one revoked
  assert.equal((await doMe(env, token)).status, 200);
  assert.equal((await doMe(env, other)).status, 401);

  const act = await db.prepare("SELECT * FROM activity_log WHERE action = 'PASSWORD_CHANGED'").all();
  assert.equal(act.results.length, 1);
  assert.equal(act.results[0].entity_id, String(id));
  assert.equal(act.results[0].actor_user_id, id);
  const allLogs = JSON.stringify((await db.prepare('SELECT * FROM activity_log').all()).results)
    + JSON.stringify((await db.prepare('SELECT * FROM auth_events').all()).results);
  for (const secret of [CLERK_PW, 'brand-new-password', 'not-the-password']) assert.ok(!allLogs.includes(secret), secret);

  // new password logs in, old does not
  assert.equal((await doLogin(env, 'clerk1', 'brand-new-password', { ip: '4.4.4.4' })).status, 200);
  assert.equal((await doLogin(env, 'clerk1', CLERK_PW, { ip: '4.4.4.4' })).status, 401);
});

test('change-password: wrong current password counts toward the login lock', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  await seedUser(db, { username: 'clerk1', password: CLERK_PW, roleName: 'Front Desk' });
  const token = setCookies(await doLogin(env, 'clerk1', CLERK_PW))[SESSION_COOKIE].value;
  const change = (currentPassword) => call(changePassword, {
    path: '/api/auth/change-password', body: { currentPassword, newPassword: 'brand-new-password' }, env, cookies: { [SESSION_COOKIE]: token },
  });
  for (let i = 0; i < 5; i++) assert.equal((await change('guess-' + i + '-password')).status, 401);
  const res = await change(CLERK_PW);
  assert.equal(res.status, 429);
  assert.equal((await errorOf(res)).code, 'LOCKED');
  assert.ok(await verifyPassword(CLERK_PW, await db.prepare('SELECT * FROM users').first()));
});

test('me returns all permissions for Admin', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  const id = await seedUser(db, { username: 'owner', password: ADMIN_PW });
  const token = await adminFullLogin(env);
  const res = await doMe(env, token);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.permissions.length, PERMISSIONS.length);
  assert.deepEqual(body.user, { id, username: 'owner', displayName: 'Name of owner', mustChangePassword: false });
  assert.equal(body.role.name, 'Admin');
  assert.equal(body.role.isSystem, true);
  assert.equal(typeof body.role.id, 'number');
  assert.equal((await doMe(env, null)).status, 401);
});

test('me returns only the role\'s permissions for a custom role', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  await seedUser(db, { username: 'clerk1', password: CLERK_PW, roleName: 'Front Desk' });
  await db.prepare("INSERT INTO role_permissions (role_id, permission_key) SELECT id, 'bookings.view' FROM roles WHERE name = 'Front Desk'").run();
  const token = setCookies(await doLogin(env, 'clerk1', CLERK_PW))[SESSION_COOKIE].value;
  const body = await (await doMe(env, token)).json();
  assert.deepEqual(body.permissions, ['bookings.view']);
  assert.equal(body.role.isSystem, false);
});

// ---------- secrets never leak ----------

test('codes, tokens and passwords never reach logs, events or the console', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  await seedUser(db, { username: 'owner', password: ADMIN_PW });
  const out = [];
  const orig = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  for (const k of Object.keys(orig)) console[k] = (...a) => out.push(a.map(String).join(' '));
  let code; let token; let session;
  try {
    ({ code, token } = await adminPasswordStep(env));
    await doVerify(env, token, wrongCode(code));
    const res = await doVerify(env, token, code);
    session = setCookies(res)[SESSION_COOKIE].value;
    await doLogin(env, 'owner', 'wrong-password-zz');
  } finally {
    Object.assign(console, orig);
  }
  const dump = out.join('\n')
    + JSON.stringify((await db.prepare('SELECT * FROM auth_events').all()).results)
    + JSON.stringify((await db.prepare('SELECT * FROM activity_log').all()).results)
    + JSON.stringify((await db.prepare('SELECT * FROM auth_challenges').all()).results)
    + JSON.stringify((await db.prepare('SELECT * FROM sessions').all()).results);
  for (const secret of [code, wrongCode(code), token, session, ADMIN_PW, 'wrong-password-zz']) {
    assert.ok(!dump.includes(secret), `leaked ${secret}`);
  }
});

// ---------- mailer ----------

test('mailer: local without key logs instead of sending; other environments never do', async () => {
  const origLog = console.log;
  const origErr = console.error;
  const logged = [];
  console.log = (...a) => logged.push(a.join(' '));
  console.error = () => {};
  try {
    const msg = { to: 'a@b.co', toName: 'A', subject: 'S', html: '<p>code 123456</p>' };
    await sendNow({ ENVIRONMENT: 'local' }, msg);
    assert.equal(fetchStub.calls.length, 0);
    assert.ok(logged.join('\n').includes('123456'));
    logged.length = 0;
    for (const ENVIRONMENT of ['production', 'preview', undefined, 'LOCAL']) {
      await assert.rejects(sendNow({ ENVIRONMENT }, msg), (e) => e.status === 503 && e.code === 'EMAIL_FAILED');
    }
    assert.equal(fetchStub.calls.length, 0);
    assert.equal(logged.length, 0);
    // with credentials, local still sends through Gmail
    gmailStub();
    await sendNow({ ...GMAIL_ENV, ENVIRONMENT: 'local' }, msg);
    assert.equal(fetchStub.calls.length, 2);
    assert.equal(decodeMail(sendCalls(fetchStub)[0]).to, '"A" <a@b.co>');
    assert.equal(logged.length, 0);
  } finally {
    console.log = origLog;
    console.error = origErr;
  }
});

test('mailer: a Gmail call that hangs is aborted after 5 s and becomes EMAIL_FAILED', async () => {
  // Fetch stub that never settles unless its signal aborts.
  const stub = useFetch((url, init) => new Promise((resolve, reject) => {
    if (!init.signal) return; // no signal: hangs forever (the test then times out)
    init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
  }));
  // Fast-forward: AbortSignal.timeout(ms) records ms and aborts after 10 ms.
  const origTimeout = AbortSignal.timeout;
  const asked = [];
  AbortSignal.timeout = (ms) => {
    asked.push(ms);
    const c = new AbortController();
    setTimeout(() => c.abort(new DOMException('The operation timed out.', 'TimeoutError')), 10);
    return c.signal;
  };
  const origErr = console.error;
  console.error = () => {};
  try {
    const env = { ENVIRONMENT: 'production', ...GMAIL_ENV };
    await assert.rejects(
      sendNow(env, { to: 'a@b.co', toName: 'A', subject: 'S', html: '<p>x</p>' }),
      (e) => e.status === 503 && e.code === 'EMAIL_FAILED'
    );
  } finally {
    AbortSignal.timeout = origTimeout;
    console.error = origErr;
  }
  assert.deepEqual(asked, [5000]);
  assert.equal(stub.calls.length, 1);
  assert.ok(stub.calls[0].init.signal instanceof AbortSignal);
});

test('login: a hanging Gmail call still sets the 2FA cookie so a recovery code can finish', async () => {
  const db = createTestDb();
  const env = makeEnv(db);
  const id = await seedUser(db, { username: 'owner', password: ADMIN_PW });
  await seedRecoveryCode(db, id);
  useFetch((url, init) => new Promise((resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true });
  }));
  const origTimeout = AbortSignal.timeout;
  AbortSignal.timeout = () => {
    const c = new AbortController();
    setTimeout(() => c.abort(new DOMException('timed out', 'TimeoutError')), 10);
    return c.signal;
  };
  const origErr = console.error;
  console.error = () => {};
  let res;
  try {
    res = await doLogin(env, 'owner', ADMIN_PW);
  } finally {
    AbortSignal.timeout = origTimeout;
    console.error = origErr;
  }
  assert.equal(res.status, 503);
  assert.equal((await errorOf(res)).code, 'EMAIL_FAILED');
  res = await doRecovery(env, setCookies(res)[TWOFA_COOKIE].value, RECOVERY);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).step, 'done');
});

// ---------- race guards ----------

test('completeChallenge writes nothing when the challenge was consumed or exhausted after the read', async () => {
  const { completeChallenge, loadChallenge } = await import('../../functions/lib/authFlow.js');
  const db = createTestDb();
  const env = makeEnv(db);
  const id = await seedUser(db, { username: 'owner', password: ADMIN_PW });
  await seedRecoveryCode(db, id);
  const { token } = await adminPasswordStep(env);
  const req = new Request(BASE + '/x', { headers: { Cookie: `${TWOFA_COOKIE}=${token}` } });
  const stale = await loadChallenge(db, req);
  const rc = await db.prepare('SELECT id FROM recovery_codes').first('id');
  const before = await events(db);

  // a concurrent request exhausted the attempts
  await db.prepare('UPDATE auth_challenges SET attempts = 5').run();
  assert.equal(await completeChallenge(db, { ch: stale, ip: '1.1.1.1', userAgent: null }), null);
  assert.equal(await completeChallenge(db, { ch: stale, ip: '1.1.1.1', userAgent: null, recoveryCodeId: rc }), null);
  assert.equal((await db.prepare('SELECT used_at FROM recovery_codes').first()).used_at, null, 'recovery code burned');

  // a concurrent request consumed it
  await db.prepare("UPDATE auth_challenges SET attempts = 0, consumed_at = '2026-01-01T00:00:00.000Z'").run();
  assert.equal(await completeChallenge(db, { ch: stale, ip: '1.1.1.1', userAgent: null }), null);
  assert.equal(await completeChallenge(db, { ch: stale, ip: '1.1.1.1', userAgent: null, recoveryCodeId: rc }), null);

  // the recovery code was used concurrently: challenge stays unconsumed
  await db.prepare('UPDATE auth_challenges SET consumed_at = NULL').run();
  await db.prepare("UPDATE recovery_codes SET used_at = '2026-01-01T00:00:00.000Z'").run();
  assert.equal(await completeChallenge(db, { ch: stale, ip: '1.1.1.1', userAgent: null, recoveryCodeId: rc }), null);
  assert.equal((await db.prepare('SELECT consumed_at FROM auth_challenges').first()).consumed_at, null);

  assert.equal(await count(db, 'SELECT COUNT(*) n FROM sessions'), 0);
  assert.deepEqual(await events(db), before);

  // sanity: the same stale row succeeds once the challenge is live again
  await db.prepare('UPDATE recovery_codes SET used_at = NULL').run();
  assert.ok(await completeChallenge(db, { ch: stale, ip: '1.1.1.1', userAgent: null, recoveryCodeId: rc }));
  assert.equal(await count(db, 'SELECT COUNT(*) n FROM sessions WHERE twofa_verified = 1'), 1);
});
