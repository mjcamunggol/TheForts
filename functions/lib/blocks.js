import { addDays } from './dates.js';

const ORDER = ['AM', 'PM', 'NT'];

// Slot keys ('YYYY-MM-DD:BLOCK') a booking occupies. Overnight: per night i, Di:PM, Di:NT, Di+1:AM.
export function slotKeysFor(timeSlot, checkInDate, nights) {
  const d = checkInDate;
  if (timeSlot === 'day') return [`${d}:AM`, `${d}:PM`];
  if (timeSlot === 'night') return [`${d}:NT`];
  if (timeSlot === 'event') return [`${d}:AM`, `${d}:PM`, `${d}:NT`];
  const keys = [];
  for (let i = 0; i < nights; i++) {
    const di = addDays(d, i);
    keys.push(`${di}:PM`, `${di}:NT`, `${addDays(d, i + 1)}:AM`);
  }
  return keys;
}

export function takenBlocksMap(rows) {
  const map = {};
  for (const { slot_date, block } of rows) (map[slot_date] ||= []).push(block);
  for (const date of Object.keys(map)) map[date].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  return map;
}
