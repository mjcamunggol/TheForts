import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as listUsers, onRequestPost as createUser } from '../../functions/api/users/index.js';
import { onRequestPatch as patchUser } from '../../functions/api/users/[id].js';
import { onRequestPost as resetPassword } from '../../functions/api/users/[id]/reset-password.js';
import { onRequestPost as revokeSessions } from '../../functions/api/users/[id]/revoke-sessions.js';
import { onRequestGet as userLogins } from '../../functions/api/users/[id]/logins.js';
import { onRequestPost as login } from '../../functions/api/auth/login.js';
import { onRequestGet as me } from '../../functions/api/auth/me.js';
import { createTestDb } from '../helpers/d1.js';
import { makeEnv, seedUser, call, sessionFor, cookieOf } from '../helpers/api.js';
import { deactivateOrDemoteStmt } from '../../functions/lib/users.js';
import { isKnownPermission } from '../../functions/lib/permissions.js';

const PW = 'a-long-password-1';
const errorOf = async (res) => (await res.json()).error;

async function setup() {
  const db = createTestDb();
  const env = makeEnv(db);
  const adminId = await seedUser(db, { username: 'owner', password: PW });
  const token = await sessionFor(db, adminId);
  return { db, env, adminId, token };
}
const roleId = async (db, name) => (await db.prepare('SELECT id FROM roles WHERE name = ?').bind(name).first()).id;
const activeSystemCount = (db) => db.prepare(
  'SELECT COUNT(*) AS n FROM users u JOIN roles r ON r.id = u.role_id WHERE u.is_active = 1 AND r.is_system = 1'
).first('n');

const post = (env, token, body, path = '/api/users') => call(createUser, { path, env, body, cookies: cookieOf(token) });
const patch = (env, token, id, body) => call(patchUser, { path: `/api/users/${id}`, method: 'PATCH', env, body, cookies: cookieOf(token), params: { id: String(id) } });
const doMe = (env, token) => call(me, { path: '/api/auth/me', method: 'GET', env, cookies: cookieOf(token) });

test('owner creates a user with chosen username/password; it can log in', async () => {
  const { db, env, token } = await setup();
  const rid = (await db.prepare("INSERT INTO roles (name, is_system, requires_2fa, created_at, updated_at) VALUES ('Front Desk',0,0,'x','x')").run()).meta.last_row_id;
  const res = await post(env, token, { username: ' Clerk1 ', displayName: 'Clerk One', roleId: rid, password: 'clerk-password-1', requireChange: false });
  assert.equal(res.status, 201);
  const { id } = await res.json();
  const row = await db.prepare('SELECT username, must_change_password, role_id FROM users WHERE id = ?').bind(id).first();
  assert.deepEqual(row, { username: 'clerk1', must_change_password: 0, role_id: rid });
  const lr = await call(login, { path: '/api/auth/login', env, body: { username: 'clerk1', password: 'clerk-password-1' } });
  assert.equal(lr.status, 200);
  assert.equal((await lr.json()).step, 'done');
  const act = await db.prepare("SELECT * FROM activity_log WHERE action = 'USER_CREATED'").first();
  assert.equal(act.entity_id, String(id));
  assert.equal(act.actor_label, 'owner');
  // list shows role + lastLoginAt
  const list = await (await call(listUsers, { path: '/api/users', method: 'GET', env, cookies: cookieOf(token) })).json();
  const clerk = list.items.find((u) => u.id === id);
  assert.equal(clerk.role.name, 'Front Desk');
  assert.equal(clerk.isActive, true);
  assert.equal(clerk.mustChangePassword, false);
  assert.ok(clerk.lastLoginAt);
  assert.equal(list.items.find((u) => u.username === 'owner').lastLoginAt, null);
});

test('requireChange defaults to true', async () => {
  const { db, env, token } = await setup();
  const rid = (await db.prepare("INSERT INTO roles (name, is_system, requires_2fa, created_at, updated_at) VALUES ('R',0,0,'x','x')").run()).meta.last_row_id;
  const { id } = await (await post(env, token, { username: 'newbie', displayName: 'N', roleId: rid, password: 'fresh-pass-12345' })).json();
  assert.equal(await db.prepare('SELECT must_change_password AS m FROM users WHERE id = ?').bind(id).first('m'), 1);
});

