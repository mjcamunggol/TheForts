import { ApiError } from './http.js';
import { can } from './permissions.js';

const PASSWORD_CHANGE_PATHS = new Set(['/api/auth/me', '/api/auth/change-password', '/api/auth/logout']);

export function requireAuth(context) {
  const auth = context.data?.auth;
  if (!auth) throw new ApiError(401, 'UNAUTHENTICATED', 'Please log in');
  if (auth.user.must_change_password && !PASSWORD_CHANGE_PATHS.has(new URL(context.request.url).pathname)) {
    throw new ApiError(403, 'PASSWORD_CHANGE_REQUIRED', 'Please change your password');
  }
  return auth;
}

export function requirePermission(context, key) {
  const auth = requireAuth(context);
  if (!can(auth, key)) throw new ApiError(403, 'FORBIDDEN', 'You do not have permission');
  return auth;
}

export const clientIp = (request) => request.headers.get('CF-Connecting-IP') || '0.0.0.0';
