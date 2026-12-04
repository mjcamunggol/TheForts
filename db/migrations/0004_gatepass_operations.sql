-- Plan 4: the booking reference is the gatepass (P4-D1); inventory and POS catalog seeds.
ALTER TABLE bookings RENAME COLUMN gatepass_hash TO gatepass_code;
UPDATE bookings SET gatepass_code = reference WHERE gatepass_code IS NOT NULL;
ALTER TABLE bookings DROP COLUMN gatepass_enc;
CREATE INDEX idx_addons_booking ON booking_addons(booking_id);
DELETE FROM role_permissions WHERE permission_key = 'gatepass.regenerate';

INSERT OR IGNORE INTO inventory_items (item_key, item_name, unit_label, stock_count, low_stock_threshold, unit_price) VALUES
  ('lpg-tank', 'Filled LPG Cooking Tanks', 'tanks', 4, 2, 400),
  ('ice-box', 'Ice Box (6 Packs)', 'boxes', 10, 3, 210),
  ('ice-pack', 'Ice Pack (5kg)', 'packs', 25, 8, 35),
  ('charcoal', 'Charcoal (Uling)', 'packs', 30, 10, 20),
  ('pool-floater', 'Pool Floaters', 'floaters', 8, 2, 75);

INSERT OR IGNORE INTO site_config (config_key, config_json, is_public) VALUES ('pos_catalog',
  '[{"itemKey":"ice-box","label":"Ice Box (6 Packs)","unitPrice":210,"inventoryKey":"ice-box"},{"itemKey":"ice-pack","label":"Ice Pack (5kg)","unitPrice":35,"inventoryKey":"ice-pack"},{"itemKey":"charcoal","label":"Charcoal (Uling)","unitPrice":20,"inventoryKey":"charcoal"},{"itemKey":"pool-floater","label":"Pool Floater Rental","unitPrice":75,"inventoryKey":"pool-floater"},{"itemKey":"lpg-cooking","label":"Kitchen LPG Use","unitPrice":400,"inventoryKey":"lpg-tank"},{"itemKey":"extra-guest-day","label":"Walk-In Extra Guest (Day)","unitPrice":150,"inventoryKey":null},{"itemKey":"extra-guest-night","label":"Walk-In Extra Guest (Night/22Hr)","unitPrice":200,"inventoryKey":null},{"itemKey":"extended-hour","label":"Extended Stay (1 Hr)","unitPrice":500,"inventoryKey":null}]',
  0);
