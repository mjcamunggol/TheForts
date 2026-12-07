import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as listRoles, onRequestPost as createRole } from '../../functions/api/roles/index.js';
import { onRequestPatch as patchRole, onRequestDelete as deleteRole } from '../../functions/api/roles/[id].js';
import { onRequestGet as permissions } from '../../functions/api/permissions.js';
import { onRequestGet as activity } from '../../functions/api/activity.js';
import { onRequestGet as listUsers } from '../../functions/api/users/index.js';
import { onRequestGet as me } from '../../functions/api/auth/me.js';
import { createSessionStmts } from '../../functions/lib/session.js';
import { PERMISSIONS } from '../../functions/lib/permissions.js';
import { createTestDb } from '../helpers/d1.js';
import { makeEnv, seedUser, call, sessionFor, cookieOf } from '../helpers/api.js';

const PW = 'a-long-password-1';
const errorOf = async (res) => (await res.json()).error;

async function setup() {
  const db = createTestDb();
  const env = makeEnv(db);
  const adminId = await seedUser(db, { username: 'owner', password: PW });
  const token = await sessionFor(db, adminId);
  return { db, env, adminId, token };
}
const get = (h, env, token, path) => call(h, { path, method: 'GET', env, cookies: cookieOf(token) });
const post = (env, token, body) => call(createRole, { path: '/api/roles', env, body, cookies: cookieOf(token) });
const patch = (env, token, id, body) => call(patchRole, { path: `/api/roles/${id}`, method: 'PATCH', env, body, cookies: cookieOf(token), params: { id: String(id) } });
const del = (env, token, id) => call(deleteRole, { path: `/api/roles/${id}`, method: 'DELETE', env, cookies: cookieOf(token), params: { id: String(id) } });
const adminRoleId = (db) => db.prepare('SELECT id FROM roles WHERE is_system = 1').first('id');
const permsOf = (db, id) => db.prepare('SELECT permission_key FROM role_permissions WHERE role_id = ? ORDER BY 1').bind(id).all().then((r) => r.results.map((x) => x.permission_key));

test('owner creates a custom-named role and assigns it', async () => {
  const { db, env, token } = await setup();
  const res = await post(env, token, { name: '  Gate Staff ', permissions: ['gatepass.validate', 'gatepass.accept', 'gatepass.accept'] });
  assert.equal(res.status, 201);
  const { id } = await res.json();
  assert.deepEqual(await permsOf(db, id), ['gatepass.accept', 'gatepass.validate']);
  const list = await (await get(listRoles, env, token, '/api/roles')).json();
  const role = list.items.find((r) => r.id === id);
  assert.deepEqual(role, { id, name: 'Gate Staff', isSystem: false, requires2fa: false, permissions: ['gatepass.accept', 'gatepass.validate'], userCount: 0 });
  const admin = list.items.find((r) => r.isSystem);
  assert.equal(admin.permissions.length, PERMISSIONS.length);
  assert.equal(admin.userCount, 1);
  await seedUser(db, { username: 'guard1', password: PW, roleName: 'Gate Staff' });
  const list2 = await (await get(listRoles, env, token, '/api/roles')).json();
  assert.equal(list2.items.find((r) => r.id === id).userCount, 1);
  const act = await db.prepare("SELECT * FROM activity_log WHERE action = 'ROLE_CREATED'").first();
  assert.equal(act.entity_id, String(id));
  assert.deepEqual(JSON.parse(act.details_json).permissions, ['gatepass.validate', 'gatepass.accept']);
  // case-insensitive duplicate
  const dup = await post(env, token, { name: 'gate staff', permissions: [] });
  assert.equal(dup.status, 409);
  assert.equal((await errorOf(dup)).code, 'ROLE_NAME_TAKEN');
  assert.equal((await post(env, token, { name: '   ', permissions: [] })).status, 422);
  assert.equal((await post(env, token, { name: 'x'.repeat(41), permissions: [] })).status, 422);
});

test('unknown permission keys are rejected', async () => {
  const { db, env, token } = await setup();
  const res = await post(env, token, { name: 'Bad', permissions: ['gatepass.accept', 'fly', 'swim'] });
  assert.equal(res.status, 422);
  const e = await errorOf(res);
  assert.equal(e.code, 'UNKNOWN_PERMISSION');
  assert.deepEqual(e.details.keys, ['fly', 'swim']);
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM roles WHERE name = 'Bad'").first('n'), 0);
});

