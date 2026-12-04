import { clock } from './clock.js';

const MANILA_OFFSET_MS = 8 * 3600 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const keyOf = (d) => d.toISOString().slice(0, 10);
const parseKey = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

export function manilaToday(date = clock.now()) {
  return keyOf(new Date(date.getTime() + MANILA_OFFSET_MS));
}

export function manilaHour(date = clock.now()) {
  return new Date(date.getTime() + MANILA_OFFSET_MS).getUTCHours();
}

export function isDateKey(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return keyOf(parseKey(s)) === s;
}

export function addDays(key, n) {
  const d = parseKey(key);
  d.setUTCDate(d.getUTCDate() + n);
  return keyOf(d);
}

export function dayOfWeek(key) {
  return parseKey(key).getUTCDay();
}

export function formatDateLabel(key) {
  const [y, m, d] = key.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

export function formatTimeLabel(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const mm = String(m).padStart(2, '0');
  if (h === 12 && m === 0) return '12:00 NN';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mm} ${h < 12 ? 'AM' : 'PM'}`;
}

export function formatManilaDateTime(iso) {
  const shifted = new Date(new Date(iso).getTime() + MANILA_OFFSET_MS).toISOString();
  const hhmm = shifted.slice(11, 16);
  const [h, m] = hhmm.split(':').map(Number);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${formatDateLabel(shifted.slice(0, 10))} ${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