test('duplicate username in another case -> 409 USERNAME_TAKEN', async () => {
  const { db, env, token } = await setup();
  const rid = await roleId(db, 'Admin');
  assert.equal((await post(env, token, { username: 'clerk1', displayName: 'A', roleId: rid, password: 'clerk-password-1' })).status, 201);
  const res = await post(env, token, { username: 'Clerk1', displayName: 'B', roleId: rid, password: 'clerk-password-2' });
  assert.equal(res.status, 409);
  assert.equal((await errorOf(res)).code, 'USERNAME_TAKEN');
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'USER_CREATED'").first('n'), 1);
});

test('invalid usernames, weak passwords and unknown role -> 422', async () => {
  const { db, env, token } = await setup();
  const rid = await roleId(db, 'Admin');
  for (const username of ['ab', 'has space', 'x'.repeat(33), 'bad/char']) {
    const res = await post(env, token, { username, displayName: 'A', roleId: rid, password: 'clerk-password-1' });
    assert.equal(res.status, 422, username);
    assert.equal((await errorOf(res)).details.field, 'username');
  }
  let res = await post(env, token, { username: 'okname', displayName: 'A', roleId: rid, password: 'short' });
  assert.equal(res.status, 422);
  res = await post(env, token, { username: 'okname', displayName: 'A', roleId: rid, password: 'my-OKNAME-pass' });
  assert.equal(res.status, 422);
  res = await post(env, token, { username: 'okname', displayName: 'A', roleId: 9999, password: 'clerk-password-1' });
  assert.equal(res.status, 422);
  assert.equal((await errorOf(res)).details.field, 'roleId');
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM users').first('n'), 1);
});

test('non-Admin without users.manage -> 403; unauthenticated -> 401', async () => {
  const { db, env } = await setup();
  const rid = (await db.prepare("INSERT INTO roles (name, is_system, requires_2fa, created_at, updated_at) VALUES ('Gate',0,0,'x','x')").run()).meta.last_row_id;
  await db.prepare('INSERT INTO role_permissions (role_id, permission_key) VALUES (?,?)').bind(rid, 'gatepass.accept').run();
  assert.ok(isKnownPermission('gatepass.accept'));
  const gateId = await seedUser(db, { username: 'gate', password: PW, roleName: 'Gate' });
  const t = await sessionFor(db, gateId);
  assert.equal((await call(listUsers, { path: '/api/users', method: 'GET', env, cookies: cookieOf(t) })).status, 403);
  assert.equal((await post(env, t, { username: 'abc', displayName: 'A', roleId: rid, password: 'clerk-password-1' })).status, 403);
  assert.equal((await patch(env, t, gateId, { displayName: 'x' })).status, 403);
  assert.equal((await call(listUsers, { path: '/api/users', method: 'GET', env })).status, 401);
});

test('cannot change own role or deactivate self -> 403 SELF_CHANGE', async () => {
  const { db, env, adminId, token } = await setup();
  const rid = (await db.prepare("INSERT INTO roles (name, is_system, requires_2fa, created_at, updated_at) VALUES ('R',0,0,'x','x')").run()).meta.last_row_id;
  for (const body of [{ isActive: false }, { roleId: rid }, { displayName: 'x', isActive: true }]) {
    const res = await patch(env, token, adminId, body);
    assert.equal(res.status, 403);
    assert.equal((await errorOf(res)).code, 'SELF_CHANGE');
  }
  // own display name is fine
  assert.equal((await patch(env, token, adminId, { displayName: 'The Owner' })).status, 200);
  assert.equal(await db.prepare('SELECT display_name AS d FROM users WHERE id = ?').bind(adminId).first('d'), 'The Owner');
});

test('last active Admin cannot be deactivated; two back-to-back removals leave one Admin', async () => {
  const { db, env, adminId: a, token } = await setup();
  const b = await seedUser(db, { username: 'admin_b', password: PW });
  const x = await seedUser(db, { username: 'custom_x', password: PW, roleName: 'Custom' });
  assert.ok(x);
  // 1
  assert.equal((await patch(env, token, b, { isActive: false })).status, 200);
  // 2
  const self = await patch(env, token, a, { isActive: false });
  assert.equal(self.status, 403);
  assert.equal((await errorOf(self)).code, 'SELF_CHANGE');
  // 3
  const r1 = await deactivateOrDemoteStmt(db, { userId: a, set: { is_active: 0 } }).run();
  const r2 = await deactivateOrDemoteStmt(db, { userId: a, set: { is_active: 0 } }).run();
  assert.equal(r1.meta.changes, 0);
  assert.equal(r2.meta.changes, 0);
  // 4
  assert.equal(await activeSystemCount(db), 1);
  // demoting the last Admin to a custom role is refused as well
  const custom = await roleId(db, 'Custom');
  assert.equal((await deactivateOrDemoteStmt(db, { userId: a, set: { role_id: custom } }).run()).meta.changes, 0);
  assert.equal(await activeSystemCount(db), 1);
});

