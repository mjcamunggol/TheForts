-- Owner 2026-12-07: add-on categories (Kitchen, Beds; uncategorized items show under Other), pool floaters removed
-- everywhere, and excess-guest fees ₱100/head Day Tour, ₱150/head Night Tour & 22-hour stays (the gate's walk-in
-- extra-guest items follow).
UPDATE packages SET excess_fee_per_head = 100 WHERE id = 'day-tour';
UPDATE packages SET excess_fee_per_head = 150
 WHERE id IN ('night-tour', 'overnight-family', 'overnight-barkada', 'overnight-midgroup', 'overnight-wholeresort');

UPDATE site_config
   SET config_json = (
     SELECT json_group_array(json_set(value,
       '$.category', CASE json_extract(value, '$.itemKey')
         WHEN 'lpg-cooking' THEN 'Kitchen' WHEN 'ice-pack' THEN 'Kitchen' WHEN 'ice-box' THEN 'Kitchen' WHEN 'charcoal' THEN 'Kitchen'
         WHEN 'mattress-single' THEN 'Beds' WHEN 'mattress-double' THEN 'Beds' ELSE '' END,
       '$.unitPrice', CASE json_extract(value, '$.itemKey')
         WHEN 'extra-guest-day' THEN 100 WHEN 'extra-guest-night' THEN 150 ELSE json_extract(value, '$.unitPrice') END))
       FROM json_each(config_json)
      WHERE json_extract(value, '$.itemKey') <> 'pool-floater')
 WHERE config_key = 'addons';

INSERT INTO site_config (config_key, config_json) VALUES ('addon_categories', '["Kitchen","Beds"]')
  ON CONFLICT(config_key) DO NOTHING;

UPDATE site_config
   SET config_json = replace(config_json, ', Pool Floater (+₱75 + ₱100 refundable deposit)', '')
 WHERE config_key = 'faqs';
