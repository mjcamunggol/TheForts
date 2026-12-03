// GET /api/permissions -> the catalog. D1 statements: 0 + middleware loadAuth 1-3 = max 3.
import { json } from '../lib/http.js';
import { requirePermission } from '../lib/guard.js';
import { PERMISSIONS } from '../lib/permissions.js';

export async function onRequestGet(context) {
  requirePermission(context, 'roles.manage');
  return json({ items: PERMISSIONS });
}
