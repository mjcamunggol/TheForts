import { addDays } from './dates.js';


// Slot keys ('YYYY-MM-DD:BLOCK') a booking occupies. Overnight: per night i, Di:PM, Di:NT, Di+1:AM.
// An event takes its whole day; one that ends the next day (checkOutDate after checkInDate) also takes the parts of
// that day it reaches, with the cut-offs the packages use: morning after 5 AM, afternoon after 12 NN, night after 8 PM.
export function slotKeysFor(timeSlot, checkInDate, nights, checkOutDate = null, checkOutTime = null) {
  const d = checkInDate;
  if (timeSlot === 'event' && checkOutDate > d) {
    const next = [['05:00', 'AM'], ['12:00', 'PM'], ['20:00', 'NT']].filter(([cut]) => checkOutTime > cut).map(([, s]) => `${checkOutDate}:${s}`);
    return [`${d}:AM`, `${d}:PM`, `${d}:NT`, ...next];
  }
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

// Hours from start to end ('HH:MM'); an end at or before the start is the next day.
export function spanHours(start, end) {
  const min = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return ((min(end) - min(start) + 1440) % 1440) / 60;
}
