// PATCH /api/users/:id { displayName?, email?, roleId?, isActive? }
// D1 statements: read user 1 + role check 0-1 + batch 2-3 + middleware loadAuth 1-3 = max 8
// (test/api/queryCount.test.js).
// The batch is [conditional UPDATE, revoke sessions, activity]. The revoke and activity statements
// only act when the user's row now holds the requested role/active values, which is false when the
// UPDATE was refused by the last-Admin rule - so a refused change revokes and logs nothing.
import { ApiError, json, readJson } from '../../lib/http.js';
import { v } from '../../lib/validate.js';
import { clientIp, requirePermission } from '../../lib/guard.js';
import { logStmt } from '../../lib/activity.js';
import { adminOnly, deactivateOrDemoteStmt, parseUserId } from '../../lib/users.js';

const KNOWN = ['displayName', 'email', 'roleId', 'isActive'];

export async function onRequestPatch(context) {
  const auth = requirePermission(context, 'users.manage');
  const { request, env } = context;
  const db = env.DB;
  const id = parseUserId(context.params);
  const body = await readJson(request, { maxBytes: 4096 });
  const present = KNOWN.filter((k) => body[k] !== undefined);
  if (!present.length) throw new ApiError(422, 'VALIDATION', 'No updatable fields given', { field: KNOWN.join(',') });

  if (id === auth.user.id && (present.includes('roleId') || present.includes('isActive'))) {
    throw new ApiError(403, 'SELF_CHANGE', 'You cannot change your own role or active status');
  }
  const set = {};
  if (present.includes('displayName')) set.display_name = v.string(body.displayName, 'displayName', { max: 100 });
  if (present.includes('email')) set.email = body.email === null || body.email === '' ? null : v.email(body.email, 'email');
  if (present.includes('roleId')) set.role_id = v.int(body.roleId, 'roleId', { min: 1 });
  if (present.includes('isActive')) set.is_active = v.bool(body.isActive, 'isActive') ? 1 : 0;

  const before = await db.prepare('SELECT u.display_name, u.email, u.role_id, u.is_active, r.is_system FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?').bind(id).first();
  if (!before) throw new ApiError(404, 'NOT_FOUND', 'User not found');
  if (before.is_system && !auth.role.is_system) throw adminOnly();
  if ('role_id' in set) {
    const role = await db.prepare('SELECT id, is_system FROM roles WHERE id = ?').bind(set.role_id).first();
    if (!role) throw new ApiError(422, 'VALIDATION', 'roleId does not exist', { field: 'roleId' });
    if (role.is_system && !auth.role.is_system) throw adminOnly();
  }

  const beforeOut = { displayName: before.display_name, email: before.email, roleId: before.role_id, isActive: !!before.is_active };
  const afterOut = {
    displayName: set.display_name ?? before.display_name,
    email: 'email' in set ? set.email : before.email,
    roleId: set.role_id ?? before.role_id,
    isActive: 'is_active' in set ? !!set.is_active : !!before.is_active,
  };
  const diff = (o) => Object.fromEntries(KNOWN.filter((k) => beforeOut[k] !== afterOut[k]).map((k) => [k, o[k]]));

  // "The change applied" = the row now holds the requested role/active values.
  const guarded = ['role_id', 'is_active'].filter((c) => c in set);
  const when = guarded.length
    ? { sql: guarded.map((c) => `(SELECT ${c} FROM users WHERE id = ?) = ?`).join(' AND '), params: guarded.flatMap((c) => [id, set[c]]) }
    : null;
  const sessionsChange = set.role_id !== before.role_id && 'role_id' in set || 'is_active' in set && set.is_active !== before.is_active;

  const stmts = [deactivateOrDemoteStmt(db, { userId: id, set })];
  if (sessionsChange) {
    stmts.push(db.prepare(`UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL${when ? ` AND ${when.sql}` : ''}`)
      .bind(new Date().toISOString(), id, ...(when?.params ?? [])));
  }
  stmts.push(logStmt(db, {
    entityType: 'user', entityId: id, action: 'USER_UPDATED', actor: auth.user,
    details: { before: diff(beforeOut), after: diff(afterOut) }, ip: clientIp(request), when,
  }));
  const results = await db.batch(stmts);
  if (results[0].meta.changes === 0) {
    throw new ApiError(409, 'LAST_ADMIN', 'At least one active Admin must remain');
  }
  return json({ ok: true });
}
