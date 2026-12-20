import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTestDb } from '../helpers/d1.js';
import { serializePackage } from '../../functions/lib/catalog.js';
import { buildCatalogSeedSql } from '../../scripts/gen-catalog-seed.mjs';
import { PACKAGES_DATA, ROOM_TIERS, ROOMS_DATA } from '../../src/data/bookingData.js';
import {
  AMENITIES_GALLERY,
  DEFAULT_ANNOUNCEMENT_BANNER,
  DEFAULT_PAYMENT_ACCOUNTS,
  FAQS_DATA,
  DEFAULT_PROMOS_TAB,
  DEFAULT_PROMO_CODES,
} from '../../src/data/siteContent.js';

const stripIcons = (v) => {
  if (Array.isArray(v)) return v.map(stripIcons);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'icon').map(([k, x]) => [k, stripIcons(x)]));
  }
  return v;
};

const all = async (db, sql) => (await db.prepare(sql).all()).results;

// src/data carries later migrations' changes (0014 Part B copy and room prices, 0016 rate-sheet rooms, 0017 event hours); undo them to compare with the shipped 0002.
const UNDO_0014 = [
  // Migration 0023: plainer homepage copy (banner, amenities, FAQ answers, promo descriptions).
  ["\"highlight\":\"Now booking private stays and events\"", "\"highlight\":\"Now Open for Exclusive Resort & Event Bookings!\""],
  ["\"subtext1\":\"Pool, pavilion and riverside for your group only\"", "\"subtext1\":\"100% Private Pool, Pavilion & Riverside Access\""],
  ["\"subtext2\":\"Extra rooms from {roomFrom}/night\"", "\"subtext2\":\"Add Extra Rooms from {roomFrom}/night\""],
  ["\"subtext2\":\"Extra rooms from ₱1,000/night\"", "\"subtext2\":\"Add Extra Rooms from ₱1,000/night\""],
  ["\"description\":\"Blue-tiled pool with separate adult and kiddie sections, a shade canopy overhead, and string lights for night swims.\"", "\"description\":\"Refreshing blue-tiled swimming pool with dedicated adult and kiddie sections, overhead sun-shade canopy, and warm string lighting for relaxing swims.\""],
  ["\"description\":\"A raised deck over the Angat River. The best spot at the resort for morning coffee, sunset photos, and the river breeze.\"", "\"description\":\"Our signature elevated deck overlooking the tranquil Angat River. The best spot at the resort for morning coffee, golden-hour sunset photos, and cool breezes.\""],
  ["\"description\":\"A big, airy covered pavilion right beside the pool, with karaoke (until 10:00 PM) and Wi-Fi for dining, celebrations, and bonding.\"", "\"description\":\"Spacious, well-ventilated covered pavilion right beside the pool—equipped with karaoke use (until 10:00 PM) and Wi-Fi access for dining, celebrations, and bonding.\""],
  ["\"description\":\"Cook your own meals with a prep counter and sink, and zero corkage on outside food and drinks (optional +{gasFee}/night LPG cooking use).\"", "\"description\":\"Prepare hot meals with ease. Includes prep counter, sink, and zero corkage on outside food and drinks (optional +{gasFee}/night LPG cooking use).\""],
  ["\"description\":\"Cook your own meals with a prep counter and sink, and zero corkage on outside food and drinks (optional +₱400/night LPG cooking use).\"", "\"description\":\"Prepare hot meals with ease. Includes prep counter, sink, and zero corkage on outside food and drinks (optional +₱400/night LPG cooking use).\""],
  ["\"description\":\"A wide concrete court inside the gate, for outdoor games or for parking your cars.\"", "\"description\":\"Wide gated concrete court where guests can play outdoor games or park private vehicles securely inside the resort grounds.\""],
  ["\"description\":\"Trees and tropical plants along the riverbank, with shaded umbrella seating.\"", "\"description\":\"Surrounded by lush trees and tropical plants along the riverbank, featuring shaded umbrella seating where you can unwind in nature.\""],
  ["\"answer\":\"You can book (1) the whole resort for 1–30 guests as a Day Tour 8AM–5PM, Night Tour 8PM–5AM, or Overnight Stay 2PM–12NN, with the pools, pavilion, riverside balcony and rooms to yourselves, or (2) the venue for an event of 31–100 guests (8, 12, or 22 hours, or custom hours).\"", "\"answer\":\"We offer (1) Exclusive Resort Bookings for 1–30 guests (choose Day Tour 8AM–5PM, Night Tour 8PM–5AM, or Overnight Stay 2PM–12NN with private access to pools, pavilion, riverside balcony & rooms) and (2) Events & Celebrations Venue Rental for 31–100 guests (8, 12, or 22 hours, or custom hours).\""],
  ["\"answer\":\"An Overnight Stay can run up to 2 nights (3 days). Optional add-ons include Kitchen LPG cooking (+{gasFee}/night), Extra Single Mattress (+{mattressSingle}/night), Extra Double Mattress (+{mattressDouble}/night), Ice Box (₱210), Ice Pack (₱35), and Charcoal (₱20).\"", "\"answer\":\"Overnight exclusive stays can be booked for up to 3 Days & 2 Nights. Optional add-ons include Kitchen LPG cooking (+{gasFee}/night), Extra Single Mattress (+{mattressSingle}/night), Extra Double Mattress (+{mattressDouble}/night), Ice Box (₱210), Ice Pack (₱35), and Charcoal (₱20).\""],
  ["\"answer\":\"An Overnight Stay can run up to 2 nights (3 days). Optional add-ons include Kitchen LPG cooking (+₱400/night), Extra Single Mattress (+₱150/night), Extra Double Mattress (+₱200/night), Ice Box (₱210), Ice Pack (₱35), and Charcoal (₱20).\"", "\"answer\":\"Overnight exclusive stays can be booked for up to 3 Days & 2 Nights. Optional add-ons include Kitchen LPG cooking (+₱400/night), Extra Single Mattress (+₱150/night), Extra Double Mattress (+₱200/night), Ice Box (₱210), Ice Pack (₱35), and Charcoal (₱20).\""],
  ["\"answer\":\"After you submit, you get a reference ID (like FORTS-482910) and a gate pass link. Upload a screenshot of your 50% down payment there within 24 hours, or the hold is released.\"", "\"answer\":\"Once you submit your reservation, you receive a unique Reference ID (e.g., FORTS-482910) and Digital Gate Pass link where you can upload your 50% GCash/BDO payment screenshot directly online within 24 hours.\""],
  ["'₱500 off any Overnight Stay from Monday to Thursday. The discount shows in your Rate Breakdown.'", "'Enjoy ₱500 OFF on any Exclusive Overnight Stay from Monday to Thursday! Automatically applies to your rate breakdown.'"],
  ["'10% off bookings of ₱10,000 and up, such as a Whole Resort stay for a big family celebration.'", "'Planning a big family celebration or Whole Resort takeover? Apply code FORTSEARLY10 on bookings ₱10,000 and up!'"],
  // Migration 0022: "22-Hour Stay" → "Overnight Stay" and the 2026-12-20 redesign copy (room names, promo FAQ, blank BDO).
  // A third value `true` undoes only the first match (Day Tour and Night Tour now share the same text).
  ["\"subtitle\":\"Overnight Stay, Day Tour & Night Tour • 1–30 Guests\"", "\"subtitle\":\"22-Hr Overnight, Day Tour & Night Tour • 1–30 Guests\""],
  ["'Tier 3 • The Hideout + The Cozy Den'", "'Tier 3 • Hideout + Family Room'"],
  ["\"name\":\"Tier 3 • The Hideout + The Cozy Den\"", "\"name\":\"Tier 3 • Hideout + Family Room\""],
  ["\"shortName\":\"The Hideout + The Cozy Den\"", "\"shortName\":\"Hideout + Family Room\""],
  ["\"bedsSummary\":\"The Hideout + The Cozy Den\"", "\"bedsSummary\":\"Small Barkada Room + 1 Family Room\""],
  ["'Tier 5 • The River Loft + The Vista'", "'Tier 5 • Barkada + Family Room'"],
  ["\"name\":\"Tier 5 • The River Loft + The Vista\"", "\"name\":\"Tier 5 • Barkada + Family Room\""],
  ["\"shortName\":\"The River Loft + The Vista\"", "\"shortName\":\"Barkada + Family Room\""],
  ["\"bedsSummary\":\"The River Loft + The Vista\"", "\"bedsSummary\":\"The River Loft + 1 Family Room\""],
  ["\"bedsSummary\":\"The Cozy Den, The Vista, The Hideout & The River Loft\"", "\"bedsSummary\":\"2 Family Rooms + Barkada Room + Small Barkada Room\""],
  ["\"badge\":\"The Vista included\"", "\"badge\":\"1 Room Included • Upgradeable\"", true],
  ["\"includedRooms\":\"Includes The Vista (2 double beds, private CR). Add more rooms from {roomFrom}/night\"", "\"includedRooms\":\"Includes 1 Air-Conditioned Room (Add more rooms from {roomFrom}/night)\"", true],
  ["\"badge\":\"The Vista included\"", "\"badge\":\"Family Room Included • Upgradeable\""],
  ["\"includedRooms\":\"Includes The Vista (2 double beds, private CR). Add more rooms from {roomFrom}/night\"", "\"includedRooms\":\"Includes 1 Family Room w/ Private CR (Add more rooms from {roomFrom}/night)\""],
  ["\"Exclusive evening resort access from 8:00 PM to 5:00 AM for up to 30 guests, including The Vista room with private CR.\"", "\"Exclusive evening resort access from 8:00 PM to 5:00 AM for up to 30 guests, including 1 Family Room with private CR.\""],
  ["'Exclusive evening resort access from 8:00 PM to 5:00 AM for up to 30 guests, including The Vista room with private CR.'", "'Exclusive evening resort access from 8:00 PM to 5:00 AM for up to 30 guests, including 1 Family Room with private CR.'"],
  ["\"subGroup\":\"Overnight Stay (up to 2 nights)\"", "\"subGroup\":\"Overnight Exclusive (22 Hrs)\""],
  ["'Overnight Stay (Up to 8 Guests)'", "'22-Hour Stay (Up to 8 Guests)'"],
  ["\"name\":\"Overnight Stay (Up to 8 Guests)\"", "\"name\":\"22-Hour Stay (Up to 8 Guests)\""],
  ["\"shortName\":\"Overnight (Up to 8 Pax)\"", "\"shortName\":\"22-Hr (Up to 8 Pax)\""],
  ["\"timeLabel\":\"2PM–12NN · up to 2 nights\"", "\"timeLabel\":\"2PM–12NN (22 Hrs)\""],
  ["\"duration\":\"Check-in 2:00 PM · Check-out 12:00 NN · up to 2 nights\"", "\"duration\":\"22 Hours per Night (2:00 PM – 12:00 NN)\""],
  ["\"badge\":\"The Hideout + The Cozy Den\"", "\"badge\":\"2 Rooms Included\""],
  ["\"includedRooms\":\"Includes The Hideout + The Cozy Den and the whole resort grounds\"", "\"includedRooms\":\"Includes Small Barkada Room + 1 Family Room + Exclusive Resort Grounds\""],
  ["\"Exclusive overnight resort stay for up to 8 guests, with The Hideout and The Cozy Den included.\"", "\"22-hour exclusive resort stay for up to 8 guests, inclusive of the Small Barkada Room and 1 Family Room.\""],
  ["'Exclusive overnight resort stay for up to 8 guests, with The Hideout and The Cozy Den included.'", "'22-hour exclusive resort stay for up to 8 guests, inclusive of the Small Barkada Room and 1 Family Room.'"],
  ["'Overnight Stay (9–15 Guests)'", "'22-Hour Stay (9–15 Guests)'"],
  ["\"name\":\"Overnight Stay (9–15 Guests)\"", "\"name\":\"22-Hour Stay (9–15 Guests)\""],
  ["\"shortName\":\"Overnight (9–15 Pax)\"", "\"shortName\":\"22-Hr (9–15 Pax)\""],
  ["\"badge\":\"The River Loft included\"", "\"badge\":\"Barkada Room Included\""],
  ["\"includedRooms\":\"Includes The River Loft (sleeps 10–15, private CR) and the whole resort grounds\"", "\"includedRooms\":\"Includes The River Loft (Barkada Room, 10–15 pax, Private CR) + Exclusive Grounds\""],
  ["\"Exclusive overnight resort stay for 9–15 guests, with The River Loft (private bathroom) included.\"", "\"22-hour exclusive resort stay for 9–15 guests, inclusive of the spacious Barkada Room with private bathroom.\""],
  ["'Exclusive overnight resort stay for 9–15 guests, with The River Loft (private bathroom) included.'", "'22-hour exclusive resort stay for 9–15 guests, inclusive of the spacious Barkada Room with private bathroom.'"],
  ["'Overnight Stay (16–20 Guests)'", "'22-Hour Stay (16–20 Guests)'"],
  ["\"name\":\"Overnight Stay (16–20 Guests)\"", "\"name\":\"22-Hour Stay (16–20 Guests)\""],
  ["\"shortName\":\"Overnight (16–20 Pax)\"", "\"shortName\":\"22-Hr (16–20 Pax)\""],
  ["\"badge\":\"The River Loft + The Vista\"", "\"badge\":\"Barkada + Family Room\""],
  ["\"includedRooms\":\"Includes The River Loft + The Vista and the whole resort grounds\"", "\"includedRooms\":\"Includes Barkada Room + 1 Family Room + Exclusive Resort Grounds\""],
  ["\"Exclusive overnight resort stay for 16–20 guests, with The River Loft and The Vista included.\"", "\"22-hour exclusive resort stay for 16–20 guests, complete with both the Barkada Room and 1 Family Room.\""],
  ["'Exclusive overnight resort stay for 16–20 guests, with The River Loft and The Vista included.'", "'22-hour exclusive resort stay for 16–20 guests, complete with both the Barkada Room and 1 Family Room.'"],
  ["\"badge\":\"All 4 rooms\"", "\"badge\":\"ALL 4 Resort Rooms\""],
  ["\"includedRooms\":\"Includes all 4 rooms: The Cozy Den, The Vista, The Hideout & The River Loft\"", "\"includedRooms\":\"Includes ALL 4 Rooms (2 Family Rooms, 1 Barkada Room, 1 Small Barkada Room)\""],
  ["\"subtitle\":\"4 floor mattresses · Private CR\"", "\"subtitle\":\"Cozy Room • Tier 1\""],
  ["\"tagline\":\"Air-conditioned room with 4 single floor mattresses & private CR\"", "\"tagline\":\"Comfortable air-conditioned sanctuary with 4 single floor mattresses & private CR\""],
  ["\"extraMattressNote\":\"Included on Overnight Stays for 4–8 guests (with The Hideout)\"", "\"extraMattressNote\":\"Included on 22-Hour Stays for 4–8 guests (with The Hideout)\""],
  ["\"subtitle\":\"2 double beds + sofa · Overlooking · Private CR\"", "\"subtitle\":\"Overlooking Family Room • Tier 2\""],
  ["\"tagline\":\"Overlooking room with 2 double beds, sofa, and private bathroom\"", "\"tagline\":\"Scenic overlooking sanctuary with 2 double beds, sofa, and private bathroom\""],
  ["\"subtitle\":\"Bunk beds + double bed · Shared CR\"", "\"subtitle\":\"Small Barkada Room • Tier 3 (Paired w/ Family Room)\""],
  ["\"capacity\":\"4–8 Guests (with The Cozy Den)\"", "\"capacity\":\"4–8 Guests (w/ Family Room)\""],
  ["\"extraMattressNote\":\"Paired with The Cozy Den on Overnight Stays (up to 8 guests)\"", "\"extraMattressNote\":\"Paired with 1 Family Room on 22-Hour Stays (up to 8 guests)\""],
  ["\"subtitle\":\"Bunk beds for the barkada · Private CR\"", "\"subtitle\":\"Barkada Room • Tier 4\""],
  ["\"Base room for 9–15 guest stays (add The Vista, or book all 4 rooms)\"", "\"Base room for 9–15 pax stays (upgradeable to +Family Room or All 4 Rooms)\""],
  ["'Base room for 9–15 guest stays (add The Vista, or book all 4 rooms)'", "'Base room for 9–15 pax stays (upgradeable to +Family Room or All 4 Rooms)'"],
  ["\"bdoNumber\":\"\"", "\"bdoNumber\":\"0012 3456 7890\""],
  ["\"bdoCopyValue\":\"\"", "\"bdoCopyValue\":\"001234567890\""],
  ["\"Overnight Stay: Check-in 2:00 PM | Check-out 12:00 NN. Book up to 2 nights (3 days).\"", "\"22-Hour Overnight Exclusive: Check-in 2:00 PM | Check-out 12:00 NN next day.\""],
  ["'Overnight Stay: Check-in 2:00 PM | Check-out 12:00 NN. Book up to 2 nights (3 days).'", "'22-Hour Overnight Exclusive: Check-in 2:00 PM | Check-out 12:00 NN next day.'"],
  ["\"Only registered guests are allowed. Additional guests beyond package max capacity: {excessDay}/head (Day Tour) or {excessNight}/head per night (Night Tour & Overnight Stay).\"", "\"Only registered guests are allowed. Additional guests beyond package max capacity: {excessDay}/head (Day Tour) or {excessNight}/head per night (Night Tour & 22-Hr Overnight).\""],
  ["'Only registered guests are allowed. Additional guests beyond package max capacity: {excessDay}/head (Day Tour) or {excessNight}/head per night (Night Tour & Overnight Stay).'", "'Only registered guests are allowed. Additional guests beyond package max capacity: {excessDay}/head (Day Tour) or {excessNight}/head per night (Night Tour & 22-Hr Overnight).'"],
  ["\"We offer (1) Exclusive Resort Bookings for 1–30 guests (choose Day Tour 8AM–5PM, Night Tour 8PM–5AM, or Overnight Stay 2PM–12NN with private access to pools, pavilion, riverside balcony & rooms) and (2) Events & Celebrations Venue Rental for 31–100 guests (8, 12, or 22 hours, or custom hours).\"", "\"We offer (1) Exclusive Resort Bookings for 1–30 guests (choose Day Tour 8AM–5PM, Night Tour 8PM–5AM, or 22-Hour Overnight 2PM–12NN with private access to pools, pavilion, riverside balcony & rooms) and (2) Events & Celebrations Venue Rental for 31–100 guests (8, 12, or 22 hours, or custom hours).\""],
  ["'We offer (1) Exclusive Resort Bookings for 1–30 guests (choose Day Tour 8AM–5PM, Night Tour 8PM–5AM, or Overnight Stay 2PM–12NN with private access to pools, pavilion, riverside balcony & rooms) and (2) Events & Celebrations Venue Rental for 31–100 guests (8, 12, or 22 hours, or custom hours).'", "'We offer (1) Exclusive Resort Bookings for 1–30 guests (choose Day Tour 8AM–5PM, Night Tour 8PM–5AM, or 22-Hour Overnight 2PM–12NN with private access to pools, pavilion, riverside balcony & rooms) and (2) Events & Celebrations Venue Rental for 31–100 guests (8, 12, or 22 hours, or custom hours).'"],
  ["\"Active deals appear in the Promos section of this page whenever one is running. Click \\\"Apply Promo & Book\\\" on a deal, or open \\\"Have a promo code?\\\" in the Rate Breakdown while booking. The discount comes off your total and your 50% down payment right away.\"", "\"Check our Promos tab in the top navigation for active seasonal deals! Click \\\"Apply Promo & Book\\\" or enter a valid promo code in Step 2 (Room & Extras) of the booking page to instantly deduct the discount from your total and 50% down payment.\""],
  ["'Active deals appear in the Promos section of this page whenever one is running. Click \"Apply Promo & Book\" on a deal, or open \"Have a promo code?\" in the Rate Breakdown while booking. The discount comes off your total and your 50% down payment right away.'", "'Check our Promos tab in the top navigation for active seasonal deals! Click \"Apply Promo & Book\" or enter a valid promo code in Step 2 (Room & Extras) of the booking page to instantly deduct the discount from your total and 50% down payment.'"],
  ["\"Enjoy ₱500 OFF on any Exclusive Overnight Stay from Monday to Thursday! Automatically applies to your rate breakdown.\"", "\"Enjoy ₱500 OFF on any Exclusive 22-Hour Overnight stay from Monday to Thursday! Automatically applies to your rate breakdown.\""],
  ["'Enjoy ₱500 OFF on any Exclusive Overnight Stay from Monday to Thursday! Automatically applies to your rate breakdown.'", "'Enjoy ₱500 OFF on any Exclusive 22-Hour Overnight stay from Monday to Thursday! Automatically applies to your rate breakdown.'"],
  // The seed builder fills {roomFrom}; undo the filled form too (Day Tour first, then Night Tour).
  ['"includedRooms":"Includes The Vista (2 double beds, private CR). Add more rooms from ₱1,000/night"', '"includedRooms":"Includes 1 Air-Conditioned Room (Add more rooms from ₱1,000/night)"', true],
  ['"includedRooms":"Includes The Vista (2 double beds, private CR). Add more rooms from ₱1,000/night"', '"includedRooms":"Includes 1 Family Room w/ Private CR (Add more rooms from ₱1,000/night)"'],
  // Migration 0021: FAQ event hours and the promo step.
  ['(8, 12, or 22 hours, or custom hours)', '(6, 8, or 12 hours)'],
  ['in Step 2 (Room & Extras) of the booking page', 'inside Step 3 of the booking calculator'],
  // Migration 0020: events lose the "(No overnight sleeping)" note.
  ['1 Changing/Rest Room"', '1 Changing/Rest Room (No overnight sleeping)"'],
  // Migration 0018: excess-guest fees ₱100 Day Tour / ₱150 Night Tour & 22-hour stays; pool floaters removed from the FAQ.
  ['4500, 5000, 100,', '4500, 5000, 150,'],
  ...[['7000, 7500'], ['7999, 8999'], ['10999, 11999'], ['13999, 14999'], ['15999, 16499']].map(([r]) => [`${r}, 150,`, `${r}, 200,`]),
  ['Extra Double Mattress (+₱200/night), Ice Box', 'Extra Double Mattress (+₱200/night), Pool Floater (+₱75 + ₱100 refundable deposit), Ice Box'],
  // Migration 0017: event hours 8 / 12 / 22 / custom.
  ['"timeLabel":"8, 12 or 22 Hours, or Custom"', '"timeLabel":"6, 8, or 12 Hours"'],
  ['8 Hrs (9AM–5PM) • 12 Hrs (9AM–9PM) • 22 Hrs (9AM–7AM) • Custom', '6 Hrs (9AM–3PM) • 8 Hrs (9AM–5PM) • 12 Hrs (8AM–8PM)'],
  // Undone newest first. Migration 0016 (owner's rate sheet): Day Tour includes The Vista; room-card copy follows.
  ["'Day Tour Package (Exclusive)', '08:00', '17:00', 1, 30, 4500, 5000, 150, 2,", "'Day Tour Package (Exclusive)', '08:00', '17:00', 1, 30, 4500, 5000, 150, 1,"],
  ['"tierLevel":1,"defaultResortPackageId":"overnight-family"', '"tierLevel":1,"defaultResortPackageId":"day-tour"'],
  ['Included on 22-Hour Stays for 4–8 guests (with The Hideout)', 'Included on Day Tour or combined in multi-room overnight tiers'],
  ['Included on Day Tour & Night Tour or add it to any stay', 'Included on Night Tour or add it to any stay'],
  ['Add Extra Rooms from ₱1,000/night', 'Flexible Room Tier Upgrades (+₱1,000/night per tier)'],
  ['(Add more rooms from ₱1,000/night)', '(Upgradeable at +₱1,000/tier)'],
  ['Included on Night Tour or add it to any stay', 'Included on Night Tour or available as +₱1,000/night tier upgrade'],
  ['Can be added to any stay as an extra room', 'Upgradeable to higher barkada tiers at +₱1,000/night per tier'],
  ['Which rooms are included, and can I add more?', 'How do Room Selection and Room Tier Upgrades (+₱1,000/night) work?'],
  ["Every Exclusive Resort package comes with fixed rooms matched to your group size. You can add any other room as an extra, priced per room per night (from ₱1,000/night). Each room''s price is shown when you pick it.",
    'Every Exclusive Resort package comes with an included room tier matched to your group size. You can upgrade to a higher room tier for +₱1,000 per tier up per night! To ensure guest comfort, room downgrades below your registered headcount are disabled (e.g., a 10-guest booking can select rooms accommodating 10 guests and up, starting at The River Loft).'],
];
test('committed 0002 equals buildCatalogSeedSql() with the 0014 copy undone', () => {
  const file = readFileSync(new URL('../../db/migrations/0002_catalog_seed.sql', import.meta.url), 'utf8');
  let built = buildCatalogSeedSql().replace(/"addonPrice":\d+,/g, '');
  for (const [now, then, once] of UNDO_0014) built = once ? built.replace(now, () => then) : built.split(now).join(then);
  assert.equal(file.replace(/\r\n/g, '\n'), built);
});

