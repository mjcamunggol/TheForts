// D1 budget: no endpoint may run more than 10 statements per request (global constraints),
// counting the middleware's loadAuth and every statement inside a batch. These are the worst
// cases, run through the real middleware chain with a valid session cookie whose role is not a
// system role (so loadAuth also reads role_permissions) and whose last_seen_at is stale (so
// loadAuth also touches the session).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as login } from '../../functions/api/auth/login.js';
import { onRequestPost as recoveryCode } from '../../functions/api/auth/recovery-code.js';
import { onRequestPatch as patchRole } from '../../functions/api/roles/[id].js';
import { onRequestPatch as patchUser } from '../../functions/api/users/[id].js';
import { PERMISSIONS } from '../../functions/lib/permissions.js';
import { TWOFA_COOKIE } from '../../functions/lib/authFlow.js';
import { sha256Hex } from '../../functions/lib/crypto.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { makeEnv, seedUser, call, sessionFor, cookieOf, NOW } from '../helpers/api.js';
import { stubFetch } from '../helpers/fetchStub.js';

const PW = 'a-long-password-1';
const ADMIN_PW = 'correct-horse-battery';
const RECOVERY = 'ABCD-EFGH-JKMN-PQRS';
const LIMIT = 10;
const STALE = '2000-01-01T00:00:00.000Z';

let fetchStub;
afterEach(() => { fetchStub?.restore(); fetchStub = undefined; });

// A non-system "Manager" (roles.manage + users.manage) with a stale session, an Admin with a
// recovery code, and a "Clerk" role with one user.
async function setup() {
  const db = createTestDb();
  const adminId = await seedUser(db, { username: 'owner', password: ADMIN_PW });
  await db.prepare('INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)').bind(adminId, await sha256Hex(RECOVERY)).run();
  const mgrId = await seedUser(db, { username: 'mgr', password: PW, roleName: 'Manager' });
  const mgrRole = await db.prepare("SELECT id FROM roles WHERE name = 'Manager'").first('id');
  for (const k of ['roles.manage', 'users.manage']) {
    await db.prepare('INSERT INTO role_permissions (role_id, permission_key) VALUES (?, ?)').bind(mgrRole, k).run();
  }
  const clerkId = await seedUser(db, { username: 'clerk1', password: PW, roleName: 'Clerk' });
  const clerkRole = await db.prepare("SELECT id FROM roles WHERE name = 'Clerk'").first('id');
  await db.prepare("INSERT INTO role_permissions (role_id, permission_key) VALUES (?, 'calendar.view')").bind(clerkRole).run();
  await sessionFor(db, clerkId);
  const otherRole = (await db.prepare('INSERT INTO roles (name, is_system, requires_2fa, created_at, updated_at) VALUES (?,0,0,?,?)')
    .bind('Other', NOW, NOW).run()).meta.last_row_id;
  const token = await sessionFor(db, mgrId);
  return { db, token, clerkId, clerkRole, otherRole };
}

// Counts one request; the session is made stale right before it so loadAuth does its touch.
async function measure(t, label, db, run) {
  await db.prepare('UPDATE sessions SET last_seen_at = ?').bind(STALE).run();
  const { db: counted, counter } = countStatements(db);
  const res = await run(makeEnv(counted));
  t.diagnostic(`${label}: ${counter.n} statements`);
  assert.ok(counter.n <= LIMIT, `${label}: ${counter.n} statements > ${LIMIT}\n${counter.sql.join('\n')}`);
  return { res, n: counter.n };
}

test('roles PATCH (rename + full catalog + requires2fa on) stays within 10 statements', async (t) => {
  const { db, token, clerkRole } = await setup();
  const { res, n } = await measure(t, 'roles PATCH', db, (env) => call(patchRole, {
    path: `/api/roles/${clerkRole}`, method: 'PATCH', env, cookies: cookieOf(token), params: { id: String(clerkRole) },
    body: { name: 'Senior Clerk', requires2fa: true, permissions: PERMISSIONS.map((p) => p.key) },
  }));
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  assert.equal(n, 10); // loadAuth 3 + role read 1 + permissions read 1 + batch 5
});

test('roles PATCH rename onto an existing name is still 409 ROLE_NAME_TAKEN (no pre-check)', async (t) => {
  const { db, token, clerkRole } = await setup();
  const { res } = await measure(t, 'roles PATCH (name taken)', db, (env) => call(patchRole, {
    path: `/api/roles/${clerkRole}`, method: 'PATCH', env, cookies: cookieOf(token), params: { id: String(clerkRole) },
    body: { name: 'other' },
  }));
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error.code, 'ROLE_NAME_TAKEN');
  assert.equal(await db.prepare("SELECT name FROM roles WHERE id = ?").bind(clerkRole).first('name'), 'Clerk');
});

test('users PATCH (role + active + name + email) stays within 10 statements', async (t) => {
  const { db, token, clerkId, otherRole } = await setup();
  const { res, n } = await measure(t, 'users PATCH', db, (env) => call(patchUser, {
    path: `/api/users/${clerkId}`, method: 'PATCH', env, cookies: cookieOf(token), params: { id: String(clerkId) },
    body: { displayName: 'Clerk One', email: 'c1@example.com', roleId: otherRole, isActive: false },
  }));
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  assert.equal(n, 8); // loadAuth 3 + user read 1 + role read 1 + batch 3
});

test('login (2FA path) stays within 10 statements', async (t) => {
  const { db, token } = await setup();
  fetchStub = stubFetch(() => new Response('{"messageId":"m1"}', { status: 201 }));
  const { res, n } = await measure(t, 'login 2FA', db, (env) => call(login, {
    path: '/api/auth/login', env, cookies: cookieOf(token), body: { username: 'owner', password: ADMIN_PW },
  }));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).step, '2fa');
  assert.equal(n, 7); // loadAuth 3 + lock check 1 + user lookup 1 + batch 2
});

test('recovery-code completion stays within 10 statements', async (t) => {
  const { db, token } = await setup();
  fetchStub = stubFetch(() => new Response('{"messageId":"m1"}', { status: 201 }));
  const started = await call(login, { path: '/api/auth/login', env: makeEnv(db), body: { username: 'owner', password: ADMIN_PW } });
  const twofa = started.headers.getSetCookie().find((c) => c.startsWith(`${TWOFA_COOKIE}=`)).split(';')[0].split('=')[1];
  const { res, n } = await measure(t, 'recovery-code', db, (env) => call(recoveryCode, {
    path: '/api/auth/recovery-code', env, cookies: { ...cookieOf(token), [TWOFA_COOKIE]: twofa }, body: { code: RECOVERY.toLowerCase() },
  }));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).step, 'done');
  assert.equal(n, 10); // loadAuth 3 + challenge read 1 + codes read 1 + batch 5
});
