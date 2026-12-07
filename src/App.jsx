import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import Req from './components/Req.jsx';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bath,
  BedDouble,
  Calendar as CalendarIcon,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Compass,
  CreditCard,
  ExternalLink,
  FileText,
  Flame,
  Heart,
  HelpCircle,
  Lock,
  MapPin,
  Maximize2,
  Menu,
  Minus,
  Moon,
  PartyPopper,
  Phone,
  Plus,
  QrCode,
  Quote,
  Sparkles,
  Star,
  Sun,
  Tag,
  Users,
  Waves,
  X
} from 'lucide-react';
import {
  BOOKING_TYPES,
  DEFAULT_PH_HOLIDAYS,
  FALLBACK_IMAGES,
  PACKAGES_DATA,
  ROOMS_DATA,
  ROOM_TIERS,
  SITE_IMAGES
} from './data/bookingData.js';
import {
  AMENITIES_GALLERY,
  DEFAULT_ANNOUNCEMENT_BANNER,
  DEFAULT_PAYMENT_ACCOUNTS,
  DEFAULT_PROMOS_TAB,
  FAQS_DATA,
  PAYMENT_CANCELLATION_PDF,
  REVIEWS_DATA,
  STAYCATION_POLICIES_PDF
} from './data/siteContent.js';
import {
  addDaysToKey,
  buildMonthDaysMondayFirst,
  diffDaysBetweenKeys,
  formatPHP,
  formatReadableDate,
  formatSlashDate,
  getDayRateInfo
} from './utils/dateUtils.js';
import { api } from './api/client.js';
import { isSlotFree, bookingRequest, remarksFor, dayAvailability, eventPlan, EVENT_CHOICES, CUSTOM_EVENT, EVENT_TIME_OPTIONS, MAX_EVENT_HOURS } from './api/guest.js';
import { getTurnstileToken } from './api/turnstile.js';
import { startsTooSoon } from '../functions/lib/leadTime.js';
import { photoUrl } from '../functions/lib/sitePhotos.js';
import { fillPrices, pricesFrom, PRICE_DEFAULTS } from '../functions/lib/priceText.js';
import { FacebookIcon, InstagramIcon } from './components/SocialIcons.jsx';
import FortsAIChatbot from './components/FortsAIChatbot.jsx';
import { FortsBrandLogo, SmartResortImage } from './components/SiteImages.jsx';
import RoomAddonSelector from './components/RoomAddonSelector.jsx';
import PromosSection from './components/PromosSection.jsx';

// Names used when a partly booked date only fits some schedules.
const SCHEDULE_NAMES = { overnight: '22-Hr Overnight', day: 'Day Tour', night: 'Night Tour' };

