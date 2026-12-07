// PATCH  /api/roles/:id { name?, requires2fa?, permissions? } (own role: name only)
//   D1 statements: read role 1 + read permissions 0-1 + batch 2-5 (UPDATE role, DELETE + INSERT
//   permissions, revoke unverified sessions, log) + middleware loadAuth 1-3 = max 10
//   (test/api/queryCount.test.js). A name clash is caught by UNIQUE COLLATE NOCASE -> 409.
// DELETE /api/roles/:id
//   D1 statements: read role 1 + user count 1 + batch 2 (+ user count 1 when refused) + middleware 1-3 = max 8.
import { ApiError, json, readJson } from '../../lib/http.js';
import { v } from '../../lib/validate.js';
import { clientIp, requirePermission } from '../../lib/guard.js';
import { logStmt } from '../../lib/activity.js';
import { parseId } from '../../lib/users.js';
import { isUniqueViolation, nameTaken, parsePermissionKeys, roleName } from '../../lib/roles.js';

const KNOWN = ['name', 'requires2fa', 'permissions'];
const systemRole = () => new ApiError(403, 'SYSTEM_ROLE', 'The Admin role cannot be changed or deleted');
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Role not found');

export async function onRequestPatch(context) {
  const auth = requirePermission(context, 'roles.manage');
  const { request, env } = context;
  const db = env.DB;
  const id = parseId(context.params, 'Role');
  const role = await db.prepare('SELECT id, name, is_system, requires_2fa FROM roles WHERE id = ?').bind(id).first();
  if (!role) throw notFound();
  if (role.is_system) throw systemRole();
  const body = await readJson(request, { maxBytes: 8192 });
  const present = KNOWN.filter((k) => body[k] !== undefined);
  if (!present.length) throw new ApiError(422, 'VALIDATION', 'No updatable fields given', { field: KNOWN.join(',') });
  // Your own role: rename only, so nobody can lock themselves out or grant themselves more.
  if (id === auth.role.id && present.some((k) => k !== 'name')) {
    throw new ApiError(403, 'SELF_CHANGE', "You can rename your own role, but another admin must change its permissions or 2FA");
  }
  const name = present.includes('name') ? roleName(body.name) : role.name;
  const requires2fa = present.includes('requires2fa') ? v.bool(body.requires2fa, 'requires2fa') : !!role.requires_2fa;
  const keys = present.includes('permissions') ? parsePermissionKeys(body.permissions) : null;

  const beforePerms = keys
    ? (await db.prepare('SELECT permission_key FROM role_permissions WHERE role_id = ? ORDER BY permission_key').bind(id).all()).results.map((r) => r.permission_key)
    : null;

  const now = new Date().toISOString();
  const stmts = [db.prepare('UPDATE roles SET name = ?, requires_2fa = ?, updated_at = ? WHERE id = ?').bind(name, requires2fa ? 1 : 0, now, id)];
  if (keys) {
    stmts.push(db.prepare('DELETE FROM role_permissions WHERE role_id = ?').bind(id));
    if (keys.length) stmts.push(db.prepare('INSERT INTO role_permissions (role_id, permission_key) SELECT ?, value FROM json_each(?)').bind(id, JSON.stringify(keys)));
  }
  if (requires2fa && !role.requires_2fa) {
    stmts.push(db.prepare(
      `UPDATE sessions SET revoked_at = ? WHERE revoked_at IS NULL AND twofa_verified = 0
          AND user_id IN (SELECT id FROM users WHERE role_id = ?)`
    ).bind(now, id));
  }
  const before = { name: role.name, requires2fa: !!role.requires_2fa };
  const after = { name, requires2fa };
  if (keys) {
    before.permissions = beforePerms;
    after.permissions = [...keys].sort();
  }
  stmts.push(logStmt(db, {
    entityType: 'role', entityId: id, action: 'ROLE_UPDATED', actor: auth.user, details: { before, after }, ip: clientIp(request),
  }));
  let results;
  try {
    results = await db.batch(stmts);
  } catch (err) {
    // A rename onto an existing name (UNIQUE COLLATE NOCASE) rolls the whole batch back.
    if (isUniqueViolation(err)) throw nameTaken();
    throw err;
  }
  if (results[0].meta.changes === 0) throw notFound();
  return json({ ok: true });
}

export async function onRequestDelete(context) {
  const auth = requirePermission(context, 'roles.manage');
  const { request, env } = context;
  const db = env.DB;
  const id = parseId(context.params, 'Role');
  const role = await db.prepare('SELECT id, name, is_system FROM roles WHERE id = ?').bind(id).first();
  if (!role) throw notFound();
  if (role.is_system) throw systemRole();
  const userCount = await db.prepare('SELECT COUNT(*) AS n FROM users WHERE role_id = ?').bind(id).first('n');
  if (userCount > 0) throw new ApiError(409, 'ROLE_IN_USE', "Move this role's users to another role first", { userCount });

  // The DELETE only runs while no user holds the role; the log only if the role is actually gone.
  const results = await db.batch([
    db.prepare('DELETE FROM roles WHERE id = ? AND is_system = 0 AND NOT EXISTS (SELECT 1 FROM users WHERE role_id = ?)').bind(id, id),
    logStmt(db, {
      entityType: 'role', entityId: id, action: 'ROLE_DELETED', actor: auth.user, details: { name: role.name }, ip: clientIp(request),
      when: { sql: 'NOT EXISTS (SELECT 1 FROM roles WHERE id = ?)', params: [id] },
    }),
  ]);
  if (results[0].meta.changes === 0) {
    const n = await db.prepare('SELECT COUNT(*) AS n FROM users WHERE role_id = ?').bind(id).first('n');
    throw new ApiError(409, 'ROLE_IN_USE', 'Move this role\'s users to another role first', { userCount: n });
  }
  return json({ ok: true });
}
