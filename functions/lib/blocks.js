import { addDays } from './dates.js';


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