test('PATCH answers 409 LAST_ADMIN, logs nothing and keeps sessions when a concurrent removal wins the race', async () => {
  const { db, adminId: a } = await setup();
  const b = await seedUser(db, { username: 'admin_b', password: PW });
  const ta = await sessionFor(db, a);
  const custom = (await db.prepare("INSERT INTO roles (name, is_system, requires_2fa, created_at, updated_at) VALUES ('Custom',0,0,'x','x')").run()).meta.last_row_id;
  // Admin A removes Admin B; between A's checks and the write, B (a concurrent request) removes... A.
  // Simulated by deactivating A directly right before the batch runs, so B is the only one left and A's change targets B.
  const racing = { ...db, prepare: db.prepare, async batch(stmts) {
    await db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').bind(a).run();
    return db.batch(stmts);
  } };
  const env = makeEnv(racing);
  for (const body of [{ isActive: false }, { roleId: custom }]) {
    const res = await patch(env, ta, b, body);
    assert.equal(res.status, 409);
    assert.equal((await errorOf(res)).code, 'LAST_ADMIN');
    await db.prepare('UPDATE users SET is_active = 1 WHERE id = ?').bind(a).run();
  }
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'USER_UPDATED'").first('n'), 0);
  const tb = await sessionFor(db, b);
  assert.equal((await doMe(makeEnv(db), tb)).status, 200, 'refused change must not revoke sessions');
  assert.equal(await db.prepare('SELECT is_active AS x FROM users WHERE id = ?').bind(b).first('x'), 1);
});

test('deactivation revokes sessions immediately; role change too', async () => {
  const { db, env, token } = await setup();
  const rid = (await db.prepare("INSERT INTO roles (name, is_system, requires_2fa, created_at, updated_at) VALUES ('R',0,0,'x','x')").run()).meta.last_row_id;
  const rid2 = (await db.prepare("INSERT INTO roles (name, is_system, requires_2fa, created_at, updated_at) VALUES ('R2',0,0,'x','x')").run()).meta.last_row_id;
  const u = await seedUser(db, { username: 'staff1', password: PW, roleName: 'R' });
  let t = await sessionFor(db, u);
  assert.equal((await doMe(env, t)).status, 200);
  const res = await patch(env, token, u, { isActive: false });
  assert.equal(res.status, 200);
  assert.equal((await doMe(env, t)).status, 401);
  const act = await db.prepare("SELECT details_json FROM activity_log WHERE action = 'USER_UPDATED'").first();
  assert.deepEqual(JSON.parse(act.details_json), { before: { isActive: true }, after: { isActive: false } });

  await patch(env, token, u, { isActive: true });
  t = await sessionFor(db, u);
  assert.equal((await doMe(env, t)).status, 200);
  assert.equal((await patch(env, token, u, { roleId: rid2 })).status, 200);
  assert.equal((await doMe(env, t)).status, 401);
  assert.ok(rid);
});

test('PATCH validation: empty body, unknown fields, unknown role, bad id -> 422/404', async () => {
  const { db, env, token } = await setup();
  const u = await seedUser(db, { username: 'staff1', password: PW, roleName: 'R' });
  assert.equal((await patch(env, token, u, {})).status, 422);
  assert.equal((await patch(env, token, u, { nonsense: 1 })).status, 422);
  const res = await patch(env, token, u, { roleId: 9999 });
  assert.equal(res.status, 422);
  assert.equal((await errorOf(res)).details.field, 'roleId');
  assert.equal((await patch(env, token, 9999, { displayName: 'x' })).status, 404);
  const bad = await call(patchUser, { path: '/api/users/abc', method: 'PATCH', env, body: { displayName: 'x' }, cookies: cookieOf(token), params: { id: 'abc' } });
  assert.equal(bad.status, 404);
  assert.equal((await patch(env, token, u, { displayName: 'New Name', email: 'a@b.co' })).status, 200);
  const row = await db.prepare('SELECT display_name, email FROM users WHERE id = ?').bind(u).first();
  assert.deepEqual(row, { display_name: 'New Name', email: 'a@b.co' });
});

