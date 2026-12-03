import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from '../helpers/d1.js';
import { SESSION_COOKIE, SESSION_HOURS, cookieHeader, readCookie, createSessionStmts, loadAuth, revokeUserSessionsStmt } from '../../functions/lib/session.js';
import { sha256Hex } from '../../functions/lib/crypto.js';

const NOW = '2026-01-01T00:00:00.000Z';

async function seedUser(db, { roleId = 1, active = 1 } = {}) {
  await db.prepare("INSERT INTO users (id, username, display_name, email, role_id, password_hash, password_salt, password_iterations, is_active, created_at, updated_at) VALUES (1,'owner','Owner','o@x.com',?,'x','y',1,?,?,?)").bind(roleId, active, NOW, NOW).run();
}
async function seedCustomRole(db, requires2fa = 0) {
  await db.prepare("INSERT INTO roles (id, name, is_system, requires_2fa, created_at, updated_at) VALUES (5,'Clerk',0,?,?,?)").bind(requires2fa, NOW, NOW).run();
  await db.prepare("INSERT INTO role_permissions (role_id, permission_key) VALUES (5,'bookings.view'),(5,'calendar.view'),(5,'bogus.key')").run();
}
async function newSession(db, twofaVerified) {
  const { token, stmts } = await createSessionStmts(db, { userId: 1, twofaVerified, ip: '1.1.1.1', userAgent: 'ua' });
  await db.batch(stmts);
  return { token, req: new Request('https://x.test/api/me', { headers: { Cookie: `a=b; ${SESSION_COOKIE}=${token}; c=d` } }) };
}

test('session loads for active user and is null after revoke', async () => {
  const db = createTestDb();
  await seedUser(db);
  const { token, req } = await newSession(db, 1);
  const auth = await loadAuth(db, req);
  assert.equal(auth.user.id, 1);
  assert.equal(auth.user.username, 'owner');
  assert.equal(auth.role.name, 'Admin');
  assert.equal(auth.role.is_system, 1);
  assert.ok(auth.permissions.includes('users.manage'));
  assert.equal(auth.sessionId, await sha256Hex(token));
  const row = await db.prepare('SELECT id, expires_at, created_at FROM sessions').first();
  assert.notEqual(row.id, token);
  const hours = (Date.parse(row.expires_at) - Date.parse(row.created_at)) / 3600000;
  assert.equal(Math.round(hours), SESSION_HOURS);
  await db.batch([revokeUserSessionsStmt(db, 1)]);
  assert.equal(await loadAuth(db, req), null);
});
test('non-system role gets only its known permissions', async () => {
  const db = createTestDb();
  await seedCustomRole(db, 0);
  await seedUser(db, { roleId: 5 });
  const { req } = await newSession(db, 0);
  const auth = await loadAuth(db, req);
  assert.deepEqual([...auth.permissions].sort(), ['bookings.view', 'calendar.view']);
});
test('no cookie or unknown token returns null', async () => {
  const db = createTestDb();
  await seedUser(db);
  assert.equal(await loadAuth(db, new Request('https://x.test/')), null);
  assert.equal(await loadAuth(db, new Request('https://x.test/', { headers: { Cookie: `${SESSION_COOKIE}=nope` } })), null);
});
test('deactivated user session is rejected on next request', async () => {
  const db = createTestDb();
  await seedUser(db);
  const { req } = await newSession(db, 1);
  assert.ok(await loadAuth(db, req));
  await db.prepare('UPDATE users SET is_active=0').run();
  assert.equal(await loadAuth(db, req), null);
});
test('role switched to requires_2fa invalidates non-2FA session', async () => {
  const db = createTestDb();
  await seedCustomRole(db, 0);
  await seedUser(db, { roleId: 5 });
  const { req } = await newSession(db, 0);
  assert.ok(await loadAuth(db, req));
  await db.prepare('UPDATE roles SET requires_2fa=1 WHERE id=5').run();
  assert.equal(await loadAuth(db, req), null);
});
test('system role session without 2FA is rejected', async () => {
  const db = createTestDb();
  await seedUser(db);
  const { req } = await newSession(db, 0);
  assert.equal(await loadAuth(db, req), null);
});
test('expired session is rejected', async () => {
  const db = createTestDb();
  await seedUser(db);
  const { req } = await newSession(db, 1);
  await db.prepare("UPDATE sessions SET expires_at='2000-01-01T00:00:00.000Z'").run();
  assert.equal(await loadAuth(db, req), null);
});
test('last_seen_at is throttled to once per 5 minutes', async () => {
  const db = createTestDb();
  await seedUser(db);
  const { req } = await newSession(db, 1);
  const first = (await db.prepare('SELECT last_seen_at FROM sessions').first()).last_seen_at;
  await loadAuth(db, req);
  assert.equal((await db.prepare('SELECT last_seen_at FROM sessions').first()).last_seen_at, first);
  await db.prepare("UPDATE sessions SET last_seen_at='2000-01-01T00:00:00.000Z'").run();
  await loadAuth(db, req);
  assert.ok((await db.prepare('SELECT last_seen_at FROM sessions').first()).last_seen_at > '2020');
});
test('cookie attributes', () => assert.match(cookieHeader(SESSION_COOKIE, 't', 60), /^__Host-forts_session=t; HttpOnly; Secure; SameSite=Strict; Path=\/; Max-Age=60$/));
test('readCookie parses multiple cookies and returns null when absent', () => {
  const r = new Request('https://x.test/', { headers: { Cookie: 'a=1;  b=2 ; __Host-forts_session=tok=en; c=3' } });
  assert.equal(readCookie(r, 'b'), '2');
  assert.equal(readCookie(r, '__Host-forts_session'), 'tok=en');
  assert.equal(readCookie(r, 'zz'), null);
  assert.equal(readCookie(new Request('https://x.test/'), 'a'), null);
});
