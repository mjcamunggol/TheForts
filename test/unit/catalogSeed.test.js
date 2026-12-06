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

test('committed 0002 equals buildCatalogSeedSql()', () => {
  const file = readFileSync(new URL('../../db/migrations/0002_catalog_seed.sql', import.meta.url), 'utf8');
  assert.equal(file.replace(/\r\n/g, '\n'), buildCatalogSeedSql());
});

test('every v2 package round-trips through the DB', async () => {
  const db = createTestDb({ upTo: '0013_promo_holds.sql' }) // seed as shipped, before Part B rewrote copy;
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
  const db = createTestDb({ upTo: '0013_promo_holds.sql' });
  const cfg = Object.fromEntries(
    (await all(db, "SELECT config_key, config_json, is_public FROM site_config WHERE config_key <> 'pos_catalog'")).map((r) => {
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
