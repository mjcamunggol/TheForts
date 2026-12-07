// One price breakdown everywhere (spec 2026-12-06 Part B §5). Pure: reads a booking row (snake_case columns)
// and its extras_json. Bookings made before Part B keep their stored amounts under the old labels.
import { LPG_KEY, MATTRESS_KEYS } from './addons.js';

const parse = (s) => { try { const v = JSON.parse(s); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const peso = (n) => '₱' + Number(n).toLocaleString('en-US');
const list = (x) => (Array.isArray(x) ? x : []);

export function priceLines(row) {
  const x = parse(row.extras_json);
  const nights = row.nights || 1;
  const lines = row.price_overridden && !row.base_amount ? [] : [{ kind: 'package', label: nights > 1 ? `Package (${nights} nights)` : 'Package', amount: row.base_amount ?? 0 }];
  // Only Part B bookings (they store includedRooms) had the promo on the package alone.
  const scope = Array.isArray(x.includedRooms) ? ' (package only)' : '';
  if (row.discount_amount > 0) lines.push({ kind: 'discount', label: `Promo ${row.promo_code}${scope}`, amount: -row.discount_amount });
  const roomLines = list(x.roomLines);
  for (const r of roomLines) {
    lines.push({ kind: 'room', label: `Extra room: ${r.name} (${peso(r.price)}${r.nights > 1 ? ` × ${r.nights} nights` : ''})`, amount: r.amount });
  }
  if (!roomLines.length && row.upgrade_amount > 0) lines.push({ kind: 'room', label: 'Room upgrade', amount: row.upgrade_amount });
  if (x.excessAmount > 0) lines.push({ kind: 'guests', label: `Extra guests (${x.excessGuests})`, amount: x.excessAmount });
  for (const a of list(x.addonLines)) {
    lines.push({ kind: 'addon', label: `${a.label} × ${a.qty}${a.per === 'night' && a.nights > 1 ? ` (${a.nights} nights)` : ''}`, amount: a.amount });
  }
  if (x.mattressAmount > 0) lines.push({ kind: 'addon', label: 'Extra mattresses', amount: x.mattressAmount });
  if (x.gasAmount > 0) lines.push({ kind: 'addon', label: 'Kitchen LPG', amount: x.gasAmount });
  if (x.extendedAmount > 0) lines.push({ kind: 'extended', label: `Extended stay (${x.extendedHours} hr)`, amount: x.extendedAmount });
  const adjust = (row.final_price ?? 0) - ((row.original_price ?? 0) - (row.discount_amount ?? 0));
  if (row.price_overridden && adjust !== 0) lines.push({ kind: 'override', label: 'Price set by the resort', amount: adjust });
  return lines;
}

// What the caretaker prepares: rooms to open and add-ons to set out. No money.
export function prepOf(row) {
  const x = parse(row.extras_json);
  const included = list(x.includedRooms).map((r) => r.name);
  const addons = list(x.addonLines).map((a) => ({ label: a.label, qty: a.qty, prep: a.prep ?? '' }));
  if (x.singleMattresses > 0) addons.push({ label: 'Extra Single Mattress', qty: x.singleMattresses, prep: '' });
  if (x.doubleMattresses > 0) addons.push({ label: 'Extra Double Mattress', qty: x.doubleMattresses, prep: '' });
  if (x.includeGas) addons.push({ label: 'Kitchen LPG', qty: 1, prep: '' });
  return {
    rooms: included.length ? included : row.room_tier_name ? [row.room_tier_name] : [],
    extraRooms: list(x.roomLines).map((r) => r.name),
    addons,
  };
}

// Stored extras back into priceBooking inputs, for an edit that re-prices. Old mattress and LPG choices carry over as add-ons.
export function extrasInput(x) {
  const addons = x.addons && typeof x.addons === 'object' && !Array.isArray(x.addons) ? { ...x.addons } : {};
  if (x.singleMattresses > 0) addons[MATTRESS_KEYS.single] = x.singleMattresses;
  if (x.doubleMattresses > 0) addons[MATTRESS_KEYS.double] = x.doubleMattresses;
  if (x.includeGas) addons[LPG_KEY] = 1;
  return { rooms: list(x.rooms), addons, extendedHours: x.extendedHours, eventDuration: x.eventDuration, eventStart: x.eventStart, eventEnd: x.eventEnd };
}
