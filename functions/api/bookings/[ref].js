// PATCH /api/bookings/:ref: staff edit with re-pricing, block re-claim and price override.
// D1 statements: read 1 + pricing 3 + promo 1 + batch (expiry 7 + update + slots 2 + release or redeem 2 + payment status + log + select) 15 + middleware loadAuth 1-3 = max 23.
// GET /api/bookings/:ref -> booking plus (with payments.view) payments, receipts and promo redemption.
// D1 statements: booking 1 + batch 5 + middleware loadAuth 1-3 = max 9.
import { ApiError, json, readJson } from '../../lib/http.js';
import { requirePermission, clientIp } from '../../lib/guard.js';
import { can } from '../../lib/permissions.js';
import { BOOKING_SELECT, bookingOr404, bookingOut } from '../../lib/bookingView.js';
import { ADDONS_SQL, ADMISSIONS_SQL, addonOut, admissionRecordOut } from '../../lib/operations.js';
import { parseBookingInput } from '../public/quote.js';
import { constraintOf, quoteColumns } from '../../lib/bookings.js';
import { loadPricingContext } from '../../lib/catalog.js';
import { slotKeysFor } from '../../lib/blocks.js';
import { clock } from '../../lib/clock.js';
import { manilaToday } from '../../lib/dates.js';
import { expireStmts } from '../../lib/expiry.js';
import { logStmt } from '../../lib/activity.js';
import { recomputePaidStmts } from '../../lib/money.js';
import { redeemPromoStmts, releasePromoStmts } from '../../lib/lifecycle.js';
import { normalizePhone } from '../../lib/phone.js';
import { priceBooking } from '../../lib/pricing.js';
import { v, blank, invalid, parsePriceOverride } from '../../lib/validate.js';

