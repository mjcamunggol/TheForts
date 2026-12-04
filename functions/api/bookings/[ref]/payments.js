// POST /api/bookings/:ref/payments: record a payment or refund (staff, or gate collection with payments.record_gate).
// D1 statements: read 1 + batch (insert + recompute 2 + log + outbox 2 + totals) 7 + middleware loadAuth 1-3 = max 11 (replay: +2, raced: +3).
import { ApiError, json, readJson } from '../../../lib/http.js';
import { requireAuth, clientIp } from '../../../lib/guard.js';
import { can } from '../../../lib/permissions.js';
import { clock } from '../../../lib/clock.js';
import { manilaToday } from '../../../lib/dates.js';
import { logStmt } from '../../../lib/activity.js';
import { enqueueStmt, deliverDue } from '../../../lib/outbox.js';
import { KINDS } from '../../../lib/emailTemplates.js';
import { recomputePaidStmts } from '../../../lib/money.js';
import { constraintOf } from '../../../lib/bookings.js';
import { IDEMPOTENCY_RE, parsePaymentInput, paymentInsertStmt, totalsOut } from '../../../lib/payments.js';

const TOTALS_SQL = `SELECT amount_paid, payment_status, final_price + onsite_addons_total - amount_paid AS outstanding,
  (SELECT MAX(id) FROM payments WHERE booking_id = bookings.id) AS payment_id FROM bookings WHERE id = ?`;

const responseBody = (auth, p, t) => ({
  payment: { id: p.id, kind: p.kind, amount: p.amount, method: p.method, reference: p.reference, paidOn: p.paidOn, notes: p.notes },
  ...totalsOut(auth, t),
});

