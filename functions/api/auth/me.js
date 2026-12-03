// GET /api/auth/me — D1 statements: none beyond the middleware's loadAuth (1-3) = max 3.
import { json } from '../../lib/http.js';
import { requireAuth } from '../../lib/guard.js';
import { userView } from '../../lib/authFlow.js';

export async function onRequestGet(context) {
  const auth = requireAuth(context);
  return json({
    user: userView(auth.user),
    role: { id: auth.role.id, name: auth.role.name, isSystem: !!auth.role.is_system },
    permissions: auth.permissions,
  });
}