test('every v2 package round-trips through the DB', async () => {
  const db = createTestDb();
  const rows = await all(db, "SELECT * FROM packages WHERE json_extract(display_json, '$.retired') IS NULL ORDER BY sort_order");
  assert.equal(rows.length, 9);
  assert.ok(rows.every((r) => r.is_active === 1));
  for (const p of PACKAGES_DATA) {
    const row = rows.find((r) => r.id === p.id);
    assert.ok(row, p.id);
    const out = serializePackage(row);
    for (const k of Object.keys(p)) {
      if (k === 'icon') continue;
      assert.deepEqual(out[k], p[k], `${p.id}.${k}`);
    }
  }
  const times = { day: ['08:00', '17:00'], night: ['20:00', '05:00'], overnight: ['14:00', '12:00'], event: ['09:00', '17:00'] };
  for (const r of rows) assert.deepEqual([r.check_in_time, r.check_out_time], times[r.time_slot], r.id);
});

test('site_config seeds match v2', async () => {
  const db = createTestDb();
  const cfg = Object.fromEntries(
    (await all(db, "SELECT config_key, config_json, is_public FROM site_config WHERE config_key NOT IN ('addons', 'addon_categories')")).map((r) => {
      assert.equal(r.is_public, 1, r.config_key);
      return [r.config_key, JSON.parse(r.config_json)];
    }),
  );
  assert.deepEqual(Object.keys(cfg).sort(), ['amenities', 'banner', 'faqs', 'holidays', 'mattress_fees', 'payment_accounts', 'promo_system_enabled', 'room_tiers', 'room_upgrade_rate', 'rooms', 'site_photos']);
  assert.deepEqual(cfg.amenities, AMENITIES_GALLERY.map(({ id, title, tag, description }) => ({ id, title, tag, description })));
  assert.deepEqual(cfg.mattress_fees, { single: 150, double: 200 });
  assert.deepEqual(cfg.site_photos, {});
  assert.deepEqual(cfg.banner, DEFAULT_ANNOUNCEMENT_BANNER);
  assert.deepEqual(cfg.payment_accounts, DEFAULT_PAYMENT_ACCOUNTS);
  assert.deepEqual(cfg.room_tiers, stripIcons(ROOM_TIERS));
  assert.deepEqual(cfg.rooms, stripIcons(ROOMS_DATA));
  assert.deepEqual(cfg.faqs, stripIcons(FAQS_DATA));
  assert.equal(cfg.room_upgrade_rate, 1000);
  assert.deepEqual(cfg.holidays, {});
  assert.equal(cfg.promo_system_enabled, true);
});

