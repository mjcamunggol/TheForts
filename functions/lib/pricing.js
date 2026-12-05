// Server-side price quote, ported from v2 (src/App.jsx minRequiredRoomTier / priceBreakdown) and owning all stay rules.
import { ApiError } from './http.js';
import { addDays, dayOfWeek, isDateKey } from './dates.js';
import { checkPromo, discountFor } from './promos.js';

export const EVENT_DURATIONS = { 6: ['09:00', '15:00'], 8: ['09:00', '17:00'], 12: ['08:00', '20:00'] };
export const MAX_OVERNIGHT_NIGHTS = 2;
export const MAX_EXTRA_HEADS = 60;
export const MAX_MATTRESSES = 60;
const MAX_ADVANCE_DAYS = 548;

const SINGLE_MATTRESS_FEE = 150;
const DOUBLE_MATTRESS_FEE = 200;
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
    pkg, packages, tiers, upgradeRate, holidays, today, checkInDate, nights, guestCount,
    roomTierLevel, extras = {}, promo = null, promoEnabled, fixedPromo = null, mattressFees,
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

  // Room tier (v2 minRequiredRoomTier: strict no-downgrade)
  let minTier = null;
  let tier = null;
  if (!isEvent) {
    const byPax = tiers.find((t) => t.maxPax >= guestCount);
    const paxTier = byPax ? byPax.tierLevel : tiers[tiers.length - 1]?.tierLevel || 6;
    minTier = Math.max(pkg.default_room_tier || 1, paxTier);
    const level = roomTierLevel ?? minTier;
    tier = tiers.find((t) => t.tierLevel === level);
    if (!tier || level < minTier || (level > minTier && !pkg.allow_room_upgrade)) {
      throw reject('ROOM_TIER_NOT_ALLOWED', 'That room tier is not available for this booking.');
    }
  }

  // Extras
  const feeOf = (k, d) => (Number.isInteger(mattressFees?.[k]) ? mattressFees[k] : d);
  const single = extras.singleMattresses ?? 0;
  const double = extras.doubleMattresses ?? 0;
  const includeGas = !isEvent && !!extras.includeGas;
  const extendedHours = extras.extendedHours ?? 0;
  const normExtras = { singleMattresses: 0, doubleMattresses: 0, includeGas: false, extendedHours: 0 };
  let eventDuration;
  if (isEvent) {
    eventDuration = extras.eventDuration ?? 8;
    if (!Number.isInteger(eventDuration) || !Object.hasOwn(EVENT_DURATIONS, eventDuration)) {
      throw reject('EXTRAS_NOT_ALLOWED', 'Event duration must be 6, 8 or 12 hours.');
    }
  }
  if (!intIn(single, 0, MAX_MATTRESSES) || !intIn(double, 0, MAX_MATTRESSES) ||
      ((single > 0 || double > 0) && !pkg.allow_extra_mattress)) {
    throw reject('EXTRAS_NOT_ALLOWED', 'Extra mattresses are not available for this booking.');
  }
  if (!intIn(extendedHours, 0, pkg.max_extended_hours || 0)) {
    throw reject('EXTRAS_NOT_ALLOWED', 'Extended hours exceed the maximum for this package.');
  }
  Object.assign(normExtras, { singleMattresses: single, doubleMattresses: double, includeGas, extendedHours });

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
    [checkInTime, checkOutTime] = EVENT_DURATIONS[eventDuration];
    checkOutDate = checkInDate;
  } else if (isOvernight) {
    checkOutDate = addDays(checkInDate, nights);
  } else {
    checkOutDate = pkg.time_slot === 'night' ? addDays(checkInDate, 1) : checkInDate;
  }

  const zero = { baseAmount: 0, upgradeTiers: 0, upgradeAmount: 0, excessGuests: 0, excessAmount: 0, mattressAmount: 0, gasAmount: 0, extendedAmount: 0 };
  let amounts = zero;
  if (!isEvent) {
    const upgradeTiers = Math.max(0, tier.tierLevel - minTier);
    const excessGuests = Math.max(0, guestCount - pkg.max_pax);
    amounts = {
      baseAmount: nightly.reduce((s, n) => s + n.rate, 0),
      upgradeTiers,
      upgradeAmount: upgradeTiers * upgradeRate * nights,
      excessGuests,
      excessAmount: excessGuests * pkg.excess_fee_per_head * nights,
      mattressAmount: (single * feeOf('single', SINGLE_MATTRESS_FEE) + double * feeOf('double', DOUBLE_MATTRESS_FEE)) * nights,
      gasAmount: includeGas ? pkg.gas_fee * nights : 0,
      extendedAmount: extendedHours * (pkg.extended_hour_rate || DEFAULT_EXTENDED_RATE),
    };
  }
  const extrasAmount = amounts.excessAmount + amounts.mattressAmount + amounts.gasAmount + amounts.extendedAmount;
  const originalPrice = amounts.baseAmount + amounts.upgradeAmount + extrasAmount;

  let discountAmount = 0;
  let promoOut = null;
  if (fixedPromo) { // edit re-price: the booking's stored terms apply as-is, whatever the code's state now
    discountAmount = discountFor(fixedPromo.type, fixedPromo.value, originalPrice);
    promoOut = { code: fixedPromo.code, type: fixedPromo.type, value: fixedPromo.value };
  } else if (promo) {
    const check = checkPromo(promo, { stayDate: checkInDate, category: pkg.category, subtotal: originalPrice, enabled: promoEnabled, isEvent });
    if (!check.ok) throw reject('PROMO_INVALID', check.message);
    discountAmount = discountFor(promo.discount_type, promo.discount_value, originalPrice);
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
    roomTierLevel: isEvent ? null : tier.tierLevel,
    roomTierName: isEvent ? null : tier.name,
    minRoomTierLevel: minTier,
    nightly,
    ...amounts,
    extrasAmount,
    originalPrice,
    discountAmount,
    finalPrice,
    requiredDeposit,
    balance: finalPrice - requiredDeposit,
    promo: promoOut,
    extras: isEvent ? { ...normExtras, eventDuration } : normExtras,
  };
}
