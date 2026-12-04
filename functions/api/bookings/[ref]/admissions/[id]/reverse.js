// POST /api/bookings/:ref/admissions/:id/reverse { reason }: undo an ACCEPTED admission, keeping the original row (P4-D15).
// D1 statements: booking 1 + batch (update + log) 2 + miss check 1 + middleware loadAuth 1-3 = max 7.
import { ApiError, json, readJson } from '../../../../../lib/http.js';
import { requirePermission, clientIp } from '../../../../../lib/guard.js';
import { clock } from '../../../../../lib/clock.js';
import { logStmt } from '../../../../../lib/activity.js';
import { bookingOr404 } from '../../../../../lib/bookingView.js';

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'gatepass.reverse');
  const db = context.env.DB;
  const body = await readJson(context.request);
  const reason = body.reason;
  if (typeof reason !== 'string' || reason.trim().length < 3 || reason.length > 500) throw new ApiError(422, 'INVALID_INPUT', 'reason must be 3-500 characters', { field: 'reason' });
  if (!/^\d+$/.test(context.params.id)) throw new ApiError(404, 'NOT_FOUND', 'Admission not found');
  const b = await bookingOr404(db, context.params.ref);
  const id = Number(context.params.id);
  const now = clock.now().toISOString();

  const [res] = await db.batch([
    db.prepare(`UPDATE gatepass_admissions SET reversed_at = ?, reversed_by_user_id = ?, reverse_reason = ?
      WHERE id = ? AND booking_id = ? AND action = 'ACCEPTED' AND reversed_at IS NULL`).bind(now, auth.user.id, reason, id, b.id),
    logStmt(db, {
      bookingId: b.id, entityType: 'booking', entityId: b.id, action: 'ADMISSION_REVERSED', actor: auth.user, ip: clientIp(context.request),
      details: { admissionId: id, reason }, when: { sql: 'changes() > 0', params: [] },
    }),
  ]);
  if (res.meta.changes === 0) {
    const row = await db.prepare("SELECT 1 FROM gatepass_admissions WHERE id = ? AND booking_id = ? AND action = 'ACCEPTED'").bind(id, b.id).first();
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Admission not found');
    throw new ApiError(409, 'ALREADY_REVERSED', 'This admission was already reversed.');
  }
  return json({ admissionId: id, reversedAt: now });
}
