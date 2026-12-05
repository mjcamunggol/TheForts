// GET /api/past-months -> entered months plus every package (inactive too) for the form. D1: 3 + middleware loadAuth 1-3 = max 6.
import { json } from '../../lib/http.js';
import { requirePermission } from '../../lib/guard.js';
import { listMonths } from '../../lib/pastMonths.js';

export async function onRequestGet(context) {
  requirePermission(context, 'analytics.past_months');
  const db = context.env.DB;
  const [items, pk] = await Promise.all([
    listMonths(db),
    db.prepare('SELECT id, name, is_active FROM packages ORDER BY sort_order, id').all(),
  ]);
  return json({ items, packages: pk.results.map((p) => ({ id: p.id, name: p.name, isActive: !!p.is_active })) });
}
