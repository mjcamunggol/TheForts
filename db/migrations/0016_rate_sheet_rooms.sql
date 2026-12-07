-- Owner's rate sheet (2026-12-07): Day Tour includes The Vista; the 22-Hour Stay for 4–8 guests includes
-- The Hideout + The Cozy Den (undoes 0015). Night Tour (The Vista), 9–15, 16–20 and 21–30 are unchanged.
UPDATE packages SET default_room_tier = 2 WHERE id = 'day-tour';
UPDATE site_config
   SET config_json = replace(config_json, '"roomIds":["room-hideout","room-vista"]', '"roomIds":["room-hideout","room-cozy-den"]')
 WHERE config_key = 'room_tiers';
-- Room cards: which package includes each room, and where "Book This Room" takes the guest.
UPDATE site_config
   SET config_json = replace(replace(replace(config_json,
       'Included on Day Tour or combined in multi-room overnight tiers', 'Included on 22-Hour Stays for 4–8 guests (with The Hideout)'),
       'Included on Night Tour or add it to any stay', 'Included on Day Tour & Night Tour or add it to any stay'),
       '"defaultResortPackageId":"day-tour"', '"defaultResortPackageId":"overnight-family"')
 WHERE config_key = 'rooms';
