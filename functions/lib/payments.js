// Payment input parsing and the payments INSERT. Money is integer pesos.
import { ApiError } from './http.js';
import { v } from './validate.js';
import { addDays, isDateKey } from './dates.js';
import { can } from './permissions.js';

export const IDEMPOTENCY_RE = /^[A-Za-z0-9_-]{8,100}$/;
const blank = (x) => x === undefined || x === null || (typeof x === 'string' && x.trim() === '');

export function parsePaymentInput(body, { today }) {
  const kind = body.kind === undefined ? 'PAYMENT' : v.oneOf(body.kind, 'kind', ['PAYMENT', 'REFUND']);
  const amount = v.int(body.amount, 'amount', { min: 1, max: 10_000_000 });
  const method = v.oneOf(body.method, 'method', ['GCASH', 'BDO', 'CASH', 'OTHER']);
  const reference = blank(body.reference) ? null : v.string(body.reference, 'reference', { max: 100 });
  const notes = blank(body.notes) ? null : v.string(body.notes, 'notes', { max: 500 });
  const paidOn = blank(body.paidOn) ? today : body.paidOn;
  if (!isDateKey(paidOn) || paidOn > today || paidOn < addDays(today, -365)) {
    throw new ApiError(422, 'VALIDATION', 'paidOn must be a date within the last year, not in the future', { field: 'paidOn' });
  }
  return { kind, amount, method, reference, paidOn, notes };
}

// `when` ({ sql, params }) makes the insert conditional; 0 changes means it did not apply.
export function paymentInsertStmt(db, { bookingIdSql, input, userId, idempotencyKey = null, now, when = null }) {
  return db.prepare(`INSERT INTO payments (booking_id, idempotency_key, kind, amount, method, reference, paid_on, notes, recorded_by_user_id, created_at)
    SELECT (${bookingIdSql.sql}), ?, ?, ?, ?, ?, ?, ?, ?, ?${when ? ` WHERE ${when.sql}` : ''}`)
    .bind(...bookingIdSql.params, idempotencyKey, input.kind, input.amount, input.method, input.reference, input.paidOn, input.notes, userId, now, ...(when?.params ?? []));
}

// §9: booking totals for a response. Money only with payments.view; operations.collectible sees just the balance.
export function totalsOut(auth, t) {
  if (can(auth, 'payments.view')) return { amountPaid: t.amount_paid, paymentStatus: t.payment_status, outstanding: t.outstanding };
  return can(auth, 'operations.collectible') ? { collectible: t.outstanding } : {};
}
