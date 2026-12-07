// POST /api/public/bookings: a guest creates a PENDING booking (or an event inquiry).
// Prices, reference, status and gatepass are all server-side; the client only chooses what to book.
import { parseBookingInput } from './quote.js';
import { quoteColumns } from '../../lib/bookings.js';
import { insertBooking } from '../../lib/createBooking.js';
import { loadPricingContext } from '../../lib/catalog.js';
import { slotKeysFor } from '../../lib/blocks.js';
import { clock } from '../../lib/clock.js';
import { manilaToday } from '../../lib/dates.js';
import { clientIp } from '../../lib/guard.js';
import { ApiError, json, readJson } from '../../lib/http.js';
import { IDEMPOTENCY_RE } from '../../lib/payments.js';
import { deliverDue } from '../../lib/outbox.js';
import { normalizePhone } from '../../lib/phone.js';
import { priceBooking } from '../../lib/pricing.js';
import { hit } from '../../lib/rateLimit.js';
import { startsTooSoon, TOO_SOON_MESSAGE } from '../../lib/leadTime.js';
import { sendTelegramOwnerAlert } from '../../lib/telegramService.js';
import { verifyTurnstile } from '../../lib/turnstile.js';
import { v } from '../../lib/validate.js';

const HOLD_MS = 24 * 3600 * 1000;
const blank = (x) => x === undefined || x === null || (typeof x === 'string' && x.trim() === '');

function parseCreateInput(body, request) {
  const input = parseBookingInput(body);
  const guestName = v.string(body.guestName, 'guestName', { min: 2, max: 100 });
  const guestEmail = v.email(body.guestEmail, 'guestEmail');
  const guestPhone = normalizePhone(body.guestPhone);
  if (!guestPhone) {
    throw new ApiError(422, 'VALIDATION', 'guestPhone must be a Philippine mobile number (09XXXXXXXXX)', { field: 'guestPhone' });
  }
  const remarks = blank(body.remarks) ? null : v.string(body.remarks, 'remarks', { max: 1000 });
  const turnstileToken = v.string(body.turnstileToken, 'turnstileToken', { max: 2048 });
  const idempotencyKey = request.headers.get('Idempotency-Key');
  if (idempotencyKey !== null && !IDEMPOTENCY_RE.test(idempotencyKey)) {
    throw new ApiError(422, 'VALIDATION', 'Idempotency-Key has an invalid format', { field: 'Idempotency-Key' });
  }
  return { ...input, guestName, guestEmail, guestPhone, remarks, turnstileToken, idempotencyKey };
}

function responseBody(siteUrl, { reference, status, code, finalPrice, requiredDeposit, expiresAt }) {
  return {
    reference,
    status,
    trackerUrl: code ? `${siteUrl}/track?code=${code}` : null,
    gatepassCode: code,
    finalPrice,
    requiredDeposit,
    expiresAt,
  };
}

// The replay returns the gatepass code, so it is bound to the same guest email: a guessed key alone reveals nothing.
async function replay(env, siteUrl, { idempotencyKey, guestEmail }) {
  const row = await env.DB.prepare(
    'SELECT reference, status, gatepass_code, final_price, required_deposit, expires_at FROM bookings WHERE idempotency_key = ? AND guest_email = ?'
  ).bind(idempotencyKey, guestEmail).first();
  if (!row) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'This request was already used for a different booking.');
  const code = row.gatepass_code;
  return json(responseBody(siteUrl, {
    reference: row.reference, status: row.status, code,
    finalPrice: row.final_price, requiredDeposit: row.required_deposit, expiresAt: row.expires_at,
  }), 200);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const db = env.DB;
  const input = parseCreateInput(await readJson(request), request);
  const ip = clientIp(request);

  if (!(await hit(db, `pub-book:${ip}`, 3600, 5)).allowed) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many booking attempts. Please try again later.');
  }
  await verifyTurnstile(env, input.turnstileToken, ip);

  const nowDate = clock.now();
  const now = nowDate.toISOString();
  const ctx = await loadPricingContext(db, { ...input, now });
  const quote = priceBooking({
    ...ctx,
    today: manilaToday(nowDate),
    checkInDate: input.checkInDate,
    nights: input.nights,
    guestCount: input.guestCount,
    extras: input.extras,
  });
  if (startsTooSoon(quote.checkInDate, quote.checkInTime, nowDate)) throw new ApiError(422, 'TOO_SOON', TOO_SOON_MESSAGE);
  const slotKeys = slotKeysFor(quote.timeSlot, quote.checkInDate, quote.nights, quote.checkOutDate, quote.checkOutTime);
  const siteUrl = String(env.PUBLIC_SITE_URL || new URL(request.url).origin).replace(/\/+$/, '');
  const expiresAt = quote.category === 'events' ? null : new Date(nowDate.getTime() + HOLD_MS).toISOString();

  const base = {
    status: 'PENDING',
    ...quoteColumns(quote),
    guest_name: input.guestName,
    guest_email: input.guestEmail, // v.email lowercases
    guest_phone: input.guestPhone,
    guest_count: input.guestCount,
    customer_remarks: input.remarks,
    amount_paid: 0,
    payment_status: 'UNPAID',
    source: 'WEBSITE',
    expires_at: expiresAt,
    gatepass_issued_at: now,
    idempotency_key: input.idempotencyKey,
    created_at: now,
    updated_at: now,
  };

  // A promo use is held from now, like the dates (spec 2026-12-06 Part A).
  const promo = quote.promo ? ctx.promo : null;
  const made = await insertBooking(env, { base, slotKeys, now, ownerEmail: env.OWNER_EMAIL || null, ip, promo });
  if (made.replay) return replay(env, siteUrl, input);
  const { reference, code, bookingId } = made;
  context.waitUntil(deliverDue(env, { bookingId, limit: 5 }).catch(() => {}));
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    context.waitUntil(sendTelegramOwnerAlert(env, {
      reference, guest_name: input.guestName, package_name: ctx.pkg.name, check_in_date: quote.checkInDate,
    }, quote.category === 'events' ? 'New event inquiry' : 'New booking'));
  }
  return json(responseBody(siteUrl, {
    reference, status: 'PENDING', code, finalPrice: quote.finalPrice, requiredDeposit: quote.requiredDeposit, expiresAt,
  }), 201);
}
