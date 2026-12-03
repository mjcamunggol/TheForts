// Shared checks for the role endpoints.
import { ApiError } from './http.js';
import { v } from './validate.js';
import { isKnownPermission } from './permissions.js';

export const roleName = (raw) => v.string(raw, 'name', { max: 40 });
export const nameTaken = () => new ApiError(409, 'ROLE_NAME_TAKEN', 'A role with that name already exists', { field: 'name' });
export const isUniqueViolation = (err) => /UNIQUE/i.test(String(err?.message ?? err));

// Array of permission keys -> de-duplicated list; unknown keys -> 422 listing exactly the bad ones.
export function parsePermissionKeys(raw, field = 'permissions') {
  if (!Array.isArray(raw) || raw.some((k) => typeof k !== 'string')) {
    throw new ApiError(422, 'VALIDATION', `${field} must be a list of permission keys`, { field });
  }
  const keys = [...new Set(raw)];
  const bad = keys.filter((k) => !isKnownPermission(k));
  if (bad.length) throw new ApiError(422, 'UNKNOWN_PERMISSION', 'Unknown permission key(s)', { keys: bad });
  return keys;
}
