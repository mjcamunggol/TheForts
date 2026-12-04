// POST /api/payments/:id/void { reason }: voids a payment/refund and recomputes the booking totals. No email (P3-D9).
// D1 statements: read 1 + batch (update + recompute 2 + log + totals) 5 + middleware loadAuth 1-3 = max 9.
import { ApiError, json, readJson } from '../../../lib/http.js';
import { requirePermission, clientIp } from '../../../lib/guard.js';
import { clock } from '../../../lib/clock.js';
import { logStmt } from '../../../lib/activity.js';
import { recomputePaidStmts } from '../../../lib/money.js';

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'payments.void');
  const { env, request } = context;
  const db = env.DB;
  const body = await readJson(request);
  const reason = body.reason;
  if (typeof reason !== 'string' || reason.trim().length < 3 || reason.length > 500) {
    throw new ApiError(422, 'VALIDATION', 'reason must be 3-500 characters', { field: 'reason' });
  }
  const idParam = String(context.params.id ?? '');
  if (!/^[1-9]\d{0,15}$/.test(idParam)) throw new ApiError(404, 'NOT_FOUND', 'Payment not found');
  const id = Number(idParam);
  const p = await db.prepare(`SELECT p.id, p.kind, p.amount, p.method, p.voided_at, p.booking_id, b.reference
    FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE p.id = ?`).bind(id).first();
  if (!p) throw new ApiError(404, 'NOT_FOUND', 'Payment not found');
  if (p.voided_at) throw new ApiError(409, 'ALREADY_VOIDED', 'This payment was already voided.');

  const now = clock.now().toISOString();
  const stmts = [
    db.prepare('UPDATE payments SET voided_at = ?, voided_by_user_id = ?, void_reason = ? WHERE id = ? AND voided_at IS NULL').bind(now, auth.user.id, reason.trim(), id),
    ...recomputePaidStmts(db, { whereSql: 'id = ?', params: [p.booking_id], now }),
    logStmt(db, {
      bookingId: p.booking_id, entityType: 'payment', entityId: id, action: 'PAYMENT_VOIDED', actor: auth.user, ip: clientIp(request),
      details: { kind: p.kind, amount: p.amount, method: p.method, reason: reason.trim() },
      when: { sql: 'EXISTS (SELECT 1 FROM payments WHERE id = ? AND voided_at = ?)', params: [id, now] },
    }),
    db.prepare('SELECT amount_paid, payment_status, final_price + onsite_addons_total - amount_paid AS outstanding FROM bookings WHERE id = ?').bind(p.booking_id),
  ];
  const results = await db.batch(stmts);
  if (results[0].meta.changes === 0) throw new ApiError(409, 'ALREADY_VOIDED', 'This payment was already voided.');
  const t = results.at(-1).results[0];
  return json({ reference: p.reference, amountPaid: t.amount_paid, paymentStatus: t.payment_status, outstanding: t.outstanding });
}
