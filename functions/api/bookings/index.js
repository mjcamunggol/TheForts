// POST /api/bookings: staff manual create (see onRequestPost). D1 statements: max 25 incl. middleware loadAuth.
// GET /api/bookings?q=&status=&paymentStatus=&source=&category=&from=&to=&completed=1&unpaid=1&ended=1&page=&pageSize=
// D1 statements: rows + COUNT 2 + middleware loadAuth 1-3 = max 5.
import { ApiError, json, readJson } from '../../lib/http.js';
import { requirePermission, clientIp } from '../../lib/guard.js';
import { can } from '../../lib/permissions.js';
import { isDateKey, manilaToday } from '../../lib/dates.js';
import { BOOKING_SELECT, bookingOut } from '../../lib/bookingView.js';
import { parseBookingInput } from '../public/quote.js';
import { quoteColumns } from '../../lib/bookings.js';
import { insertBooking } from '../../lib/createBooking.js';
import { loadPricingContext } from '../../lib/catalog.js';
import { slotKeysFor } from '../../lib/blocks.js';
import { clock } from '../../lib/clock.js';
import { normalizePhone } from '../../lib/phone.js';
import { redeemPromoStmts } from '../../lib/lifecycle.js';
import { paymentStatusFor } from '../../lib/money.js';
import { deliverDue } from '../../lib/outbox.js';
import { KINDS } from '../../lib/emailTemplates.js';
import { IDEMPOTENCY_RE, parsePaymentInput, paymentInsertStmt } from '../../lib/payments.js';
import { priceBooking } from '../../lib/pricing.js';
import { v, blank, invalid, parsePriceOverride } from '../../lib/validate.js';

const ENUMS = {
  status: ['PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED'],
  paymentStatus: ['UNPAID', 'PARTIALLY_PAID', 'PAID'],
  source: ['WEBSITE', 'FACEBOOK', 'PHONE', 'WALK_IN', 'ADMIN', 'OTHER'],
  category: ['resort', 'events'],
};
const COLUMN = { status: 'b.status', paymentStatus: 'b.payment_status', source: 'b.source', category: 'b.category' };
const bad = (field) => new ApiError(422, 'VALIDATION', `${field} is invalid`, { field });
const forbidden = () => new ApiError(403, 'FORBIDDEN', 'You do not have permission');

export async function onRequestGet(context) {
  const auth = requirePermission(context, 'bookings.view');
  const q = new URL(context.request.url).searchParams;
  const where = [];
  const params = [];
  for (const [name, allowed] of Object.entries(ENUMS)) {
    const val = q.get(name);
    if (val === null || val === '') continue;
    if (!allowed.includes(val)) throw bad(name);
    where.push(`${COLUMN[name]} = ?`);
    params.push(val);
  }
  for (const [name, op] of [['from', '>='], ['to', '<=']]) {
    const val = q.get(name);
    if (val === null || val === '') continue;
    if (!isDateKey(val)) throw bad(name);
    where.push(`b.check_in_date ${op} ?`);
    params.push(val);
  }
  for (const name of ['completed', 'unpaid', 'ended']) {
    const val = q.get(name);
    if (val === null || val === '') continue;
    if (val !== '1') throw bad(name);
    if (name === 'completed') where.push('b.completed_at IS NOT NULL');
    else if (name === 'ended') {
      // Stays to close out; the to-do drops today's check-outs whose time has not come yet.
      where.push("b.status = 'CONFIRMED' AND b.completed_at IS NULL AND b.check_out_date <= ?");
      params.push(manilaToday(clock.now()));
    } else {
      if (!can(auth, 'payments.view')) throw forbidden();
      // An accepted admission always happens on or after the check-in date, so the date clause covers it; no admission EXISTS subquery is needed.
      where.push("b.status = 'CONFIRMED' AND b.final_price + b.onsite_addons_total - b.amount_paid > 0 AND (b.completed_at IS NOT NULL OR b.check_in_date <= ?)");
      params.push(manilaToday(clock.now()));
    }
  }
  const text = (q.get('q') ?? '').trim();
  if (text.length > 100) throw bad('q');
  if (text) {
    const contact = can(auth, 'bookings.view_contact');
    if (/^FORTS-\d{6}$/i.test(text)) {
      where.push('b.reference = ?');
      params.push(text.toUpperCase());
    } else if (text.includes('@')) {
      if (!contact) throw forbidden();
      where.push('b.guest_email = ?');
      params.push(text.toLowerCase());
    } else if (normalizePhone(text)) {
      if (!contact) throw forbidden();
      where.push('b.guest_phone = ?');
      params.push(normalizePhone(text));
    } else {
      where.push("b.guest_name LIKE ? ESCAPE '\\'");
      params.push(`%${text.replace(/[\\%_]/g, '\\$&')}%`);
    }
  }
  const int = (name, def, max) => {
    const raw = q.get(name);
    if (raw === null) return def;
    if (!/^[1-9]\d{0,8}$/.test(raw) || Number(raw) > max) throw bad(name);
    return Number(raw);
  };
  const page = int('page', 1, 1e9);
  const pageSize = int('pageSize', 25, 100);

  const clause = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const db = context.env.DB;
  const [rows, total] = await Promise.all([
    // Stays not yet over come first, nearest check-in on top; past stays follow, latest first.
    db.prepare(`${BOOKING_SELECT}${clause} ORDER BY b.check_out_date < ?, CASE WHEN b.check_out_date >= ? THEN b.check_in_date END, b.check_in_date DESC, b.id DESC LIMIT ? OFFSET ?`)
      .bind(...params, manilaToday(clock.now()), manilaToday(clock.now()), pageSize, (page - 1) * pageSize).all(),
    db.prepare(`SELECT COUNT(*) AS n FROM bookings b${clause}`).bind(...params).first('n'),
  ]);
  return json({ items: rows.results.map((r) => bookingOut(r, auth, { full: false })), page, pageSize, total });
}

