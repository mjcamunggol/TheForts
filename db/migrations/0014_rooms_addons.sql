-- Part B (owner 2026-12-06): one add-on list for booking and the gate, per-room extra prices, extra-room copy.
-- Prices are carried over from pos_catalog, mattress_fees and the 22-hour family package's gas fee.
-- Text rewrites use replace(), so copy the owner already edited stays as it is.

INSERT OR IGNORE INTO site_config (config_key, config_json, is_public)
SELECT 'addons', json_array(
  json_object('itemKey', 'lpg-cooking', 'label', 'Kitchen LPG', 'description', 'Hook a filled LPG tank to the kitchen stove.',
    'unitPrice', COALESCE((SELECT gas_fee FROM packages WHERE id = 'overnight-family'), 400), 'per', 'night', 'maxQty', 1,
    'online', json('true'), 'walkIn', json('true'), 'enabled', json('true'), 'mattress', json('false')),
  json_object('itemKey', 'mattress-single', 'label', 'Extra Single Mattress', 'description', 'Set out an extra single floor mattress with linens.',
    'unitPrice', COALESCE((SELECT json_extract(config_json, '$.single') FROM site_config WHERE config_key = 'mattress_fees'), 150), 'per', 'night', 'maxQty', 20,
    'online', json('true'), 'walkIn', json('false'), 'enabled', json('true'), 'mattress', json('true')),
  json_object('itemKey', 'mattress-double', 'label', 'Extra Double Mattress', 'description', 'Set out an extra double floor mattress with linens.',
    'unitPrice', COALESCE((SELECT json_extract(config_json, '$.double') FROM site_config WHERE config_key = 'mattress_fees'), 200), 'per', 'night', 'maxQty', 20,
    'online', json('true'), 'walkIn', json('false'), 'enabled', json('true'), 'mattress', json('true')),
  json_object('itemKey', 'ice-pack', 'label', 'Ice Pack (5kg)', 'description', 'Have the ice packs ready in the cooler.',
    'unitPrice', COALESCE((SELECT json_extract(value, '$.unitPrice') FROM site_config, json_each(config_json) WHERE config_key = 'pos_catalog' AND json_extract(value, '$.itemKey') = 'ice-pack'), 35),
    'per', 'stay', 'maxQty', 20, 'online', json('true'), 'walkIn', json('true'), 'enabled', json('true'), 'mattress', json('false')),
  json_object('itemKey', 'charcoal', 'label', 'Charcoal (Uling)', 'description', 'Leave the charcoal packs by the grill.',
    'unitPrice', COALESCE((SELECT json_extract(value, '$.unitPrice') FROM site_config, json_each(config_json) WHERE config_key = 'pos_catalog' AND json_extract(value, '$.itemKey') = 'charcoal'), 20),
    'per', 'stay', 'maxQty', 20, 'online', json('true'), 'walkIn', json('true'), 'enabled', json('true'), 'mattress', json('false')),
  json_object('itemKey', 'ice-box', 'label', 'Ice Box (6 Packs)', 'description', 'Have a filled ice box ready.',
    'unitPrice', COALESCE((SELECT json_extract(value, '$.unitPrice') FROM site_config, json_each(config_json) WHERE config_key = 'pos_catalog' AND json_extract(value, '$.itemKey') = 'ice-box'), 210),
    'per', 'stay', 'maxQty', 10, 'online', json('true'), 'walkIn', json('true'), 'enabled', json('true'), 'mattress', json('false')),
  json_object('itemKey', 'pool-floater', 'label', 'Pool Floater Rental', 'description', '',
    'unitPrice', COALESCE((SELECT json_extract(value, '$.unitPrice') FROM site_config, json_each(config_json) WHERE config_key = 'pos_catalog' AND json_extract(value, '$.itemKey') = 'pool-floater'), 75),
    'per', 'stay', 'maxQty', 10, 'online', json('false'), 'walkIn', json('true'), 'enabled', json('true'), 'mattress', json('false')),
  json_object('itemKey', 'extra-guest-day', 'label', 'Walk-In Extra Guest (Day)', 'description', '',
    'unitPrice', COALESCE((SELECT json_extract(value, '$.unitPrice') FROM site_config, json_each(config_json) WHERE config_key = 'pos_catalog' AND json_extract(value, '$.itemKey') = 'extra-guest-day'), 150),
    'per', 'stay', 'maxQty', 50, 'online', json('false'), 'walkIn', json('true'), 'enabled', json('true'), 'mattress', json('false')),
  json_object('itemKey', 'extra-guest-night', 'label', 'Walk-In Extra Guest (Night/22Hr)', 'description', '',
    'unitPrice', COALESCE((SELECT json_extract(value, '$.unitPrice') FROM site_config, json_each(config_json) WHERE config_key = 'pos_catalog' AND json_extract(value, '$.itemKey') = 'extra-guest-night'), 200),
    'per', 'stay', 'maxQty', 50, 'online', json('false'), 'walkIn', json('true'), 'enabled', json('true'), 'mattress', json('false')),
  json_object('itemKey', 'extended-hour', 'label', 'Extended Stay (1 Hr)', 'description', '',
    'unitPrice', COALESCE((SELECT json_extract(value, '$.unitPrice') FROM site_config, json_each(config_json) WHERE config_key = 'pos_catalog' AND json_extract(value, '$.itemKey') = 'extended-hour'), 500),
    'per', 'stay', 'maxQty', 12, 'online', json('false'), 'walkIn', json('true'), 'enabled', json('true'), 'mattress', json('false'))
), 1;

