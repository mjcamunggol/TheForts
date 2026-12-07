// Server-side price quote; owns all stay rules. Part B (2026-12-06): fixed included rooms per package, extra rooms
// priced per room per night, add-ons from the one add-on list, and the promo discounting the package price only.
import { ApiError } from './http.js';
import { addDays, dayOfWeek, isDateKey } from './dates.js';
import { checkPromo, discountFor } from './promos.js';
import { spanHours } from './blocks.js';

export const EVENT_DURATIONS = { 8: ['09:00', '17:00'], 12: ['09:00', '21:00'], 22: ['09:00', '07:00'] };
export const MAX_EVENT_HOURS = 22;
const EVENT_TIME = /^([01]\d|2[0-3]):[03]0$/;
export const MAX_OVERNIGHT_NIGHTS = 2;
export const MAX_EXTRA_HEADS = 60;
const MAX_ADVANCE_DAYS = 548;
const DEFAULT_EXTENDED_RATE = 500;

const reject = (code, message, details) => new ApiError(422, code, message, details);

// v2: first overnight resort package by max_pax that fits the group, else the largest.
export function matchOvernightPackage(packages, guestCount) {
  const list = packages
    .filter((p) => p.category === 'resort' && p.time_slot === 'overnight')
    .sort((a, b) => a.max_pax - b.max_pax);
  return list.find((p) => guestCount <= p.max_pax) || list[list.length - 1] || null;
}

const intIn = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