export async function onRequestGet(context) {
  const auth = requirePermission(context, 'bookings.view');
  const db = context.env.DB;
  const row = await bookingOr404(db, context.params.ref);
  const out = { booking: bookingOut(row, auth) };
  const money = can(auth, 'payments.view');
  const [adds, adms, pays, recs, red] = await db.batch([
    db.prepare(`${ADDONS_SQL} WHERE a.booking_id = ? ORDER BY a.id`).bind(row.id),
    db.prepare(`${ADMISSIONS_SQL} WHERE a.booking_id = ? ORDER BY a.created_at DESC, a.id DESC`).bind(row.id),
    ...(money ? [
      db.prepare(
        `SELECT p.id, p.kind, p.amount, p.method, p.reference, p.paid_on, p.notes, u.username, p.created_at, p.voided_at, p.void_reason
           FROM payments p LEFT JOIN users u ON u.id = p.recorded_by_user_id WHERE p.booking_id = ? ORDER BY p.created_at DESC, p.id DESC`
      ).bind(row.id),
      db.prepare('SELECT id, mime, size, method, reference, uploaded_at, purged_at FROM booking_receipts WHERE booking_id = ? ORDER BY id DESC').bind(row.id),
      db.prepare(
        `SELECT c.code, r.redeemed_at, r.released_at FROM promo_redemptions r JOIN promo_codes c ON c.id = r.promo_code_id WHERE r.booking_id = ?`
      ).bind(row.id),
    ] : []),
  ]);
  out.addons = adds.results.map((a) => addonOut(a, auth));
  out.admissions = adms.results.map(admissionRecordOut);
  if (!money) return json(out);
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

const has = (body, k) => body[k] !== undefined;
const NOTES = ['internalNotes', 'customerRemarks'];
const STAY = ['packageId', 'checkInDate', 'nights', 'guestCount', 'roomTierLevel', 'extras'];
const camel = (c) => c.replace(/_(\w)/g, (_, ch) => ch.toUpperCase());
const jsonOr = (s) => { try { return JSON.parse(s) ?? {}; } catch { return {}; } };

export async function onRequestPatch(context) {
  const auth = requirePermission(context, 'bookings.edit');
  const { env, request } = context;
  const db = env.DB;
  const body = await readJson(request);
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw invalid('body', 'must be an object');

  // Gated fields first: a forbidden field is 403 whatever else is wrong.
  const gates = [
    [has(body, 'guestPhone') || has(body, 'guestEmail'), 'bookings.view_contact'],
    [has(body, 'internalNotes'), 'bookings.view_internal_notes'],
    [has(body, 'priceOverride') || has(body, 'clearPriceOverride'), 'bookings.override_price'],
  ];
  for (const [used, key] of gates) if (used) requirePermission(context, key);

  const row = await bookingOr404(db, context.params.ref);
  // A cancelled or expired booking (both final) still takes notes and remarks, and nothing else.
  const live = row.status === 'PENDING' || row.status === 'CONFIRMED';
  if (!live && Object.keys(body).some((k) => !NOTES.includes(k))) throw new ApiError(409, 'INVALID_STATE', `This booking is ${row.status}.`, { status: row.status });
  const statuses = live ? "'PENDING','CONFIRMED'" : "'CANCELLED','EXPIRED'";

  const nowDate = clock.now();
  const now = nowDate.toISOString();
  const cols = {};
  if (has(body, 'guestName')) cols.guest_name = v.string(body.guestName, 'guestName', { min: 2, max: 100 });
  if (has(body, 'guestPhone')) {
    cols.guest_phone = normalizePhone(body.guestPhone);
    if (!cols.guest_phone) throw invalid('guestPhone', 'must be a Philippine mobile number (09XXXXXXXXX)');
  }
  if (has(body, 'guestEmail')) cols.guest_email = blank(body.guestEmail) ? null : v.email(body.guestEmail, 'guestEmail');
  if (has(body, 'customerRemarks')) cols.customer_remarks = blank(body.customerRemarks) ? null : v.string(body.customerRemarks, 'customerRemarks', { max: 1000 });
  if (has(body, 'internalNotes')) cols.internal_notes = blank(body.internalNotes) ? null : v.string(body.internalNotes, 'internalNotes', { max: 2000 });
  if (has(body, 'expiresAt')) {
    if (row.status !== 'PENDING') throw invalid('expiresAt', 'applies to pending bookings only');
    cols.expires_at = body.expiresAt === null ? null : v.futureIso(body.expiresAt, 'expiresAt', nowDate);
  }

  const override = has(body, 'priceOverride') && body.priceOverride !== null ? parsePriceOverride(body.priceOverride) : null;
  const clear = has(body, 'clearPriceOverride') && v.bool(body.clearPriceOverride, 'clearPriceOverride');
  if (override && clear) throw invalid('clearPriceOverride', 'cannot be combined with priceOverride');

  let quote = null;
  if (clear || STAY.some((k) => has(body, k))) {
    const stored = jsonOr(row.extras_json);
    const input = parseBookingInput({
      packageId: row.package_id, checkInDate: row.check_in_date, nights: row.nights, guestCount: row.guest_count,
      roomTierLevel: row.room_tier_level,
      extras: { singleMattresses: stored.singleMattresses, doubleMattresses: stored.doubleMattresses, includeGas: stored.includeGas, extendedHours: stored.extendedHours, eventDuration: stored.eventDuration },
      ...Object.fromEntries(STAY.filter((k) => has(body, k)).map((k) => [k, body[k]])),
    });
    const ctx = await loadPricingContext(db, { packageId: input.packageId, promoCode: null });
    quote = priceBooking({
      ...ctx, today: manilaToday(nowDate), checkInDate: input.checkInDate, nights: input.nights, guestCount: input.guestCount,
      roomTierLevel: input.roomTierLevel, extras: input.extras,
      fixedPromo: row.promo_code ? { code: row.promo_code, type: row.promo_type, value: row.promo_value } : null,
    });
    Object.assign(cols, quoteColumns(quote), { guest_count: input.guestCount });
  }
  const overridden = override ? true : clear ? false : !!row.price_overridden;
  if (overridden) {
    const final = override ? override.finalPrice : row.final_price;
    Object.assign(cols, { final_price: final, required_deposit: Math.round(final * 0.5), price_overridden: 1 });
  } else if (clear) cols.price_overridden = 0;

  const changed = Object.keys(cols).filter((c) => cols[c] !== row[c]);
  if (changed.length === 0) throw new ApiError(422, 'NO_CHANGES', 'Nothing to change.');

  const oldKeys = slotKeysFor(row.time_slot, row.check_in_date, row.nights);
  const newKeys = quote ? slotKeysFor(quote.timeSlot, quote.checkInDate, quote.nights) : oldKeys;
  const moved = newKeys.join() !== oldKeys.join();

  const show = (src) => Object.fromEntries(changed.map((c) => [camel(c), c === 'extras_json' ? jsonOr(src[c]) : src[c]]));
  const details = { before: show(row), after: show(cols) };
  if (override) details.priceReason = override.reason;
  if (overridden && quote) details.calculatedPrice = quote.finalPrice;

  const sets = [...changed.map((c) => `${c} = ?`), 'updated_at = ?'];
  // status check: this booking's own expiry (same batch, same updated_at) must not pass the guard
  const guard = "(SELECT updated_at FROM bookings WHERE id = ? AND status IN ('PENDING','CONFIRMED')) = ?";
  // Clearing an override takes the promo use again: first free uses held by overdue holds of that promo, as create does.
  const promoCode = clear && live ? row.promo_code : null;
  const stmts = moved || promoCode
    ? expireStmts(db, { now, ownerEmail: env.OWNER_EMAIL || null, slotKeys: moved ? newKeys : null, promoCode }) : [];
  const updateIdx = stmts.length;
  stmts.push(db.prepare(`UPDATE bookings SET ${sets.join(', ')} WHERE id = ? AND status IN (${statuses}) AND updated_at = ?`)
    .bind(...changed.map((c) => cols[c]), now, row.id, row.updated_at));
  if (moved) {
    stmts.push(
      db.prepare(`DELETE FROM booking_slots WHERE booking_id = ? AND ${guard}`).bind(row.id, row.id, now),
      db.prepare(`INSERT INTO booking_slots (slot_date, block, booking_id)
        SELECT substr(value, 1, 10), substr(value, 12), ? FROM json_each(?) WHERE ${guard}`).bind(row.id, JSON.stringify(newKeys), row.id, now),
    );
  }
  // An overridden price holds no promo use; back on the promo price (P13), the booking takes it again.
  const edited = { sql: "id = ? AND status IN ('PENDING','CONFIRMED') AND updated_at = ?", params: [row.id, now] };
  if (override && live) stmts.push(...releasePromoStmts(db, { bookingId: row.id, cond: edited, now }));
  if (clear && live && row.promo_code) {
    const promoId = await db.prepare('SELECT id FROM promo_codes WHERE code = ?').bind(row.promo_code).first('id');
    if (promoId != null) stmts.push(...redeemPromoStmts(db, { cond: edited, promoId, now }));
  }
  stmts.push(
    recomputePaidStmts(db, { whereSql: 'id = ?', params: [row.id], now })[1],
    logStmt(db, {
      bookingId: row.id, entityType: 'booking', entityId: row.id, action: 'BOOKING_UPDATED', actor: auth.user, ip: clientIp(request), details,
      when: { sql: `EXISTS (SELECT 1 FROM bookings WHERE id = ? AND updated_at = ? AND status IN (${statuses}))`, params: [row.id, now] },
    }),
    db.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).bind(row.id),
  );

  let results;
  try {
    results = await db.batch(stmts);
  } catch (err) {
    if (constraintOf(err) === 'slot') throw new ApiError(409, 'SLOT_TAKEN', 'Those dates are no longer available.');
    if (constraintOf(err) === 'promo_limit') throw new ApiError(409, 'PROMO_LIMIT', 'Promo limit reached');
    throw err;
  }
  if (results[updateIdx].meta.changes === 0) {
    throw new ApiError(409, 'CONFLICT', 'This booking was changed by someone else. Reload and try again.');
  }
  return json({ booking: bookingOut(results[results.length - 1].results[0], auth) });
}
