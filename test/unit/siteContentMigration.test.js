import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTestDb } from '../helpers/d1.js';

test('0009 leaves owner-edited text alone', async () => {
  const db = createTestDb({ upTo: '0008_retired_packages.sql' });
  const faqs = JSON.stringify([{ question: 'q', answer: 'Extra Single Mattress costs 999' }]);
  const fees = '{"single":1,"double":2}';
  await db.prepare("UPDATE site_config SET config_json = ? WHERE config_key = 'faqs'").bind(faqs).run();
  await db.prepare("INSERT INTO site_config (config_key, config_json, is_public) VALUES ('mattress_fees', ?, 1)").bind(fees).run();
  await db.exec(readFileSync(new URL('../../db/migrations/0009_site_content.sql', import.meta.url), 'utf8'));
  const get = (k) => db.prepare('SELECT config_json FROM site_config WHERE config_key = ?').bind(k).first('config_json');
  assert.equal(await get('faqs'), faqs);
  assert.equal(await get('mattress_fees'), fees);
});

test('0009 makes settings saved before it ran public without changing their value', async () => {
  const db = createTestDb({ upTo: '0008_retired_packages.sql' });
  await db.prepare("INSERT INTO site_config (config_key, config_json, is_public) VALUES ('mattress_fees', ?, 0)").bind('{"single":175,"double":225}').run();
  await db.exec(readFileSync(new URL('../../db/migrations/0009_site_content.sql', import.meta.url), 'utf8'));
  const row = await db.prepare("SELECT config_json, is_public FROM site_config WHERE config_key = 'mattress_fees'").first();
  assert.equal(row.is_public, 1);
  assert.equal(row.config_json, '{"single":175,"double":225}');
});

test('0011 puts price tokens in the kitchen amenity and the included-rooms lines, leaving edited text alone', async () => {
  const db = createTestDb({ upTo: '0013_promo_holds.sql' });
  const amen = JSON.parse(await db.prepare("SELECT config_json FROM site_config WHERE config_key = 'amenities'").first('config_json'));
  const kitchen = JSON.stringify(amen);
  assert.ok(kitchen.includes('Optional LPG Add-On (+{gasFee}/night)') && kitchen.includes('optional +{gasFee}/night LPG cooking use'), 'amenities tokenised');
  assert.ok(!kitchen.includes('₱400'), 'no plain LPG price left');
  const rooms = (await db.prepare("SELECT json_extract(display_json, '$.includedRooms') r FROM packages WHERE json_extract(display_json, '$.includedRooms') LIKE '%Upgradeable at%'").all()).results.map((x) => x.r);
  assert.equal(rooms.length, 2);
  assert.ok(rooms.every((r) => r.includes('Upgradeable at +{upgradeRate}/tier')), rooms.join(' | '));

  const edited = createTestDb({ upTo: '0010_more_price_tokens.sql' });
  await edited.prepare("UPDATE packages SET display_json = json_set(display_json, '$.includedRooms', 'Includes 2 rooms (upgrade +₱1,200/tier)') WHERE id = 'overnight-family'").run();
  await edited.exec(readFileSync(new URL('../../db/migrations/0011_amenity_room_price_tokens.sql', import.meta.url), 'utf8'));
  assert.equal(await edited.prepare("SELECT json_extract(display_json, '$.includedRooms') r FROM packages WHERE id = 'overnight-family'").first('r'), 'Includes 2 rooms (upgrade +₱1,200/tier)');
});

test('0012 puts the upgrade rate token in the banner, leaving edited text alone', async () => {
  const db = createTestDb({ upTo: '0013_promo_holds.sql' });
  const banner = JSON.parse(await db.prepare("SELECT config_json FROM site_config WHERE config_key = 'banner'").first('config_json'));
  assert.equal(banner.subtext2, 'Flexible Room Tier Upgrades (+{upgradeRate}/night per tier)');

  const edited = createTestDb({ upTo: '0011_amenity_room_price_tokens.sql' });
  const mine = '{"highlight":"x","subtext1":"y","subtext2":"Upgrades +₱1,000 (sale!)"}';
  await edited.prepare("UPDATE site_config SET config_json = ? WHERE config_key = 'banner'").bind(mine).run();
  await edited.exec(readFileSync(new URL('../../db/migrations/0012_banner_price_token.sql', import.meta.url), 'utf8'));
  assert.equal(await edited.prepare("SELECT config_json FROM site_config WHERE config_key = 'banner'").first('config_json'), mine);
});
