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
  for (const [now, then] of UNDO_0014) built = built.split(now).join(then);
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

test('migration 0021: FAQs give the current event hours and promo step', async () => {
  const db = createTestDb();
  const [{ config_json: faqs }] = await all(db, "SELECT config_json FROM site_config WHERE config_key = 'faqs'");
  for (const text of [faqs, JSON.stringify(FAQS_DATA)]) {
    assert.ok(text.includes('(8, 12, or 22 hours, or custom hours)'));
    assert.ok(text.includes('in Step 2 (Room & Extras) of the booking page'));
    assert.ok(!/6, 8, or 12 hours|Step 3/.test(text));
  }
});
