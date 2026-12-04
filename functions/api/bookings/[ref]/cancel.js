// POST /api/bookings/:ref/cancel { reason } -> PENDING|CONFIRMED -> CANCELLED; frees blocks, releases a promo, clears the gatepass.
// D1 statements: read 1 + batch (release 2 + update + delete slots + log + outbox 2) 7 + middleware loadAuth 1-3 = max 11.
import { ApiError, json, readJson } from '../../../lib/http.js';
import { requirePermission, clientIp } from '../../../lib/guard.js';
import { clock } from '../../../lib/clock.js';
import { logStmt } from '../../../lib/activity.js';
import { enqueueStmt, deliverDue } from '../../../lib/outbox.js';
import { KINDS } from '../../../lib/emailTemplates.js';
import { releasePromoStmts } from '../../../lib/lifecycle.js';

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'bookings.cancel');
  const { env, request } = context;
  const db = env.DB;
  const body = await readJson(request);
  const reason = body.reason;
  if (typeof reason !== 'string' || reason.trim().length < 3 || reason.length > 500) {
    throw new ApiError(422, 'VALIDATION', 'reason must be 3-500 characters', { field: 'reason' });
  }
  const ref = String(context.params.ref ?? '').trim().toUpperCase();
  const b = await db.prepare('SELECT id, reference, status FROM bookings WHERE reference = ?').bind(ref).first();
  if (!b) throw new ApiError(404, 'NOT_FOUND', 'Booking not found');
  if (b.status !== 'PENDING' && b.status !== 'CONFIRMED') throw new ApiError(409, 'INVALID_STATE', `This booking is ${b.status}.`, { status: b.status });

  const now = clock.now().toISOString();
  const cond = { sql: "id = ? AND status IN ('PENDING','CONFIRMED')", params: [b.id] };
  const stmts = releasePromoStmts(db, { bookingId: b.id, cond, now });
  stmts.push(db.prepare(`UPDATE bookings SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ?, expires_at = NULL,
    gatepass_hash = NULL, gatepass_enc = NULL, updated_at = ? WHERE ${cond.sql}`).bind(now, reason, now, ...cond.params));
  const updateIdx = stmts.length - 1;
  stmts.push(db.prepare("DELETE FROM booking_slots WHERE booking_id = ? AND (SELECT status FROM bookings WHERE id = ?) = 'CANCELLED'").bind(b.id, b.id));
  stmts.push(logStmt(db, {
    bookingId: b.id, entityType: 'booking', entityId: b.id, action: 'BOOKING_CANCELLED', actor: auth.user, ip: clientIp(request),
    details: { from: b.status, reason },
    when: { sql: "EXISTS (SELECT 1 FROM bookings WHERE id = ? AND status = 'CANCELLED' AND cancelled_at = ?)", params: [b.id, now] },
  }));
  for (const recipient of ['guest', 'owner']) {
    const s = enqueueStmt(db, {
      kind: recipient === 'guest' ? KINDS.GUEST_CANCELLED : KINDS.OWNER_CANCELLED, recipient, ownerEmail: env.OWNER_EMAIL || null,
      whereSql: "b.id = ? AND b.status = 'CANCELLED'", params: [b.id], now,
    });
    if (s) stmts.push(s);
  }

  const results = await db.batch(stmts);
  if (results[updateIdx].meta.changes === 0) {
    throw new ApiError(409, 'CONFLICT', 'This booking was changed by someone else. Reload and try again.');
  }
  context.waitUntil(deliverDue(env, { bookingId: b.id, limit: 2 }).catch(() => {}));
  return json({ reference: b.reference, status: 'CANCELLED' });
}
