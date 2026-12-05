-- Retired v1 packages (Plan 7a). Old Google Sheet bookings reference these ids, so the import keeps a valid
-- package_id. Inactive and flagged retired: hidden from the public site and from the admin package editor.
-- category is 'resort' because packages/bookings CHECK allows only 'resort' and 'events' (v1 used 'staycation').
INSERT INTO packages (id, category, time_slot, name, check_in_time, check_out_time, min_pax, max_pax, weekday_rate, weekend_rate, is_active, sort_order, display_json) VALUES
  ('staycation-cozy-den', 'resort', 'overnight', 'THE COZY DEN — Cozy Room', '14:00', '12:00', 2, 4, 2000, 2500, 0, 901, '{"retired":true}'),
  ('staycation-vista', 'resort', 'overnight', 'THE VISTA — Overlooking Room', '14:00', '12:00', 2, 4, 2800, 3300, 0, 902, '{"retired":true}'),
  ('staycation-hideout', 'resort', 'overnight', 'THE HIDEOUT — Small Barkada Room', '14:00', '12:00', 4, 6, 3000, 3500, 0, 903, '{"retired":true}'),
  ('staycation-river-loft', 'resort', 'overnight', 'THE RIVER LOFT — Barkada Room', '14:00', '12:00', 10, 15, 5000, 6000, 0, 904, '{"retired":true}'),
  ('night-tour-short', 'resort', 'night', 'Short Stay — Night Tour Promo', '19:00', '00:00', 1, 30, 4000, 4500, 0, 905, '{"retired":true}');
