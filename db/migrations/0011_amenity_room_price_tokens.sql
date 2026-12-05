-- Price tokens for the kitchen amenity's LPG fee and the packages' room upgrade rate, so changing those prices in the portal updates this copy.
-- replace() leaves anything the owner already edited alone.
UPDATE site_config SET config_json = replace(config_json, 'Optional LPG Add-On (+₱400/night)', 'Optional LPG Add-On (+{gasFee}/night)') WHERE config_key = 'amenities';
UPDATE site_config SET config_json = replace(config_json, 'optional +₱400/night LPG cooking use', 'optional +{gasFee}/night LPG cooking use') WHERE config_key = 'amenities';
UPDATE packages SET display_json = replace(display_json, 'Upgradeable at +₱1,000/tier', 'Upgradeable at +{upgradeRate}/tier') WHERE display_json LIKE '%Upgradeable at +₱1,000/tier%';
