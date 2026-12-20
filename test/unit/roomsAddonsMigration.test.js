// Migration 0014: one add-on list, extra-room prices, tier-upgrade copy rewritten (spec 2026-12-06 Part B).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTestDb } from '../helpers/d1.js';

const SQL = readFileSync(new URL('../../db/migrations/0014_rooms_addons.sql', import.meta.url), 'utf8');
const get = (db, k) => db.prepare('SELECT config_json, is_public FROM site_config WHERE config_key = ?').bind(k).first();

test('0014 seeds a public add-on list from the old prices and drops pos_catalog', async () => {
  const db = createTestDb({ upTo: '0013_promo_holds.sql' });
  await db.prepare("UPDATE site_config SET config_json = '{\"single\":175,\"double\":225}' WHERE config_key = 'mattress_fees'").run();
  await db.prepare("UPDATE packages SET gas_fee = 450 WHERE id = 'overnight-family'").run();
  await db.prepare("UPDATE site_config SET config_json = replace(config_json, '\"unitPrice\":35', '\"unitPrice\":40') WHERE config_key = 'pos_catalog'").run();
  await db.exec(SQL);
  const row = await get(db, 'addons');
  assert.equal(row.is_public, 1);
  const items = Object.fromEntries(JSON.parse(row.config_json).map((i) => [i.itemKey, i]));
  assert.deepEqual(Object.keys(items), ['lpg-cooking', 'mattress-single', 'mattress-double', 'ice-pack', 'charcoal', 'ice-box',
    'pool-floater', 'extra-guest-day', 'extra-guest-night', 'extended-hour']);
  assert.deepEqual([items['lpg-cooking'].unitPrice, items['mattress-single'].unitPrice, items['mattress-double'].unitPrice, items['ice-pack'].unitPrice],
    [450, 175, 225, 40]);
  assert.deepEqual(items['mattress-single'], { itemKey: 'mattress-single', label: 'Extra Single Mattress',
    description: 'Set out an extra single floor mattress with linens.', unitPrice: 175, per: 'night', maxQty: 20,
    online: true, walkIn: false, enabled: true, mattress: true });
  assert.equal(items['pool-floater'].online, false);
  assert.equal(items.charcoal.walkIn && items.charcoal.online, true);
  assert.equal(await get(db, 'pos_catalog'), null);
});

test('0014 prices each room and keeps the room list in order', async () => {
  const db = createTestDb();
  const rooms = JSON.parse((await get(db, 'rooms')).config_json);
  assert.deepEqual(rooms.map((r) => [r.id, r.addonPrice]),
    [['room-cozy-den', 1000], ['room-vista', 1500], ['room-hideout', 1200], ['room-river-loft', 1800]]);
  assert.ok(rooms.every((r) => typeof r.name === 'string' && Array.isArray(r.features)));
});

test('0014 rewrites the tier-upgrade copy and leaves edited text alone', async () => {
  // Stop at 0014: later migrations (0023) reword the banner again.
  const db = createTestDb({ upTo: '0014_rooms_addons.sql' });
  const all = JSON.stringify((await db.prepare("SELECT config_json FROM site_config WHERE config_key IN ('banner','rooms','faqs')").all()).results)
    + JSON.stringify((await db.prepare('SELECT display_json FROM packages').all()).results);
  assert.ok(!all.includes('{upgradeRate}'), 'no tier-upgrade token left in the site copy');
  assert.equal(JSON.parse((await get(db, 'banner')).config_json).subtext2, 'Add Extra Rooms from {roomFrom}/night');
  assert.ok(JSON.parse((await get(db, 'faqs')).config_json).some((f) => f.question === 'Which rooms are included, and can I add more?'));

  const edited = createTestDb({ upTo: '0013_promo_holds.sql' });
  const mine = '{"highlight":"x","subtext1":"y","subtext2":"Upgrades for less"}';
  await edited.prepare("UPDATE site_config SET config_json = ? WHERE config_key = 'banner'").bind(mine).run();
  await edited.exec(SQL);
  assert.equal((await get(edited, 'banner')).config_json, mine);
});
