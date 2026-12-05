// Online bookings close MIN_LEAD_HOURS before the stay starts (owner request 2026-12-05). Staff-created bookings are exempt (walk-ins).
// Shared by the public API and the public calendar so both agree.
export const MIN_LEAD_HOURS = 24;
export const TOO_SOON_MESSAGE = `Online bookings close ${MIN_LEAD_HOURS} hours before check-in. For a sooner date, please message us on Facebook.`;

// dateKey 'YYYY-MM-DD' and hhmm 'HH:MM' are Manila wall-clock times (UTC+8, no DST).
export const startsTooSoon = (dateKey, hhmm, now = new Date()) =>
  Date.parse(`${dateKey}T${hhmm}:00+08:00`) - now.getTime() < MIN_LEAD_HOURS * 3600 * 1000;
