-- Event hours (owner, 2026-12-07): 6 hours removed; 8, 12 or 22 hours from 9 AM, or custom start/end up to 22 hours.
UPDATE packages
   SET display_json = replace(replace(display_json,
       '"timeLabel":"6, 8, or 12 Hours"', '"timeLabel":"8, 12 or 22 Hours, or Custom"'),
       '"duration":"6 Hrs (9AM–3PM) • 8 Hrs (9AM–5PM) • 12 Hrs (8AM–8PM)"', '"duration":"8 Hrs (9AM–5PM) • 12 Hrs (9AM–9PM) • 22 Hrs (9AM–7AM) • Custom"')
 WHERE category = 'events';
