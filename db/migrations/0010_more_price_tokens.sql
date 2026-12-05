-- Price tokens for the room upgrade rate and the 22-hour package's LPG fee in seeded room and FAQ copy.
-- replace() leaves anything the owner already edited alone.
UPDATE site_config SET config_json = replace(config_json, 'Included on Night Tour or available as +₱1,000/night tier upgrade', 'Included on Night Tour or available as +{upgradeRate}/night tier upgrade') WHERE config_key = 'rooms';
UPDATE site_config SET config_json = replace(config_json, 'Upgradeable to higher barkada tiers at +₱1,000/night per tier', 'Upgradeable to higher barkada tiers at +{upgradeRate}/night per tier') WHERE config_key = 'rooms';
UPDATE site_config SET config_json = replace(config_json, 'Room Tier Upgrades (+₱1,000/night) work?', 'Room Tier Upgrades (+{upgradeRate}/night) work?') WHERE config_key = 'faqs';
UPDATE site_config SET config_json = replace(config_json, 'higher room tier for +₱1,000 per tier up per night!', 'higher room tier for +{upgradeRate} per tier up per night!') WHERE config_key = 'faqs';
UPDATE site_config SET config_json = replace(config_json, 'Kitchen LPG cooking (+₱400/night)', 'Kitchen LPG cooking (+{gasFee}/night)') WHERE config_key = 'faqs';