export function priceBooking(input) {
  const {
    pkg, packages, tiers, rooms = [], addons = [], holidays, today, checkInDate, nights, guestCount,
    extras = {}, promo = null, promoEnabled, fixedPromo = null,
  } = input;

  if (!pkg || !pkg.is_active || !packages.some((p) => p.id === pkg.id)) {
    throw reject('INVALID_PACKAGE', 'This package is not available.');
  }
  const isEvent = pkg.time_slot === 'event';
  const isOvernight = pkg.time_slot === 'overnight';

  if (!Number.isInteger(guestCount) || guestCount < pkg.min_pax || guestCount > pkg.max_pax + MAX_EXTRA_HEADS) {
    throw reject('GUEST_COUNT_OUT_OF_RANGE', `Guest count must be between ${pkg.min_pax} and ${pkg.max_pax + MAX_EXTRA_HEADS}.`);
  }
  if (isOvernight && matchOvernightPackage(packages, guestCount)?.id !== pkg.id) {
    throw reject('PACKAGE_MISMATCH', 'This package does not match the guest count.');
  }

  const nightsOk = isOvernight ? intIn(nights, 1, MAX_OVERNIGHT_NIGHTS) : nights === 1;
  if (!nightsOk) throw reject('INVALID_DATES', isOvernight ? `Overnight stays are 1 to ${MAX_OVERNIGHT_NIGHTS} nights.` : 'This package is a single day.');
  if (!isDateKey(checkInDate)) throw reject('INVALID_DATES', 'Check-in date is not a valid date.');
  if (checkInDate < today || checkInDate > addDays(today, MAX_ADVANCE_DAYS)) {
    throw reject('INVALID_DATES', 'Check-in date is outside the bookable window.');
  }

  // Rooms: the package's default tier is included; any other room is an extra, per night.
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const tier = isEvent ? null : tiers.find((t) => t.tierLevel === pkg.default_room_tier) ?? null;
  const includedRooms = (tier?.roomIds ?? []).map((id) => ({ id, name: roomById.get(id)?.name ?? id }));
  const wanted = extras.rooms ?? [];
  if (!Array.isArray(wanted) || (isEvent && wanted.length) || new Set(wanted).size !== wanted.length ||
      wanted.some((id) => !Number.isInteger(roomById.get(id)?.addonPrice) || includedRooms.some((r) => r.id === id))) {
    throw reject('ROOM_NOT_ALLOWED', 'That room cannot be added to this booking.');
  }
  const roomLines = wanted.map((id) => {
    const price = roomById.get(id).addonPrice;
    return { id, name: roomById.get(id).name, price, nights, amount: price * nights };
  });

  // Add-ons: enabled, offered online, within their max; mattresses only where the package allows them.
  const asked = extras.addons ?? {};
  if (asked === null || typeof asked !== 'object' || Array.isArray(asked)) throw reject('EXTRAS_NOT_ALLOWED', 'Add-ons are not valid.');
  const addonQty = {};
  const addonLines = [];
  for (const item of addons) {
    const qty = Object.hasOwn(asked, item.itemKey) ? asked[item.itemKey] : 0;
    if (qty === 0) continue;
    if (!item.enabled || !item.online || isEvent || (item.mattress && !pkg.allow_extra_mattress) || !intIn(qty, 1, item.maxQty)) {
      throw reject('EXTRAS_NOT_ALLOWED', `${item.label} is not available for this booking.`);
    }
    const n = item.per === 'night' ? nights : 1;
    addonQty[item.itemKey] = qty;
    addonLines.push({ key: item.itemKey, label: item.label, prep: item.description ?? '', qty, unitPrice: item.unitPrice, per: item.per, nights: n, amount: item.unitPrice * qty * n });
  }
  const unknown = Object.keys(asked).find((k) => asked[k] !== 0 && !Object.hasOwn(addonQty, k));
  if (unknown !== undefined) throw reject('EXTRAS_NOT_ALLOWED', 'That add-on is not available.');

  // Extended hours and event length
  const extendedHours = extras.extendedHours ?? 0;
  // Event times: a preset length, or a custom start and end (an end at or before the start is the next day).
  let eventTimes, eventExtras;
  if (isEvent && (extras.eventStart !== undefined || extras.eventEnd !== undefined)) {
    const { eventStart, eventEnd } = extras;
    if (!EVENT_TIME.test(eventStart ?? '') || !EVENT_TIME.test(eventEnd ?? '')) throw reject('EXTRAS_NOT_ALLOWED', 'Pick an event start and end time.');
    const hours = spanHours(eventStart, eventEnd);
    if (hours < 1 || hours > MAX_EVENT_HOURS) throw reject('EXTRAS_NOT_ALLOWED', `An event can be 1 to ${MAX_EVENT_HOURS} hours long.`);
    eventTimes = [eventStart, eventEnd];
    eventExtras = { eventStart, eventEnd };
  } else if (isEvent) {
    const eventDuration = extras.eventDuration ?? 8;
    if (!Number.isInteger(eventDuration) || !Object.hasOwn(EVENT_DURATIONS, eventDuration)) {
      throw reject('EXTRAS_NOT_ALLOWED', 'Event duration must be 8, 12 or 22 hours, or custom hours.');
    }
    eventTimes = EVENT_DURATIONS[eventDuration];
    eventExtras = { eventDuration };
  }
  if (!intIn(extendedHours, 0, pkg.max_extended_hours || 0)) {
    throw reject('EXTRAS_NOT_ALLOWED', 'Extended hours exceed the maximum for this package.');
  }
  const normExtras = { rooms: wanted, addons: addonQty, extendedHours };

  // Nightly rates (night i uses checkIn + i; the checkout day is never charged)
  const nightly = Array.from({ length: nights }, (_, i) => {
    const date = addDays(checkInDate, i);
    const dow = dayOfWeek(date);
    const holidayName = holidays[date] || null;
    const peak = dow === 0 || dow === 5 || dow === 6 || !!holidayName;
    return { date, rate: isEvent ? 0 : peak ? pkg.weekend_rate : pkg.weekday_rate, peak, holidayName };
  });

  let checkInTime = pkg.check_in_time;
  let checkOutTime = pkg.check_out_time;
  let checkOutDate;
  if (isEvent) {
    [checkInTime, checkOutTime] = eventTimes;
    checkOutDate = checkOutTime <= checkInTime ? addDays(checkInDate, 1) : checkInDate;
  } else if (isOvernight) {
    checkOutDate = addDays(checkInDate, nights);
  } else {
    checkOutDate = pkg.time_slot === 'night' ? addDays(checkInDate, 1) : checkInDate;
  }

  const sum = (list) => list.reduce((t, x) => t + x.amount, 0);
  const excessGuests = isEvent ? 0 : Math.max(0, guestCount - pkg.max_pax);
  const amounts = {
    baseAmount: nightly.reduce((t, n) => t + n.rate, 0),
    upgradeAmount: sum(roomLines),
    excessGuests,
    excessAmount: excessGuests * (pkg.excess_fee_per_head || 0) * nights,
    addonsAmount: sum(addonLines),
    extendedAmount: extendedHours * (pkg.extended_hour_rate || DEFAULT_EXTENDED_RATE),
  };
  const extrasAmount = amounts.excessAmount + amounts.addonsAmount + amounts.extendedAmount;
  const originalPrice = amounts.baseAmount + amounts.upgradeAmount + extrasAmount;
  const packagePrice = amounts.baseAmount; // the only part a promo discounts

  let discountAmount = 0;
  let promoOut = null;
  if (fixedPromo) { // edit re-price: the booking's stored terms apply as-is, whatever the code's state now
    discountAmount = discountFor(fixedPromo.type, fixedPromo.value, packagePrice);
    promoOut = { code: fixedPromo.code, type: fixedPromo.type, value: fixedPromo.value };
  } else if (promo) {
    const check = checkPromo(promo, { stayDate: checkInDate, category: pkg.category, subtotal: packagePrice, enabled: promoEnabled, isEvent });
    if (!check.ok) throw reject('PROMO_INVALID', check.message);
    discountAmount = discountFor(promo.discount_type, promo.discount_value, packagePrice);
    promoOut = { code: promo.code, type: promo.discount_type, value: promo.discount_value };
  }
  const finalPrice = Math.max(0, originalPrice - discountAmount);
  const requiredDeposit = Math.round(finalPrice * 0.5);

  return {
    packageId: pkg.id,
    category: pkg.category,
    timeSlot: pkg.time_slot,
    checkInDate,
    checkOutDate,
    checkInTime,
    checkOutTime,
    nights,
    roomTierLevel: tier ? tier.tierLevel : null,
    roomTierName: includedRooms.length ? includedRooms.map((r) => r.name).join(' + ') : null,
    includedRooms,
    roomLines,
    addonLines,
    nightly,
    ...amounts,
    extrasAmount,
    originalPrice,
    discountAmount,
    finalPrice,
    requiredDeposit,
    balance: finalPrice - requiredDeposit,
    promo: promoOut,
    extras: isEvent ? { ...normExtras, ...eventExtras } : normExtras,
  };
}
