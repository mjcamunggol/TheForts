// PATCH /api/inventory/:key { stockCount?, lowStockThreshold?, itemName?, unitLabel? } (inventory.manage).
// D1: read 1 + batch (update + log) 2 (+ middleware auth).
import { ApiError, json, readJson } from '../../lib/http.js';
import { requirePermission, clientIp } from '../../lib/guard.js';
import { logStmt } from '../../lib/activity.js';
import { clock } from '../../lib/clock.js';
import { invalid, v } from '../../lib/validate.js';
import { inventoryOut } from '../../lib/inventoryOut.js';

const FIELDS = {
  stockCount: ['stock_count', (x, f) => v.int(x, f, { min: 0, max: 100000 })],
  lowStockThreshold: ['low_stock_threshold', (x, f) => v.int(x, f, { min: 0, max: 100000 })],
  itemName: ['item_name', (x, f) => v.string(x, f, { max: 80 })],
  unitLabel: ['unit_label', (x, f) => v.string(x, f, { max: 20 })],
};

export async function onRequestPatch(context) {
  const auth = requirePermission(context, 'inventory.manage');
  const db = context.env.DB;
  const body = await readJson(context.request);
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw invalid('body', 'must be an object');
  const given = Object.keys(FIELDS).filter((f) => body[f] !== undefined);
  if (!given.length) throw new ApiError(422, 'INVALID_INPUT', 'Send at least one of ' + Object.keys(FIELDS).join(', ') + '.');
  const patch = Object.fromEntries(given.map((f) => [f, FIELDS[f][1](body[f], f)]));

  const key = context.params.key;
  const row = /^[a-z0-9-]{1,40}$/.test(key) ? await db.prepare('SELECT * FROM inventory_items WHERE item_key = ?').bind(key).first() : null;
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Inventory item not found.');

  const old = inventoryOut(row);
  const changed = given.filter((f) => patch[f] !== old[f]);
  if (!changed.length) return json(old);
  const now = clock.now().toISOString();
  await db.batch([
    db.prepare(`UPDATE inventory_items SET ${changed.map((f) => `${FIELDS[f][0]} = ?`).join(', ')}, updated_at = ? WHERE item_key = ?`)
      .bind(...changed.map((f) => patch[f]), now, key),
    logStmt(db, {
      entityType: 'inventory', entityId: key, action: 'INVENTORY_UPDATED', actor: auth.user, ip: clientIp(context.request),
      details: {
        before: Object.fromEntries(changed.map((f) => [f, old[f]])),
        after: Object.fromEntries(changed.map((f) => [f, patch[f]])),
      },
      when: { sql: 'changes() > 0', params: [] },
    }),
  ]);
  return json(inventoryOut({ ...row, ...Object.fromEntries(changed.map((f) => [FIELDS[f][0], patch[f]])), updated_at: now }));
}