DELETE FROM site_config WHERE config_key = 'pos_catalog';

-- Owner's extra-room prices, per night.
UPDATE site_config SET config_json = (
  SELECT json_group_array(json_set(value, '$.addonPrice', CASE json_extract(value, '$.id')
    WHEN 'room-cozy-den' THEN 1000 WHEN 'room-vista' THEN 1500 WHEN 'room-hideout' THEN 1200 WHEN 'room-river-loft' THEN 1800 ELSE 1000 END))
  FROM (SELECT value FROM json_each(site_config.config_json) ORDER BY key)
) WHERE config_key = 'rooms';

UPDATE site_config SET config_json = replace(config_json, 'Flexible Room Tier Upgrades (+{upgradeRate}/night per tier)', 'Add Extra Rooms from {roomFrom}/night') WHERE config_key = 'banner';
UPDATE packages SET display_json = replace(display_json, '(Upgradeable at +{upgradeRate}/tier)', '(Add more rooms from {roomFrom}/night)') WHERE display_json LIKE '%(Upgradeable at +{upgradeRate}/tier)%';
UPDATE site_config SET config_json = replace(config_json, 'Included on Night Tour or available as +{upgradeRate}/night tier upgrade', 'Included on Night Tour or add it to any stay') WHERE config_key = 'rooms';
UPDATE site_config SET config_json = replace(config_json, 'Upgradeable to higher barkada tiers at +{upgradeRate}/night per tier', 'Can be added to any stay as an extra room') WHERE config_key = 'rooms';
UPDATE site_config SET config_json = replace(config_json, 'How do Room Selection and Room Tier Upgrades (+{upgradeRate}/night) work?', 'Which rooms are included, and can I add more?') WHERE config_key = 'faqs';
UPDATE site_config SET config_json = replace(config_json, 'Every Exclusive Resort package comes with an included room tier matched to your group size. You can upgrade to a higher room tier for +{upgradeRate} per tier up per night! To ensure guest comfort, room downgrades below your registered headcount are disabled (e.g., a 10-guest booking can select rooms accommodating 10 guests and up, starting at The River Loft).', 'Every Exclusive Resort package comes with fixed rooms matched to your group size. You can add any other room as an extra, priced per room per night (from {roomFrom}/night). Each room''s price is shown when you pick it.') WHERE config_key = 'faqs';
