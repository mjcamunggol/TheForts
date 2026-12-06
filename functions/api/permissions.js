// GET /api/permissions -> the catalog the role editor offers (permissions that have a dashboard screen). D1 statements: 0 + middleware loadAuth 1-3 = max 3.
import { json } from '../lib/http.js';
import { requirePermission } from '../lib/guard.js';
import { NO_SCREEN, PERMISSIONS } from '../lib/permissions.js';

export async function onRequestGet(context) {
  requirePermission(context, 'roles.manage');
  return json({ items: PERMISSIONS.filter((p) => !NO_SCREEN.has(p.key)) });
}
