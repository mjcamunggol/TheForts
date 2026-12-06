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
  assert.equal(fillPrices('{excessNight}', { excessNight: 'x' }), '₱200');
  assert.equal(fillPrices(null), null);
});

test('pricesFrom reads fees and the two tour packages', () => {
  const p = pricesFrom({
    mattress_fees: { single: 160, double: 210 },
    packages: [{ id: 'day-tour', excessFeePerHead: 150 }, { id: 'night-tour', excessFeePerHead: 200 }],
  });
  assert.deepEqual([p.mattressSingle, p.mattressDouble, p.excessDay, p.excessNight], [160, 210, 150, 200]);
  assert.equal(fillPrices('{mattressSingle}{mattressDouble}{excessDay}{excessNight}', pricesFrom({})), '₱150₱200₱150₱200');
});

test("filled copy equals today's text", () => {
  const has = (s, t) => assert.ok(fillPrices(s, {}).includes(t), t);
  has(JSON.stringify(ROOMS_DATA), '+₱150 single / +₱200 double');
  has(JSON.stringify(DEFAULT_ANNOUNCEMENT_BANNER), 'Flexible Room Tier Upgrades (+₱1,000/night per tier)');
  assert.ok(!JSON.stringify(DEFAULT_ANNOUNCEMENT_BANNER).includes('₱'), 'banner default uses the token');
  has(JSON.stringify(FAQS_DATA), 'Extra Single Mattress (+₱150/night), Extra Double Mattress (+₱200/night)');
  has(JSON.stringify(STAYCATION_POLICIES_PDF), '₱150/head (Day Tour) or ₱200/head per night');
  has(RESORT_SYSTEM_PROMPT, 'Day Tour excess is ₱150/head; Night Tour & 22-Hr Overnight excess is ₱200/head per night');
  has(RESORT_SYSTEM_PROMPT, 'Extra Single Mattress: ₱150 per night | Extra Double Mattress: ₱200 per night');
  has(getLocalFallbackAnswer('mattress'), 'Extra Guest: ₱150/head (Day Tour) | ₱200/head/night');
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
  has(JSON.stringify(ROOMS_DATA), 'Included on Night Tour or available as +₱1,000/night tier upgrade');
  has(JSON.stringify(ROOMS_DATA), 'Upgradeable to higher barkada tiers at +₱1,000/night per tier');
  has(JSON.stringify(FAQS_DATA), 'How do Room Selection and Room Tier Upgrades (+₱1,000/night) work?');
  has(JSON.stringify(FAQS_DATA), 'You can upgrade to a higher room tier for +₱1,000 per tier up per night!');
  has(JSON.stringify(FAQS_DATA), 'Optional add-ons include Kitchen LPG cooking (+₱400/night)');
  has(JSON.stringify(STAYCATION_POLICIES_PDF), 'Extended stay is subject to availability at ₱500/hour (max 2 hours).');
  has(JSON.stringify(STAYCATION_POLICIES_PDF), 'Guests may upgrade their included room tier for +₱1,000 per tier up per night.');
  has(JSON.stringify(STAYCATION_POLICIES_PDF), 'LPG cooking use is available for +₱400/night.');
  has(JSON.stringify(AMENITIES_GALLERY), 'Optional LPG (+₱400/night)');
  has(JSON.stringify(AMENITIES_GALLERY), 'Optional LPG Add-On (+₱400/night)');
  has(JSON.stringify(AMENITIES_GALLERY), 'optional +₱400/night LPG cooking use');
  has(JSON.stringify(PACKAGES_DATA), 'Includes 1 Family Room w/ Private CR (Upgradeable at +₱1,000/tier)');
  has(RESORT_SYSTEM_PROMPT, 'ROOM SELECTION & TIER UPGRADE POLICY (+₱1,000 PER TIER UP PER NIGHT)');
  has(RESORT_SYSTEM_PROMPT, 'Guests can upgrade their included room tier for +₱1,000 per tier up PER NIGHT.');
  has(RESORT_SYSTEM_PROMPT, 'LPG / Cooking Fee: ₱400 per night');
  has(RESORT_SYSTEM_PROMPT, 'Extended Stay: ₱500 per hour');
  has(getLocalFallbackAnswer('room upgrade'), 'Room Selection & Upgrades (+₱1,000 per tier up PER NIGHT)');
  has(getLocalFallbackAnswer('mattress'), 'Room Upgrade: +₱1,000 per tier up per night');
  has(getLocalFallbackAnswer('mattress'), 'Kitchen LPG Cooking: ₱400/night');
  has(getLocalFallbackAnswer('hello'), 'with +₱1,000/night room tier upgrades');
  assert.ok(getLocalFallbackAnswer('mattress', { upgradeRate: 1200, gasFee: 450 }).includes('Room Upgrade: +₱1,200 per tier up per night'));
});

test('copy the owner cannot edit holds no hard-coded upgrade, gas or extra-hour price and no unfilled token', () => {
  const fixed = [
    JSON.stringify(ROOMS_DATA.map(({ features, extraMattressNote }) => ({ features, extraMattressNote }))),
    JSON.stringify(FAQS_DATA), JSON.stringify(STAYCATION_POLICIES_PDF),
    JSON.stringify(AMENITIES_GALLERY.map((a) => a.highlights)), RESORT_SYSTEM_PROMPT,
    // the fallback answers come back filled, so fill them with odd values that can't look like the old prices
    ...['room upgrade', 'mattress', 'hello'].map((q) => getLocalFallbackAnswer(q, { upgradeRate: 1234, gasFee: 432, extendedRate: 543 })),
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
