// GET /api/bookings/:ref/receipts/:id: the uploaded receipt image (payments.view).
// D1 statements: 1 + middleware loadAuth 1-3 = max 4.
import { ApiError } from '../../../../lib/http.js';
import { requirePermission } from '../../../../lib/guard.js';

export async function onRequestGet(context) {
  requirePermission(context, 'payments.view');
  const row = await context.env.DB.prepare(
    'SELECT r.mime, r.data FROM booking_receipts r JOIN bookings b ON b.id = r.booking_id WHERE r.id = ? AND b.reference = ? AND r.purged_at IS NULL'
  ).bind(context.params.id, String(context.params.ref ?? '').trim().toUpperCase()).first();
  if (!row?.data) throw new ApiError(404, 'NOT_FOUND', 'Receipt not found');
  return new Response(new Uint8Array(row.data), {
    headers: { 'Content-Type': row.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}
