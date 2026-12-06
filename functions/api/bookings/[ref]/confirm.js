// POST /api/bookings/:ref/confirm { overrideReason? } -> PENDING -> CONFIRMED.
// D1 statements: read 1 + batch (redeem 2 + update + log + outbox 2) 6 + middleware loadAuth 1-3 = max 10.
import { ApiError, json, readJson } from '../../../lib/http.js';
import { requirePermission, clientIp } from '../../../lib/guard.js';
import { can } from '../../../lib/permissions.js';
import { clock } from '../../../lib/clock.js';
import { logStmt } from '../../../lib/activity.js';
import { enqueueStmt, deliverDue } from '../../../lib/outbox.js';
import { KINDS } from '../../../lib/emailTemplates.js';
import { constraintOf } from '../../../lib/bookings.js';
import { redeemPromoStmts } from '../../../lib/lifecycle.js';

const promoLimit = () => new ApiError(409, 'PROMO_LIMIT', 'Promo limit reached');

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'bookings.confirm');
  const { env, request } = context;
  const db = env.DB;
  const body = await readJson(request);
  const ref = String(context.params.ref ?? '').trim().toUpperCase();
  const b = await db.prepare(`SELECT b.*, pc.id AS promo_id
    FROM bookings b LEFT JOIN promo_codes pc ON pc.code = b.promo_code WHERE b.reference = ?`).bind(ref).first();
  if (!b) throw new ApiError(404, 'NOT_FOUND', 'Booking not found');
  if (b.status !== 'PENDING') throw new ApiError(409, 'INVALID_STATE', `This booking is ${b.status}.`, { status: b.status });
  if (b.category === 'events' && !b.price_overridden) throw new ApiError(422, 'EVENT_NOT_QUOTED', 'Set the event price before confirming.');

  const reason = body.overrideReason;
  const hasReason = reason !== undefined && reason !== null && reason !== '';
  if (hasReason) {
    if (typeof reason !== 'string' || reason.trim().length < 3 || reason.length > 500) {
      throw new ApiError(422, 'VALIDATION', 'overrideReason must be 3-500 characters', { field: 'overrideReason' });
    }
    if (!can(auth, 'bookings.override_deposit')) throw new ApiError(403, 'FORBIDDEN', 'You do not have permission');
  }
  if (b.amount_paid < b.required_deposit && !hasReason) throw new ApiError(422, 'DEPOSIT_REQUIRED', 'The required deposit has not been paid.');
  const redeeming = !!b.promo_code && b.promo_id != null && !b.price_overridden;

  const now = clock.now().toISOString();
  const cond = { sql: "id = ? AND status = 'PENDING' AND (amount_paid >= required_deposit OR ?)", params: [b.id, hasReason ? 1 : 0] };
  // A booking already holding its use (taken at create) redeems nothing more; one from before holds existed takes it now.
  // Redeem only if the promo is still what we read: a concurrent price override or promo change skips it.
  const redeemCond = { sql: `${cond.sql} AND price_overridden = 0 AND promo_code = ?`, params: [...cond.params, b.promo_code] };
  const stmts = redeeming ? redeemPromoStmts(db, { cond: redeemCond, promoId: b.promo_id, now }) : [];
  stmts.push(db.prepare(`UPDATE bookings SET status = 'CONFIRMED', confirmed_at = ?, expires_at = NULL, updated_at = ? WHERE ${cond.sql}`)
    .bind(now, now, ...cond.params));
  const updateIdx = stmts.length - 1;
  stmts.push(logStmt(db, {
    bookingId: b.id, entityType: 'booking', entityId: b.id, action: 'BOOKING_CONFIRMED', actor: auth.user, ip: clientIp(request),
    details: { overrideReason: hasReason ? reason : null, amountPaid: b.amount_paid, requiredDeposit: b.required_deposit, promoRedeemed: redeeming },
    when: { sql: "EXISTS (SELECT 1 FROM bookings WHERE id = ? AND status = 'CONFIRMED' AND confirmed_at = ?)", params: [b.id, now] },
  }));
  for (const recipient of ['guest', 'owner']) {
    const s = enqueueStmt(db, {
      kind: recipient === 'guest' ? KINDS.GUEST_CONFIRMED : KINDS.OWNER_CONFIRMED, recipient, ownerEmail: env.OWNER_EMAIL || null,
      whereSql: "b.id = ? AND b.status = 'CONFIRMED'", params: [b.id], now,
    });
    if (s) stmts.push(s);
  }

  let results;
  try {
    results = await db.batch(stmts);
  } catch (err) {
    if (constraintOf(err) === 'promo_limit') throw promoLimit();
    throw err;
  }
  if (results[updateIdx].meta.changes === 0) {
    throw new ApiError(409, 'CONFLICT', 'This booking was changed by someone else. Reload and try again.');
  }
  context.waitUntil(deliverDue(env, { bookingId: b.id, limit: 2 }).catch(() => {}));
  return json({ reference: b.reference, status: 'CONFIRMED', confirmedAt: now });
}
