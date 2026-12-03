// GET  /api/roles -> roles with permissions and user counts. D1 statements: 2 + middleware loadAuth 1-3 = max 5.
// POST /api/roles -> create. D1 statements: name pre-check 1 + batch 2-3 + middleware 1-3 = max 7.
import { ApiError, json, readJson } from '../../lib/http.js';
import { v } from '../../lib/validate.js';
import { clientIp, requirePermission } from '../../lib/guard.js';
import { logStmt } from '../../lib/activity.js';
import { PERMISSIONS } from '../../lib/permissions.js';
import { isUniqueViolation, nameTaken, parsePermissionKeys, roleName } from '../../lib/roles.js';

export async function onRequestGet(context) {
  requirePermission(context, 'roles.manage');
  const db = context.env.DB;
  const [roles, perms] = await Promise.all([
    db.prepare(
      `SELECT r.id, r.name, r.is_system, r.requires_2fa,
              (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) AS user_count
         FROM roles r ORDER BY r.is_system DESC, r.name COLLATE NOCASE`
    ).all(),
    db.prepare('SELECT role_id, permission_key FROM role_permissions ORDER BY permission_key').all(),
  ]);
  const byRole = new Map();
  for (const p of perms.results) {
    if (!byRole.has(p.role_id)) byRole.set(p.role_id, []);
    byRole.get(p.role_id).push(p.permission_key);
  }
  const all = PERMISSIONS.map((p) => p.key);
  return json({
    items: roles.results.map((r) => ({
      id: r.id,
      name: r.name,
      isSystem: !!r.is_system,
      requires2fa: !!r.requires_2fa,
      permissions: r.is_system ? all : byRole.get(r.id) ?? [],
      userCount: r.user_count,
    })),
  });
}

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'roles.manage');
  const { request, env } = context;
  const db = env.DB;
  const body = await readJson(request, { maxBytes: 8192 });
  const name = roleName(body.name);
  const requires2fa = body.requires2fa === undefined ? false : v.bool(body.requires2fa, 'requires2fa');
  const keys = parsePermissionKeys(body.permissions ?? []);

  if (await db.prepare('SELECT 1 AS x FROM roles WHERE name = ?').bind(name).first()) throw nameTaken();

  const now = new Date().toISOString();
  const idOf = '(SELECT id FROM roles WHERE name = ?)';
  const stmts = [
    db.prepare('INSERT INTO roles (name, is_system, requires_2fa, created_at, updated_at) VALUES (?, 0, ?, ?, ?)')
      .bind(name, requires2fa ? 1 : 0, now, now),
    ...(keys.length ? [db.prepare(`INSERT INTO role_permissions (role_id, permission_key) SELECT ${idOf}, value FROM json_each(?)`).bind(name, JSON.stringify(keys))] : []),
    logStmt(db, {
      entityType: 'role', entityIdSql: { sql: idOf, params: [name] }, action: 'ROLE_CREATED', actor: auth.user,
      details: { name, requires2fa, permissions: keys }, ip: clientIp(request),
    }),
  ];
  let results;
  try {
    results = await db.batch(stmts);
  } catch (err) {
    if (isUniqueViolation(err)) throw nameTaken();
    throw err;
  }
  return json({ id: results[0].meta.last_row_id }, 201);
}
