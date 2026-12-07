-- The Family Room is The Vista (owner, 2026-12-07): tier 3 "Hideout + Family Room" (22-Hour Stay up to 8 guests)
-- comes with The Hideout and The Vista, like tier 5 "Barkada + Family Room". The Cozy Den becomes an extra room for it.
UPDATE site_config
   SET config_json = replace(config_json, '"roomIds":["room-hideout","room-cozy-den"]', '"roomIds":["room-hideout","room-vista"]')
 WHERE config_key = 'room_tiers';
