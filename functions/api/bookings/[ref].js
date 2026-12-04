// GET /api/bookings/:ref -> booking plus (with payments.view) payments, receipts and promo redemption.
// D1 statements: booking 1 + batch 3 + middleware loadAuth 1-3 = max 7.
import { json } from '../../lib/http.js';
import { requirePermission } from '../../lib/guard.js';
import { can } from '../../lib/permissions.js';
import { bookingOr404, bookingOut } from '../../lib/bookingView.js';

export async function onRequestGet(context) {
  const auth = requirePermission(context, 'bookings.view');
  const db = context.env.DB;
  const row = await bookingOr404(db, context.params.ref);
  const out = { booking: bookingOut(row, auth) };
  if (!can(auth, 'payments.view')) return json(out);
  const [pays, recs, red] = await db.batch([
    db.prepare(
      `SELECT p.id, p.kind, p.amount, p.method, p.reference, p.paid_on, p.notes, u.username, p.created_at, p.voided_at, p.void_reason
         FROM payments p LEFT JOIN users u ON u.id = p.recorded_by_user_id WHERE p.booking_id = ? ORDER BY p.created_at DESC, p.id DESC`
    ).bind(row.id),
    db.prepare('SELECT id, mime, size, method, reference, uploaded_at, purged_at FROM booking_receipts WHERE booking_id = ? ORDER BY id DESC').bind(row.id),
    db.prepare(
      `SELECT c.code, r.redeemed_at, r.released_at FROM promo_redemptions r JOIN promo_codes c ON c.id = r.promo_code_id WHERE r.booking_id = ?`
    ).bind(row.id),
  ]);
  const r = red.results[0];
  return json({
    ...out,
    payments: pays.results.map((p) => ({
      id: p.id, kind: p.kind, amount: p.amount, method: p.method, reference: p.reference, paidOn: p.paid_on, notes: p.notes,
      recordedBy: p.username, createdAt: p.created_at, voidedAt: p.voided_at, voidReason: p.void_reason,
    })),
    receipts: recs.results.map((x) => ({
      id: x.id, mime: x.mime, size: x.size, method: x.method, reference: x.reference, uploadedAt: x.uploaded_at, purged: !!x.purged_at,
    })),
    redemption: r ? { promoCode: r.code, redeemedAt: r.redeemed_at, releasedAt: r.released_at } : null,
  });
}
