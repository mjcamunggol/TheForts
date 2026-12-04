// GET /api/inventory (inventory.view). D1: 1 (+ middleware auth).
import { json } from '../../lib/http.js';
import { requirePermission } from '../../lib/guard.js';
import { inventoryOut } from '../../lib/inventoryOut.js';

export async function onRequestGet(context) {
  requirePermission(context, 'inventory.view');
  const { results } = await context.env.DB.prepare('SELECT * FROM inventory_items ORDER BY item_name').all();
  return json({ items: results.map(inventoryOut) });
}
