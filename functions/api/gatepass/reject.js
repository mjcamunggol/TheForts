// POST /api/gatepass/reject { code?, reference?, reason }: turn a party away; an unknown pass is only logged (P4-D8, P4-D15).
// D1 statements: rate limit 1 + lookup 1 + batch (insert + log) 2 + middleware loadAuth 1-3 = max 7.
import { ApiError, json, readJson } from '../../lib/http.js';
import { requirePermission, clientIp } from '../../lib/guard.js';
import { clock } from '../../lib/clock.js';
import { logStmt } from '../../lib/activity.js';
import { normalizeGatepassCode } from '../../lib/gatepass.js';
import { gateRateLimit } from '../../lib/gate.js';

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'gatepass.reject');
  const db = context.env.DB;
  const body = await readJson(context.request);
  await gateRateLimit(db, auth.user.id);
  const raw = body.code ?? body.reference;
  if (typeof raw !== 'string' || !raw.trim()) throw new ApiError(422, 'INVALID_INPUT', 'code or reference is required', { field: 'code' });
  const reason = body.reason;
  if (typeof reason !== 'string' || reason.trim().length < 3 || reason.length > 500) throw new ApiError(422, 'INVALID_INPUT', 'reason must be 3-500 characters', { field: 'reason' });

  const ref = normalizeGatepassCode(raw);
  const b = ref ? await db.prepare('SELECT id, reference FROM bookings WHERE reference = ?').bind(ref).first() : null;
  const ip = clientIp(context.request);
  if (b) {
    await db.batch([
      db.prepare("INSERT INTO gatepass_admissions (booking_id, action, staff_user_id, reason, created_at) VALUES (?, 'REJECTED', ?, ?, ?)")
        .bind(b.id, auth.user.id, reason, clock.now().toISOString()),
      logStmt(db, { bookingId: b.id, entityType: 'booking', entityId: b.id, action: 'GATEPASS_REJECTED', actor: auth.user, ip, details: { reason } }),
    ]);
  } else {
    await logStmt(db, { entityType: 'gatepass', action: 'GATEPASS_REJECTED', actor: auth.user, ip, details: { reference: ref ?? raw.trim().slice(0, 40), reason } }).run();
  }
  return json({ rejected: true, reference: b?.reference ?? null }, 201);
}
