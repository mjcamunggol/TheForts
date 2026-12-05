// Shared checks for the staff-user endpoints.
import { ApiError } from './http.js';

const invalid = (field, message) => new ApiError(422, 'VALIDATION', message, { field });
export const adminOnly = () => new ApiError(403, 'FORBIDDEN', 'Only an Admin can manage Admin accounts');

const USERNAME_RE = /^[a-z0-9._]{3,32}$/;

export function normalizeUsername(raw, field = 'username') {
  if (typeof raw !== 'string') throw invalid(field, `${field} must be a string`);
  const s = raw.trim().toLowerCase();
  if (!USERNAME_RE.test(s)) {
    throw invalid(field, `${field} must be 3-32 characters: letters, digits, dot or underscore`);
  }
  return s;
}

// At least 10 characters, at most 1024, and must not contain the username (case-insensitive).
// `label` is what staff read; `field` is the API name, kept in details only.
export function checkPasswordRules(password, username, field = 'password', label = 'Password') {
  if (typeof password !== 'string' || password.length < 10) throw invalid(field, `${label} must be at least 10 characters`);
  if (password.length > 1024) throw invalid(field, `${label} must be at most 1024 characters`);
  if (username && password.toLowerCase().includes(String(username).toLowerCase())) {
    throw invalid(field, `${label} must not contain the username`);
  }
}

// :id path param -> positive integer, else 404.
export function parseId(params, what = 'User') {
  const raw = params?.id;
  if (typeof raw !== 'string' || !/^[1-9]\d{0,14}$/.test(raw)) throw new ApiError(404, 'NOT_FOUND', `${what} not found`);
  return Number(raw);
}
export const parseUserId = (params) => parseId(params, 'User');

const SETTABLE = new Set(['display_name', 'email', 'role_id', 'is_active']);
const SYSTEM_ROLE_IDS = '(SELECT id FROM roles WHERE is_system = 1)';

// One conditional UPDATE. The change applies unless the target is currently an active user of a
// system role AND the change would remove them (is_active -> 0, or role_id -> a non-system role)
// AND no OTHER active system-role user exists. All of that is evaluated inside the UPDATE itself,
// so two concurrent requests cannot both pass a stale check.
export function deactivateOrDemoteStmt(db, { userId, set }) {
  const cols = Object.keys(set);
  for (const c of cols) if (!SETTABLE.has(c)) throw new Error(`deactivateOrDemoteStmt: cannot set ${c}`);
  if (!cols.length) throw new Error('deactivateOrDemoteStmt: nothing to set');
  const removes = [];
  const removeParams = [];
  if ('is_active' in set && !set.is_active) removes.push('1');
  if ('role_id' in set) {
    removes.push(`? NOT IN ${SYSTEM_ROLE_IDS}`);
    removeParams.push(set.role_id);
  }
  let guard = '';
  if (removes.length) {
    guard = ` AND NOT (users.is_active = 1 AND users.role_id IN ${SYSTEM_ROLE_IDS} AND (${removes.join(' OR ')})
      AND NOT EXISTS (SELECT 1 FROM users o JOIN roles ro ON ro.id = o.role_id
                       WHERE o.is_active = 1 AND ro.is_system = 1 AND o.id != users.id))`;
  }
  const sql = `UPDATE users SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?${guard}`;
  return db.prepare(sql).bind(...cols.map((c) => set[c]), new Date().toISOString(), userId, ...removeParams);
}