test('reset-password rehashes, revokes sessions, enforces rules, forces change', async () => {
  const { db, env, token } = await setup();
  const u = await seedUser(db, { username: 'staff1', password: PW, roleName: 'R' });
  const t = await sessionFor(db, u);
  const url = `/api/users/${u}/reset-password`;
  const go = (body) => call(resetPassword, { path: url, env, body, cookies: cookieOf(token), params: { id: String(u) } });
  assert.equal((await go({ password: 'short' })).status, 422);
  assert.equal((await go({ password: 'has-STAFF1-inside' })).status, 422);
  assert.equal((await go({ password: 'brand-new-pass-1' })).status, 200);
  assert.equal((await doMe(env, t)).status, 401);
  assert.equal(await db.prepare('SELECT must_change_password AS m FROM users WHERE id = ?').bind(u).first('m'), 1);
  const ok = await call(login, { path: '/api/auth/login', env, body: { username: 'staff1', password: 'brand-new-pass-1' } });
  assert.equal(ok.status, 200);
  const old = await call(login, { path: '/api/auth/login', env, body: { username: 'staff1', password: PW } });
  assert.equal(old.status, 401);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'PASSWORD_RESET'").first('n'), 1);
  assert.equal((await call(resetPassword, { path: '/api/users/999/reset-password', env, body: { password: 'brand-new-pass-1' }, cookies: cookieOf(token), params: { id: '999' } })).status, 404);
});

