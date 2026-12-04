// Promo weekday limit: stored as a sorted CSV of ISO weekdays ('1,2,3'), 1 = Monday ... 7 = Sunday.
import { ApiError } from './http.js';

export function parseValidDays(x) {
  if (x === null) return null;
  const ok = Array.isArray(x) && x.length >= 1 && x.length <= 7 && x.every((d) => Number.isInteger(d) && d >= 1 && d <= 7) && new Set(x).size === x.length;
  if (!ok) throw new ApiError(422, 'VALIDATION', 'validDays must be 1 to 7 different weekdays (1 = Monday … 7 = Sunday)', { field: 'validDays' });
  return [...x].sort((a, b) => a - b).join(',');
}

export const validDaysOut = (s) => (s ? s.split(',').map(Number) : null);

export function isoWeekday(dateKey) {
  return new Date(`${dateKey}T00:00:00Z`).getUTCDay() || 7;
}
