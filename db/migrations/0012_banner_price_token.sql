-- The banner's upgrade line follows the Room Upgrade Fee set in the portal (its editor only has the main line).
-- replace() leaves anything the owner already edited alone.
UPDATE site_config SET config_json = replace(config_json, 'Flexible Room Tier Upgrades (+₱1,000/night per tier)', 'Flexible Room Tier Upgrades (+{upgradeRate}/night per tier)') WHERE config_key = 'banner';
