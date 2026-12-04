// Promo code rules (ported from v2's applyPromo/priceBreakdown, plus the server-side checks v2 left to the UI).

export function normalizePromoCode(s) {
  if (typeof s !== 'string') return null;
  const code = s.trim().toUpperCase();
  return /^[A-Z0-9_-]{3,32}$/.test(code) ? code : null;
}

export function discountFor(type, value, subtotal) {
  if (type === 'PERCENT') return Math.round(subtotal * (Number(value) / 100));
  return Math.min(subtotal, Number(value));
}

import { isoWeekday } from './promoDays.js';

// `promo` is a promo_codes row or null. Date and weekday limits check the stay date (Plan 5b design §6.1, reverses D5).
export function checkPromo(promo, { stayDate, category, subtotal, enabled, isEvent }) {
  const fail = (message) => ({ ok: false, message });
  if (!enabled) return fail('Promo codes are currently turned off.');
  if (!promo || !promo.is_active) return fail('Invalid or inactive promo code.');
  if (isEvent) return fail('Promo codes do not apply to event inquiries.');
  if (promo.valid_from && stayDate < promo.valid_from) return fail('This promo code is not valid yet.');
  if (promo.valid_until && stayDate > promo.valid_until) return fail('This promo code has expired.');
  if (promo.valid_days && !promo.valid_days.split(',').map(Number).includes(isoWeekday(stayDate))) {
    return fail("This promo code isn't valid for that day.");
  }
  if (promo.applicable_category !== 'all' && promo.applicable_category !== category) {
    return fail('This promo code does not apply to this package.');
  }
  if (promo.max_uses != null && promo.current_uses >= promo.max_uses) return fail('Promo limit reached');
  if (subtotal < Number(promo.min_spend || 0)) {
    return fail(`Minimum subtotal of ₱${Number(promo.min_spend).toLocaleString('en-PH')} required for ${promo.code}.`);
  }
  return { ok: true };
}
