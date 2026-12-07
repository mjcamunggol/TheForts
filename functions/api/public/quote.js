import { loadPricingContext, loadTakenBlocks } from '../../lib/catalog.js';
import { clock } from '../../lib/clock.js';
import { isDateKey, manilaToday } from '../../lib/dates.js';
import { ApiError, json, readJson } from '../../lib/http.js';
import { clientIp } from '../../lib/guard.js';
import { hit } from '../../lib/rateLimit.js';
import { startsTooSoon, TOO_SOON_MESSAGE } from '../../lib/leadTime.js';
import { slotKeysFor } from '../../lib/blocks.js';
import { priceBooking } from '../../lib/pricing.js';
import { normalizePromoCode } from '../../lib/promos.js';
import { v } from '../../lib/validate.js';

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const absent = (x) => x === undefined || x === null;

function dateKey(x) {
  if (!isDateKey(x)) throw new ApiError(422, 'VALIDATION', 'checkInDate must be a date (YYYY-MM-DD)', { field: 'checkInDate' });
  return x;
}

function parseExtras(raw) {
  if (absent(raw)) return {};
  if (!isObject(raw)) throw new ApiError(422, 'VALIDATION', 'extras must be an object', { field: 'extras' });
  const out = {};
  for (const k of ['extendedHours', 'eventDuration']) {
    if (!absent(raw[k])) out[k] = v.int(raw[k], `extras.${k}`, { min: 0, max: 1000 });
  }
  // Custom event times ('HH:MM'); priceBooking checks the format and length.
  for (const k of ['eventStart', 'eventEnd']) {
    if (!absent(raw[k])) out[k] = v.string(raw[k], `extras.${k}`, { max: 5 });
  }
  // Part B: extra room ids and add-on quantities. Old fields (mattresses, includeGas) are ignored.
  if (!absent(raw.rooms)) {
    if (!Array.isArray(raw.rooms) || raw.rooms.length > 10) throw new ApiError(422, 'VALIDATION', 'extras.rooms must be a list of rooms', { field: 'extras.rooms' });
    out.rooms = raw.rooms.map((r) => v.string(r, 'extras.rooms', { max: 40 }));
  }
  if (!absent(raw.addons)) {
    if (!isObject(raw.addons) || Object.keys(raw.addons).length > 40) throw new ApiError(422, 'VALIDATION', 'extras.addons must map add-ons to quantities', { field: 'extras.addons' });
    out.addons = Object.fromEntries(Object.entries(raw.addons).map(([k, q]) => [v.string(k, 'extras.addons', { max: 40 }), v.int(q, `extras.addons.${k}`, { min: 0, max: 1000 })]));
  }
  return out;
}

// Shared by quote and public create. Only known fields are read; client price fields are ignored.
export function parseBookingInput(body) {
  const out = {
    packageId: v.string(body.packageId, 'packageId', { max: 40 }),
    checkInDate: dateKey(body.checkInDate),
    nights: absent(body.nights) ? 1 : v.int(body.nights, 'nights', { min: 1, max: 30 }),
    guestCount: v.int(body.guestCount, 'guestCount', { min: 1, max: 200 }),
    extras: parseExtras(body.extras),
    promoCode: null,
  };
  if (!absent(body.promoCode) && body.promoCode !== '') {
    out.promoCode = normalizePromoCode(body.promoCode);
    if (!out.promoCode) throw new ApiError(422, 'PROMO_INVALID', 'Invalid or inactive promo code.');
  }
  return out;
}

export async function onRequestPost({ request, env }) {
  // Caps promo-code probing; one D1 statement.
  if (!(await hit(env.DB, `pub-quote:${clientIp(request)}`, 3600, 120)).allowed) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.');
  }
  const input = parseBookingInput(await readJson(request));
  const ctx = await loadPricingContext(env.DB, input);
  const quote = priceBooking({
    ...ctx,
    today: manilaToday(),
    checkInDate: input.checkInDate,
    nights: input.nights,
    guestCount: input.guestCount,
    extras: input.extras,
  });
  if (startsTooSoon(quote.checkInDate, quote.checkInTime, clock.now())) throw new ApiError(422, 'TOO_SOON', TOO_SOON_MESSAGE);
  const keys = slotKeysFor(quote.timeSlot, quote.checkInDate, quote.nights, quote.checkOutDate, quote.checkOutTime);
  const dates = keys.map((k) => k.slice(0, 10)).sort();
  const taken = new Set(await loadTakenBlocks(env.DB, {
    from: dates[0], to: dates[dates.length - 1], now: clock.now().toISOString(),
  }));
  // The add-on prep note is for staff only.
  const addonLines = quote.addonLines.map(({ prep, ...line }) => line); // eslint-disable-line no-unused-vars
  return json({ quote: { ...quote, addonLines }, available: !keys.some((k) => taken.has(k)) });
}
