-- Owner 2026-12-07: events are inquiries and overnight terms are agreed with each customer, so the
-- "(No overnight sleeping)" note comes off the event packages. replace() leaves owner-edited text alone.
UPDATE packages SET display_json = replace(display_json, ' (No overnight sleeping)', '')
 WHERE display_json LIKE '%(No overnight sleeping)%';