test('promo seeds', async () => {
  const db = createTestDb();
  const codes = await all(db, 'SELECT * FROM promo_codes ORDER BY id');
  assert.equal(codes.length, DEFAULT_PROMO_CODES.length);
  const ck = ['code', 'discount_type', 'discount_value', 'min_spend', 'applicable_category', 'valid_until', 'max_uses'];
  DEFAULT_PROMO_CODES.forEach((c, i) => {
    for (const k of ck) assert.equal(codes[i][k], c[k], `${c.code}.${k}`);
  });
  const tab = await all(db, 'SELECT * FROM promos_tab ORDER BY sort_order');
  assert.equal(tab.length, 2);
  const tk = ['title', 'badge_label', 'promo_code', 'target_package_id', 'valid_until'];
  DEFAULT_PROMOS_TAB.forEach((p, i) => {
    for (const k of tk) assert.equal(tab[i][k], p[k], `${p.title}.${k}`);
  });
});

test('migration 0020: event packages no longer say "No overnight sleeping"', async () => {
  const db = createTestDb();
  assert.equal((await all(db, "SELECT id FROM packages WHERE display_json LIKE '%overnight sleeping%'")).length, 0);
  assert.ok(PACKAGES_DATA.every((p) => !/overnight sleeping/i.test(JSON.stringify(p))));
});

test('migrations 0021 + 0022: FAQs give the current event hours and promo step', async () => {
  const db = createTestDb();
  const [{ config_json: faqs }] = await all(db, "SELECT config_json FROM site_config WHERE config_key = 'faqs'");
  for (const text of [faqs, JSON.stringify(FAQS_DATA)]) {
    assert.ok(text.includes('(8, 12, or 22 hours, or custom hours)'));
    assert.ok(text.includes('Have a promo code?'));
    assert.ok(text.includes('Overnight Stay 2PM–12NN'));
    assert.ok(!text.includes('22-Hour'));
    assert.ok(!/6, 8, or 12 hours|Step 3/.test(text));
  }
});
