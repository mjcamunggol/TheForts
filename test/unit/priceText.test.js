import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillPrices, pricesFrom } from '../../functions/lib/priceText.js';
import { ROOMS_DATA, PACKAGES_DATA } from '../../src/data/bookingData.js';
import { AMENITIES_GALLERY, FAQS_DATA, STAYCATION_POLICIES_PDF, DEFAULT_ANNOUNCEMENT_BANNER } from '../../src/data/siteContent.js';
import { RESORT_SYSTEM_PROMPT } from '../../src/data/chatbotData.js';
import { getLocalFallbackAnswer } from '../../src/utils/chatbotUtils.js';

test('fills all four tokens', () => {
  const p = { mattressSingle: 1500, mattressDouble: 0, excessDay: 175, excessNight: 250 };
  assert.equal(fillPrices('{mattressSingle}/{mattressDouble}/{excessDay}/{excessNight}', p), '₱1,500/₱0/₱175/₱250');
});

test('defaults, unknown tokens and non-strings', () => {
  assert.equal(fillPrices('{mattressSingle} {other}', {}), '₱150 {other}');
  assert.equal(fillPrices('{excessNight}', { excessNight: 'x' }), '₱150');
  assert.equal(fillPrices(null), null);
});

test('pricesFrom reads fees and the two tour packages', () => {
  const p = pricesFrom({
    mattress_fees: { single: 160, double: 210 },
    packages: [{ id: 'day-tour', excessFeePerHead: 150 }, { id: 'night-tour', excessFeePerHead: 200 }],
  });
  assert.deepEqual([p.mattressSingle, p.mattressDouble, p.excessDay, p.excessNight], [160, 210, 150, 200]);
  assert.equal(fillPrices('{mattressSingle}{mattressDouble}{excessDay}{excessNight}', pricesFrom({})), '₱150₱200₱100₱150');
});

test("filled copy equals today's text", () => {
  const has = (s, t) => assert.ok(fillPrices(s, {}).includes(t), t);
  has(JSON.stringify(ROOMS_DATA), '+₱150 single / +₱200 double');
  has(JSON.stringify(DEFAULT_ANNOUNCEMENT_BANNER), 'Add Extra Rooms from ₱1,000/night');
  assert.ok(!JSON.stringify(DEFAULT_ANNOUNCEMENT_BANNER).includes('₱'), 'banner default uses the token');
  has(JSON.stringify(FAQS_DATA), 'Extra Single Mattress (+₱150/night), Extra Double Mattress (+₱200/night)');
  has(JSON.stringify(STAYCATION_POLICIES_PDF), '₱100/head (Day Tour) or ₱150/head per night');
  has(RESORT_SYSTEM_PROMPT, 'Day Tour excess is ₱100/head; Night Tour & Overnight Stay excess is ₱150/head per night');
  has(RESORT_SYSTEM_PROMPT, 'Extra Single Mattress: ₱150 per night | Extra Double Mattress: ₱200 per night');
  has(getLocalFallbackAnswer('mattress'), 'Extra Guest: ₱100/head (Day Tour) | ₱150/head/night');
  has(getLocalFallbackAnswer('mattress'), 'Extra Single Mattress: ₱150/night | Extra Double Mattress: ₱200/night');
  assert.ok(getLocalFallbackAnswer('mattress', { mattressSingle: 175 }).includes('Extra Single Mattress: ₱175/night'));
});

test('fills upgrade, gas and extra-hour tokens', () => {
  assert.equal(fillPrices('{upgradeRate}/{gasFee}/{extendedRate}', { upgradeRate: 1200, gasFee: 450, extendedRate: 600 }), '₱1,200/₱450/₱600');
  assert.equal(fillPrices('{upgradeRate}/{gasFee}/{extendedRate}', {}), '₱1,000/₱400/₱500');
});

test('pricesFrom reads the upgrade rate and the 22-hour family package add-ons', () => {
  const p = pricesFrom({
    room_upgrade_rate: 1200,
    packages: [{ id: 'overnight-family', gasFeeOption: 450, extendedHourRate: 600 }, { id: 'day-tour', gasFeeOption: 999, extendedHourRate: 999 }],
  });
  assert.deepEqual([p.upgradeRate, p.gasFee, p.extendedRate], [1200, 450, 600]);
});

