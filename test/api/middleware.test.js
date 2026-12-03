import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from '../../functions/api/_middleware.js';
import { requireAuth, requirePermission, clientIp } from '../../functions/lib/guard.js';
import { ApiError, json } from '../../functions/lib/http.js';
import { createTestDb } from '../helpers/d1.js';
import { makeContext, runChain } from '../helpers/ctx.js';
import { SESSION_COOKIE, createSessionStmts } from '../../functions/lib/session.js';

const NOW = '2026-01-01T00:00:00.000Z';

async function seed(db, { roleId = 5, mustChange = 0 } = {}) {
  await db.prepare("INSERT INTO roles (id, name, is_system, requires_2fa, created_at, updated_at) VALUES (5,'Clerk',0,0,?,?)").bind(NOW, NOW).run();
  await db.prepare("INSERT INTO role_permissions (role_id, permission_key) VALUES (5,'bookings.view')").run();
  await db.prepare("INSERT INTO users (id, username, display_name, email, role_id, password_hash, password_salt, password_iterations, is_active, must_change_password, created_at, updated_at) VALUES (1,'clerk','Clerk','c@x.com',?,'x','y',1,1,?,?,?)").bind(roleId, mustChange, NOW, NOW).run();
  const { token, stmts } = await createSessionStmts(db, { userId: 1, twofaVerified: 0, ip: '1.1.1.1', userAgent: 'ua' });
  await db.batch(stmts);
  return token;
}

const errBody = async (res) => (await res.json()).error;

test('POST without X-Forts-Request is 403 CSRF_FAILED', async () => {
  const { res } = await runChain(onRequest, { method: 'POST', headers: { 'X-Forts-Request': null }, env: { DB: createTestDb() } });
  assert.equal(res.status, 403);
  assert.equal((await errBody(res)).code, 'CSRF_FAILED');
});

test('POST from another Origin or with no Origin is 403', async () => {
  const env = { DB: createTestDb() };
  let { res } = await runChain(onRequest, { method: 'POST', headers: { Origin: 'https://evil.example' }, env });
  assert.equal(res.status, 403);
  ({ res } = await runChain(onRequest, { method: 'DELETE', headers: { Origin: null }, env }));
  assert.equal(res.status, 403);
  ({ res } = await runChain(onRequest, { method: 'POST', env }));
  assert.equal(res.status, 200);
});

test('GET passes without CSRF headers', async () => {
  const { res } = await runChain(onRequest, { env: { DB: createTestDb() } });
  assert.equal(res.status, 200);
});

test('webhooks are exempt from CSRF', async () => {
  let reached = false;
  const { res } = await runChain(onRequest, {
    method: 'POST', url: 'https://theforts.pages.dev/api/webhooks/example',
    headers: { Origin: null, 'X-Forts-Request': null }, env: { DB: createTestDb() },
    handler: async () => { reached = true; return json({ ok: true }); },
  });
  assert.equal(res.status, 200);
  assert.ok(reached);
});

test('thrown ApiError becomes JSON error', async () => {
  const { res } = await runChain(onRequest, {
    env: { DB: createTestDb() },
    handler: async () => { throw new ApiError(404, 'NOT_FOUND', 'x'); },
  });
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: { code: 'NOT_FOUND', message: 'x', details: {} } });
});

test('unexpected error becomes 500 INTERNAL', async () => {
  const orig = console.error;
  console.error = () => {};
  try {
    const { res } = await runChain(onRequest, { env: { DB: createTestDb() }, handler: async () => { throw new Error('boom'); } });
    assert.equal(res.status, 500);
    assert.equal((await errBody(res)).code, 'INTERNAL');
  } finally {
    console.error = orig;
  }
});

test('attachAuth sets context.data.auth from the session cookie', async () => {
  const db = createTestDb();
  const token = await seed(db);
  const { context } = await runChain(onRequest, { env: { DB: db }, cookies: { [SESSION_COOKIE]: token } });
  assert.equal(context.data.auth.user.username, 'clerk');
  const anon = await runChain(onRequest, { env: { DB: db } });
  assert.equal(anon.context.data.auth, null);
});

test('requirePermission: 401 without session, 403 without permission, passes with it', async () => {
  const db = createTestDb();
  const token = await seed(db);
  const run = (key, cookies = {}) => runChain(onRequest, {
    env: { DB: db }, cookies,
    handler: async (ctx) => { requirePermission(ctx, key); return json({ ok: true }); },
  }).then((r) => r.res);
  let res = await run('bookings.view');
  assert.equal(res.status, 401);
  assert.equal((await errBody(res)).code, 'UNAUTHENTICATED');
  res = await run('users.manage', { [SESSION_COOKIE]: token });
  assert.equal(res.status, 403);
  assert.equal((await errBody(res)).code, 'FORBIDDEN');
  res = await run('bookings.view', { [SESSION_COOKIE]: token });
  assert.equal(res.status, 200);
});

test('must_change_password blocks other endpoints but not /api/auth/change-password', async () => {
  const db = createTestDb();
  const token = await seed(db, { mustChange: 1 });
  const hit = (path) => runChain(onRequest, {
    env: { DB: db }, url: `https://theforts.pages.dev${path}`, cookies: { [SESSION_COOKIE]: token },
    handler: async (ctx) => { requireAuth(ctx); return json({ ok: true }); },
  }).then((r) => r.res);
  const blocked = await hit('/api/bookings');
  assert.equal(blocked.status, 403);
  assert.equal((await errBody(blocked)).code, 'PASSWORD_CHANGE_REQUIRED');
  for (const p of ['/api/auth/change-password', '/api/auth/me', '/api/auth/logout']) {
    assert.equal((await hit(p)).status, 200, p);
  }
  assert.equal((await hit('/api/auth/me/extra')).status, 403);
});

test('clientIp returns header or 0.0.0.0', () => {
  assert.equal(clientIp(new Request('https://x.test/', { headers: { 'CF-Connecting-IP': '9.9.9.9' } })), '9.9.9.9');
  assert.equal(clientIp(new Request('https://x.test/')), '0.0.0.0');
});

test('makeContext adds CSRF headers for mutating methods and builds cookies', () => {
  const c = makeContext({ method: 'POST', cookies: { a: '1', b: '2' }, body: { x: 1 } });
  assert.equal(c.request.headers.get('Origin'), 'https://theforts.pages.dev');
  assert.equal(c.request.headers.get('X-Forts-Request'), '1');
  assert.equal(c.request.headers.get('Cookie'), 'a=1; b=2');
});