test('Admin role cannot be edited or deleted', async () => {
  const { db, env, token } = await setup();
  const id = await adminRoleId(db);
  const p = await patch(env, token, id, { name: 'Boss' });
  assert.equal(p.status, 403);
  assert.equal((await errorOf(p)).code, 'SYSTEM_ROLE');
  const d = await del(env, token, id);
  assert.equal(d.status, 403);
  assert.equal((await errorOf(d)).code, 'SYSTEM_ROLE');
  assert.equal((await patch(env, token, 9999, { name: 'x' })).status, 404);
  const bad = await call(patchRole, { path: '/api/roles/abc', method: 'PATCH', env, body: { name: 'x' }, cookies: cookieOf(token), params: { id: 'abc' } });
  assert.equal(bad.status, 404);
});

test('role in use cannot be deleted; unused role can', async () => {
  const { db, env, token } = await setup();
  const { id } = await (await post(env, token, { name: 'Temp', permissions: ['calendar.view'] })).json();
  await seedUser(db, { username: 'inactive1', password: PW, roleName: 'Temp', active: false });
  const res = await del(env, token, id);
  assert.equal(res.status, 409);
  const e = await errorOf(res);
  assert.equal(e.code, 'ROLE_IN_USE');
  assert.equal(e.details.userCount, 1);
  await db.prepare('DELETE FROM users WHERE username = ?').bind('inactive1').run();
  assert.equal((await del(env, token, id)).status, 200);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM role_permissions WHERE role_id = ?').bind(id).first('n'), 0);
  const act = await db.prepare("SELECT * FROM activity_log WHERE action = 'ROLE_DELETED'").first();
  assert.equal(act.entity_id, String(id));
  assert.equal((await del(env, token, id)).status, 404);
});

test('permission change takes effect on the next request', async () => {
  const { db, env, token } = await setup();
  const { id } = await (await post(env, token, { name: 'Clerk', permissions: ['calendar.view'] })).json();
  const uid = await seedUser(db, { username: 'clerk', password: PW, roleName: 'Clerk' });
  const ctoken = await sessionFor(db, uid);
  assert.equal((await get(listUsers, env, ctoken, '/api/users')).status, 403);
  const res = await patch(env, token, id, { permissions: ['calendar.view', 'users.manage'] });
  assert.equal(res.status, 200);
  assert.equal((await get(listUsers, env, ctoken, '/api/users')).status, 200);
  const act = await db.prepare("SELECT details_json FROM activity_log WHERE action = 'ROLE_UPDATED'").first();
  const d = JSON.parse(act.details_json);
  assert.deepEqual(d.before.permissions, ['calendar.view']);
  assert.deepEqual(d.after.permissions, ['calendar.view', 'users.manage']);
  // rename + conflicts + unknown keys
  assert.equal((await patch(env, token, id, { name: 'admin' })).status, 409);
  const unk = await patch(env, token, id, { permissions: ['nope'] });
  assert.equal((await errorOf(unk)).code, 'UNKNOWN_PERMISSION');
  assert.deepEqual(await permsOf(db, id), ['calendar.view', 'users.manage']);
  assert.equal((await patch(env, token, id, { name: 'Senior Clerk' })).status, 200);
  assert.equal(await db.prepare('SELECT name FROM roles WHERE id = ?').bind(id).first('name'), 'Senior Clerk');
});

test('a user cannot edit their own role', async () => {
  const { db, env, token } = await setup();
  const { id } = await (await post(env, token, { name: 'Role Managers', permissions: ['roles.manage'] })).json();
  const uid = await seedUser(db, { username: 'rm', password: PW, roleName: 'Role Managers' });
  const t = await sessionFor(db, uid);
  const res = await patch(env, t, id, { permissions: ['roles.manage', 'users.manage'] });
  assert.equal(res.status, 403);
  assert.equal((await errorOf(res)).code, 'SELF_CHANGE');
  assert.equal((await patch(env, t, id, { name: 'Role Managers', requires2fa: true })).status, 403);
  assert.deepEqual(await permsOf(db, id), ['roles.manage']);
});

test('a user can rename their own role', async () => {
  const { db, env, token } = await setup();
  const { id } = await (await post(env, token, { name: 'Role Managers', permissions: ['roles.manage'] })).json();
  const uid = await seedUser(db, { username: 'rm', password: PW, roleName: 'Role Managers' });
  const t = await sessionFor(db, uid);
  assert.equal((await patch(env, t, id, { name: 'Managers' })).status, 200);
  assert.equal(await db.prepare('SELECT name FROM roles WHERE id = ?').bind(id).first('name'), 'Managers');
  assert.deepEqual(await permsOf(db, id), ['roles.manage']);
});

