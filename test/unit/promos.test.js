import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePromoCode, checkPromo, discountFor } from '../../functions/lib/promos.js';

const promo = (over = {}) => ({
  code: 'RIVERSIDE500', discount_type: 'FIXED', discount_value: 500, min_spend: 7000,
  applicable_category: 'resort', valid_from: null, valid_until: '2027-03-31',
  max_uses: 100, current_uses: 0, is_active: 1, ...over,
});
const ctx = (over = {}) => ({ stayDate: '2026-12-01', category: 'resort', subtotal: 8000, enabled: true, isEvent: false, ...over });

test('ok when everything passes', () => {
  assert.deepEqual(checkPromo(promo(), ctx()), { ok: true });
});
test('rule messages, in order', () => {
  assert.deepEqual(checkPromo(promo(), ctx({ enabled: false })), { ok: false, message: 'Promo codes are currently turned off.' });
  assert.deepEqual(checkPromo(null, ctx()), { ok: false, message: 'Invalid or inactive promo code.' });
  assert.deepEqual(checkPromo(promo({ is_active: 0 }), ctx()), { ok: false, message: 'Invalid or inactive promo code.' });
  assert.deepEqual(checkPromo(promo(), ctx({ isEvent: true })), { ok: false, message: 'Promo codes do not apply to event inquiries.' });
  assert.deepEqual(checkPromo(promo({ valid_from: '2026-12-02' }), ctx()), { ok: false, message: 'This promo code is not valid yet.' });
  assert.deepEqual(checkPromo(promo({ valid_until: '2026-11-30' }), ctx()), { ok: false, message: 'This promo code has expired.' });
  assert.deepEqual(checkPromo(promo({ applicable_category: 'staycation' }), ctx()), { ok: false, message: 'This promo code does not apply to this package.' });
  assert.deepEqual(checkPromo(promo({ max_uses: 5, current_uses: 5 }), ctx()), { ok: false, message: 'Promo limit reached' });
  assert.deepEqual(checkPromo(promo(), ctx({ subtotal: 6999 })), { ok: false, message: 'Minimum subtotal of ₱7,000 required for RIVERSIDE500.' });
});
test('edge: dates inclusive, category all, unlimited uses', () => {
  assert.equal(checkPromo(promo({ valid_from: '2026-12-01', valid_until: '2026-12-01' }), ctx()).ok, true);
  assert.equal(checkPromo(promo({ applicable_category: 'all' }), ctx({ category: 'staycation' })).ok, true);
  assert.equal(checkPromo(promo({ max_uses: null, current_uses: 999 }), ctx()).ok, true);
  assert.equal(checkPromo(promo(), ctx({ subtotal: 7000 })).ok, true);
});
test('discountFor', () => {
  assert.equal(discountFor('FIXED', 500, 300), 300);
  assert.equal(discountFor('FIXED', 500, 8000), 500);
  assert.equal(discountFor('PERCENT', 10, 20998), 2100);
});
test('normalizePromoCode', () => {
  assert.equal(normalizePromoCode(' riverside500 '), 'RIVERSIDE500');
  assert.equal(normalizePromoCode('ab'), null);
  assert.equal(normalizePromoCode('bad code!'), null);
  assert.equal(normalizePromoCode('a'.repeat(33)), null);
  assert.equal(normalizePromoCode(42), null);
});
test('days limit and stay-date checks', () => {
  assert.deepEqual(checkPromo(promo({ valid_days: '1,2,3,4' }), ctx({ stayDate: '2026-12-06' })), { ok: false, message: "This promo code isn't valid for that day." });
  assert.deepEqual(checkPromo(promo({ valid_days: '1,2,3,4' }), ctx({ stayDate: '2026-12-03' })), { ok: true });
  assert.deepEqual(checkPromo(promo({ valid_until: '2026-12-01' }), ctx({ stayDate: '2026-12-01' })), { ok: true });
  assert.deepEqual(checkPromo(promo({ valid_until: '2026-12-01' }), ctx({ stayDate: '2026-12-02' })), { ok: false, message: 'This promo code has expired.' });
});