const HOLD_MS = 24 * 3600 * 1000;

function responseBody(auth, siteUrl, row, code) {
  const out = {
    reference: row.reference,
    status: row.status,
    trackerUrl: code ? `${siteUrl}/track?code=${code}` : null,
    gatepassCode: code,
    expiresAt: row.expires_at,
  };
  if (can(auth, 'payments.view')) {
    out.money = { finalPrice: row.final_price, requiredDeposit: row.required_deposit, amountPaid: row.amount_paid, paymentStatus: row.payment_status };
  } else if (can(auth, 'operations.collectible')) out.collectible = row.final_price + (row.onsite_addons_total ?? 0) - row.amount_paid;
  return out;
}

// A retry returns the original result, whatever the dates or slots look like now.
async function replayOf(env, auth, siteUrl, idempotencyKey) {
  const row = await env.DB.prepare('SELECT * FROM bookings WHERE idempotency_key = ?').bind(idempotencyKey).first();
  if (!row || row.created_by_user_id !== auth.user.id) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'This request was already used for a different booking.');
  return json(responseBody(auth, siteUrl, row, row.gatepass_code), 200);
}

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'bookings.create');
  const { env, request } = context;
  const db = env.DB;
  const body = await readJson(request);
  const idempotencyKey = request.headers.get('Idempotency-Key');
  if (idempotencyKey !== null && !IDEMPOTENCY_RE.test(idempotencyKey)) throw invalid('Idempotency-Key', 'has an invalid format');

  // Permission gates for optional fields run first: a forbidden field is 403 whatever else is wrong.
  const gates = [
    [body.status === 'CONFIRMED', 'bookings.confirm'],
    [body.payment !== undefined && body.payment !== null, 'payments.record'],
    [body.priceOverride !== undefined && body.priceOverride !== null, 'bookings.override_price'],
    [!blank(body.internalNotes), 'bookings.view_internal_notes'],
    [body.expiresAt !== undefined, 'bookings.edit'],
    [!blank(body.overrideReason), 'bookings.override_deposit'],
  ];
  for (const [used, key] of gates) if (used) requirePermission(context, key);

  const siteUrl = String(env.PUBLIC_SITE_URL || new URL(request.url).origin).replace(/\/+$/, '');
  if (idempotencyKey !== null && await db.prepare('SELECT 1 AS x FROM bookings WHERE idempotency_key = ?').bind(idempotencyKey).first()) {
    return replayOf(env, auth, siteUrl, idempotencyKey);
  }

  const input = parseBookingInput(body);
  const guestName = v.string(body.guestName, 'guestName', { min: 2, max: 100 });
  const guestEmail = blank(body.guestEmail) ? null : v.email(body.guestEmail, 'guestEmail');
  const guestPhone = normalizePhone(body.guestPhone);
  if (!guestPhone) throw invalid('guestPhone', 'must be a Philippine mobile number (09XXXXXXXXX)');
  const remarks = blank(body.remarks) ? null : v.string(body.remarks, 'remarks', { max: 1000 });
  const internalNotes = blank(body.internalNotes) ? null : v.string(body.internalNotes, 'internalNotes', { max: 2000 });
  const source = body.source === undefined ? 'ADMIN' : v.oneOf(body.source, 'source', ['FACEBOOK', 'PHONE', 'WALK_IN', 'ADMIN', 'OTHER']);
  const status = body.status === undefined ? 'PENDING' : v.oneOf(body.status, 'status', ['PENDING', 'CONFIRMED']);
  const confirmed = status === 'CONFIRMED';
  const nowDate = clock.now();
  const now = nowDate.toISOString();

  let expiresInput;
  if (body.expiresAt !== undefined) {
    if (confirmed) throw invalid('expiresAt', 'applies to pending bookings only');
    expiresInput = body.expiresAt === null ? null : v.futureIso(body.expiresAt, 'expiresAt', nowDate);
  }
  const override = body.priceOverride === undefined || body.priceOverride === null ? null : parsePriceOverride(body.priceOverride);
  let payment = null;
  if (body.payment !== undefined && body.payment !== null) {
    if (typeof body.payment !== 'object' || Array.isArray(body.payment)) throw invalid('payment', 'must be an object');
    payment = parsePaymentInput(body.payment, { today: manilaToday(nowDate) });
    if (payment.kind !== 'PAYMENT') throw invalid('payment.kind', 'must be PAYMENT');
  }
  const overrideReason = blank(body.overrideReason) ? null : v.string(body.overrideReason, 'overrideReason', { min: 3, max: 500 });
  if (overrideReason && !confirmed) throw invalid('overrideReason', 'applies to confirmed bookings only');

  const ctx = await loadPricingContext(db, input);
  const quote = priceBooking({
    ...ctx, today: manilaToday(nowDate), checkInDate: input.checkInDate, nights: input.nights,
    guestCount: input.guestCount, roomTierLevel: input.roomTierLevel, extras: input.extras,
  });
  const finalPrice = override ? override.finalPrice : quote.finalPrice;
  const requiredDeposit = override ? Math.round(finalPrice * 0.5) : quote.requiredDeposit;
  const paid = payment?.amount ?? 0;
  if (confirmed) {
    if (quote.category === 'events' && !override) throw new ApiError(422, 'EVENT_NOT_QUOTED', 'Set the event price before confirming.');
    if (paid < requiredDeposit && !overrideReason) throw new ApiError(422, 'DEPOSIT_REQUIRED', 'The required deposit has not been paid.');
  }
  const expiresAt = confirmed ? null
    : expiresInput !== undefined ? expiresInput
      : quote.category === 'events' ? null : new Date(nowDate.getTime() + HOLD_MS).toISOString();

  const base = {
    status,
    ...quoteColumns(quote),
    final_price: finalPrice,
    required_deposit: requiredDeposit,
    price_overridden: override ? 1 : 0,
    guest_name: guestName,
    guest_email: guestEmail,
    guest_phone: guestPhone,
    guest_count: input.guestCount,
    customer_remarks: remarks,
    internal_notes: internalNotes,
    amount_paid: paid,
    payment_status: paymentStatusFor(paid, finalPrice),
    source,
    expires_at: expiresAt,
    confirmed_at: confirmed ? now : null,
    gatepass_issued_at: now,
    idempotency_key: idempotencyKey,
    created_by_user_id: auth.user.id,
    created_at: now,
    updated_at: now,
  };
  const redeem = confirmed && quote.promo && ctx.promo && !override;
  const extraStmts = (reference) => {
    const stmts = [];
    if (payment) {
      stmts.push(
        paymentInsertStmt(db, { bookingIdSql: { sql: 'SELECT id FROM bookings WHERE reference = ?', params: [reference] }, input: payment, userId: auth.user.id, now }),
        db.prepare(`INSERT INTO activity_log (booking_id, entity_type, entity_id, action, actor_user_id, actor_label, details_json, ip, created_at)
          SELECT b.id, 'payment', CAST((SELECT MAX(id) FROM payments WHERE booking_id = b.id) AS TEXT), 'PAYMENT_RECORDED', ?, ?, ?, ?, ? FROM bookings b WHERE b.reference = ?`)
          .bind(auth.user.id, auth.user.username, JSON.stringify({ kind: payment.kind, amount: payment.amount, method: payment.method, paidOn: payment.paidOn, gate: false }), clientIp(request), now, reference),
      );
    }
    if (redeem) stmts.push(...redeemPromoStmts(db, { cond: { sql: "reference = ? AND status = 'CONFIRMED'", params: [reference] }, promoId: ctx.promo.id, now }));
    return stmts;
  };
  const made = await insertBooking(env, {
    base, slotKeys: slotKeysFor(quote.timeSlot, quote.checkInDate, quote.nights), now, ownerEmail: env.OWNER_EMAIL || null,
    actor: auth.user, ip: clientIp(request), guestKind: confirmed ? KINDS.GUEST_CONFIRMED : null, extraStmts,
    logDetails: {
      ...(override && { calculatedPrice: quote.finalPrice, priceReason: override.reason }),
      ...(confirmed && paid < requiredDeposit && { overrideReason }),
    },
  });
  if (made.replay) return replayOf(env, auth, siteUrl, idempotencyKey);
  context.waitUntil(deliverDue(env, { bookingId: made.bookingId, limit: 3 }).catch(() => {}));
  return json(responseBody(auth, siteUrl, { ...base, reference: made.reference }, made.code), 201);
}
