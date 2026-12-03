// Deliberate verbatim transcription of v2's calculator from src/App.jsx (spec section 8: unit tests use v2's own
// calculator as the oracle). Do NOT refactor or "dedupe" against functions/lib/pricing.js.
//   minRequiredRoomTier      -> src/App.jsx lines 256-263
//   effectiveRoomTierLevel   -> src/App.jsx line 266
//   priceBreakdown           -> src/App.jsx lines 479-547 (calculation part of the useMemo that starts at line 455)
//   events -> total/deposit 0 -> src/App.jsx line 762 (isEventBooking ? 0 : priceBreakdown.*)
// Dropped on purpose: availability lines (getDateBookingStatus, hasCheckoutMorningClash, allAvailable).
// getDayRateInfo and addDaysToKey are v2's real functions from src/utils/dateUtils.js.
import { getDayRateInfo, addDaysToKey } from '../../src/utils/dateUtils.js';

export function v2Price({
  pkg, // v2 camelCase package (serializePackage shape)
  tiers, // activeRoomTiers
  upgradeRate, // activeUpgradeRate
  customHolidays,
  dates, // selectedDates; for an n-night overnight: [D, D+1, ..., D+n]
  guestCount,
  selectedTier, // selectedRoomTierLevel
  single = 0,
  double = 0,
  gas = false,
  extendedHours = 0,
  appliedPromo = null, // { code, discountType, discountValue, minSpend }
  promoSystemEnabled = true
}) {
  const selectedPackage = pkg;
  const activeRoomTiers = tiers;
  const activeUpgradeRate = upgradeRate;
  const selectedDates = dates;
  const selectedRoomTierLevel = selectedTier;
  const extraSingleMattresses = single;
  const extraDoubleMattresses = double;
  const includeGasFee = gas;

  // src/App.jsx 256-263
  const minRequiredRoomTier = (() => {
    if (selectedPackage.isEvent) return 1;
    const minByPaxObj = activeRoomTiers.find((t) => t.maxPax >= guestCount);
    const paxTier = minByPaxObj
      ? minByPaxObj.tierLevel
      : activeRoomTiers[activeRoomTiers.length - 1]?.tierLevel || 6;
    return Math.max(selectedPackage.defaultRoomTier || 1, paxTier);
  })();

  // src/App.jsx 266
  const effectiveRoomTierLevel = Math.max(selectedRoomTierLevel, minRequiredRoomTier);

  // src/App.jsx 479-547
  const isMultiDay = selectedPackage.isOvernightMultiDay;
  const daysCount = isMultiDay ? Math.max(2, selectedDates.length) : 1;
  const nightsCount = isMultiDay ? Math.max(1, daysCount - 1) : 1;

  const nightKeys = Array.from({ length: nightsCount }, (_, i) =>
    addDaysToKey(selectedDates[0], i)
  );

  const nightlyDetails = nightKeys.map((k, idx) => {
    const rateInfo = getDayRateInfo(k, selectedPackage, customHolidays);
    return {
      nightNumber: idx + 1,
      dateKey: k,
      ...rateInfo
    };
  });

  const baseRate = nightlyDetails.reduce((sum, n) => sum + (n.rate || 0), 0);

  // Room Tier Upgrade Fee: +₱1,000 PER TIER UP PER NIGHT
  const roomUpgradeTiers = selectedPackage.isEvent
    ? 0
    : Math.max(0, effectiveRoomTierLevel - minRequiredRoomTier);
  const roomUpgradeFee = roomUpgradeTiers * activeUpgradeRate * nightsCount;

  const excessGuests = Math.max(0, guestCount - selectedPackage.maxPax);
  const excessFee = excessGuests * selectedPackage.excessFeePerHead * nightsCount;

  const mattressFee =
    (extraSingleMattresses * 150 + extraDoubleMattresses * 200) * nightsCount;
  const gasFee = includeGasFee ? selectedPackage.gasFeeOption * nightsCount : 0;
  const extendedFee = extendedHours * (selectedPackage.extendedHourRate || 500);

  const subtotal =
    baseRate + roomUpgradeFee + excessFee + mattressFee + gasFee + extendedFee;

  let promoDiscount = 0;
  if (appliedPromo && promoSystemEnabled && !selectedPackage.isEvent) {
    if (subtotal >= Number(appliedPromo.minSpend || 0)) {
      promoDiscount =
        appliedPromo.discountType === 'PERCENT'
          ? Math.round(subtotal * (Number(appliedPromo.discountValue) / 100))
          : Math.min(subtotal, Number(appliedPromo.discountValue));
    }
  }

  const total = Math.max(0, subtotal - promoDiscount);
  const downPayment50 = Math.round(total * 0.5);

  // src/App.jsx 762 area: events are inquiries, price 0
  if (selectedPackage.isEvent) {
    return { total: 0, downPayment50: 0, subtotal: 0, promoDiscount: 0, roomUpgradeFee, excessFee, mattressFee, gasFee, extendedFee, baseRate };
  }
  return { total, downPayment50, subtotal, promoDiscount, roomUpgradeFee, excessFee, mattressFee, gasFee, extendedFee, baseRate };
}
