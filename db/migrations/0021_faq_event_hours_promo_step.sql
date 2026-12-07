-- FAQs: events run 8 / 12 / 22 hours or custom (0017); promo codes are entered in Step 2 of the booking page.
UPDATE site_config SET config_json = replace(config_json, '(6, 8, or 12 hours)', '(8, 12, or 22 hours, or custom hours)')
 WHERE config_key = 'faqs';
UPDATE site_config SET config_json = replace(config_json, 'inside Step 3 of the booking calculator', 'in Step 2 (Room & Extras) of the booking page')
 WHERE config_key = 'faqs';