export default function App() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeLightboxAmenity, setActiveLightboxAmenity] = useState(null);
  const [openFaqIndex, setOpenFaqIndex] = useState(0);

  const MAX_ADDITIONAL_HEADS = 60;

  // Live Hydrated CMS + Bookings State from Cloudflare D1 (live API; no demo data)
  const [takenBlocks, setTakenBlocks] = useState(() => new Set());
  const [bootstrapError, setBootstrapError] = useState('');
  const [cmsConfig, setCmsConfig] = useState(null);
  const [promosTabList, setPromosTabList] = useState(DEFAULT_PROMOS_TAB);
  const [promoSystemEnabled, setPromoSystemEnabled] = useState(true);

  const activeBanner = cmsConfig?.banner || DEFAULT_ANNOUNCEMENT_BANNER;
  const activePaymentAccounts = cmsConfig?.payment_accounts || DEFAULT_PAYMENT_ACCOUNTS;
  const activeRoomTiers = cmsConfig?.room_tiers?.length ? cmsConfig.room_tiers : ROOM_TIERS;
  const rawPrices = pricesFrom(cmsConfig || {});
  const sitePrices = Object.fromEntries(
    Object.entries(PRICE_DEFAULTS).map(([k, d]) => [k, rawPrices[k] ?? d])
  );
  const activeRoomsData = (cmsConfig?.rooms?.length ? cmsConfig.rooms : ROOMS_DATA).map((room) => ({
    ...room,
    uploadedSrc: photoUrl(cmsConfig?.site_photos, room.id)
  }));
  const activeAmenities = AMENITIES_GALLERY.map((item) => {
    const edit = cmsConfig?.amenities?.find?.((a) => a.id === item.id);
    return {
      ...item,
      title: edit?.title ?? item.title,
      tag: edit?.tag ?? item.tag,
      description: edit?.description ?? item.description,
      uploadedSrc: photoUrl(cmsConfig?.site_photos, item.id)
    };
  });
  const activeFaqs = cmsConfig?.faqs?.length ? cmsConfig.faqs : FAQS_DATA;
  const customHolidays = useMemo(
    () => cmsConfig?.holidays || DEFAULT_PH_HOLIDAYS,
    [cmsConfig]
  );

  // Merge CMS-edited packages with Lucide icon references
  const activePackages = useMemo(() => {
    if (!cmsConfig?.packages?.length) return PACKAGES_DATA;
    return cmsConfig.packages.map((p) => {
      const staticMatch = PACKAGES_DATA.find((sp) => sp.id === p.id);
      return { ...staticMatch, ...p, icon: staticMatch?.icon || BedDouble };
    });
  }, [cmsConfig]);

  const applyBootstrapPayload = useCallback(({ ok, data, error }) => {
    if (!ok || !data) {
      setBootstrapError(error?.message || '');
      return;
    }
    setBootstrapError('');
    setTakenBlocks(new Set(data.takenBlocks || []));
    if (data.siteConfig && Object.keys(data.siteConfig).length > 0) {
      setCmsConfig(data.siteConfig);
    }
    if (Array.isArray(data.promosTab)) {
      setPromosTabList(data.promosTab);
    }
    setPromoSystemEnabled(data.promoSystemEnabled !== false);
  }, []);

  const refreshBootstrap = useCallback(async () => {
    applyBootstrapPayload(await api('/public/bootstrap'));
  }, [applyBootstrapPayload]);

  useEffect(() => {
    let cancelled = false;
    api('/public/bootstrap').then((res) => {
      if (!cancelled) applyBootstrapPayload(res);
    });
    return () => {
      cancelled = true;
    };
  }, [applyBootstrapPayload]);

  // ==========================================================================
  // CONVERSATIONAL, FRIENDLY 3-STEP BOOKING WIZARD STATE
  // ==========================================================================
  const [wizardStep, setWizardStep] = useState(1); // 1: Visit, Dates & Guests -> 2: Room, Extras & Promo
  const [selectedBookingType, setSelectedBookingType] = useState('resort'); // Only 'resort' | 'events'
  const [resortScheduleMode, setResortScheduleMode] = useState('overnight'); // 'overnight' | 'day' | 'night'
  const [selectedEventPkgId, setSelectedEventPkgId] = useState('event-birthday');

  // Nothing is picked on load: the defaults above only drive pricing once the guest makes each choice.
  const [scheduleChosen, setScheduleChosen] = useState(false);
  const [eventPicked, setEventPicked] = useState(false);
  const [openPicker, setOpenPicker] = useState(null); // 'visit' | 'choice': reopens a collapsed list
  const [occasionChosen, setOccasionChosen] = useState(false);
  const [guestsChosen, setGuestsChosen] = useState(false);

  const [guestCount, setGuestCount] = useState(8);
  const [addedRooms, setAddedRooms] = useState([]); // extra rooms beyond the package's included ones
  const [showOptionalExtras, setShowOptionalExtras] = useState(false);

  const [addonQty, setAddonQty] = useState({}); // add-on itemKey -> qty
  const [extendedHours, setExtendedHours] = useState(0);
  const [eventTimePreference, setEventTimePreference] = useState(EVENT_CHOICES[0].label);
  const [customEventStart, setCustomEventStart] = useState('09:00');
  const [customEventEnd, setCustomEventEnd] = useState('17:00');

  // Promo Code States
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState(null);
  const [promoFeedback, setPromoFeedback] = useState('');

  // Calendar States
  const today = useMemo(() => new Date(), []);
  const [currentMonth, setCurrentMonth] = useState(today.getMonth());
  const [currentYear, setCurrentYear] = useState(today.getFullYear());

  const [selectedDates, setSelectedDates] = useState([]);
  const [dateLimitNotice, setDateLimitNotice] = useState('');

  // Modal & Guest Contact Form States
  const [bookingModalOpen, setBookingModalOpen] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [guestContact, setGuestContact] = useState('');
  const [guestEmail, setGuestEmail] = useState('');
  const [paymentRef, setPaymentRef] = useState('');
  const [guestNotes, setGuestNotes] = useState('');
  const [isSubmittingBooking, setIsSubmittingBooking] = useState(false);
  const [bookingSubmitResult, setBookingSubmitResult] = useState(null);
  const [copiedPayment, setCopiedPayment] = useState('');
  const [serverQuote, setServerQuote] = useState(null);
  // P5a-D6: one Idempotency-Key per open modal, reused by every submit, dropped on close.
  const idempotencyKeyRef = useRef(null);
  const submitStartedRef = useRef(false);

  // Auto-match the right Resort Package from (resortScheduleMode + guestCount)!
  const selectedPackage = useMemo(() => {
    if (selectedBookingType === 'events') {
      return (
        activePackages.find((p) => p.id === selectedEventPkgId) ||
        activePackages.find((p) => p.category === 'events') ||
        activePackages[0]
      );
    }

    if (resortScheduleMode === 'day') {
      return activePackages.find((p) => p.id === 'day-tour') || activePackages[0];
    }
    if (resortScheduleMode === 'night') {
      return activePackages.find((p) => p.id === 'night-tour') || activePackages[0];
    }

    // 22-Hour Overnight: automatically match package tier to guestCount!
    const overnightPkgs = activePackages
      .filter((p) => p.category === 'resort' && p.isOvernightMultiDay)
      .sort((a, b) => a.maxPax - b.maxPax);

    return (
      overnightPkgs.find((p) => guestCount <= p.maxPax) ||
      overnightPkgs[overnightPkgs.length - 1] ||
      activePackages[0]
    );
  }, [selectedBookingType, resortScheduleMode, selectedEventPkgId, guestCount, activePackages]);

  // Part B: the package's default tier names its included rooms; other rooms and the online add-ons are extras.
  // Choices that stop applying (a room now included, a mattress on a package without them) simply drop out here.
  const includedRoomIds = useMemo(
    () => (selectedPackage.isEvent ? [] : activeRoomTiers.find((t) => t.tierLevel === selectedPackage.defaultRoomTier)?.roomIds || []),
    [selectedPackage, activeRoomTiers]
  );
  const roomCatalog = useMemo(() => (cmsConfig?.rooms?.length ? cmsConfig.rooms : ROOMS_DATA), [cmsConfig]);
  const includedRoomNames = includedRoomIds.map((id) => roomCatalog.find((r) => r.id === id)?.name || id).join(' + ');
  const effectiveAddedRooms = useMemo(
    () =>
      selectedPackage.isEvent
        ? []
        : addedRooms.filter((id) => !includedRoomIds.includes(id) && roomCatalog.some((r) => r.id === id)),
    [selectedPackage, addedRooms, includedRoomIds, roomCatalog]
  );
  const offeredAddons = useMemo(
    () =>
      selectedPackage.isEvent
        ? []
        : (Array.isArray(cmsConfig?.addons) ? cmsConfig.addons : []).filter(
            (i) => i.enabled !== false && i.online !== false && (!i.mattress || selectedPackage.allowExtraMattress)
          ),
    [selectedPackage, cmsConfig]
  );
  const effectiveAddonQty = useMemo(
    () =>
      Object.fromEntries(
        offeredAddons.filter((i) => addonQty[i.itemKey] > 0).map((i) => [i.itemKey, Math.min(addonQty[i.itemKey], i.maxQty)])
      ),
    [offeredAddons, addonQty]
  );
  const toggleRoom = (id) => setAddedRooms((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const setAddon = (key, qty) => setAddonQty((prev) => ({ ...prev, [key]: Math.max(0, qty) }));

  // Normalize single-day vs multi-day dates when switching schedule mode
  const normalizeDatesForMode = (isMultiDay, dates) => {
    const start = dates[0];
    if (!start) return [];
    if (!isMultiDay) return [start];
    return dates.length >= 2 ? dates.slice(0, 3) : [start, addDaysToKey(start, 1)];
  };

  const handleSwitchBookingType = (typeId) => {
    setSelectedBookingType(typeId);
    setOccasionChosen(true);
    setDateLimitNotice('');
    if (typeId === 'events') {
      setGuestCount((prev) => Math.max(31, prev));
      setSelectedDates((prev) => normalizeDatesForMode(false, prev));
    } else {
      setGuestCount((prev) => (prev > 30 ? 10 : Math.max(1, prev)));
      setSelectedDates((prev) => normalizeDatesForMode(resortScheduleMode === 'overnight', prev));
    }
  };

  const handleSwitchScheduleMode = (mode) => {
    setResortScheduleMode(mode);
    setScheduleChosen(true);
    setDateLimitNotice('');
    setSelectedDates((prev) => normalizeDatesForMode(mode === 'overnight', prev));
  };

  // ==========================================================================
  // CALENDAR & OVERLAP CHECKING (Short Night Promo Removed)
  // ==========================================================================
  const getPackageTimeSlot = useCallback((pkgId, category, pkgName = '') => {
    const id = String(pkgId || '').trim().toLowerCase();
    const cat = String(category || '').trim().toLowerCase();
    const name = String(pkgName || '').trim().toLowerCase();

    if (cat === 'events' || id.startsWith('event-') || name.includes('event')) return 'event';
    if (id.startsWith('day-tour') || name.includes('day tour')) return 'day';
    if (id.startsWith('night-tour') || name.includes('night tour')) return 'night';
    return 'overnight';
  }, []);

  const getDateBookingStatus = useCallback(
    (dateKey, pkg) => {
      const slot = pkg.timeSlot || getPackageTimeSlot(pkg.id, pkg.category, pkg.name);
      const isBlocked = !isSlotFree(takenBlocks, slot, dateKey.trim(), 1);
      // Dates inside the online lead time render and behave like past dates; the server enforces the same rule.
      const tooSoon = pkg.startTime ? { isPast: startsTooSoon(dateKey.trim(), pkg.startTime) } : {};
      return { isBlocked, statusLabel: isBlocked ? 'Booked' : null, avail: dayAvailability(takenBlocks, dateKey.trim()), ...tooSoon };
    },
    [takenBlocks, getPackageTimeSlot]
  );

  const secondMonthYear = useMemo(
    () =>
      currentMonth === 11
        ? { month: 0, year: currentYear + 1 }
        : { month: currentMonth + 1, year: currentYear },
    [currentMonth, currentYear]
  );

  const firstMonthCells = useMemo(
    () =>
      buildMonthDaysMondayFirst(
        currentYear,
        currentMonth,
        selectedPackage,
        customHolidays,
        today
      ).map((cell) =>
        cell ? { ...cell, ...getDateBookingStatus(cell.dateKey, selectedPackage) } : null
      ),
    [currentYear, currentMonth, selectedPackage, customHolidays, today, getDateBookingStatus]
  );

  const secondMonthCells = useMemo(
    () =>
      buildMonthDaysMondayFirst(
        secondMonthYear.year,
        secondMonthYear.month,
        selectedPackage,
        customHolidays,
        today
      ).map((cell) =>
        cell ? { ...cell, ...getDateBookingStatus(cell.dateKey, selectedPackage) } : null
      ),
    [secondMonthYear, selectedPackage, customHolidays, today, getDateBookingStatus]
  );

  const handleDayClick = (dayItem, asCheckout = false) => {
    if (!dayItem || dayItem.isPast) return;
    setDateLimitNotice('');

    if (selectedBookingType === 'resort' && !scheduleChosen) {
      setSelectedDates([dayItem.dateKey]);
      return;
    }

    if (dayItem.isBlocked && !asCheckout) {
      const mode = dayItem.avail?.modes[0];
      if (selectedBookingType !== 'resort' || !mode) return;
      const names = dayItem.avail.modes.map((m) => SCHEDULE_NAMES[m]).join(' or ');
      setResortScheduleMode(mode);
      setScheduleChosen(true);
      setSelectedDates(mode === 'overnight' ? [dayItem.dateKey, addDaysToKey(dayItem.dateKey, 1)] : [dayItem.dateKey]);
      setDateLimitNotice(`${formatReadableDate(dayItem.dateKey)} is partly booked: only ${names} is free, so we switched your schedule to ${SCHEDULE_NAMES[mode]}.`);
      return;
    }

    if (!selectedPackage.isOvernightMultiDay) {
      setSelectedDates([dayItem.dateKey]);
      return;
    }

    if (selectedDates.length !== 1) {
      setSelectedDates([dayItem.dateKey]);
      return;
    }

    const startKey = selectedDates[0];
    const diff = diffDaysBetweenKeys(startKey, dayItem.dateKey);

    if (diff === 0) {
      setSelectedDates([startKey, addDaysToKey(startKey, 1)]);
      return;
    }

    if (diff > 0 && diff <= 2) {
      const range = [];
      for (let i = 0; i <= diff; i++) {
        range.push(addDaysToKey(startKey, i));
      }
      setSelectedDates(range);
      return;
    }

    if (diff > 2) {
      setDateLimitNotice('Maximum overnight stay is 3 Days & 2 Nights (capped automatically).');
      setSelectedDates([startKey, addDaysToKey(startKey, 1), addDaysToKey(startKey, 2)]);
      return;
    }

    setSelectedDates([dayItem.dateKey]);
  };

  // ==========================================================================
  // LIVE PRICE BREAKDOWN (PER-NIGHT ROOM UPGRADE + PROMO CODE DISCOUNT)
  // ==========================================================================
  const priceBreakdown = useMemo(() => {
    if (!selectedDates.length) {
      return {
        available: false,
        nightsCount: 0,
        daysCount: 0,
        stayDurationLabel: 'Pick dates on calendar',
        nightlyDetails: [],
        baseRate: 0,
        roomLines: [],
        roomsFee: 0,
        excessGuests: 0,
        excessFee: 0,
        addonLines: [],
        addonsFee: 0,
        extendedFee: 0,
        subtotal: 0,
        promoDiscount: 0,
        downPayment50: 0,
        arrivalBalance50: 0,
        total: 0
      };
    }

    const isMultiDay = selectedPackage.isOvernightMultiDay;
    const daysCount = isMultiDay ? Math.max(2, selectedDates.length) : 1;
    const nightsCount = isMultiDay ? Math.max(1, daysCount - 1) : 1;

    const nightKeys = Array.from({ length: nightsCount }, (_, i) =>
      addDaysToKey(selectedDates[0], i)
    );

    const nightlyDetails = nightKeys.map((k, idx) => {
      const rateInfo = getDayRateInfo(k, selectedPackage, customHolidays);
      const bookingStatus = getDateBookingStatus(k, selectedPackage);
      return {
        nightNumber: idx + 1,
        dateKey: k,
        ...rateInfo,
        isBlocked: bookingStatus.isBlocked,
        available: rateInfo.available && !bookingStatus.isBlocked
      };
    });

    const allAvailable = nightlyDetails.every((n) => n.available);
    const baseRate = nightlyDetails.reduce((sum, n) => sum + (n.rate || 0), 0);

    // Extra rooms are per room per night; add-ons per night or per stay (same rules as the server).
    const roomNights = Math.max(1, nightsCount);
    const roomLines = effectiveAddedRooms.map((id) => {
      const room = roomCatalog.find((r) => r.id === id);
      return { id, name: room?.name || id, amount: (Number(room?.addonPrice) || 0) * roomNights };
    });
    const roomsFee = roomLines.reduce((sum, r) => sum + r.amount, 0);

    const excessGuests = Math.max(0, guestCount - selectedPackage.maxPax);
    const excessFee = excessGuests * selectedPackage.excessFeePerHead * nightsCount;

    const addonLines = offeredAddons
      .filter((i) => effectiveAddonQty[i.itemKey])
      .map((i) => {
        const qty = effectiveAddonQty[i.itemKey];
        const per = i.per === 'night' ? roomNights : 1;
        return { key: i.itemKey, label: i.label, qty, nights: per, amount: i.unitPrice * qty * per };
      });
    const addonsFee = addonLines.reduce((sum, a) => sum + a.amount, 0);
    const extendedFee = extendedHours * (selectedPackage.extendedHourRate || 500);

    const subtotal = baseRate + roomsFee + excessFee + addonsFee + extendedFee;

    // The promo discounts the package price only, and its minimum spend is checked against it.
    let promoDiscount = 0;
    if (appliedPromo && promoSystemEnabled && !selectedPackage.isEvent) {
      if (baseRate >= Number(appliedPromo.minSpend || 0)) {
        promoDiscount =
          appliedPromo.discountType === 'PERCENT'
            ? Math.round(baseRate * (Number(appliedPromo.discountValue) / 100))
            : Math.min(baseRate, Number(appliedPromo.discountValue));
      }
    }

    const total = Math.max(0, subtotal - promoDiscount);
    const downPayment50 = Math.round(total * 0.5);
    const arrivalBalance50 = Math.max(0, total - downPayment50);

    return {
      available: allAvailable,
      nightsCount,
      daysCount,
      stayDurationLabel: isMultiDay
        ? `${daysCount} Days & ${nightsCount} ${nightsCount > 1 ? 'Nights' : 'Night'}`
        : selectedPackage.duration,
      nightlyDetails,
      baseRate,
      roomLines,
      roomsFee,
      excessGuests,
      excessFee,
      addonLines,
      addonsFee,
      extendedFee,
      subtotal,
      promoDiscount,
      downPayment50,
      arrivalBalance50,
      total
    };
  }, [
    selectedDates,
    selectedPackage,
    customHolidays,
    getDateBookingStatus,
    roomCatalog,
    effectiveAddedRooms,
    offeredAddons,
    effectiveAddonQty,
    guestCount,
    extendedHours,
    appliedPromo,
    promoSystemEnabled
  ]);

  const checkInDateKey = selectedDates[0] || '';
  // Step 1 is done once there is a visit, a date and (for resort stays) a schedule; Hold opens only on step 2 with every step done.
  const stayPicked = selectedDates.length > 0 && (selectedBookingType === 'events' || scheduleChosen);
  // Once picked, the visit and the schedule (or event type) collapse to just that card; Change reopens the list.
  const visitCollapsed = occasionChosen && openPicker !== 'visit';
  const choiceCollapsed = (selectedBookingType === 'resort' ? scheduleChosen : eventPicked) && openPicker !== 'choice';
  const bothCollapsed = visitCollapsed && choiceCollapsed; // the two picked cards then share one row
  // Event times; one that runs into the next day must not reach a part of it that is already booked.
  const eventTimes = useMemo(
    () => eventPlan(eventTimePreference, customEventStart, customEventEnd, checkInDateKey),
    [eventTimePreference, customEventStart, customEventEnd, checkInDateKey]
  );
  const eventClash = Boolean(
    selectedPackage.isEvent && checkInDateKey && eventTimes.valid && eventTimes.nextDay && priceBreakdown.available &&
      !isSlotFree(takenBlocks, 'event', checkInDateKey, 1, eventTimes.checkOutDate, eventTimes.end)
  );
  const eventProblem = Boolean(selectedPackage.isEvent) && (!eventTimes.valid || eventClash);
  const readyToHold = stayPicked && occasionChosen && wizardStep === 2 && priceBreakdown.available && !eventProblem;
  const freeOnPickedDate = selectedBookingType === 'resort' && checkInDateKey ? dayAvailability(takenBlocks, checkInDateKey).modes : null;
  const checkOutDateKey = useMemo(() => {
    if (!selectedDates.length) return '';
    if (!selectedPackage.isOvernightMultiDay) return selectedDates[0];
    if (selectedDates.length >= 2) return selectedDates[selectedDates.length - 1];
    return addDaysToKey(selectedDates[0], 1);
  }, [selectedDates, selectedPackage]);

  // ==========================================================================
  // PROMO CODE VALIDATION & CLAIMING
  // ==========================================================================
  // The selection in the shape the server's quote/create endpoints take.
  const currentSelection = (promoCode) => ({
    packageId: selectedPackage.id,
    isEvent: Boolean(selectedPackage.isEvent),
    checkInDate: checkInDateKey,
    nights: selectedPackage.isOvernightMultiDay ? priceBreakdown.nightsCount : 1,
    guestCount,
    rooms: effectiveAddedRooms,
    addons: effectiveAddonQty,
    extendedHours,
    eventExtras: eventTimes.extras,
    promoCode
  });

  const applyPromoCodeByString = async (rawCode) => {
    const clean = String(rawCode || '').trim().toUpperCase();
    if (!clean) return;
    setPromoFeedback('');
    if (!checkInDateKey) {
      setPromoCodeInput(clean);
      setPromoFeedback('Pick your dates first, then tap Apply.');
      return;
    }

    const { ok, data, error } = await api('/public/quote', {
      method: 'POST',
      body: bookingRequest(currentSelection(clean))
    });

    const promo = ok ? data.quote?.promo : null;
    if (promo) {
      setAppliedPromo({ code: promo.code, discountType: promo.type, discountValue: promo.value });
      setPromoCodeInput(promo.code);
      setPromoFeedback(`Promo "${promo.code}" applied!`);
    } else {
      setAppliedPromo(null);
      setPromoFeedback(error?.message || 'Invalid promo code.');
    }
  };

  // Claiming from the Promos tab changes the selection first; the effect below applies the code
  // on the render that has the new package, so the quote prices the right selection.
  const [pendingPromoCode, setPendingPromoCode] = useState('');
  useEffect(() => {
    if (!pendingPromoCode) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot trigger, cleared right away
    applyPromoCodeByString(pendingPromoCode);
    setPendingPromoCode('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPromoCode, selectedPackage, selectedDates]);

  const handleClaimPromoFromTab = (promoCard) => {
    setSelectedBookingType('resort');
    setOccasionChosen(true);
    setScheduleChosen(true);
    if (promoCard.target_package_id === 'day-tour') setResortScheduleMode('day');
    else if (promoCard.target_package_id === 'night-tour') setResortScheduleMode('night');
    else setResortScheduleMode('overnight');

    setWizardStep(2);
    if (promoCard.promo_code && promoSystemEnabled) {
      setPromoCodeInput(promoCard.promo_code);
      setPendingPromoCode(promoCard.promo_code);
    }
    document.getElementById('booking-calendar')?.scrollIntoView({ behavior: 'smooth' });
  };

  // Direct "Book This Room" from #rooms Section (Respects No-Downgrade!)
  const handleBookRoomCard = (room) => {
    setSelectedBookingType('resort');
    setOccasionChosen(true);
    setScheduleChosen(true);
    if (room.defaultResortPackageId === 'day-tour') {
      setResortScheduleMode('day');
    } else if (room.defaultResortPackageId === 'night-tour') {
      setResortScheduleMode('night');
    } else {
      setResortScheduleMode('overnight');
    }

    // Add the room as an extra; if the package already includes it, it simply shows as included.
    setAddedRooms((prev) => (prev.includes(room.id) ? prev : [...prev, room.id]));

    setWizardStep(1);
    document.getElementById('booking-calendar')?.scrollIntoView({ behavior: 'smooth' });
  };

  // ==========================================================================
  // FORM VALIDATION & SUBMISSION TO CLOUDFLARE D1
  // ==========================================================================
  const isValidMobile = (num) => /^\d{11}$/.test(num);
  const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/.test(email.trim());

  const handleCopyPayment = (text, key) => {
    navigator.clipboard?.writeText(text);
    setCopiedPayment(key);
    setTimeout(() => setCopiedPayment(''), 2000);
  };

  const handleSubmitDirectBooking = async (e) => {
    e.preventDefault();
    if (!guestName.trim() || !isValidMobile(guestContact) || !isValidEmail(guestEmail)) {
      setBookingSubmitResult({
        status: 'error',
        message: 'Please provide your full name, 11-digit mobile number, and valid email.'
      });
      return;
    }

    submitStartedRef.current = true;
    setIsSubmittingBooking(true);
    setBookingSubmitResult(null);

    const isEventBooking = Boolean(selectedPackage.isEvent);
    const fail = (message) => {
      setBookingSubmitResult({ status: 'error', message });
      setIsSubmittingBooking(false);
    };

    let turnstileToken;
    try {
      turnstileToken = await getTurnstileToken();
    } catch {
      fail("Could not verify you're not a robot. Please refresh the page and try again.");
      return;
    }

    const { ok, data, error } = await api('/public/bookings', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKeyRef.current },
      body: {
        ...bookingRequest(currentSelection(appliedPromo?.code)),
        guestName: guestName.trim(),
        guestEmail: guestEmail.trim(),
        guestPhone: guestContact.trim(),
        remarks: remarksFor({
          paymentRef,
          eventLabel: isEventBooking ? eventTimes.label : '',
          notes: guestNotes
        }),
        turnstileToken
      }
    });

    if (ok) {
      setBookingSubmitResult({
        status: 'success',
        bookingId: data.reference,
        isEvent: isEventBooking,
        downPayment50: data.requiredDeposit,
        finalPrice: data.finalPrice,
        paymongoCheckoutUrl: null
      });
      setSelectedDates([]);
      refreshBootstrap();
    } else {
      if (error.code === 'SLOT_TAKEN') refreshBootstrap();
      fail(error.message);
      return;
    }
    setIsSubmittingBooking(false);
  };

  const openBookingModal = async () => {
    const key = crypto.randomUUID
      ? crypto.randomUUID()
      : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    idempotencyKeyRef.current = key;
    submitStartedRef.current = false;
    setServerQuote(null);
    setBookingSubmitResult(null);
    setBookingModalOpen(true);
    const { ok, data, error } = await api('/public/quote', {
      method: 'POST',
      body: bookingRequest(currentSelection(appliedPromo?.code))
    });
    if (idempotencyKeyRef.current !== key || submitStartedRef.current) return; // closed or already submitting
    if (!ok) {
      setBookingSubmitResult({ status: 'error', message: error.message });
    } else if (data.available === false) {
      setBookingSubmitResult({
        status: 'error',
        message: 'Those dates were just booked. Please choose another date.'
      });
      refreshBootstrap();
    } else {
      setServerQuote(data.quote);
    }
  };

  const closeBookingModal = () => {
    if (isSubmittingBooking) return;
    idempotencyKeyRef.current = null;
    setServerQuote(null);
    setBookingModalOpen(false);
    setBookingSubmitResult(null);
  };

  const monthNames = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December'
  ];

  const renderCleanMonthGrid = (cells) => (
    <div>
      <div className="grid grid-cols-7 text-center text-[11px] font-bold text-slate-400 pb-2.5">
        <div>Mo</div>
        <div>Tu</div>
        <div>We</div>
        <div>Th</div>
        <div>Fr</div>
        <div>Sa</div>
        <div>Su</div>
      </div>

      <div className="grid grid-cols-7 gap-y-1.5">
        {cells.map((dayItem, index) => {
          if (!dayItem) return <div key={`empty-${index}`} className="h-10" />;

          const selectedIdx = selectedDates.indexOf(dayItem.dateKey);
          const isSelected = selectedIdx !== -1;
          const isStart = selectedIdx === 0;
          const isEnd = selectedDates.length > 1 && selectedIdx === selectedDates.length - 1;
          const isMiddle = selectedDates.length === 3 && selectedIdx === 1;
          const isSingleSelection = selectedDates.length === 1 && isStart;

          const canSelectAsCheckout =
            selectedPackage.isOvernightMultiDay &&
            selectedDates.length === 1 &&
            (() => {
              const diff = diffDaysBetweenKeys(selectedDates[0], dayItem.dateKey);
              if (diff <= 0 || diff > 2) return false;
              for (let i = 0; i < diff; i++) {
                const nightKey = addDaysToKey(selectedDates[0], i);
                if (getDateBookingStatus(nightKey, selectedPackage).isBlocked) return false;
              }
              return true;
            })();

          const partly = dayItem.avail?.state === 'partial';
          const switchable = partly && selectedBookingType === 'resort' && (dayItem.isBlocked || !scheduleChosen);

          return (
            <div key={dayItem.dateKey} className="relative h-10 flex items-center justify-center">
              {isSelected && !isSingleSelection && (
                <div
                  className={`absolute inset-y-0.5 bg-[#F5EFE6] transition-all ${
                    isStart ? 'left-1/2 right-0' : isEnd ? 'left-0 right-1/2' : 'inset-x-0'
                  }`}
                />
              )}

              <button
                type="button"
                disabled={dayItem.isPast || (dayItem.isBlocked && !canSelectAsCheckout && !switchable)}
                onClick={() => handleDayClick(dayItem, canSelectAsCheckout)}
                title={
                  partly && !dayItem.isPast
                    ? `Partly booked: ${dayItem.avail.modes.map((m) => SCHEDULE_NAMES[m]).join(' or ')} still free`
                    : dayItem.isBlocked && !canSelectAsCheckout
                    ? `${dayItem.statusLabel} (Unavailable)`
                    : dayItem.holidayName
                    ? `${dayItem.holidayName} (Holiday Rate)`
                    : undefined
                }
                className={`relative z-10 w-9 h-9 rounded-full flex items-center justify-center text-xs sm:text-sm transition-all select-none ${
                  dayItem.isPast
                    ? 'text-slate-300 line-through cursor-not-allowed'
                    : switchable && !isStart && !isEnd && !canSelectAsCheckout
                    ? 'bg-amber-50 text-amber-700 font-semibold cursor-pointer hover:border hover:border-amber-400'
                    : dayItem.isBlocked && !isStart && !isEnd && !canSelectAsCheckout
                    ? 'bg-rose-50 text-rose-300 line-through cursor-not-allowed'
                    : isStart || isEnd
                    ? 'bg-[#0B3553] text-white font-bold shadow-md ring-2 ring-[#C8AD7F] cursor-pointer scale-105'
                    : isMiddle
                    ? 'bg-[#0B3553]/15 text-[#0B3553] font-bold cursor-pointer'
                    : 'hover:border hover:border-[#0B3553] text-slate-700 font-semibold cursor-pointer'
                }`}
              >
                {dayItem.day}
                {partly && !dayItem.isPast && !isStart && !isEnd && (
                  <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-amber-500" aria-hidden="true" />
                )}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div
      className="min-h-screen bg-white text-slate-800 selection:bg-[#0B3553] selection:text-white"
      style={{ fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif" }}
    >
      {/* TOP ANNOUNCEMENT BAR */}
      <div className="bg-[#0B3553] text-white text-xs sm:text-sm py-2.5 px-4 text-center border-b border-[#C8AD7F]/30">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-center gap-x-6 gap-y-1">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#F5EFE6]">
            <Sparkles className="w-3.5 h-3.5 text-[#C8AD7F]" />
            {fillPrices(activeBanner.highlight, sitePrices)}
          </span>
          <span className="hidden md:inline text-white/40">•</span>
          <span className="text-white/90">{fillPrices(activeBanner.subtext1, sitePrices)}</span>
          <span className="hidden md:inline text-white/40">•</span>
          <span className="text-white/90">{fillPrices(activeBanner.subtext2, sitePrices)}</span>
        </div>
      </div>

      {/* STICKY NAVIGATION BAR (WITH NEW PROMOS TAB + GATE PASS TRACKER) */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200/80 shadow-2xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-20 flex items-center justify-between">
          <a href="#home" className="flex items-center gap-3.5 group">
            <FortsBrandLogo className="w-12 h-12 group-hover:scale-105 transition-transform duration-300" />
            <div>
              <span className="block text-2xl sm:text-[28px] font-brand-serif font-bold tracking-tight text-[#0B3553] leading-none">
                The Forts Riverside
              </span>
              <span className="block text-[10px] sm:text-[11px] text-[#9A7B46] font-bold tracking-[0.24em] uppercase mt-1">
                Private Resort
              </span>
            </div>
          </a>

          <nav className="hidden lg:flex items-center gap-6 text-sm font-semibold text-slate-600">
            <a href="#home" className="hover:text-[#0B3553] transition-colors">
              Home
            </a>
            <a
              href="#promos"
              className="inline-flex items-center gap-1.5 text-[#8A6D3B] hover:text-[#0B3553] font-bold transition-colors"
            >
              <Tag className="w-3.5 h-3.5" />
              Promos
            </a>
            <a href="#rooms" className="hover:text-[#0B3553] transition-colors">
              Rooms
            </a>
            <a href="#packages" className="hover:text-[#0B3553] transition-colors">
              Packages &amp; Rates
            </a>
            <a href="#amenities" className="hover:text-[#0B3553] transition-colors">
              Amenities
            </a>
            <a href="#rules" className="hover:text-[#0B3553] transition-colors">
              Policies
            </a>
          </nav>

          <div className="hidden sm:flex items-center gap-2.5">
            <a
              href="/track"
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-[#E6DBC8] bg-[#FAF8F5] hover:bg-[#F5EFE6] text-xs font-bold text-[#0B3553] transition-all"
            >
              <QrCode className="w-3.5 h-3.5 text-[#8A6D3B]" />
              Gate Pass / Receipt
            </a>
            <a
              href="#booking-calendar"
              className="inline-flex items-center gap-2 bg-[#0B3553] hover:bg-[#16486B] text-white text-sm font-semibold px-5 py-2.5 rounded-xl shadow-xs transition-all"
            >
              <CalendarIcon className="w-4 h-4 text-[#F5EFE6]" />
              Book Now
            </a>
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="lg:hidden p-2.5 rounded-xl text-[#0B3553] hover:bg-[#F5EFE6]"
            aria-label="Toggle Menu"
          >
            {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="lg:hidden bg-white border-b border-slate-200 px-4 pt-2 pb-6 space-y-1.5">
            {[
              { href: '#booking-calendar', label: 'Book Your Dates', highlight: true },
              { href: '#promos', label: 'Promos & Deals' },
              { href: '#rooms', label: 'Rooms & Upgrades' },
              { href: '#packages', label: 'Packages & Rates' },
              { href: '#amenities', label: 'Amenities' },
              { href: '#rules', label: 'Policies & Rules' },
              { href: '/track', label: 'Track Booking / Upload Receipt' }
            ].map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setMobileMenuOpen(false)}
                className={`block py-2.5 px-3.5 rounded-xl text-sm ${
                  link.highlight
                    ? 'bg-[#F5EFE6] text-[#0B3553] font-bold border border-[#E6DBC8]'
                    : 'text-slate-700 font-medium hover:bg-[#FAF8F5]'
                }`}
              >
                {link.label}
              </a>
            ))}
          </div>
        )}
      </header>

      {/* HERO SECTION */}
      <section id="home" className="relative overflow-hidden bg-[#0B3553] text-white">
        <div className="absolute inset-0 opacity-25">
          <SmartResortImage
            uploadedSrc={photoUrl(cmsConfig?.site_photos, 'cover')}
            localSrc={SITE_IMAGES.heroBackground}
            fallbackSrc={FALLBACK_IMAGES.heroBackground}
            alt="The Forts Riverside Resort Background"
            className="w-full h-full object-cover scale-105 transition-transform duration-1000"
          />
        </div>
        <div className="absolute inset-0 bg-gradient-to-r from-[#0B3553]/25 via-[#0B3553]/20 to-[#0B3553]/15" />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-22 animate-step-enter">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7">
              <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#F5EFE6]/15 border border-[#E6DBC8]/40 text-[#F5EFE6] text-xs sm:text-sm font-medium mb-6 backdrop-blur-xs">
                <MapPin className="w-4 h-4 text-[#C8AD7F]" />
                Bustos, Bulacan
              </div>

              <h1 className="text-4xl sm:text-6xl lg:text-7xl font-brand-serif font-bold tracking-tight leading-[1.08] text-white">
                The Forts Riverside
                <span className="block text-lg sm:text-2xl font-sans font-bold tracking-[0.26em] uppercase text-[#E6DBC8] mt-3">
                  Private Resort
                </span>
              </h1>

              <p className="mt-6 text-base sm:text-lg text-slate-100 leading-relaxed max-w-2xl">
                Unwind by the scenic Angat River. Reserve the{' '}
                <strong>Whole Resort Exclusively</strong> for your family and barkada, or celebrate{' '}
                <strong>Private Events</strong> riverside.
              </p>

              <div className="mt-20 flex flex-wrap items-center gap-3.5">
                <a
                  href="#booking-calendar"
                  className="inline-flex items-center gap-2.5 bg-[#F5EFE6] hover:bg-white active:scale-95 text-[#0B3553] font-bold px-6 py-4 rounded-xl shadow-lg hover:-translate-y-0.5 transition-all duration-200 cursor-pointer text-sm sm:text-base"
                >
                  <CalendarIcon className="w-5 h-5 text-[#0B3553]" />
                  See Availability
                </a>
                <a
                  href="#rooms"
                  className="inline-flex items-center gap-2 bg-white/10 hover:bg-white/20 active:scale-95 text-white font-semibold px-6 py-4 rounded-xl border border-white/25 backdrop-blur-xs hover:-translate-y-0.5 transition-all duration-200 text-sm sm:text-base"
                >
                  <BedDouble className="w-4 h-4 text-[#E6DBC8]" />
                  Explore our Rooms
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================
          REDESIGNED, CALM, FRIENDLY & NATURAL BOOKING FLOW
      ======================================================================== */}
      <section id="booking-calendar" className="py-14 sm:py-20 bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl mb-8">
            <span className="text-xs font-extrabold uppercase tracking-[0.18em] text-[#8A6D3B]">
              Simple 2-Step Reservation
            </span>
            <h2 className="text-3xl sm:text-5xl font-brand-serif font-bold text-[#0B3553] mt-1">
              Plan Your Riverside Stay
            </h2>
            <p className="mt-2 text-slate-600 text-sm sm:text-base">
              Tell us what kind of visit you’re planning, see which dates are free, and add your guest count—we’ll
              automatically match the right package and rooms for your group.
            </p>
          </div>

          {/* CLEAN INTERACTIVE PROGRESS PILLS */}
          <div className="grid grid-cols-2 gap-2 sm:gap-4 mb-8">
            {[
              {
                num: 1,
                title: '1. Visit, Dates & Guests',
                summary: !occasionChosen
                  ? 'Pick your visit & dates'
                  : `${checkInDateKey ? `${formatReadableDate(checkInDateKey)}${
                      stayPicked && selectedPackage.isOvernightMultiDay ? ` (${priceBreakdown.nightsCount}n)` : ''
                    } • ` : ''}${guestCount} Pax`
              },
              {
                num: 2,
                title: '2. Room & Extras',
                summary: !stayPicked || !occasionChosen
                  ? 'Rooms, add-ons & promo'
                  : selectedPackage.isEvent
                  ? eventTimes.label.split('(')[0]
                  : includedRoomNames || 'Included Room'
              }
            ].map((step) => {
              const isCurrent = wizardStep === step.num;
              const isDone = wizardStep > step.num;
              return (
                <button
                  key={step.num}
                  type="button"
                  onClick={() => setWizardStep(step.num)}
                  className={`text-left p-3.5 sm:p-4 rounded-2xl border transition-all cursor-pointer ${
                    isCurrent
                      ? 'bg-[#0B3553] text-white border-[#0B3553] shadow-sm'
                      : isDone
                      ? 'bg-[#FAF8F5] text-[#0B3553] border-[#C8AD7F]'
                      : 'bg-white text-slate-600 border-slate-200 hover:border-[#0B3553]/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs sm:text-sm font-bold">{step.title}</span>
                    {isDone && <Check className="w-4 h-4 text-[#8A6D3B] shrink-0" />}
                  </div>
                  <p
                    className={`text-[11px] mt-0.5 truncate ${
                      isCurrent ? 'text-[#E6DBC8]' : 'text-slate-500'
                    }`}
                  >
                    {step.summary}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* LEFT 7 COLUMNS: CALM ONE-FOCUS-AT-A-TIME STEP CARD */}
            <div className="lg:col-span-7 bg-[#FAF8F5] rounded-3xl border border-[#E6DBC8] p-6 sm:p-8 shadow-2xs">
              {/* --- STEP 1: VISIT, SCHEDULE, GUESTS & DATES (one screen; the calendar is always visible) --- */}
              {wizardStep === 1 && (
                <div className="space-y-6 animate-step-enter">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-xl sm:text-2xl font-brand-serif font-bold text-[#0B3553]">
                        What kind of visit are you planning?
                      </h3>
                      {!visitCollapsed && (
                        <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                          Choose between an exclusive family/barkada resort stay or a large event celebration.
                        </p>
                      )}
                    </div>
                    {visitCollapsed && <button type="button" onClick={() => setOpenPicker('visit')} className="text-xs font-bold text-[#1D5B8C] underline cursor-pointer shrink-0">Change</button>}
                  </div>

                  <div className={bothCollapsed ? 'grid grid-cols-2 gap-3 sm:gap-4' : 'space-y-6'}>
                  <div className={`grid grid-cols-1 ${visitCollapsed ? '' : 'sm:grid-cols-2'} gap-4`}>
                    {BOOKING_TYPES.filter((t) => !visitCollapsed || t.id === selectedBookingType).map((type) => {
                      const Icon = type.icon;
                      const isSelected = occasionChosen && selectedBookingType === type.id;
                      return (
                        <button
                          key={type.id}
                          type="button"
                          onClick={() => (visitCollapsed ? setOpenPicker('visit') : (handleSwitchBookingType(type.id), setOpenPicker(null)))}
                          className={`text-left h-full ${visitCollapsed ? 'p-3.5 sm:p-4 justify-center' : 'p-5 justify-between'} rounded-2xl border-2 transition-all cursor-pointer flex flex-col ${
                            isSelected
                              ? 'bg-[#0B3553] text-white border-[#0B3553] shadow-md'
                              : 'bg-white text-slate-800 border-[#E6DBC8] hover:border-[#0B3553]'
                          }`}
                        >
                          {visitCollapsed ? (
                            <div className="flex items-center gap-2.5 sm:gap-3">
                              <div className="p-2 sm:p-2.5 rounded-xl bg-white/15 text-[#F5EFE6] shrink-0">
                                <Icon className="w-5 h-5" />
                              </div>
                              <h4 className="text-sm sm:text-lg font-brand-serif font-bold leading-tight">{type.title}</h4>
                            </div>
                          ) : (
                          <div>
                            <div className="flex items-center justify-between mb-3">
                              <div
                                className={`p-2.5 rounded-xl ${
                                  isSelected
                                    ? 'bg-white/15 text-[#F5EFE6]'
                                    : 'bg-[#F5EFE6] text-[#0B3553]'
                                }`}
                              >
                                <Icon className="w-5 h-5" />
                              </div>
                              <span className="text-[10px] font-extrabold uppercase px-2.5 py-1 rounded-full bg-[#F5EFE6] text-[#0B3553]">
                                {type.badge}
                              </span>
                            </div>
                            <h4 className="text-lg font-brand-serif font-bold">{type.title}</h4>
                            <p
                              className={`text-xs mt-1 leading-relaxed ${
                                isSelected ? 'text-slate-200' : 'text-slate-600'
                              }`}
                            >
                              {type.shortDesc}
                            </p>
                          </div>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {occasionChosen && (
                      <div className={bothCollapsed ? 'h-full' : undefined}>
                        {!bothCollapsed && (
                        <div className="flex items-center justify-between gap-3 mb-2.5">
                          <h4 className="text-sm sm:text-base font-bold text-[#0B3553]">
                            {choiceCollapsed ? 'Your' : 'Choose your'} {selectedBookingType === 'resort' ? 'schedule' : 'celebration'}
                          </h4>
                          {choiceCollapsed && <button type="button" onClick={() => setOpenPicker('choice')} className="text-xs font-bold text-[#1D5B8C] underline cursor-pointer shrink-0">Change</button>}
                        </div>
                        )}
                      {selectedBookingType === 'resort' ? (
                        <div className={`grid grid-cols-1 ${choiceCollapsed ? 'h-full' : 'sm:grid-cols-3'} gap-2.5`}>
                          {[
                            {
                              id: 'overnight',
                              label: '22-Hr Overnight',
                              sub: '2:00 PM – 12:00 NN',
                              icon: BedDouble
                            },
                            {
                              id: 'day',
                              label: 'Day Tour (9 Hrs)',
                              sub: '8:00 AM – 5:00 PM',
                              icon: Sun
                            },
                            {
                              id: 'night',
                              label: 'Night Tour (9 Hrs)',
                              sub: '8:00 PM – 5:00 AM',
                              icon: Moon
                            }
                          ].filter((m) => !choiceCollapsed || m.id === resortScheduleMode).map((m) => {
                            const Icon = m.icon;
                            const active = scheduleChosen && resortScheduleMode === m.id;
                            const taken = freeOnPickedDate && !freeOnPickedDate.includes(m.id);
                            return (
                              <button
                                key={m.id}
                                type="button"
                                disabled={taken}
                                onClick={() => (choiceCollapsed ? setOpenPicker('choice') : (handleSwitchScheduleMode(m.id), setOpenPicker(null)))}
                                className={`h-full p-3.5 rounded-2xl border text-left transition-all ${choiceCollapsed ? 'flex flex-col justify-center' : ''} ${
                                  taken
                                    ? 'bg-slate-50 text-slate-400 border-slate-200 cursor-not-allowed'
                                    : active
                                    ? 'bg-[#0B3553] text-white border-[#0B3553] shadow-sm cursor-pointer'
                                    : 'bg-white text-slate-700 border-[#E6DBC8] hover:border-[#0B3553] cursor-pointer'
                                }`}
                              >
                                <div className="flex items-center gap-2 font-bold text-xs sm:text-sm">
                                  <Icon className="w-4 h-4 shrink-0 text-[#C8AD7F]" />
                                  <span>{m.label}</span>
                                </div>
                                <p
                                  className={`text-[11px] mt-1 ${
                                    active ? 'text-[#E6DBC8]' : 'text-slate-500'
                                  }`}
                                >
                                  {taken ? 'Booked on this date' : m.sub}
                                </p>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className={`grid grid-cols-1 ${choiceCollapsed ? 'h-full' : 'sm:grid-cols-3'} gap-2.5`}>
                          {activePackages
                            .filter((p) => p.category === 'events' && (!choiceCollapsed || p.id === selectedPackage.id))
                            .map((evPkg) => {
                              const active = selectedPackage.id === evPkg.id;
                              return (
                                <button
                                  key={evPkg.id}
                                  type="button"
                                  onClick={() => (choiceCollapsed ? setOpenPicker('choice') : (setSelectedEventPkgId(evPkg.id), setEventPicked(true), setOpenPicker(null)))}
                                  className={`h-full p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${choiceCollapsed ? 'flex flex-col justify-center' : ''} ${
                                    active
                                      ? 'bg-[#0B3553] text-white border-[#0B3553]'
                                      : 'bg-white text-slate-700 border-[#E6DBC8]'
                                  }`}
                                >
                                  <p className="font-bold text-xs sm:text-sm">{evPkg.shortName}</p>
                                  <p
                                    className={`text-[11px] mt-0.5 ${
                                      active ? 'text-[#E6DBC8]' : 'text-slate-500'
                                    }`}
                                  >
                                    {evPkg.paxLabel}
                                  </p>
                                </button>
                              );
                            })}
                        </div>
                      )}
                      </div>
                  )}
                  </div>

                  {occasionChosen && (
                    <>
                      {/* FRIENDLY GUEST COUNTER WITH QUICK PRESET CHIPS */}
                      <div className="bg-white rounded-2xl border border-[#E6DBC8] p-5 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-4">
                          <div>
                            <label className="text-sm sm:text-base font-bold text-[#0B3553] flex items-center gap-2">
                              <Users className="w-4 h-4 text-[#1D5B8C]" />
                              How many guests are coming?
                            </label>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {selectedBookingType === 'events'
                                ? 'Events start at 31 guests up to 100+ guests.'
                                : `Auto-matched package: ${selectedPackage.name}`}
                            </p>
                          </div>

                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                setGuestsChosen(true);
                                setGuestCount((c) => Math.max(selectedBookingType === 'events' ? 31 : 1, c - 1));
                              }}
                              className="w-10 h-10 rounded-xl bg-[#FAF8F5] border border-[#E6DBC8] flex items-center justify-center text-[#0B3553] hover:bg-[#F5EFE6] cursor-pointer"
                              aria-label="Decrease guests"
                            >
                              <Minus className="w-4 h-4" />
                            </button>
                            <span className="min-w-[72px] text-center text-lg font-extrabold text-[#0B3553]">
                              {guestCount} Pax
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setGuestsChosen(true);
                                setGuestCount((c) => Math.min(selectedPackage.maxPax + MAX_ADDITIONAL_HEADS, c + 1));
                              }}
                              className="w-10 h-10 rounded-xl bg-[#0B3553] text-white flex items-center justify-center hover:bg-[#16486B] cursor-pointer"
                              aria-label="Increase guests"
                            >
                              <Plus className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        {selectedBookingType === 'resort' && (
                          <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
                            {[
                              { label: '4–8 Family', pax: 8 },
                              { label: '10–15 Barkada', pax: 15 },
                              { label: '16–20 Group', pax: 20 },
                              { label: '21–30 Whole Resort', pax: 30 }
                            ].map((preset) => (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() => {
                                  setGuestCount(preset.pax);
                                  setGuestsChosen(true);
                                }}
                                className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-all cursor-pointer ${
                                  guestsChosen && guestCount === preset.pax
                                    ? 'bg-[#0B3553] text-white border-[#0B3553]'
                                    : 'bg-[#FAF8F5] text-[#0B3553] border-[#E6DBC8] hover:bg-[#F5EFE6]'
                                }`}
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {/* CALENDAR CARD */}
                  <div className="bg-white rounded-2xl border border-[#E6DBC8] p-5 sm:p-6">
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-4 border-b border-slate-100">
                      <div>
                        <span className="text-xs font-extrabold uppercase tracking-wider text-[#8A6D3B]">
                          Selected Stay
                        </span>
                        <p className="text-sm font-bold text-[#0B3553]">
                          {checkInDateKey
                            ? stayPicked && selectedPackage.isOvernightMultiDay
                              ? `${formatSlashDate(checkInDateKey)} (2PM) → ${formatSlashDate(
                                  checkOutDateKey
                                )} (12NN) • ${priceBreakdown.nightsCount} Night${
                                  priceBreakdown.nightsCount > 1 ? 's' : ''
                                }`
                              : `${formatSlashDate(checkInDateKey)}${stayPicked ? ` • ${selectedPackage.timeLabel}` : ''}`
                            : 'Tap your check-in date below'}
                        </p>
                      </div>
                      {selectedDates.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedDates([])}
                          className="text-xs font-bold text-[#1D5B8C] underline cursor-pointer"
                        >
                          Clear dates
                        </button>
                      )}
                    </div>

                    {(dateLimitNotice || bootstrapError) && (
                      <div className="mb-4 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{dateLimitNotice || bootstrapError}</span>
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div>
                        <div className="flex items-center justify-between mb-3">
                          <button
                            type="button"
                            onClick={() =>
                              currentMonth === 0
                                ? (setCurrentMonth(11), setCurrentYear((y) => y - 1))
                                : setCurrentMonth((m) => m - 1)
                            }
                            className="p-1.5 rounded-full hover:bg-[#F5EFE6] text-[#0B3553] cursor-pointer"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>
                          <h4 className="text-sm font-bold text-[#0B3553]">
                            {monthNames[currentMonth]} {currentYear}
                          </h4>
                          <button
                            type="button"
                            onClick={() =>
                              currentMonth === 11
                                ? (setCurrentMonth(0), setCurrentYear((y) => y + 1))
                                : setCurrentMonth((m) => m + 1)
                            }
                            className="p-1.5 rounded-full hover:bg-[#F5EFE6] text-[#0B3553] md:invisible cursor-pointer"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                        {renderCleanMonthGrid(firstMonthCells)}
                      </div>

                      <div className="hidden md:block">
                        <div className="flex items-center justify-between mb-3">
                          <span className="w-7" />
                          <h4 className="text-sm font-bold text-[#0B3553]">
                            {monthNames[secondMonthYear.month]} {secondMonthYear.year}
                          </h4>
                          <button
                            type="button"
                            onClick={() =>
                              currentMonth === 11
                                ? (setCurrentMonth(0), setCurrentYear((y) => y + 1))
                                : setCurrentMonth((m) => m + 1)
                            }
                            className="p-1.5 rounded-full hover:bg-[#F5EFE6] text-[#0B3553] cursor-pointer"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                        {renderCleanMonthGrid(secondMonthCells)}
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap gap-x-5 gap-y-1.5 text-[11px] text-slate-500">
                      <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full border border-slate-300 bg-white" />Available</span>
                      <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-amber-400" />Partly booked (tap to see what’s free)</span>
                      <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-rose-200" />Fully booked</span>
                    </div>
                  </div>

                  {checkInDateKey && !priceBreakdown.available && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-wrap items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span className="flex-1 min-w-[180px]">
                        {formatReadableDate(checkInDateKey)} is not free for{' '}
                        {selectedBookingType === 'events' ? 'an event' : 'this schedule'}. Please choose another date.
                      </span>
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={!(stayPicked && occasionChosen)}
                      onClick={() => setWizardStep(2)}
                      className={`px-6 py-3.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 ${
                        stayPicked && occasionChosen ? 'bg-[#0B3553] hover:bg-[#16486B] text-white cursor-pointer' : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                      }`}
                    >
                      {!occasionChosen ? 'Choose Your Visit' : !stayPicked ? 'Pick a Date & Schedule' : 'Continue to Room & Extras'}
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* --- STEP 3: ROOM SELECTION/UPGRADE (+1K/NIGHT, NO DOWNGRADE) & EXTRAS --- */}
              {wizardStep === 2 && (
                <div className="space-y-6 animate-step-enter">
                  {selectedPackage.isEvent ? (
                    <div className="bg-white rounded-2xl border border-[#E6DBC8] p-5 space-y-3">
                      <h3 className="text-lg font-bold text-[#0B3553] flex items-center gap-2">
                        <PartyPopper className="w-5 h-5 text-[#8A6D3B]" />
                        Preferred Event Duration (Setup &amp; Cleanup Included)
                      </h3>
                      <div className="grid grid-cols-1 gap-2">
                        {[...EVENT_CHOICES.map((c) => c.label), CUSTOM_EVENT].map((sched) => (
                          <button
                            key={sched}
                            type="button"
                            onClick={() => setEventTimePreference(sched)}
                            className={`px-4 py-3 rounded-xl text-left text-xs sm:text-sm font-bold border flex items-center justify-between cursor-pointer ${
                              eventTimePreference === sched
                                ? 'bg-[#0B3553] text-white border-[#0B3553]'
                                : 'bg-[#FAF8F5] text-slate-700 border-[#E6DBC8]'
                            }`}
                          >
                            <span>{sched}</span>
                            {eventTimePreference === sched && <Check className="w-4 h-4" />}
                          </button>
                        ))}
                      </div>
                      {eventTimePreference === CUSTOM_EVENT && (
                        <div className="p-3 rounded-xl bg-[#FAF8F5] border border-[#E6DBC8] space-y-2">
                          <div className="grid grid-cols-2 gap-3">
                            {[
                              ['Start time', customEventStart, setCustomEventStart],
                              ['End time', customEventEnd, setCustomEventEnd]
                            ].map(([label, value, set]) => (
                              <label key={label} className="text-xs font-bold text-slate-600 space-y-1">
                                <span className="block">{label}</span>
                                <select
                                  value={value}
                                  onChange={(e) => set(e.target.value)}
                                  className="w-full px-3 py-2.5 text-sm bg-white rounded-xl border border-slate-200 text-slate-800"
                                >
                                  {EVENT_TIME_OPTIONS.map((o) => (
                                    <option key={o.value} value={o.value}>{o.label}</option>
                                  ))}
                                </select>
                              </label>
                            ))}
                          </div>
                          <p className={`text-xs ${eventTimes.valid ? 'text-slate-500' : 'text-rose-600 font-bold'}`}>
                            {eventTimes.valid
                              ? `${eventTimes.hours} hours${eventTimes.nextDay ? ' (ends the next day)' : ''}`
                              : `An event can be 1 to ${MAX_EVENT_HOURS} hours long. Please change the start or end time.`}
                          </p>
                        </div>
                      )}
                      {eventClash && (
                        <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>
                            Your event hours run until {EVENT_TIME_OPTIONS.find((o) => o.value === eventTimes.end)?.label} on{' '}
                            {formatReadableDate(eventTimes.checkOutDate)}, which conflicts with another booking. Please choose an
                            earlier end time or another date.
                          </span>
                        </div>
                      )}
                      <p className="text-xs text-slate-500">
                        <span className="font-bold text-[#0B3553]">Note:</span> Our rooms and beds can accommodate a maximum of 30 guests only.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="bg-white rounded-2xl border border-[#E6DBC8] p-5 sm:p-6">
                        <RoomAddonSelector
                          rooms={activeRoomsData}
                          includedIds={includedRoomIds}
                          addedIds={effectiveAddedRooms}
                          nightsCount={Math.max(1, priceBreakdown.nightsCount)}
                          onToggle={toggleRoom}
                        />
                      </div>

                      {/* PROGRESSIVE DISCLOSURE FOR OPTIONAL EXTRAS */}
                      <div className="bg-white rounded-2xl border border-[#E6DBC8] overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setShowOptionalExtras(!showOptionalExtras)}
                          className="w-full p-4 sm:p-5 text-left flex items-center justify-between gap-2 hover:bg-[#FAF8F5] cursor-pointer"
                        >
                          <div>
                            <span className="text-sm font-bold text-[#0B3553] flex items-center gap-2">
                              <Flame className="w-4 h-4 text-[#8A6D3B]" />
                              Optional Add-Ons (Kitchen LPG, Mattresses, Ice, Charcoal, Extended Hours)
                            </span>
                            <p className="text-xs text-slate-500 mt-0.5">
                              No corkage on outside food! Tap to customize optional add-ons.
                            </p>
                          </div>
                          {showOptionalExtras ? (
                            <ChevronUp className="w-5 h-5 text-slate-500" />
                          ) : (
                            <ChevronDown className="w-5 h-5 text-slate-500" />
                          )}
                        </button>

                        {showOptionalExtras && (
                          <div className="px-5 pb-5 pt-2 border-t border-slate-100 space-y-3.5 text-xs sm:text-sm">
                            {offeredAddons.map((item, idx) => {
                              const qty = effectiveAddonQty[item.itemKey] || 0;
                              const unit = item.per === 'night' ? '/night' : '';
                              return (
                                <div
                                  key={item.itemKey}
                                  className={`flex items-center justify-between gap-3${idx ? ' pt-2 border-t border-slate-100' : ''}`}
                                >
                                  <div className="min-w-0">
                                    <p className="font-bold text-[#0B3553]">{item.label}</p>
                                    <p className="text-xs text-slate-500">+{formatPHP(item.unitPrice)}{unit}</p>
                                  </div>
                                  {item.maxQty === 1 ? (
                                    <button
                                      type="button"
                                      aria-pressed={qty > 0}
                                      onClick={() => setAddon(item.itemKey, qty ? 0 : 1)}
                                      className={`px-3.5 py-2 rounded-xl text-xs font-bold border cursor-pointer shrink-0 ${
                                        qty
                                          ? 'bg-[#0B3553] text-white border-[#0B3553]'
                                          : 'bg-[#FAF8F5] text-[#0B3553] border-[#E6DBC8]'
                                      }`}
                                    >
                                      {qty ? 'Added ✓' : `Add +${formatPHP(item.unitPrice)}${unit}`}
                                    </button>
                                  ) : (
                                    <div className="flex items-center gap-2 shrink-0">
                                      <button
                                        type="button"
                                        aria-label={`Remove one ${item.label}`}
                                        onClick={() => setAddon(item.itemKey, qty - 1)}
                                        className="w-7 h-7 rounded-lg bg-slate-100 font-bold cursor-pointer"
                                      >
                                        -
                                      </button>
                                      <span className="w-6 text-center font-bold">{qty}</span>
                                      <button
                                        type="button"
                                        aria-label={`Add one ${item.label}`}
                                        onClick={() => setAddon(item.itemKey, Math.min(item.maxQty, qty + 1))}
                                        className="w-7 h-7 rounded-lg bg-[#0B3553] text-white font-bold cursor-pointer"
                                      >
                                        +
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })}

                            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                              <span>Extended Stay Hours (+{formatPHP(selectedPackage.extendedHourRate || 500)}/hr, max 2 hrs)</span>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setExtendedHours((h) => Math.max(0, h - 1))}
                                  className="w-7 h-7 rounded-lg bg-slate-100 font-bold cursor-pointer"
                                >
                                  -
                                </button>
                                <span className="w-6 text-center font-bold">{extendedHours}</span>
                                <button
                                  type="button"
                                  onClick={() => setExtendedHours((h) => Math.min(2, h + 1))}
                                  className="w-7 h-7 rounded-lg bg-[#0B3553] text-white font-bold cursor-pointer"
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* PROMO CODE BOX (HIDDEN AUTOMATICALLY IF ADMIN TURNS SYSTEM OFF) */}
                      {promoSystemEnabled && (
                        <div className="bg-white rounded-2xl border border-[#E6DBC8] p-4 sm:p-5 space-y-2">
                          <label className="text-xs font-extrabold uppercase tracking-wider text-[#8A6D3B] flex items-center gap-1.5">
                            <Tag className="w-3.5 h-3.5" />
                            Have a Promo Code?
                          </label>
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={promoCodeInput}
                              onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                              placeholder="Enter code (e.g. RIVERSIDE500)"
                              className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-xs sm:text-sm uppercase"
                            />
                            {appliedPromo ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setAppliedPromo(null);
                                  setPromoCodeInput('');
                                  setPromoFeedback('');
                                }}
                                className="px-4 py-2.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
                              >
                                Remove
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => applyPromoCodeByString(promoCodeInput)}
                                className="px-5 py-2.5 rounded-xl bg-[#0B3553] text-white text-xs font-bold cursor-pointer"
                              >
                                Apply
                              </button>
                            )}
                          </div>
                          {promoFeedback && (
                            <p
                              className={`text-xs font-semibold ${
                                appliedPromo ? 'text-emerald-700' : 'text-rose-600'
                              }`}
                            >
                              {promoFeedback}
                            </p>
                          )}
                        </div>
                      )}
                    </>
                  )}

                  <div className="flex justify-start">
                    <button
                      type="button"
                      onClick={() => setWizardStep(1)}
                      className="px-4 py-2.5 rounded-xl bg-white border border-[#E6DBC8] text-xs font-bold text-[#0B3553] flex items-center gap-1.5 cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      Back to Calendar
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* RIGHT 5 COLUMNS: CLEAR, CALM LIVE BOOKING SUMMARY CARD */}
            <div className="lg:col-span-5 bg-white rounded-3xl border border-[#E6DBC8] shadow-sm overflow-hidden sticky top-24">
              <div className="p-6 bg-[#0B3553] text-white border-b-2 border-[#C8AD7F]">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-widest text-[#C8AD7F]">
                  <span>Your Stay Summary</span>
                  {occasionChosen && <span>{guestCount} Guests</span>}
                </div>
                <h3 className="text-2xl font-brand-serif font-bold mt-1">
                  {stayPicked ? selectedPackage.name : 'Start with your dates'}
                </h3>
                <p className="text-xs text-[#E6DBC8] mt-1 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#C8AD7F]" />
                  {!stayPicked
                    ? 'Pick a date and schedule to see your package and price.'
                    : selectedPackage.isEvent
                    ? eventTimes.label
                    : priceBreakdown.stayDurationLabel}
                </p>
              </div>

              <div className="p-6 space-y-4 text-xs sm:text-sm">
                <div className="space-y-2 pb-3 border-b border-slate-100">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Selected Dates:</span>
                    <span className="font-bold text-[#0B3553] text-right">
                      {checkInDateKey
                        ? stayPicked && selectedPackage.isOvernightMultiDay
                          ? `${formatReadableDate(checkInDateKey)} → ${formatReadableDate(
                              checkOutDateKey
                            )}`
                          : formatReadableDate(checkInDateKey)
                        : 'Select on Step 1'}
                    </span>
                  </div>
                  {stayPicked && !selectedPackage.isEvent && includedRoomNames && (
                    <div className="flex justify-between gap-3">
                      <span className="text-slate-500 shrink-0">Included Rooms:</span>
                      <span className="font-bold text-[#0B3553] text-right">{includedRoomNames}</span>
                    </div>
                  )}
                </div>

                {stayPicked && !selectedPackage.isEvent && (
                  <div className="space-y-2">
                    {priceBreakdown.nightlyDetails.map((n) => (
                      <div key={n.dateKey} className="flex justify-between text-slate-600">
                        <span>
                          {selectedPackage.isOvernightMultiDay
                            ? `Night ${n.nightNumber} (${formatReadableDate(n.dateKey)})`
                            : n.tierLabel}
                        </span>
                        <span className="font-semibold text-slate-800">{formatPHP(n.rate)}</span>
                      </div>
                    ))}

                    {priceBreakdown.promoDiscount > 0 && appliedPromo && (
                      <div className="flex justify-between text-emerald-700 font-bold">
                        <span>Promo ({appliedPromo.code}, package only)</span>
                        <span>-{formatPHP(priceBreakdown.promoDiscount)}</span>
                      </div>
                    )}

                    {priceBreakdown.roomLines.map((r) => (
                      <div key={r.id} className="flex justify-between text-[#1D5B8C] font-semibold">
                        <span>Extra Room: {r.name}</span>
                        <span>+{formatPHP(r.amount)}</span>
                      </div>
                    ))}

                    {priceBreakdown.excessFee > 0 && (
                      <div className="flex justify-between text-slate-600">
                        <span>Extra Guests ({priceBreakdown.excessGuests} pax)</span>
                        <span>+{formatPHP(priceBreakdown.excessFee)}</span>
                      </div>
                    )}

                    {priceBreakdown.addonLines.map((a) => (
                      <div key={a.key} className="flex justify-between text-slate-600">
                        <span>
                          {a.label} × {a.qty}
                          {a.nights > 1 ? ` (${a.nights} nights)` : ''}
                        </span>
                        <span>+{formatPHP(a.amount)}</span>
                      </div>
                    ))}

                    {priceBreakdown.extendedFee > 0 && (
                      <div className="flex justify-between text-slate-600">
                        <span>Extended Hours ({extendedHours}h)</span>
                        <span>+{formatPHP(priceBreakdown.extendedFee)}</span>
                      </div>
                    )}


                    <div className="pt-3 border-t border-slate-200 flex items-baseline justify-between">
                      <span className="font-bold text-slate-800">Total Package Rate</span>
                      <span className="text-2xl font-brand-serif font-extrabold text-[#0B3553]">
                        {priceBreakdown.available ? formatPHP(priceBreakdown.total) : '—'}
                      </span>
                    </div>

                    {priceBreakdown.available && (
                      <div className="grid grid-cols-2 gap-2.5 pt-2">
                        <div className="p-3 rounded-2xl bg-[#FAF8F5] border border-[#C8AD7F]">
                          <span className="block text-[10px] font-extrabold uppercase text-[#8A6D3B]">
                            50% Deposit Today
                          </span>
                          <span className="text-base font-extrabold text-[#0B3553]">
                            {formatPHP(priceBreakdown.downPayment50)}
                          </span>
                        </div>
                        <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                          <span className="block text-[10px] font-extrabold uppercase text-slate-500">
                            50% On Arrival
                          </span>
                          <span className="text-base font-bold text-slate-700">
                            {formatPHP(priceBreakdown.arrivalBalance50)}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  disabled={!readyToHold}
                  onClick={openBookingModal}
                  className={`w-full py-4 px-5 rounded-2xl font-bold text-sm sm:text-base flex items-center justify-center gap-2 transition-all ${
                    readyToHold
                      ? 'bg-[#0B3553] hover:bg-[#16486B] text-white shadow-md cursor-pointer'
                      : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  <CalendarIcon className="w-5 h-5 text-[#C8AD7F]" />
                  {!stayPicked
                    ? 'Pick Your Date & Schedule First'
                    : !priceBreakdown.available
                    ? 'Pick Available Dates First'
                    : wizardStep === 2 && eventProblem
                    ? 'Fix Your Event Hours'
                    : !readyToHold
                    ? 'Finish Steps 1–2 First'
                    : selectedPackage.isEvent
                    ? 'Request Event Quotation'
                    : 'Hold Dates for 24 Hours'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* PUBLIC PROMOS TAB SECTION (#promos) */}
      <PromosSection
        promos={promosTabList}
        promoSystemEnabled={promoSystemEnabled}
        onClaimPromo={handleClaimPromoFromTab}
      />

      {/* 4 ROOMS SHOWCASE WITH NO-DOWNGRADE "BOOK THIS ROOM" BUTTON */}
      <section id="rooms" className="py-16 sm:py-24 bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-12">
            <span className="text-xs font-extrabold uppercase tracking-[0.18em] text-[#8A6D3B]">
              Air-Conditioned Comfort • Add Extra Rooms
            </span>
            <h2 className="text-3xl sm:text-5xl font-brand-serif font-bold text-[#0B3553] mt-1">
              Our 4 Relaxing Rooms
            </h2>
            <p className="mt-2 text-slate-600 text-sm sm:text-base">
              Every package comes with its rooms included. Add any other room from{' '}
              {fillPrices('{roomFrom}', sitePrices)} per night.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            {activeRoomsData.map((room) => {
              const lockedForCurrentPax =
                selectedBookingType === 'resort' && guestCount > room.maxPax;

              return (
                <div
                  key={room.id}
                  className="bg-[#FAF8F5] rounded-3xl border border-[#E6DBC8] overflow-hidden shadow-2xs hover:shadow-md transition-all flex flex-col"
                >
                  <div className="relative h-64 w-full overflow-hidden bg-slate-100">
                    <SmartResortImage
                      uploadedSrc={room.uploadedSrc}
                      localSrc={room.localSrc}
                      fallbackSrc={room.image}
                      alt={room.name}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute top-4 left-4">
                      <span className="bg-[#0B3553]/95 text-white text-xs font-bold px-3 py-1.5 rounded-full flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-[#C8AD7F]" />
                        {room.capacity}
                      </span>
                    </div>
                  </div>

                  <div className="p-6 sm:p-7 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="flex items-baseline justify-between gap-2">
                        <h3 className="text-2xl font-brand-serif font-bold text-[#0B3553]">
                          {room.name}
                        </h3>
                        <span className="text-xs font-bold uppercase tracking-wider text-[#8A6D3B]">
                          {room.subtitle}
                        </span>
                      </div>
                      <p className="text-sm text-slate-600 mt-1">{room.tagline}</p>

                      <div className="mt-4 flex flex-wrap gap-2">
                        {room.beds.map((bed, idx) => (
                          <span
                            key={idx}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold bg-white text-[#0B3553] border border-[#E6DBC8] px-3 py-1.5 rounded-lg"
                          >
                            <BedDouble className="w-3.5 h-3.5 text-[#1D5B8C]" />
                            {bed}
                          </span>
                        ))}
                        {room.cr && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold bg-white text-slate-700 border border-slate-200 px-3 py-1.5 rounded-lg">
                          <Bath className="w-3.5 h-3.5 text-[#1D5B8C]" />
                          {room.cr}
                        </span>
                        )}
                      </div>

                      <ul className="mt-5 space-y-2 border-t border-[#E6DBC8]/70 pt-4">
                        {room.features.map((feat, i) => (
                          <li key={i} className="flex items-start gap-2 text-xs sm:text-sm text-slate-600">
                            <Check className="w-4 h-4 text-[#1D5B8C] shrink-0 mt-0.5" />
                            <span>{fillPrices(feat, sitePrices)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="mt-6 pt-4 border-t border-[#E6DBC8]/70 flex flex-wrap items-center justify-between gap-3">
                      <span className="text-[11px] text-slate-500">{fillPrices(room.extraMattressNote, sitePrices)}</span>
                      <button
                        type="button"
                        disabled={lockedForCurrentPax}
                        onClick={() => handleBookRoomCard(room)}
                        className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all ${
                          lockedForCurrentPax
                            ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                            : 'bg-[#0B3553] hover:bg-[#16486B] text-white cursor-pointer'
                        }`}
                      >
                        {lockedForCurrentPax ? (
                          <>
                            <Lock className="w-3.5 h-3.5" />
                            Max {room.maxPax} Pax (You set {guestCount})
                          </>
                        ) : (
                          <>
                            <span>Book This Room</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* EXCLUSIVE RESORT PACKAGES & ADD-ONS */}
      <section id="packages" className="py-16 sm:py-24 bg-[#FAF8F5] border-b border-[#E6DBC8]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-12">
            <span className="text-[#8A6D3B] font-bold text-xs uppercase tracking-[0.2em]">
              Transparent Rates • Zero Corkage
            </span>
            <h2 className="text-3xl sm:text-5xl font-brand-serif font-bold text-[#0B3553] mt-1">
              Exclusive Resort Packages
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {activePackages
              .filter((p) => p.category === 'resort')
              .map((pkg) => (
                <div
                  key={pkg.id}
                  className="rounded-3xl border border-[#E6DBC8] bg-white p-6 shadow-2xs hover:shadow-md transition-all flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold bg-[#F5EFE6] text-[#0B3553] px-3 py-1 rounded-lg">
                        {pkg.paxLabel}
                      </span>
                      <span className="text-xs font-bold text-[#1D5B8C]">{pkg.timeLabel}</span>
                    </div>
                    <h3 className="text-xl font-brand-serif font-bold text-[#0B3553] mt-3">
                      {pkg.name}
                    </h3>
                    <p className="text-xs font-semibold text-[#8A6D3B] mt-1">{fillPrices(pkg.includedRooms, sitePrices)}</p>

                    <div className="mt-4 p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#E6DBC8] space-y-2">
                      <div className="flex items-baseline justify-between">
                        <span className="text-xs text-slate-600">Mon–Thu:</span>
                        <span className="text-lg font-extrabold text-[#0B3553]">
                          {formatPHP(pkg.weekdayRate)}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between border-t border-[#E6DBC8] pt-1.5">
                        <span className="text-xs text-[#8A6D3B]">Fri–Sun &amp; Hol:</span>
                        <span className="text-lg font-extrabold text-[#1D5B8C]">
                          {formatPHP(pkg.weekendRate)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBookingType('resort');
                      setOccasionChosen(true);
                      setScheduleChosen(true);
                      if (pkg.id === 'day-tour') setResortScheduleMode('day');
                      else if (pkg.id === 'night-tour') setResortScheduleMode('night');
                      else {
                        setResortScheduleMode('overnight');
                        setGuestCount(pkg.maxPax);
                      }
                      setWizardStep(1);
                      document
                        .getElementById('booking-calendar')
                        ?.scrollIntoView({ behavior: 'smooth' });
                    }}
                    className="mt-5 w-full py-3 rounded-xl bg-[#0B3553] hover:bg-[#16486B] text-white text-xs font-bold cursor-pointer"
                  >
                    Select Package &amp; Pick Dates
                  </button>
                </div>
              ))}
          </div>
        </div>
      </section>

      {/* VISUAL AMENITIES & INCLUSIONS PHOTO GALLERY */}
      <section id="amenities" className="py-16 sm:py-24 bg-[#FAF8F5] border-b border-[#E6DBC8]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between mb-12 gap-4">
            <div className="max-w-2xl">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.18em] text-[#0B3553] bg-[#F5EFE6] border border-[#E6DBC8] px-3.5 py-1.5 rounded-full mb-3">
                <Camera className="w-3.5 h-3.5 text-[#0B3553]" />
                Resort Photo Tour &amp; Facilities
              </span>
              <h2 className="text-3xl sm:text-5xl font-brand-serif font-bold text-[#0B3553]">
                Amenities &amp; Shared Spaces
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 sm:gap-8">
            {activeAmenities.map((item) => {
              const IconComp = item.icon;
              return (
                <div
                  key={item.id}
                  onClick={() => setActiveLightboxAmenity(item)}
                  className="group bg-white rounded-2xl border border-[#E6DBC8] overflow-hidden shadow-2xs hover:shadow-lg hover:-translate-y-1 transition-all duration-300 cursor-pointer flex flex-col justify-between"
                >
                  <div>
                    <div className="relative h-56 w-full overflow-hidden bg-slate-100">
                      <SmartResortImage
                        uploadedSrc={item.uploadedSrc}
                        localSrc={item.localSrc}
                        fallbackSrc={item.fallbackSrc}
                        alt={item.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#0B3553]/70 via-transparent to-transparent opacity-80" />

                      <div className="absolute top-3.5 left-3.5">
                        <span className="bg-white/95 backdrop-blur-xs text-[#0B3553] text-[11px] font-bold px-3 py-1 rounded-full shadow-xs">
                          {fillPrices(item.tag, sitePrices)}
                        </span>
                      </div>

                      <div className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full bg-[#0B3553]/80 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                        <Maximize2 className="w-4 h-4" />
                      </div>

                      <div className="absolute bottom-3.5 left-4 right-4 flex items-center gap-2.5 text-white">
                        <div className="p-2 rounded-lg bg-[#0B3553]/90 border border-white/20 text-[#F5EFE6]">
                          <IconComp className="w-4 h-4" />
                        </div>
                        <h3 className="text-xl font-brand-serif font-bold leading-tight">
                          {item.title}
                        </h3>
                      </div>
                    </div>

                    <div className="p-5">
                      <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                        {fillPrices(item.description, sitePrices)}
                      </p>

                      <div className="mt-4 flex flex-wrap gap-1.5">
                        {item.highlights.map((hl, idx) => (
                          <span
                            key={idx}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold bg-[#F5EFE6] text-[#0B3553] px-2.5 py-1 rounded-md border border-[#E6DBC8]"
                          >
                            <Check className="w-3 h-3 text-[#1D5B8C]" />
                            {fillPrices(hl, sitePrices)}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* HOUSE RULES & PAYMENT POLICIES */}
      <section id="rules" className="py-16 sm:py-24 bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-3xl mx-auto mb-14">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.18em] text-[#0B3553] bg-[#F5EFE6] border border-[#E6DBC8] px-3.5 py-1.5 rounded-full mb-3">
              <FileText className="w-3.5 h-3.5 text-[#0B3553]" />
              Official Resort Guidelines
            </span>
            <h2 className="text-3xl sm:text-5xl font-brand-serif font-bold text-[#0B3553]">
              House Rules &amp; Payment Policies
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-14">
            {STAYCATION_POLICIES_PDF.map((policy) => {
              const IconComp = policy.icon;
              return (
                <div
                  key={policy.num}
                  className="p-6 rounded-2xl bg-[#FAF8F5] border border-[#E6DBC8] shadow-2xs hover:shadow-md transition-shadow duration-300"
                >
                  <div className="flex items-center gap-3 mb-4 pb-3 border-b border-[#E6DBC8]">
                    <div className="p-2.5 rounded-xl bg-[#0B3553] text-[#F5EFE6]">
                      <IconComp className="w-5 h-5" />
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-widest text-[#8A6D3B]">
                        Policy {policy.num}
                      </span>
                      <h3 className="text-xl font-brand-serif font-bold text-[#0B3553]">
                        {policy.title}
                      </h3>
                    </div>
                  </div>
                  <ul className="space-y-2">
                    {policy.items.map((it, i) => (
                      <li
                        key={i}
                        className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-700 leading-relaxed"
                      >
                        <CheckCircle2 className="w-4 h-4 text-[#1D5B8C] shrink-0 mt-0.5" />
                        <span>{fillPrices(it, sitePrices)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>

          <div className="rounded-3xl bg-[#0B3553] text-white p-6 sm:p-10 border-2 border-[#C8AD7F] shadow-md">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-white/15">
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-2xl bg-white/10 text-[#C8AD7F]">
                  <CreditCard className="w-6 h-6" />
                </div>
                <div>
                  <span className="text-xs font-bold uppercase tracking-widest text-[#C8AD7F]">
                    Official Terms &amp; Conditions
                  </span>
                  <h3 className="text-2xl sm:text-3xl font-brand-serif font-bold">
                    Payment, Cancellation &amp; Rescheduling Policy
                  </h3>
                </div>
              </div>
              <span className="text-xs font-bold bg-[#F5EFE6] text-[#0B3553] px-3.5 py-2 rounded-xl self-start md:self-auto">
                50% Down Payment Required
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-6">
              {PAYMENT_CANCELLATION_PDF.map((sec, idx) => (
                <div
                  key={idx}
                  className="p-5 rounded-2xl bg-white/5 border border-white/10 space-y-2.5"
                >
                  <h4 className="text-base font-bold text-[#F5EFE6]">{sec.title}</h4>
                  <ul className="space-y-2 text-xs sm:text-sm text-slate-200 leading-relaxed">
                    {sec.items.map((it, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <Check className="w-4 h-4 text-[#C8AD7F] shrink-0 mt-0.5" />
                        <span>{it}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* GUEST REVIEWS & TESTIMONIALS SECTION */}
      <section id="reviews" className="py-16 sm:py-24 bg-[#FAF8F5] border-b border-[#E6DBC8]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between mb-12 gap-6">
            <div className="max-w-2xl">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.18em] text-[#0B3553] bg-[#F5EFE6] border border-[#E6DBC8] px-3.5 py-1.5 rounded-full mb-3">
                <Star className="w-3.5 h-3.5 text-[#C8AD7F] fill-[#C8AD7F]" />
                Verified Guest Feedback
              </span>
              <h2 className="text-3xl sm:text-5xl font-brand-serif font-bold text-[#0B3553]">
                Guest Reviews &amp; Experiences
              </h2>
            </div>

            <div className="bg-white px-5 py-4 rounded-2xl border border-[#E6DBC8] flex items-center gap-4 self-start md:self-auto shadow-2xs">
              <div className="text-center pr-4 border-r border-[#E6DBC8]">
                <span className="text-3xl font-brand-serif font-extrabold text-[#0B3553] block leading-none">
                  4.9
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#8A6D3B]">
                  Out of 5.0
                </span>
              </div>
              <div>
                <div className="flex items-center gap-1 text-[#C8AD7F]">
                  {[...Array(5)].map((_, i) => (
                    <Star key={i} className="w-4 h-4 fill-[#C8AD7F]" />
                  ))}
                </div>
                <p className="text-xs font-semibold text-slate-600 mt-1">
                  Exclusive Resort &amp; Event Guests
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {REVIEWS_DATA.map((rev) => (
              <div
                key={rev.id}
                className="bg-white p-6 sm:p-7 rounded-2xl border border-[#E6DBC8] shadow-2xs hover:shadow-md hover:-translate-y-0.5 transition-all duration-300 flex flex-col justify-between relative"
              >
                <Quote className="w-8 h-8 text-[#F5EFE6] absolute top-5 right-5" />
                <div>
                  <div className="flex items-center gap-1 text-[#C8AD7F] mb-3">
                    {[...Array(rev.rating)].map((_, i) => (
                      <Star key={i} className="w-4 h-4 fill-[#C8AD7F]" />
                    ))}
                  </div>
                  <h3 className="text-lg font-bold text-[#0B3553]">{rev.highlight}</h3>
                  <p className="text-xs sm:text-sm text-slate-600 mt-2 leading-relaxed">
                    &ldquo;{rev.comment}&rdquo;
                  </p>
                </div>

                <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-xs">
                  <div>
                    <span className="font-bold text-[#0B3553] block">{rev.name}</span>
                    <span className="text-[#1D5B8C] font-medium">{rev.stayType}</span>
                  </div>
                  <span className="text-slate-400 font-medium">{rev.date}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* DIRECTIONS & LOCATION SECTION (EXACT ILLUSTRATED ANGAT RIVER MAP LAYOUT) */}
      <section id="directions" className="py-16 sm:py-24 bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-5">
              <span className="text-[#1D5B8C] font-bold text-xs uppercase tracking-[0.2em] flex items-center gap-1.5">
                <Compass className="w-4 h-4" />
                How to Get Here
              </span>
              <h2 className="text-3xl sm:text-5xl font-brand-serif font-bold text-[#0B3553]">
                Directions to The Forts Riverside Private Resort
              </h2>
              <p className="text-slate-600 leading-relaxed text-sm sm:text-base">
                Located near the scenic <strong>Angat River</strong> and{' '}
                <strong>Beltran Street</strong>, The Forts Riverside Private Resort can be accessed
                by car or public transport.
              </p>

              <div className="pt-2 flex flex-wrap gap-3">
                <a
                  href="https://www.google.com/maps/search/?api=1&query=The+Forts+Riverside+Private+Resort+Angat+River+Beltran+Street"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 bg-[#0B3553] hover:bg-[#16486B] active:scale-95 text-white text-xs sm:text-sm font-bold px-5 py-3 rounded-xl transition-all"
                >
                  <MapPin className="w-4 h-4 text-[#F5EFE6]" />
                  Open in Google Maps
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>

            <div className="lg:col-span-7">
              <div className="rounded-2xl overflow-hidden border border-[#E6DBC8] shadow-xs bg-[#FAF8F5] relative h-72 sm:h-80 flex flex-col justify-between p-6">
                <svg
                  className="absolute inset-0 w-full h-full object-cover opacity-90"
                  viewBox="0 0 800 500"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  preserveAspectRatio="xMidYMid slice"
                >
                  <rect width="800" height="500" fill="#F8FAFC" />
                  <path
                    d="M0 0H800V220C620 260 420 180 200 260C80 300 0 270 0 270V0Z"
                    fill="#F5EFE6"
                  />
                  <path
                    d="M0 360C220 330 450 410 800 320V500H0V360Z"
                    fill="#EFE6D5"
                  />
                  <path
                    d="M-50 280C160 220 350 350 560 260C680 210 760 230 850 200L850 330C720 360 620 330 490 380C290 450 140 340 -50 390Z"
                    fill="#1D5B8C"
                    fillOpacity="0.85"
                  />
                  <path
                    d="M120 0L290 250L650 160"
                    stroke="#FFFFFF"
                    strokeWidth="14"
                    strokeLinecap="round"
                  />
                  <path
                    d="M120 0L290 250L650 160"
                    stroke="#C8AD7F"
                    strokeWidth="2"
                    strokeDasharray="8 8"
                  />
                </svg>

                <div className="relative z-10 flex justify-between items-start">
                  <span className="bg-white/95 backdrop-blur-xs text-[#0B3553] text-xs font-bold px-3.5 py-2 rounded-xl shadow-2xs border border-[#E6DBC8] flex items-center gap-1.5">
                    <Waves className="w-4 h-4 text-[#1D5B8C]" />
                    Angat River Bank • Beltran Street
                  </span>
                </div>

                <div className="relative z-10 self-center my-auto flex flex-col items-center">
                  <div className="bg-[#0B3553] text-white px-4 py-2 rounded-xl shadow-lg border border-[#C8AD7F] text-center mb-2">
                    <p className="text-xs font-bold">The Forts Riverside Private Resort</p>
                    <p className="text-[10px] text-[#F5EFE6]">theforts.ph • Open for Bookings</p>
                  </div>
                  <div className="w-10 h-10 rounded-full bg-[#F5EFE6] border-4 border-[#0B3553] shadow-lg flex items-center justify-center text-[#0B3553]">
                    <MapPin className="w-5 h-5" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="faqs" className="py-16 bg-white">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-10">
            <span className="text-xs font-bold uppercase tracking-widest text-[#8A6D3B] inline-flex items-center gap-1.5">
              <HelpCircle className="w-4 h-4" />
              Helpful Answers
            </span>
            <h2 className="text-3xl sm:text-4xl font-brand-serif font-bold text-[#0B3553] mt-1">
              Frequently Asked Questions
            </h2>
          </div>

          <div className="space-y-3">
            {activeFaqs.map((faq, index) => {
              const isOpen = openFaqIndex === index;
              return (
                <div
                  key={index}
                  className="bg-[#FAF8F5] rounded-2xl border border-[#E6DBC8] overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => setOpenFaqIndex(isOpen ? -1 : index)}
                    className="w-full p-5 text-left flex items-center justify-between gap-4 cursor-pointer"
                  >
                    <span className="font-bold text-[#0B3553] text-sm sm:text-base">
                      {fillPrices(faq.question, sitePrices)}
                    </span>
                    {isOpen ? (
                      <ChevronUp className="w-5 h-5 text-[#1D5B8C] shrink-0" />
                    ) : (
                      <ChevronDown className="w-5 h-5 text-slate-400 shrink-0" />
                    )}
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-5 text-sm text-slate-600 leading-relaxed border-t border-[#E6DBC8]/60 pt-3">
                      {fillPrices(faq.answer, sitePrices)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* FOOTER (Admin & Staff Routes Intentionally Hidden) */}
      <footer className="bg-[#0B3553] text-slate-200 py-14 border-t-4 border-[#C8AD7F]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-10 pb-10 border-b border-white/15">
            <div className="md:col-span-5 space-y-4">
              <div className="flex items-center gap-3">
                <img
                  src="/logo.png"
                  alt="The Forts Logo"
                  className="w-11 h-11 rounded-full object-contain bg-[#FAF8F5]"
                />
                <div>
                  <span className="block text-2xl font-brand-serif font-bold text-white">
                    The Forts Riverside
                  </span>
                  <span className="block text-[10px] font-bold tracking-[0.26em] uppercase text-[#C8AD7F]">
                    Private Resort
                  </span>
                </div>
              </div>
              <div className="space-y-2 text-sm">
                <p className="flex items-center gap-2">
                  <Phone className="w-4 h-4 text-[#C8AD7F]" />
                  +63 {activePaymentAccounts.contactPhone}
                </p>
                <a
                  href="https://www.facebook.com/theforts.ph/"
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 hover:text-white"
                >
                  <FacebookIcon className="w-4 h-4 text-[#C8AD7F]" />
                  facebook.com/theforts.ph
                </a>
                <a
                  href="https://instagram.com/theforts.ph"
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 hover:text-white"
                >
                  <InstagramIcon className="w-4 h-4 text-[#C8AD7F]" />
                  @theforts.ph
                </a>
              </div>
            </div>

            <div className="md:col-span-3 space-y-2 text-sm">
              <h4 className="font-bold text-[#F5EFE6] uppercase tracking-wider text-xs mb-2">
                Explore
              </h4>
              <ul className="space-y-1.5">
                <li>
                  <a href="#booking-calendar" className="hover:text-white">
                    Booking Calculator
                  </a>
                </li>
                <li>
                  <a href="#promos" className="hover:text-white">
                    Promos &amp; Deals
                  </a>
                </li>
                <li>
                  <a href="#rooms" className="hover:text-white">
                    Rooms &amp; Upgrades
                  </a>
                </li>
                <li>
                  <a href="#packages" className="hover:text-white">
                    Packages &amp; Rates
                  </a>
                </li>
                <li>
                  <a href="/track" className="hover:text-white">
                    Gate Pass &amp; Receipt Tracker
                  </a>
                </li>
              </ul>
            </div>

            <div className="md:col-span-4 space-y-3">
              <h4 className="font-bold text-[#F5EFE6] uppercase tracking-wider text-xs">
                Already Reserved?
              </h4>
              <p className="text-xs text-slate-300 leading-relaxed">
                Upload your 50% down payment screenshot, sign your pre-arrival pool safety waiver,
                and open your QR Gate Pass anytime:
              </p>
              <a
                href="/track"
                className="inline-flex items-center gap-2 bg-[#F5EFE6] text-[#0B3553] font-bold text-xs px-4 py-3 rounded-xl"
              >
                <QrCode className="w-4 h-4" />
                Open Booking Tracker
              </a>
            </div>
          </div>

          <div className="pt-8 items-center justify-between text-xs text-slate-400 gap-3">
            <p>© 2026 The Forts Riverside Private Resort | theforts.pages.dev </p>
            <p className="flex items-center gap-1">
              Designed with <Heart className="w-3.5 h-3.5 text-[#C8AD7F] fill-current" /> by
              <a
                href="https://mjcamunggol.com" className='text-[#9A7B46]'>mjcamunggol
              </a>
              and 
              <a
                href="https://www.linkedin.com/in/jpcrisostomo02/" className='text-[#9A7B46]'>jrmcrsstm
              </a>
            </p>
          </div>
        </div>
      </footer>

      {/* AMENITY LIGHTBOX */}
      {activeLightboxAmenity && (
        <div
          onClick={() => setActiveLightboxAmenity(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-2xl w-full overflow-hidden border border-[#E6DBC8]"
          >
            <div className="relative h-72 sm:h-80 bg-slate-900">
              <SmartResortImage
                uploadedSrc={activeLightboxAmenity.uploadedSrc}
                localSrc={activeLightboxAmenity.localSrc}
                fallbackSrc={activeLightboxAmenity.fallbackSrc}
                alt={activeLightboxAmenity.title}
                className="w-full h-full object-cover"
              />
              <button
                type="button"
                onClick={() => setActiveLightboxAmenity(null)}
                className="absolute top-3 right-3 p-2 rounded-full bg-[#0B3553] text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6">
              <h3 className="text-2xl font-brand-serif font-bold text-[#0B3553]">
                {activeLightboxAmenity.title}
              </h3>
              <p className="text-sm text-slate-600 mt-2">{activeLightboxAmenity.description}</p>
            </div>
          </div>
        </div>
      )}

      {/* RESERVATION & INSTANT QR GATE PASS MODAL */}
      {bookingModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/75 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-lg w-full border border-[#E6DBC8] shadow-2xl overflow-hidden animate-modal-pop">
            <div className="p-5 sm:p-6 bg-[#0B3553] text-white border-b-2 border-[#C8AD7F] flex items-center justify-between">
              <div>
                <span className="text-[11px] uppercase tracking-widest text-[#C8AD7F] font-bold">
                  {selectedPackage.isEvent ? 'Event Venue Inquiry' : '24-Hour Reservation Hold'}
                </span>
                <h3 className="text-xl font-brand-serif font-bold mt-0.5">
                  {selectedPackage.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={closeBookingModal}
                disabled={isSubmittingBooking}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {bookingSubmitResult?.status === 'success' ? (
              <div className="p-6 sm:p-7 text-center space-y-4 max-h-[82vh] overflow-y-auto">
                <span className="font-mono text-xs font-extrabold tracking-widest text-[#0B3553]">
                  {bookingSubmitResult.bookingId}
                </span>

                <h4 className="text-2xl font-brand-serif font-bold text-[#0B3553]">
                  {bookingSubmitResult.isEvent
                    ? 'Event Inquiry Logged!'
                    : 'Dates Held for 24 Hours!'}
                </h4>

                {!bookingSubmitResult.isEvent && (
                  <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E6DBC8] text-left text-xs space-y-2.5">
                    <p className="font-bold text-[#0B3553]">
                      Settle 50% Deposit ({formatPHP(bookingSubmitResult.downPayment50)}) Within 24h:
                    </p>
                    <div className="flex items-center justify-between gap-2">
                      <span>
                        <strong>GCash:</strong> {activePaymentAccounts.gcashNumber} (
                        {activePaymentAccounts.gcashAccountName})
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyPayment(activePaymentAccounts.gcashCopyValue, 'gcash')
                        }
                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-bold text-[#0B3553] cursor-pointer"
                      >
                        {copiedPayment === 'gcash' ? 'Copied ✓' : 'Copy'}
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>
                        <strong>BDO:</strong> {activePaymentAccounts.bdoNumber} (
                        {activePaymentAccounts.bdoAccountName})
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyPayment(activePaymentAccounts.bdoCopyValue, 'bdo')}
                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-bold text-[#0B3553] cursor-pointer"
                      >
                        {copiedPayment === 'bdo' ? 'Copied ✓' : 'Copy'}
                      </button>
                    </div>

                    {bookingSubmitResult.paymongoCheckoutUrl && (
                      <a
                        href={bookingSubmitResult.paymongoCheckoutUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="block text-center py-2.5 rounded-xl bg-emerald-600 text-white font-bold mt-2"
                      >
                        Pay Instantly via QR Ph / GCash Checkout →
                      </a>
                    )}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <a
                    href={`/track?code=${encodeURIComponent(bookingSubmitResult.bookingId)}`}
                    className="flex-1 py-3 px-4 rounded-xl bg-[#0B3553] hover:bg-[#16486B] text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5"
                  >
                    <QrCode className="w-4 h-4 text-[#C8AD7F]" />
                    Upload Receipt &amp; Sign Waiver
                  </a>
                  <button
                    type="button"
                    onClick={closeBookingModal}
                    className="py-3 px-5 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs sm:text-sm cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            ) : (
              <form
                onSubmit={handleSubmitDirectBooking}
                className="p-5 sm:p-6 space-y-4 max-h-[82vh] overflow-y-auto"
              >
                {bookingSubmitResult?.status === 'error' && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                    {bookingSubmitResult.message}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-[#0B3553] mb-1">
                      Full Name<Req />
                    </label>
                    <input
                      type="text"
                      required
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                      placeholder="Juan Dela Cruz"
                      className="w-full px-3.5 py-2.5 text-sm bg-slate-50 rounded-xl border border-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-[#0B3553] mb-1">
                      11-Digit Mobile Number<Req />
                    </label>
                    <input
                      type="tel"
                      inputMode="numeric"
                      required
                      maxLength={11}
                      value={guestContact}
                      onChange={(e) =>
                        setGuestContact(e.target.value.replace(/\D/g, '').slice(0, 11))
                      }
                      placeholder="09171234567"
                      className="w-full px-3.5 py-2.5 text-sm bg-slate-50 rounded-xl border border-slate-200"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-[#0B3553] mb-1">
                      Email Address (For Gate Pass)<Req />
                    </label>
                    <input
                      type="email"
                      required
                      value={guestEmail}
                      onChange={(e) => setGuestEmail(e.target.value)}
                      placeholder="juan@gmail.com"
                      className="w-full px-3.5 py-2.5 text-sm bg-slate-50 rounded-xl border border-slate-200"
                    />
                  </div>
                  {!selectedPackage.isEvent && (
                    <div>
                      <label className="block text-xs font-bold text-[#0B3553] mb-1">
                        GCash / Bank Ref # (Optional)
                      </label>
                      <input
                        type="text"
                        value={paymentRef}
                        onChange={(e) => setPaymentRef(e.target.value)}
                        placeholder="Or upload later on Gate Pass"
                        className="w-full px-3.5 py-2.5 text-sm bg-slate-50 rounded-xl border border-slate-200"
                      />
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#0B3553] mb-1">
                    Special Notes / Arrival Requests (Optional)
                  </label>
                  <input
                    type="text"
                    value={guestNotes}
                    onChange={(e) => setGuestNotes(e.target.value)}
                    placeholder="e.g. Ice box, charcoal, celebrating birthday..."
                    className="w-full px-3.5 py-2.5 text-sm bg-slate-50 rounded-xl border border-slate-200"
                  />
                </div>

                {!selectedPackage.isEvent && (
                  <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E6DBC8] text-xs flex items-center justify-between">
                    <div>
                      <p className="font-bold text-[#0B3553]">
                        Total: {formatPHP(serverQuote ? serverQuote.finalPrice : priceBreakdown.total)}
                      </p>
                      <p className="text-slate-500">
                        Remaining 50% ({formatPHP(serverQuote ? serverQuote.finalPrice - serverQuote.requiredDeposit : priceBreakdown.arrivalBalance50)}) payable on
                        arrival
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="block text-[10px] font-extrabold uppercase text-[#8A6D3B]">
                        50% Deposit Hold
                      </span>
                      <span className="text-lg font-extrabold text-[#0B3553]">
                        {formatPHP(serverQuote ? serverQuote.requiredDeposit : priceBreakdown.downPayment50)}
                      </span>
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={
                    isSubmittingBooking ||
                    !guestName.trim() ||
                    !isValidMobile(guestContact) ||
                    !isValidEmail(guestEmail)
                  }
                  className="w-full py-3.5 rounded-xl bg-[#0B3553] hover:bg-[#16486B] disabled:bg-slate-300 text-white font-bold text-sm cursor-pointer"
                >
                  {isSubmittingBooking
                    ? 'Reserving...'
                    : selectedPackage.isEvent
                    ? 'Submit Event Inquiry'
                    : 'Confirm 24-Hour Hold & Get Gate Pass'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      <FortsAIChatbot prices={sitePrices} />
    </div>
  );
}