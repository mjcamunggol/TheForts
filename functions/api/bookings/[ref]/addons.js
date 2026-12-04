// POST /api/bookings/:ref/addons { itemKey, qty }: POS sale priced from the server-side pos_catalog (pos.add).
// D1 statements: read 1 + catalog 1 + batch (insert, log, total, recompute 2, stock 0-1, totals) 6-7 + middleware loadAuth 1-3 = max 12.
import { ApiError, json, readJson } from '../../../lib/http.js';
import { clientIp, requirePermission } from '../../../lib/guard.js';
import { clock } from '../../../lib/clock.js';
import { v } from '../../../lib/validate.js';
import { logStmt } from '../../../lib/activity.js';
import { recomputePaidStmts } from '../../../lib/money.js';
import { bookingOr404 } from '../../../lib/bookingView.js';
import { addonOut } from '../../../lib/operations.js';
import { totalsOut } from '../../../lib/payments.js';

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'pos.add');
  const db = context.env.DB;
  const body = await readJson(context.request);
  const itemKey = v.string(body.itemKey, 'itemKey', { max: 40 });
  const qty = v.int(body.qty, 'qty', { min: 1, max: 50 });
  const b = await bookingOr404(db, context.params.ref);
  if (b.status !== 'CONFIRMED') throw new ApiError(409, 'INVALID_STATE', `This booking is ${b.status}.`, { status: b.status });
  const raw = await db.prepare("SELECT config_json FROM site_config WHERE config_key = 'pos_catalog'").first('config_json');
  let catalog = [];
  try { catalog = JSON.parse(raw) ?? []; } catch { /* a corrupt catalog reads as empty */ }
  const item = Array.isArray(catalog) ? catalog.find((c) => c.itemKey === itemKey) : null;
  if (!item) throw new ApiError(422, 'UNKNOWN_ITEM', 'Unknown item', { field: 'itemKey' });

  const now = clock.now().toISOString();
  const lineTotal = item.unitPrice * qty;
  const live = 'id = ? AND status = \'CONFIRMED\'';
  const stmts = [
    db.prepare(`INSERT INTO booking_addons (booking_id, item_key, label, qty, unit_price, line_total, added_by_user_id, created_at)
      SELECT id, ?, ?, ?, ?, ?, ?, ? FROM bookings WHERE ${live}`).bind(item.itemKey, item.label, qty, item.unitPrice, lineTotal, auth.user.id, now, b.id),
    // Directly after the insert, so changes() is the insert's: no line, no log.
    logStmt(db, {
      bookingId: b.id, entityType: 'booking_addon', entityIdSql: { sql: '(SELECT MAX(id) FROM booking_addons WHERE booking_id = ?)', params: [b.id] },
      action: 'POS_ADDED', actor: auth.user, ip: clientIp(context.request),
      details: { itemKey: item.itemKey, label: item.label, qty, unitPrice: item.unitPrice, lineTotal }, when: { sql: 'changes() > 0', params: [] },
    }),
    db.prepare(`UPDATE bookings SET onsite_addons_total = onsite_addons_total + ?, updated_at = ? WHERE ${live}`).bind(lineTotal, now, b.id),
    ...recomputePaidStmts(db, { whereSql: live, params: [b.id], now }),
  ];
  if (item.inventoryKey) {
    stmts.push(db.prepare(`UPDATE inventory_items SET stock_count = MAX(0, stock_count - ?), updated_at = ?
      WHERE item_key = ? AND EXISTS (SELECT 1 FROM bookings WHERE ${live})`).bind(qty, now, item.inventoryKey, b.id));
  }
  stmts.push(db.prepare('SELECT amount_paid, payment_status, final_price + onsite_addons_total - amount_paid AS outstanding FROM bookings WHERE id = ?').bind(b.id));
  const results = await db.batch(stmts);
  if (results[0].meta.changes === 0) throw new ApiError(409, 'INVALID_STATE', 'This booking was changed by someone else. Reload and try again.');
  const addon = addonOut({ id: results[0].meta.last_row_id, item_key: item.itemKey, label: item.label, qty, added_by: auth.user.username,
    created_at: now, unit_price: item.unitPrice, line_total: lineTotal }, auth);
  return json({ addon, ...totalsOut(auth, results.at(-1).results[0]) }, 201);
}