export async function onRequestPost(context) {
  const auth = requireAuth(context);
  const { env, request } = context;
  const db = env.DB;
  const body = await readJson(request);
  const idempotencyKey = request.headers.get('Idempotency-Key');
  if (idempotencyKey !== null && !IDEMPOTENCY_RE.test(idempotencyKey)) {
    throw new ApiError(422, 'VALIDATION', 'Idempotency-Key has an invalid format', { field: 'Idempotency-Key' });
  }
  const now = clock.now().toISOString();
  const input = parsePaymentInput(body, { today: manilaToday(clock.now()) });
  const refund = input.kind === 'REFUND';
  const gate = !refund && !can(auth, 'payments.record') && can(auth, 'payments.record_gate');
  if (!(refund ? can(auth, 'payments.refund') : gate || can(auth, 'payments.record'))) {
    throw new ApiError(403, 'FORBIDDEN', 'You do not have permission');
  }
  if (gate && input.method !== 'CASH' && input.method !== 'GCASH') {
    throw new ApiError(422, 'METHOD_NOT_ALLOWED', 'Only cash or GCash can be recorded at the gate');
  }

  const ref = String(context.params.ref ?? '').trim().toUpperCase();
  const b = await db.prepare('SELECT id, status, amount_paid, final_price + onsite_addons_total - amount_paid AS outstanding FROM bookings WHERE reference = ?').bind(ref).first();
  if (!b) throw new ApiError(404, 'NOT_FOUND', 'Booking not found');
  // A retry must return the original result even if the caps or state would now reject it.
  const replay = async () => {
    const p = await db.prepare('SELECT * FROM payments WHERE idempotency_key = ?').bind(idempotencyKey).first();
    if (!p || p.booking_id !== b.id || p.recorded_by_user_id !== auth.user.id) {
      throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'This request was already used for a different booking.');
    }
    const t = await db.prepare(TOTALS_SQL).bind(b.id).first();
    return json(responseBody(auth, { ...p, paidOn: p.paid_on }, t), 200);
  };
  const seen = async () => idempotencyKey !== null && !!(await db.prepare('SELECT 1 AS x FROM payments WHERE idempotency_key = ?').bind(idempotencyKey).first());
  if (await seen()) return replay();
  // §9: error details carry money only for a caller allowed to see it.
  if (refund) {
    if (input.amount > b.amount_paid) {
      throw new ApiError(422, 'REFUND_EXCEEDS_PAID', 'A refund cannot be more than the amount paid', can(auth, 'payments.view') ? { amountPaid: b.amount_paid } : undefined);
    }
  } else {
    if (b.status !== 'PENDING' && b.status !== 'CONFIRMED') throw new ApiError(409, 'INVALID_STATE', `This booking is ${b.status}.`, { status: b.status });
    if (gate && input.amount > b.outstanding) {
      throw new ApiError(422, 'AMOUNT_EXCEEDS_BALANCE', 'Amount is more than the balance owed', can(auth, 'operations.collectible') ? { outstanding: b.outstanding } : undefined);
    }
  }

  // The insert re-checks what was checked above (status and caps), so a change committed since the read wins cleanly;
  // everything after it keys off this request's payment row existing.
  const when = refund
    ? { sql: 'EXISTS (SELECT 1 FROM bookings WHERE id = ? AND amount_paid >= ?)', params: [b.id, input.amount] }
    : { sql: `EXISTS (SELECT 1 FROM bookings WHERE id = ? AND status IN ('PENDING','CONFIRMED')${gate ? ' AND final_price + onsite_addons_total - amount_paid >= ?' : ''})`,
      params: gate ? [b.id, input.amount] : [b.id] };
  // Matches on kind, amount, method, paid_on and key (not reference/notes) so a same-millisecond payment by the same user can't stand in unless it is a near-twin.
  const mine = { sql: 'EXISTS (SELECT 1 FROM payments WHERE booking_id = ? AND recorded_by_user_id = ? AND created_at = ? AND kind = ? AND amount = ? AND method = ? AND paid_on = ? AND idempotency_key IS ?)',
    params: [b.id, auth.user.id, now, input.kind, input.amount, input.method, input.paidOn, idempotencyKey] };
  const stmts = [
    paymentInsertStmt(db, { bookingIdSql: { sql: 'SELECT ?', params: [b.id] }, input, userId: auth.user.id, idempotencyKey, now, when }),
    ...recomputePaidStmts(db, { whereSql: `id = ? AND ${mine.sql}`, params: [b.id, ...mine.params], now }),
    logStmt(db, {
      bookingId: b.id, entityType: 'payment', entityIdSql: { sql: '(SELECT MAX(id) FROM payments WHERE booking_id = ?)', params: [b.id] },
      action: refund ? 'REFUND_RECORDED' : 'PAYMENT_RECORDED', actor: auth.user, ip: clientIp(request),
      details: { kind: input.kind, amount: input.amount, method: input.method, paidOn: input.paidOn, gate }, when: mine,
    }),
  ];
  for (const recipient of ['guest', 'owner']) {
    const s = enqueueStmt(db, {
      kind: recipient === 'guest' ? KINDS.GUEST_PAYMENT : KINDS.OWNER_PAYMENT, recipient, ownerEmail: env.OWNER_EMAIL || null,
      whereSql: `b.id = ? AND ${mine.sql}`, params: [b.id, ...mine.params], now, latestPayment: true,
    });
    if (s) stmts.push(s);
  }
  stmts.push(db.prepare(TOTALS_SQL).bind(b.id));

  let results;
  try {
    results = await db.batch(stmts);
  } catch (err) {
    if (constraintOf(err) !== 'payment_idempotency') throw err;
    return replay();
  }
  if (results[0].meta.changes === 0) {
    if (await seen()) return replay();
    throw new ApiError(409, 'CONFLICT', 'This booking was changed by someone else. Reload and try again.');
  }
  const t = results.at(-1).results[0];
  context.waitUntil(deliverDue(env, { bookingId: b.id, limit: 2 }).catch(() => {}));
  return json(responseBody(auth, { id: t.payment_id, ...input }, t), 201);
}
