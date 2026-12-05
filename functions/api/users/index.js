// GET  /api/users  -> list with role and last login, plus role names for the picker. D1 statements: batch 2 + middleware loadAuth 1-3 = max 5.
// POST /api/users  -> create. D1 statements: role check 1 + batch 2 + middleware 1-3 = max 6.
import { ApiError, json, readJson } from '../../lib/http.js';
import { v } from '../../lib/validate.js';
import { hashPassword, iterationsFrom } from '../../lib/crypto.js';
import { clientIp, requirePermission } from '../../lib/guard.js';
import { logStmt } from '../../lib/activity.js';
import { adminOnly, checkPasswordRules, normalizeUsername } from '../../lib/users.js';

export async function onRequestGet(context) {
  requirePermission(context, 'users.manage');
  const db = context.env.DB;
  const [{ results }, roles] = await db.batch([db.prepare(
    `SELECT u.id, u.username, u.display_name, u.email, u.is_active, u.must_change_password,
            r.id AS role_id, r.name AS role_name,
            (SELECT MAX(e.created_at) FROM auth_events e
              WHERE e.user_id = u.id AND e.event IN ('LOGIN_OK','2FA_OK')) AS last_login_at
       FROM users u JOIN roles r ON r.id = u.role_id
      ORDER BY u.username`
  ), db.prepare('SELECT id, name, is_system FROM roles ORDER BY is_system DESC, name COLLATE NOCASE')]);
  return json({
    items: results.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.display_name,
      email: u.email,
      role: { id: u.role_id, name: u.role_name },
      isActive: !!u.is_active,
      mustChangePassword: !!u.must_change_password,
      lastLoginAt: u.last_login_at,
    })),
    // Names only (no permissions): users.manage needs them to assign a role without roles.manage.
    roles: roles.results.map((r) => ({ id: r.id, name: r.name, isSystem: !!r.is_system })),
  });
}

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'users.manage');
  const { request, env } = context;
  const db = env.DB;
  const body = await readJson(request, { maxBytes: 8192 });
  const username = normalizeUsername(body.username);
  const displayName = v.string(body.displayName, 'displayName', { max: 100 });
  const email = body.email == null || body.email === '' ? null : v.email(body.email, 'email');
  const roleId = v.int(body.roleId, 'roleId', { min: 1 });
  const requireChange = body.requireChange === undefined ? true : v.bool(body.requireChange, 'requireChange');
  checkPasswordRules(body.password, username);

  const role = await db.prepare('SELECT id, is_system FROM roles WHERE id = ?').bind(roleId).first();
  if (!role) throw new ApiError(422, 'VALIDATION', 'roleId does not exist', { field: 'roleId' });
  if (role.is_system && !auth.role.is_system) throw adminOnly();

  const h = await hashPassword(body.password, iterationsFrom(env));
  const at = new Date().toISOString();
  let results;
  try {
    results = await db.batch([
      db.prepare(
        `INSERT INTO users (username, display_name, email, role_id, password_hash, password_salt, password_iterations, is_active, must_change_password, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,1,?,?,?)`
      ).bind(username, displayName, email, roleId, h.hash, h.salt, h.iterations, requireChange ? 1 : 0, at, at),
      logStmt(db, {
        entityType: 'user', entityIdSql: { sql: 'CAST(last_insert_rowid() AS TEXT)' }, action: 'USER_CREATED', actor: auth.user,
        details: { username, displayName, email, roleId, requireChange }, ip: clientIp(request),
      }),
    ]);
  } catch (err) {
    if (/UNIQUE/i.test(String(err?.message)) && /username/i.test(String(err?.message))) {
      throw new ApiError(409, 'USERNAME_TAKEN', 'That username is already taken', { field: 'username' });
    }
    throw err;
  }
  return json({ id: results[0].meta.last_row_id }, 201);
}