test('turning on requires2fa logs out unverified sessions of that role', async () => {
  const { db, env, token } = await setup();
  const { id } = await (await post(env, token, { name: 'Desk', permissions: ['calendar.view'] })).json();
  const uid = await seedUser(db, { username: 'desk1', password: PW, roleName: 'Desk' });
  const verified = await sessionFor(db, uid);
  const { token: unverified, stmts } = await createSessionStmts(db, { userId: uid, twofaVerified: false, ip: '1.1.1.1', userAgent: 'test-agent' });
  await db.batch(stmts);
  assert.equal((await get(me, env, unverified, '/api/auth/me')).status, 200);
  const res = await patch(env, token, id, { requires2fa: true });
  assert.equal(res.status, 200);
  assert.equal((await get(me, env, unverified, '/api/auth/me')).status, 401);
  assert.equal((await get(me, env, verified, '/api/auth/me')).status, 200);
  assert.equal((await get(me, env, token, '/api/auth/me')).status, 200);
});

test('activity endpoint lists role changes newest first and needs audit.view', async () => {
  const { db, env, token } = await setup();
  const { id } = await (await post(env, token, { name: 'Desk', permissions: [] })).json();
  await patch(env, token, id, { permissions: ['calendar.view'] });
  await patch(env, token, id, { requires2fa: true });
  const res = await get(activity, env, token, '/api/activity?entityType=role&entityId=' + id);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.items.map((i) => i.action), ['ROLE_UPDATED', 'ROLE_UPDATED', 'ROLE_CREATED']);
  assert.equal(body.total, 3);
  assert.equal(body.page, 1);
  assert.equal(body.pageSize, 25);
  assert.equal(body.items[0].actorLabel, 'owner');
  assert.equal(body.items[0].details.after.requires2fa, true);
  assert.ok(body.items[0].createdAt);
  assert.equal((await (await get(activity, env, token, '/api/activity?entityType=user')).json()).total, 0);
  assert.equal((await get(activity, env, token, '/api/activity?page=0')).status, 422);
  assert.equal((await (await get(activity, env, token, '/api/activity?page=2')).json()).items.length, 0);
  const uid = await seedUser(db, { username: 'desk1', password: PW, roleName: 'Desk' });
  const t = await sessionFor(db, uid);
  assert.equal((await get(activity, env, t, '/api/activity')).status, 403);
  assert.equal((await get(permissions, env, t, '/api/permissions')).status, 403);
  assert.equal((await get(listRoles, env, t, '/api/roles')).status, 403);
  const perms = await (await get(permissions, env, token, '/api/permissions')).json();
  assert.deepEqual(perms.items, PERMISSIONS.filter((p) => !NO_SCREEN.includes(p.key)));
});

const NO_SCREEN = ['analytics.bookings', 'analytics.past_months', 'gatepass.reverse', 'audit.view', 'settings.manage'];

test('the role editor lists only permissions with a screen in the dashboard; hidden ones still exist for Admin', async () => {
  const { env, token } = await setup();
  const keys = (await (await get(permissions, env, token, '/api/permissions')).json()).items.map((p) => p.key);
  for (const k of NO_SCREEN) {
    assert.ok(!keys.includes(k), k);
    assert.ok(PERMISSIONS.some((p) => p.key === k), k);
  }
  assert.ok(keys.includes('expenses.manage') && keys.includes('pos.add'));
});

test('full-catalog role is stored with one insert statement and a small batch', async () => {
  const { db, env, token } = await setup();
  const all = PERMISSIONS.map((p) => p.key);
  const { id } = await (await post(env, token, { name: 'Everything', permissions: all })).json();
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM role_permissions WHERE role_id = ?').bind(id).first('n');
  assert.equal(await count(), PERMISSIONS.length);
  await patch(env, token, id, { permissions: ['calendar.view'] });
  assert.equal(await count(), 1);
  let sizes = [];
  const counting = { ...db, prepare: db.prepare.bind(db), async batch(stmts) { sizes.push(stmts.length); return db.batch(stmts); } };
  const res = await patch({ ...env, DB: counting }, token, id, { permissions: all });
  assert.equal(res.status, 200);
  assert.equal(await count(), PERMISSIONS.length);
  assert.ok(sizes.length === 1 && sizes[0] <= 6, `batch sizes: ${sizes}`);
});
