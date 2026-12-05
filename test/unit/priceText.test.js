import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillPrices, pricesFrom } from '../../functions/lib/priceText.js';
import { ROOMS_DATA } from '../../src/data/bookingData.js';
import { FAQS_DATA, STAYCATION_POLICIES_PDF } from '../../src/data/siteContent.js';
import { RESORT_SYSTEM_PROMPT } from '../../src/data/chatbotData.js';
import { getLocalFallbackAnswer } from '../../src/utils/chatbotUtils.js';

test('fills all four tokens', () => {
  const p = { mattressSingle: 1500, mattressDouble: 0, excessDay: 175, excessNight: 250 };
  assert.equal(fillPrices('{mattressSingle}/{mattressDouble}/{excessDay}/{excessNight}', p), '₱1,500/₱0/₱175/₱250');
});

test('defaults, unknown tokens and non-strings', () => {
  assert.equal(fillPrices('{mattressSingle} {other}', {}), '₱150 {other}');
  assert.equal(fillPrices('{excessNight}', { excessNight: 'x' }), '₱200');
  assert.equal(fillPrices(null), null);
});

test('pricesFrom reads fees and the two tour packages', () => {
  assert.deepEqual(
    pricesFrom({
      mattress_fees: { single: 160, double: 210 },
      packages: [{ id: 'day-tour', excessFeePerHead: 150 }, { id: 'night-tour', excessFeePerHead: 200 }],
    }),
    { mattressSingle: 160, mattressDouble: 210, excessDay: 150, excessNight: 200 },
  );
  assert.equal(fillPrices('{mattressSingle}{mattressDouble}{excessDay}{excessNight}', pricesFrom({})), '₱150₱200₱150₱200');
});

test("filled copy equals today's text", () => {
  const has = (s, t) => assert.ok(fillPrices(s, {}).includes(t), t);
  has(JSON.stringify(ROOMS_DATA), '+₱150 single / +₱200 double');
  has(JSON.stringify(FAQS_DATA), 'Extra Single Mattress (+₱150/night), Extra Double Mattress (+₱200/night)');
  has(JSON.stringify(STAYCATION_POLICIES_PDF), '₱150/head (Day Tour) or ₱200/head per night');
  has(RESORT_SYSTEM_PROMPT, 'Day Tour excess is ₱150/head; Night Tour & 22-Hr Overnight excess is ₱200/head per night');
  has(RESORT_SYSTEM_PROMPT, 'Extra Single Mattress: ₱150 per night | Extra Double Mattress: ₱200 per night');
  has(getLocalFallbackAnswer('mattress'), 'Extra Guest: ₱150/head (Day Tour) | ₱200/head/night');
  has(getLocalFallbackAnswer('mattress'), 'Extra Single Mattress: ₱150/night | Extra Double Mattress: ₱200/night');
  assert.ok(getLocalFallbackAnswer('mattress', { mattressSingle: 175 }).includes('Extra Single Mattress: ₱175/night'));
});