test('revoke-sessions returns count and logs', async () => {
  const { db, env, token } = await setup();
  const u = await seedUser(db, { username: 'staff1', password: PW, roleName: 'R' });
  const t1 = await sessionFor(db, u);
  const t2 = await sessionFor(db, u);
  const res = await call(revokeSessions, { path: `/api/users/${u}/revoke-sessions`, env, cookies: cookieOf(token), params: { id: String(u) } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { revoked: 2 });
  assert.equal((await doMe(env, t1)).status, 401);
  assert.equal((await doMe(env, t2)).status, 401);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'SESSIONS_REVOKED'").first('n'), 1);
});

test('logins lists auth_events for the user, paged by 25', async () => {
  const { db, env, token } = await setup();
  const u = await seedUser(db, { username: 'staff1', password: PW, roleName: 'R' });
  const other = await seedUser(db, { username: 'staff2', password: PW, roleName: 'R' });
  const ins = db.prepare("INSERT INTO auth_events (user_id, username_tried, ip, event, created_at) VALUES (?,?,?,?,?)");
  for (let i = 0; i < 30; i++) await ins.bind(u, 'staff1', '9.9.9.9', 'LOGIN_OK', `2026-02-01T00:00:${String(i).padStart(2, '0')}.000Z`).run();
  await ins.bind(other, 'staff2', '8.8.8.8', 'LOGIN_FAIL', '2026-02-02T00:00:00.000Z').run();
  const get = (page) => call(userLogins, { path: `/api/users/${u}/logins${page !== undefined ? `?page=${page}` : ''}`, method: 'GET', env, cookies: cookieOf(token), params: { id: String(u) } });
  const p1 = await (await get()).json();
  assert.equal(p1.page, 1);
  assert.equal(p1.pageSize, 25);
  assert.equal(p1.total, 30);
  assert.equal(p1.items.length, 25);
  assert.deepEqual(Object.keys(p1.items[0]).sort(), ['createdAt', 'event', 'ip']);
  assert.equal(p1.items[0].createdAt, '2026-02-01T00:00:29.000Z');
  const p2 = await (await get(2)).json();
  assert.equal(p2.items.length, 5);
  assert.equal((await get('0')).status, 422);
  assert.equal((await get('abc')).status, 422);
  assert.equal((await call(userLogins, { path: '/api/users/999/logins', method: 'GET', env, cookies: cookieOf(token), params: { id: '999' } })).status, 404);
});

test('activity log never contains passwords', async () => {
  const { db, env, token } = await setup();
  const rid = await roleId(db, 'Admin');
  const secret1 = 'Secret-Create-Pw-77';
  const secret2 = 'Secret-Reset-Pw-88';
  const { id } = await (await post(env, token, { username: 'staffx', displayName: 'S', roleId: rid, password: secret1 })).json();
  await call(resetPassword, { path: `/api/users/${id}/reset-password`, env, body: { password: secret2 }, cookies: cookieOf(token), params: { id: String(id) } });
  await patch(env, token, id, { displayName: 'S2' });
  const rows = (await db.prepare('SELECT details_json, action FROM activity_log').all()).results;
  assert.ok(rows.length >= 3);
  const dump = JSON.stringify(rows);
  for (const s of [secret1, secret2, 'password_hash', 'password_salt']) assert.ok(!dump.includes(s), s);
  const list = JSON.stringify(await (await call(listUsers, { path: '/api/users', method: 'GET', env, cookies: cookieOf(token) })).json());
  assert.ok(!/hash|salt|password"/i.test(list.replace(/mustChangePassword/g, '')));
});

test('users.manage without an Admin role cannot touch Admin accounts, but manages others', async () => {
  const { db, env, adminId } = await setup();
  const mrole = (await db.prepare("INSERT INTO roles (name, is_system, requires_2fa, created_at, updated_at) VALUES ('Mgr',0,0,'x','x')").run()).meta.last_row_id;
  await db.prepare('INSERT INTO role_permissions (role_id, permission_key) VALUES (?,?)').bind(mrole, 'users.manage').run();
  const mgr = await seedUser(db, { username: 'mgr', password: PW, roleName: 'Mgr' });
  const t = await sessionFor(db, mgr);
  const adminRole = await roleId(db, 'Admin');
  const staff = await seedUser(db, { username: 'staff1', password: PW, roleName: 'Mgr' });
  const forbid = async (res) => {
    assert.equal(res.status, 403);
    const e = await errorOf(res);
    assert.equal(e.code, 'FORBIDDEN');
    assert.equal(e.message, 'Only an Admin can manage Admin accounts');
  };
  await forbid(await post(env, t, { username: 'newadmin', displayName: 'A', roleId: adminRole, password: 'clerk-password-1' }));
  await forbid(await patch(env, t, staff, { roleId: adminRole }));
  await forbid(await call(resetPassword, { path: `/api/users/${adminId}/reset-password`, env, body: { password: 'brand-new-pass-1' }, cookies: cookieOf(t), params: { id: String(adminId) } }));
  await forbid(await patch(env, t, adminId, { isActive: false }));
  await forbid(await call(revokeSessions, { path: `/api/users/${adminId}/revoke-sessions`, env, cookies: cookieOf(t), params: { id: String(adminId) } }));
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM users').first('n'), 3);
  // non-Admin accounts remain manageable
  const ok = await post(env, t, { username: 'clerk9', displayName: 'C', roleId: mrole, password: 'clerk-password-1' });
  assert.equal(ok.status, 201);
  assert.equal((await patch(env, t, staff, { displayName: 'Renamed' })).status, 200);
  assert.equal((await call(resetPassword, { path: `/api/users/${staff}/reset-password`, env, body: { password: 'brand-new-pass-1' }, cookies: cookieOf(t), params: { id: String(staff) } })).status, 200);
  assert.equal((await call(listUsers, { path: '/api/users', method: 'GET', env, cookies: cookieOf(t) })).status, 200);
});

test('GET /api/users lists roles (names only) so users.manage can pick one without roles.manage', async () => {
  const { db, env } = await setup();
  await db.prepare("INSERT INTO roles (name, is_system, requires_2fa, created_at, updated_at) VALUES ('Mgr',0,0,'x','x')").run();
  await db.prepare("INSERT INTO role_permissions (role_id, permission_key) SELECT id, 'users.manage' FROM roles WHERE name = 'Mgr'").run();
  const t = await sessionFor(db, await seedUser(db, { username: 'mgr2', password: PW, roleName: 'Mgr' }));
  const res = await call(listUsers, { path: '/api/users', method: 'GET', env, cookies: cookieOf(t) });
  assert.equal(res.status, 200);
  const { roles } = await res.json();
  const admin = roles.find((r) => r.name === 'Admin');
  assert.equal(admin.isSystem, true);
  assert.equal(roles.find((r) => r.name === 'Mgr').isSystem, false);
  assert.deepEqual(Object.keys(admin).sort(), ['id', 'isSystem', 'name']);
});
