// POST /api/bookings/:ref/complete -> marks a CONFIRMED stay completed and deletes its gatepass (P4-D9).
// D1 statements: read 1 + batch (update + log) 2 + middleware loadAuth 1-3 = max 6.
import { ApiError, json } from '../../../lib/http.js';
import { requirePermission, clientIp } from '../../../lib/guard.js';
import { clock } from '../../../lib/clock.js';
import { admissionWindow } from '../../../lib/gate.js';
import { logStmt } from '../../../lib/activity.js';
import { bookingOr404 } from '../../../lib/bookingView.js';

const already = () => new ApiError(409, 'ALREADY_COMPLETED', 'This stay is already completed.');

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'operations.complete');
  const db = context.env.DB;
  const b = await bookingOr404(db, context.params.ref);
  if (b.status !== 'CONFIRMED') throw new ApiError(409, 'INVALID_STATE', `This booking is ${b.status}.`, { status: b.status });
  if (b.completed_at) throw already();
  const now = clock.now();
  // Same window as the gate: completing early would delete a pass the guest still needs.
  if (now.toISOString() < admissionWindow(b).opensAt) throw new ApiError(422, 'NOT_STARTED', 'This stay has not started yet.');

  const at = now.toISOString();
  const results = await db.batch([
    db.prepare(`UPDATE bookings SET completed_at = ?, completed_by_user_id = ?, gatepass_code = NULL, updated_at = ?
      WHERE id = ? AND status = 'CONFIRMED' AND completed_at IS NULL`).bind(at, auth.user.id, at, b.id),
    logStmt(db, {
      bookingId: b.id, entityType: 'booking', entityId: b.id, action: 'BOOKING_COMPLETED', actor: auth.user, ip: clientIp(context.request),
      when: { sql: 'changes() > 0', params: [] },
    }),
  ]);
  if (results[0].meta.changes === 0) throw already();
  return json({ reference: b.reference, completedAt: at });
}