test("filled upgrade, gas and extra-hour copy equals today's text", () => {
  const has = (s, t) => assert.ok(fillPrices(s, {}).includes(t), t);
  // Part B: site copy and (owner 2026-12-07) the chatbot describe extra rooms, not tier upgrades
  has(JSON.stringify(ROOMS_DATA), 'Included on Day Tour & Night Tour or add it to any stay');
  has(JSON.stringify(FAQS_DATA), 'Which rooms are included, and can I add more?');
  has(JSON.stringify(FAQS_DATA), 'priced per room per night (from ₱1,000/night)');
  has(JSON.stringify(FAQS_DATA), 'Optional add-ons include Kitchen LPG cooking (+₱400/night)');
  has(JSON.stringify(STAYCATION_POLICIES_PDF), 'Extended stay is subject to availability at ₱500/hour (max 2 hours).');
  has(JSON.stringify(STAYCATION_POLICIES_PDF), 'Any other room can be added as an extra, priced per room per night (from ₱1,000/night).');
  has(JSON.stringify(STAYCATION_POLICIES_PDF), 'LPG cooking use is available for +₱400/night.');
  has(JSON.stringify(AMENITIES_GALLERY), 'Optional LPG (+₱400/night)');
  has(JSON.stringify(AMENITIES_GALLERY), 'Optional LPG Add-On (+₱400/night)');
  has(JSON.stringify(AMENITIES_GALLERY), 'optional +₱400/night LPG cooking use');
  has(JSON.stringify(PACKAGES_DATA), 'Includes The Vista (2 double beds, private CR). Add more rooms from ₱1,000/night');
  has(RESORT_SYSTEM_PROMPT, 'priced per room per night (from ₱1,000/night)');
  has(RESORT_SYSTEM_PROMPT, '8 Hours (9AM–5PM), 12 Hours (9AM–9PM), 22 Hours (9AM–7AM next day)');
  has(RESORT_SYSTEM_PROMPT, 'under "Have a promo code?" in the Rate Breakdown');
  has(RESORT_SYSTEM_PROMPT, 'Includes The Vista');
  assert.ok(!/tier up|no overnight sleeping|6 Hours/i.test(RESORT_SYSTEM_PROMPT), 'no stale prompt text');
  has(RESORT_SYSTEM_PROMPT, 'LPG / Cooking Fee: ₱400 per night');
  has(RESORT_SYSTEM_PROMPT, 'Extended Stay: ₱500 per hour');
  has(getLocalFallbackAnswer('room upgrade'), 'priced per room per night (from ₱1,000/night)');
  has(getLocalFallbackAnswer('mattress'), 'Extra Room: from ₱1,000/night');
  has(getLocalFallbackAnswer('event'), '22 Hours (9:00 AM – 7:00 AM next day)');
  has(getLocalFallbackAnswer('promo'), 'Have a promo code?');
  has(getLocalFallbackAnswer('mattress'), 'Kitchen LPG Cooking: ₱400/night');
  has(getLocalFallbackAnswer('hello'), 'extra rooms from ₱1,000/night');
  for (const q of ['room', 'promo', 'rate', 'mattress', 'event', 'policy', 'hello']) assert.ok(!/tier up|6 Hours|Step 3/i.test(getLocalFallbackAnswer(q)), q);
  assert.ok(getLocalFallbackAnswer('mattress', { roomFrom: 1200, gasFee: 450 }).includes('Extra Room: from ₱1,200/night'));
});

test('copy the owner cannot edit holds no hard-coded upgrade, gas or extra-hour price and no unfilled token', () => {
  const fixed = [
    JSON.stringify(ROOMS_DATA.map(({ features, extraMattressNote }) => ({ features, extraMattressNote }))),
    JSON.stringify(FAQS_DATA), JSON.stringify(STAYCATION_POLICIES_PDF),
    JSON.stringify(AMENITIES_GALLERY.map((a) => a.highlights)), RESORT_SYSTEM_PROMPT,
    // the fallback answers come back filled, so fill them with odd values that can't look like the old prices
    ...['room upgrade', 'mattress', 'hello'].map((q) => getLocalFallbackAnswer(q, { roomFrom: 1234, gasFee: 432, extendedRate: 543 })),
  ];
  for (const s of fixed) {
    assert.ok(!/₱1,000|₱400|₱500\/hour|₱500 per hour/.test(s), `hard-coded price in: ${s.slice(0, 80)}`);
    assert.ok(!/\{[a-z][A-Za-z]*\}/.test(fillPrices(s, {})), `unfilled token in: ${s.slice(0, 80)}`);
  }
});

test('site and chatbot components show no hard-coded upgrade, gas or extra-hour price', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const f of ['src/App.jsx', 'src/components/FortsAIChatbot.jsx']) {
    const code = (await readFile(new URL(`../../${f}`, import.meta.url), 'utf8'))
      .split(/\r?\n/).filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.ok(!/₱400|₱500\/hr|₱1,000/.test(code), f);
  }
});

test('roomFrom is the cheapest extra-room price', () => {
  assert.equal(pricesFrom({ rooms: [{ addonPrice: 1500 }, { addonPrice: 1000 }, {}] }).roomFrom, 1000);
  assert.equal(fillPrices('{roomFrom}', {}), '₱1,000');
  assert.equal(fillPrices('{roomFrom}', pricesFrom({ rooms: [{ addonPrice: 1200 }] })), '₱1,200');
});
