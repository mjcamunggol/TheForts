import {
  Fragment,
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  useRef
} from 'react';
import './App.css';
import Req from './components/Req.jsx';
import { gsap } from 'gsap';
import {
  AlertCircle,
  ArrowRight,
  BedDouble,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  MapPin,
  Menu,
  Minus,
  PartyPopper,
  Plus,
  QrCode,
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
import {
  isSlotFree,
  bookingRequest,
  remarksFor,
  dayAvailability,
  eventPlan,
  EVENT_CHOICES,
  CUSTOM_EVENT,
  EVENT_TIME_OPTIONS,
  MAX_EVENT_HOURS
} from './api/guest.js';
import { getTurnstileToken } from './api/turnstile.js';
import { startsTooSoon } from '../functions/lib/leadTime.js';
import { photoUrl } from '../functions/lib/sitePhotos.js';
import { fillPrices, pricesFrom, PRICE_DEFAULTS } from '../functions/lib/priceText.js';
import FortsAIChatbot from './components/FortsAIChatbot.jsx';
import { SmartResortImage } from './components/SiteImages.jsx';
import RoomAddonSelector from './components/RoomAddonSelector.jsx';
import OptionToggleButton from './components/OptionToggleButton.jsx';
import TextType from './components/TextType.jsx';

const SCHEDULE_NAMES = { overnight: '22-Hr Overnight', day: 'Day Tour', night: 'Night Tour' };

const HERO_AMBIANCES = {
  morning: {
    gradient:
      'radial-gradient(circle at 75% 20%, rgba(74,125,159,0.52), transparent 55%), linear-gradient(160deg, rgba(21,59,89,0.85) 0%, rgba(38,84,124,0.75) 52%, rgba(16,46,70,0.88) 100%)',
    causticTint: 'rgba(155, 206, 232, 0.16)'
  },
  night: {
    gradient:
      'radial-gradient(circle at 70% 25%, rgba(194,160,107,0.18), transparent 45%), linear-gradient(160deg, rgba(11,32,51,0.94) 0%, rgba(16,46,70,0.88) 55%, rgba(9,27,43,0.96) 100%)',
    causticTint: 'rgba(74, 125, 159, 0.20)'
  }
};

export default function App() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeLightboxAmenity, setActiveLightboxAmenity] = useState(null);
  const [openFaqIndex, setOpenFaqIndex] = useState(0);
  const [activePolicyTab, setActivePolicyTab] = useState('rules');

  // UI & Motion States (Adaptive Glass Nav, Scroll Progress, Hero Transition, Parallax, Villa Tour)
  const [navScrolled, setNavScrolled] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [activeSection, setActiveSection] = useState('home');
  const [heroNightProgress, setHeroNightProgress] = useState(0);
  const [heroParallax, setHeroParallax] = useState({ x: 0, y: 0 });
  const [activeTourIndex, setActiveTourIndex] = useState(0);
  const [rateFocus, setRateFocus] = useState('weekday');
  const causticCanvasRef = useRef(null);
  const heroNightProgressRef = useRef(0);
  const heroIntroRef = useRef(null);

  const MAX_ADDITIONAL_HEADS = 60;

  // Live Hydrated CMS + Bookings State from Cloudflare D1
  const [takenBlocks, setTakenBlocks] = useState(() => new Set());
  const [bootstrapError, setBootstrapError] = useState('');
  const [cmsConfig, setCmsConfig] = useState(null);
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

  // Adaptive Floating Navbar, Reading Progress Hairline, and Scroll Spy
  useEffect(() => {
    const onScroll = () => {
      const doc = document.documentElement;
      const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
      setScrollProgress(Math.min(100, Math.max(0, (window.scrollY / maxScroll) * 100)));

      const hero = document.getElementById('home');
      const heroThreshold = hero ? hero.offsetHeight * 0.72 : 560;
      setNavScrolled(window.scrollY > heroThreshold);
      const heroTravel = hero ? Math.max(1, hero.offsetHeight - window.innerHeight) : 1;
      const heroScrollProgress = hero
        ? Math.min(1, Math.max(0, -hero.getBoundingClientRect().top / heroTravel))
        : 0;
      const nightProgress = Math.min(1, heroScrollProgress / 0.72);
      heroNightProgressRef.current = nightProgress;
      setHeroNightProgress(nightProgress);

      const sectionIds = [
        'home',
        'booking-calendar',
        'rooms',
        'packages',
        'amenities',
        'policies',
        'reviews',
        'location',
        'faqs'
      ];
      let current = 'home';
      for (const id of sectionIds) {
        const section = document.getElementById(id);
        if (section && section.getBoundingClientRect().top <= 200) current = id;
      }
      setActiveSection(current);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  // Scroll-Reveal Intersection Observer
  useEffect(() => {
    const nodes = document.querySelectorAll('.reveal, .forts-reveal');
    if (!('IntersectionObserver' in window)) {
      nodes.forEach((n) => n.classList.add('is-visible'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.1, rootMargin: '0px 0px -32px 0px' }
    );
    nodes.forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, []);

  // Keyboard Navigation for Villa Tour
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (event.key === 'ArrowLeft') {
        setActiveTourIndex((i) => (i - 1 + activeAmenities.length) % activeAmenities.length);
      } else if (event.key === 'ArrowRight') {
        setActiveTourIndex((i) => (i + 1) % activeAmenities.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeAmenities.length]);

  useEffect(() => {
    if (
      activeAmenities.length < 2 ||
      activeLightboxAmenity ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      setActiveTourIndex((index) => (index + 1) % activeAmenities.length);
    }, 10000);

    return () => window.clearTimeout(timer);
  }, [activeAmenities.length, activeLightboxAmenity, activeTourIndex]);

  // Ambient Angat River Water Caustics Canvas in Hero
  useEffect(() => {
    const canvas = causticCanvasRef.current;
    if (!canvas) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (reduced) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let width = 0;
    let height = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const draw = (time) => {
      const t = time * 0.00055;
      ctx.clearRect(0, 0, width, height);
      const ambiance = heroNightProgressRef.current >= 0.5 ? 'night' : 'morning';
      const tint = HERO_AMBIANCES[ambiance].causticTint;
      ctx.strokeStyle = tint;
      ctx.lineWidth = 1.3;

      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        const baseY = height * (0.34 + i * 0.1);
        for (let x = 0; x <= width; x += 36) {
          const wave =
            Math.sin(x * 0.0035 + t * (1 + i * 0.16) + i) * 16 +
            Math.cos(x * 0.002 - t * 0.8 + i * 1.4) * 8;
          if (x === 0) ctx.moveTo(x, baseY + wave);
          else ctx.lineTo(x, baseY + wave);
        }
        ctx.stroke();
      }
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  useLayoutEffect(() => {
    const heroIntro = heroIntroRef.current;
    if (!heroIntro || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const context = gsap.context(() => {
      gsap.fromTo(
        '.hero-intro-item',
        { autoAlpha: 0, y: 8 },
        {
          autoAlpha: 1,
          y: 0,
          duration: 0.48,
          delay: 0.12,
          stagger: 0.09,
          ease: 'power2.out'
        }
      );
    }, heroIntro);

    return () => context.revert();
  }, []);

  const handleHeroPointerMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    setHeroParallax({ x: nx * -14, y: ny * -14 });
  };

  const nightHeroSrc = SITE_IMAGES.heroBackground
    ? SITE_IMAGES.heroBackground.replace(/[^/]+$/, 'herobg_night.jpg')
    : '/herobg_night.jpg';

  // ==========================================================================
  // CONVERSATIONAL 2-STEP BOOKING WIZARD STATE
  // ==========================================================================
  const [wizardStep, setWizardStep] = useState(1);
  const [selectedBookingType, setSelectedBookingType] = useState('resort');
  const [resortScheduleMode, setResortScheduleMode] = useState('overnight');
  const [selectedEventPkgId, setSelectedEventPkgId] = useState('event-birthday');

  const [scheduleChosen, setScheduleChosen] = useState(false);
  const [eventPicked, setEventPicked] = useState(false);
  const [openPicker, setOpenPicker] = useState(null);
  const [occasionChosen, setOccasionChosen] = useState(false);
  const [guestsChosen, setGuestsChosen] = useState(false);

  const [guestCount, setGuestCount] = useState(8);
  const [addedRooms, setAddedRooms] = useState([]);
  const [showOptionalExtras, setShowOptionalExtras] = useState(false);

  const [addonQty, setAddonQty] = useState({});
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
  const idempotencyKeyRef = useRef(null);
  const submitStartedRef = useRef(false);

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

    const overnightPkgs = activePackages
      .filter((p) => p.category === 'resort' && p.isOvernightMultiDay)
      .sort((a, b) => a.maxPax - b.maxPax);

    return (
      overnightPkgs.find((p) => guestCount <= p.maxPax) ||
      overnightPkgs[overnightPkgs.length - 1] ||
      activePackages[0]
    );
  }, [selectedBookingType, resortScheduleMode, selectedEventPkgId, guestCount, activePackages]);

  const includedRoomIds = useMemo(
    () =>
      selectedPackage.isEvent
        ? []
        : activeRoomTiers.find((t) => t.tierLevel === selectedPackage.defaultRoomTier)?.roomIds || [],
    [selectedPackage, activeRoomTiers]
  );
  const roomCatalog = useMemo(() => (cmsConfig?.rooms?.length ? cmsConfig.rooms : ROOMS_DATA), [cmsConfig]);
  const includedRoomNames = includedRoomIds
    .map((id) => roomCatalog.find((r) => r.id === id)?.name || id)
    .join(' + ');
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
        offeredAddons
          .filter((i) => addonQty[i.itemKey] > 0)
          .map((i) => [i.itemKey, Math.min(addonQty[i.itemKey], i.maxQty)])
      ),
    [offeredAddons, addonQty]
  );
  const toggleRoom = (id) =>
    setAddedRooms((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const setAddon = (key, qty) => setAddonQty((prev) => ({ ...prev, [key]: Math.max(0, qty) }));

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
  // CALENDAR & OVERLAP CHECKING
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
      const tooSoon = pkg.startTime ? { isPast: startsTooSoon(dateKey.trim(), pkg.startTime) } : {};
      return {
        isBlocked,
        statusLabel: isBlocked ? 'Booked' : null,
        avail: dayAvailability(takenBlocks, dateKey.trim()),
        ...tooSoon
      };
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
      setSelectedDates(
        mode === 'overnight' ? [dayItem.dateKey, addDaysToKey(dayItem.dateKey, 1)] : [dayItem.dateKey]
      );
      setDateLimitNotice(
        `${formatReadableDate(dayItem.dateKey)} is partly booked: only ${names} is free, so we switched your schedule to ${SCHEDULE_NAMES[mode]}.`
      );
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
  // LIVE PRICE BREAKDOWN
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
  const stayPicked = selectedDates.length > 0 && (selectedBookingType === 'events' || scheduleChosen);
  const visitCollapsed = occasionChosen && openPicker !== 'visit';
  const choiceCollapsed =
    (selectedBookingType === 'resort' ? scheduleChosen : eventPicked) && openPicker !== 'choice';
  const bothCollapsed = visitCollapsed && choiceCollapsed;
  const eventTimes = useMemo(
    () => eventPlan(eventTimePreference, customEventStart, customEventEnd, checkInDateKey),
    [eventTimePreference, customEventStart, customEventEnd, checkInDateKey]
  );
  const eventClash = Boolean(
    selectedPackage.isEvent &&
      checkInDateKey &&
      eventTimes.valid &&
      eventTimes.nextDay &&
      priceBreakdown.available &&
      !isSlotFree(takenBlocks, 'event', checkInDateKey, 1, eventTimes.checkOutDate, eventTimes.end)
  );
  const eventProblem = Boolean(selectedPackage.isEvent) && (!eventTimes.valid || eventClash);
  const readyToHold =
    stayPicked && occasionChosen && wizardStep === 2 && priceBreakdown.available && !eventProblem;
  const freeOnPickedDate =
    selectedBookingType === 'resort' && checkInDateKey
      ? dayAvailability(takenBlocks, checkInDateKey).modes
      : null;
  const checkOutDateKey = useMemo(() => {
    if (!selectedDates.length) return '';
    if (!selectedPackage.isOvernightMultiDay) return selectedDates[0];
    if (selectedDates.length >= 2) return selectedDates[selectedDates.length - 1];
    return addDaysToKey(selectedDates[0], 1);
  }, [selectedDates, selectedPackage]);

  // ==========================================================================
  // PROMO CODE VALIDATION & CLAIMING
  // ==========================================================================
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

    setAddedRooms((prev) => (prev.includes(room.id) ? prev : [...prev, room.id]));
    setWizardStep(1);
    document.getElementById('booking-calendar')?.scrollIntoView({ behavior: 'smooth' });
  };

  const selectPackageFromCard = (pkg) => {
    setSelectedBookingType('resort');
    setOccasionChosen(true);
    setScheduleChosen(true);
    setAddedRooms((prev) => prev.filter((id) => !includedRoomIds.includes(id)));
    if (pkg.id === 'day-tour') setResortScheduleMode('day');
    else if (pkg.id === 'night-tour') setResortScheduleMode('night');
    else {
      setResortScheduleMode('overnight');
      setGuestCount((count) => Math.min(Math.max(count, 8), pkg.maxPax));
    }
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
      : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
          b.toString(16).padStart(2, '0')
        ).join('');
    idempotencyKeyRef.current = key;
    submitStartedRef.current = false;
    setServerQuote(null);
    setBookingSubmitResult(null);
    setBookingModalOpen(true);
    const { ok, data, error } = await api('/public/quote', {
      method: 'POST',
      body: bookingRequest(currentSelection(appliedPromo?.code))
    });
    if (idempotencyKeyRef.current !== key || submitStartedRef.current) return;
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
      <div className="grid grid-cols-7 text-center text-[10px] font-bold uppercase tracking-wider text-slate-400 pb-3">
        <div>Mo</div>
        <div>Tu</div>
        <div>We</div>
        <div>Th</div>
        <div>Fr</div>
        <div>Sa</div>
        <div>Su</div>
      </div>

      <div className="grid grid-cols-7 gap-y-1.5 tabular-nums">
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
          const switchable =
            partly && selectedBookingType === 'resort' && (dayItem.isBlocked || !scheduleChosen);

          return (
            <div key={dayItem.dateKey} className="relative h-10 flex items-center justify-center">
              {isSelected && !isSingleSelection && (
                <div
                  className={`absolute inset-y-0.5 bg-[#FAF7F2] transition-all ${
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
                    ? `Partly booked: ${dayItem.avail.modes
                        .map((m) => SCHEDULE_NAMES[m])
                        .join(' or ')} still free`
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
                    ? 'bg-amber-50 text-amber-800 font-semibold cursor-pointer hover:ring-1 hover:ring-amber-400'
                    : dayItem.isBlocked && !isStart && !isEnd && !canSelectAsCheckout
                    ? 'bg-rose-50/80 text-rose-300 line-through cursor-not-allowed'
                    : isStart || isEnd
                    ? 'bg-[#102E46] text-white font-bold shadow-md ring-2 ring-[#C2A06B] cursor-pointer scale-105'
                    : isMiddle
                    ? 'bg-[#102E46]/12 text-[#102E46] font-bold cursor-pointer'
                    : 'hover:bg-[#FAF7F2] hover:text-[#102E46] text-slate-700 font-semibold cursor-pointer'
                }`}
              >
                {dayItem.day}
                {partly && !dayItem.isPast && !isStart && !isEnd && (
                  <span
                    className="absolute bottom-1 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-amber-500"
                    aria-hidden="true"
                  />
                )}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );

  const currentTourItem = activeAmenities[activeTourIndex] || activeAmenities[0];
  const maxSliderGuests = Math.min(selectedPackage.maxPax + MAX_ADDITIONAL_HEADS, 90);
  const sliderFillPercent = Math.min(100, Math.max(0, ((guestCount - 1) / Math.max(1, maxSliderGuests - 1)) * 100));

  return (
    <div
      className="min-h-screen bg-[#FAF7F2] text-slate-800 selection:bg-[#C2A06B]/30 selection:text-[#102E46]"
      style={{ fontFamily: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif" }}
    >
      {/* SCROLL PROGRESS HAIRLINE */}
      <div
        id="scroll-progress"
        aria-hidden="true"
        className="fixed top-0 left-0 z-[70] h-[2.5px] transition-[width] duration-75 ease-linear"
        style={{
          width: `${scrollProgress}%`,
          background: 'linear-gradient(90deg, #3C6E91 0%, #C2A06B 100%)'
        }}
      />

      {/* ADAPTIVE FLOATING LIQUID-GLASS NAVBAR */}
      <header
        id="main-nav"
        className="fixed top-0 inset-x-0 z-40 px-0 sm:top-4 sm:px-6 transition-all duration-500 pointer-events-none"
      >
        <div
          className={`forts-mobile-nav pointer-events-auto max-w-6xl mx-auto rounded-none sm:rounded-full border-x-0 border-t-0 sm:border px-5 sm:px-6 py-5 sm:py-2.5 flex items-center justify-between transition-all duration-300 ${
            navScrolled ? 'forts-glass-light' : 'forts-glass-dark'
          }`}
        >
          <a href="#home" className="flex flex-col leading-none group shrink-0">
            <span
              className={`font-brand-serif text-base sm:text-lg tracking-[0.18em] font-semibold transition-colors ${
                navScrolled ? 'text-[#FAF7F2] sm:text-[#102E46]' : 'text-[#FAF7F2]'
              }`}
            >
              THE FORTS RIVERSIDE
            </span>
            <span
              className={`font-mono text-[9px] tracking-[0.26em] uppercase mt-0.5 transition-colors ${
                navScrolled ? 'text-[#C2A06B] sm:text-[#9E7D4E]' : 'text-[#C2A06B]'
              }`}
            >
              Private Resort
            </span>
          </a>

          <nav
            className={`hidden lg:flex items-center gap-1 text-xs tracking-wide font-medium transition-colors ${
              navScrolled ? 'text-[#102E46]' : 'text-[#FAF7F2]'
            }`}
          >
            {[
              { href: '#rooms', label: 'Rooms', id: 'rooms' },
              { href: '#packages', label: 'Packages', id: 'packages' },
              { href: '#amenities', label: 'Spaces', id: 'amenities' },
              { href: '#policies', label: 'Policies', id: 'policies' },
              { href: '#reviews', label: 'Reviews', id: 'reviews' },
              { href: '#location', label: 'Location', id: 'location' }
            ].map((item) => (
              <a
                key={item.href}
                href={item.href}
                className={`nav-link px-3 py-1.5 rounded-full border transition-all ${
                  activeSection === item.id
                    ? 'border-[#C2A06B] opacity-100'
                    : 'border-transparent opacity-80 hover:opacity-100'
                }`}
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <a
              href="/track"
              className={`hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-all ${
                navScrolled
                  ? 'border-[#E6DDD0] hover:border-[#C2A06B] text-[#102E46]'
                  : 'border-[#FAF7F2]/25 hover:border-[#C2A06B] text-[#FAF7F2]'
              }`}
            >
              <QrCode className="w-3.5 h-3.5 text-[#C2A06B]" />
              Tracker
            </a>
            <a
              href="#booking-calendar"
              className={`hidden sm:inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold transition-all shadow-sm ${
                navScrolled
                  ? 'bg-[#102E46] text-[#FAF7F2] hover:bg-[#153B59]'
                  : 'bg-[#FAF7F2] text-[#102E46] hover:bg-[#C2A06B]'
              }`}
            >
              Reserve Now
            </a>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className={`lg:hidden p-2 rounded-full border border-current/20 transition-colors ${
                navScrolled ? 'text-[#FAF7F2] sm:text-[#102E46]' : 'text-[#FAF7F2]'
              }`}
              aria-label="Toggle Menu"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="pointer-events-auto lg:hidden mt-2 max-w-6xl mx-auto rounded-3xl forts-glass-light text-[#102E46] p-4 shadow-xl animate-step-enter">
            <div className="flex flex-col gap-1 text-sm font-medium">
              {[
                { href: '#booking-calendar', label: 'Plan Your Stay' },
                { href: '#rooms', label: 'Our 4 Relaxing Rooms' },
                { href: '#packages', label: 'Packages & Rates' },
                { href: '#amenities', label: 'Amenities & Spaces' },
                { href: '#policies', label: 'House Rules & Terms' },
                { href: '#reviews', label: 'Guest Reviews' },
                { href: '#location', label: 'Directions & Map' }
              ].map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="px-4 py-2.5 rounded-xl hover:bg-[#F4EFE6] transition-colors"
                >
                  {link.label}
                </a>
              ))}
              <a
                href="/track"
                onClick={() => setMobileMenuOpen(false)}
                className="px-4 py-2.5 rounded-xl bg-[#102E46] text-[#FAF7F2] mt-1 text-center font-semibold"
              >
                Open Booking Tracker / Gate Pass
              </a>
            </div>
          </div>
        )}
      </header>

      {/* ========================================================================
          SCROLL-DRIVEN DAY-TO-NIGHT HERO
      ======================================================================== */}
      <section id="home" className="relative h-[200svh]">
        <div
          onMouseMove={handleHeroPointerMove}
          onMouseLeave={() => setHeroParallax({ x: 0, y: 0 })}
          className="sticky top-0 h-screen flex flex-col justify-between overflow-hidden bg-[#102E46] text-[#FAF7F2] pt-24 sm:pt-28 pb-0"
        >
        <div
          id="hero-bg-layer"
          className="absolute inset-0 transition-transform duration-300 ease-out will-change-transform"
          style={{
            transform: `translate3d(${heroParallax.x}px, ${heroParallax.y}px, 0) scale(1.06)`
          }}
        >
          {/* Scrub between daytime and nighttime scenes as the hero scrolls. */}
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{ opacity: 1 - heroNightProgress }}
          >
            <SmartResortImage
              uploadedSrc={photoUrl(cmsConfig?.site_photos, 'cover')}
              localSrc={SITE_IMAGES.heroBackground}
              fallbackSrc={FALLBACK_IMAGES.heroBackground}
              alt=""
              className="w-full h-full object-cover object-[78%_center] opacity-95 sm:object-center"
            />
          </div>
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{ opacity: heroNightProgress }}
          >
            <SmartResortImage
              localSrc={nightHeroSrc}
              fallbackSrc={nightHeroSrc}
              alt=""
              className="w-full h-full object-cover object-[78%_center] opacity-95 sm:object-center"
            />
          </div>

          {/* 2a. Mobile scrim: rich dark navy so text stays high-contrast when pool is cropped out */}
          <div
            className="md:hidden absolute inset-0 transition-all duration-700"
            style={{
              background: `
                linear-gradient(90deg, rgba(11, 34, 54, 0.88) 0%, rgba(16, 46, 70, 0.58) 58%, rgba(16, 46, 70, 0.2) 100%),
                linear-gradient(180deg, rgba(11, 34, 54, 0.22) 0%, rgba(11, 34, 54, 0.12) 58%, rgba(11, 34, 54, 0.2) 100%)
              `
            }}
          />

          {/* 2b. Desktop directional scrim: darker on left for text, lifted softly around pool */}
          <div
            className="hidden md:block absolute inset-0 transition-all duration-700"
            style={{
              background: `
                radial-gradient(ellipse 34% 30% at 78% 42%, rgba(16, 46, 70, 0.08) 0%, rgba(16, 46, 70, 0.32) 55%, rgba(16, 46, 70, 0.72) 100%),
                linear-gradient(90deg, rgba(11, 34, 54, 0.88) 0%, rgba(16, 46, 70, 0.68) 44%, rgba(16, 46, 70, 0.22) 76%, rgba(16, 46, 70, 0.12) 100%)
              `
            }}
          />

          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{
              background: HERO_AMBIANCES.morning.gradient,
              opacity: (1 - heroNightProgress) * 0.55
            }}
          />
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{
              background: HERO_AMBIANCES.night.gradient,
              opacity: heroNightProgress * 0.55
            }}
          />

          {/* 3. Feathered spotlight over the pool, crossfaded with the hero photos. */}
          <div
            aria-hidden="true"
            className="hidden md:block absolute inset-0 z-10 pointer-events-none"
            style={{
              WebkitMaskImage:
                'radial-gradient(ellipse 28% 35% at 83% 46%, rgba(0,0,0,1) 0%, rgba(0,0,0,0.6) 52%, rgba(0,0,0,0) 100%)',
              maskImage:
                'radial-gradient(ellipse 28% 35% at 83% 46%, rgba(0,0,0,1) 0%, rgba(0,0,0,0.6) 52%, rgba(0,0,0,0) 100%)',
              filter: 'brightness(1.05) contrast(1.06) saturate(1.18)'
            }}
          >
            <div
              className="absolute inset-0"
              style={{ opacity: 1 - heroNightProgress }}
            >
              <SmartResortImage
                uploadedSrc={photoUrl(cmsConfig?.site_photos, 'cover')}
                localSrc={SITE_IMAGES.heroBackground}
                fallbackSrc={FALLBACK_IMAGES.heroBackground}
                alt=""
                className="w-full h-full object-cover opacity-90"
              />
            </div>
            <div
              className="absolute inset-0"
              style={{ opacity: heroNightProgress }}
            >
              <SmartResortImage
                localSrc={nightHeroSrc}
                fallbackSrc={nightHeroSrc}
                alt=""
                className="w-full h-full object-cover opacity-90"
              />
            </div>
          </div>
        </div>

        <canvas
          id="river-canvas"
          ref={causticCanvasRef}
          aria-hidden="true"
          className="absolute inset-0 w-full h-full pointer-events-none opacity-65"
        />

        <div
          ref={heroIntroRef}
          className="relative z-10 max-w-6xl mx-auto w-full px-5 sm:px-8 my-auto py-8 sm:py-12"
        >
          <div className="mb-7 hero-intro-item">
            <div className="inline-flex items-center gap-2.5 px-4 py-1.5 rounded-full forts-glass-dark text-[11px] font-mono tracking-[0.14em] text-[#FAF7F2]/90 uppercase">
              <span className="w-1.5 h-1.5 rounded-full bg-[#C2A06B]" />
              Bustos, Bulacan
            </div>
          </div>

          <div className="grid lg:grid-cols-12 gap-10 lg:gap-12 items-end">
            <div className="lg:col-span-7">
              <h1 className="hero-intro-item font-brand-serif font-light text-[clamp(3.25rem,14vw,6.6rem)] sm:text-[clamp(2.35rem,6vw,5.4rem)] tracking-[-0.02em] leading-[1.03] text-[#FAF7F2]">
                The Forts{' '}
                <TextType
                  text="Riverside"
                  className="block italic text-[#C2A06B] sm:inline"
                />
              </h1>
              <p className="hero-intro-item mt-6 text-sm sm:text-lg text-[#FAF7F2]/85 max-w-xl leading-relaxed font-light">
                Reserve the <strong className="font-medium text-[#FAF7F2]">Whole Resort Exclusively</strong>{' '}
                for your family and barkada, or celebrate{' '}
                <strong className="font-medium text-[#FAF7F2]">Private Events</strong> riverside.
              </p>

              <div className="hero-intro-item mt-9 flex flex-wrap items-center gap-2 sm:gap-3.5">
                <a
                  href="#booking-calendar"
                  className="inline-flex items-center gap-2.5 px-3 sm:px-6 py-3.5 rounded-full bg-[#FAF7F2] text-[#102E46] text-sm font-semibold whitespace-nowrap hover:bg-[#C2A06B] transition-all shadow-lg shadow-[#102E46]/30"
                >
                  See Availability
                  <ArrowRight className="w-4 h-4" />
                </a>
                <a
                  href="#rooms"
                  className="inline-flex items-center gap-2 px-3 sm:px-6 py-3.5 rounded-full forts-glass-dark text-[#FAF7F2] text-sm font-medium whitespace-nowrap hover:bg-[#FAF7F2]/15 transition-all"
                >
                  Explore our Rooms
                </a>
              </div>

              <div className="hero-intro-item mt-7 inline-flex items-center gap-2 text-xs font-mono tracking-[0.12em] uppercase text-[#FAF7F2]/75">
                <ChevronDown className="w-4 h-4 text-[#C2A06B]" />
                Scroll down
              </div>
            </div>
          </div>
        </div>

        {/* Subtle Horizontal Marquee Strip in Warm Sand (#F4EFE6) */}
        <div className="relative z-10 border-t border-[#E6DDD0] bg-[#F4EFE6] text-[#102E46] py-3.5 overflow-hidden">
          <div className="marquee-track flex items-center gap-10 text-xs font-mono tracking-[0.16em] uppercase whitespace-nowrap">
            {[0, 1].map((copyIndex) => (
              <div key={copyIndex} className="flex items-center gap-10">
                <span>{fillPrices(activeBanner.highlight, sitePrices)}</span>
                <span className="text-[#9E7D4E]">✦</span>
                <span>{fillPrices(activeBanner.subtext1, sitePrices)}</span>
                <span className="text-[#9E7D4E]">✦</span>
                <span>{fillPrices(activeBanner.subtext2, sitePrices)}</span>
                <span className="text-[#9E7D4E]">✦</span>
              </div>
            ))}
          </div>
        </div>
        </div>
      </section>

      {/* ========================================================================
          EDITORIAL 2-STEP LIVE RESERVATION CALCULATOR
      ======================================================================== */}
      <section
        id="booking-calendar"
        className="py-20 sm:py-28 bg-[#FAF7F2] text-[#102E46] px-5 sm:px-8"
      >
        <div className="max-w-6xl mx-auto">
          <div className="max-w-2xl mb-12 reveal">
            <span className="font-mono text-xs uppercase tracking-[0.2em] text-[#9E7D4E]">
              Simple 2-Step Reservation
            </span>
            <h2 className="mt-3 font-brand-serif text-4xl sm:text-5xl font-medium tracking-[-0.015em] text-[#102E46] leading-[1.08]">
              Plan Your Riverside Stay
            </h2>
            <p className="mt-4 text-[#102E46]/75 text-sm sm:text-base leading-relaxed">
              Tell us what kind of visit you’re planning, see which dates are free, and add your
              guest count—we’ll automatically match the right package and rooms for your group.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
            {/* LEFT 7 COLUMNS: STEP CANVAS */}
            <div className="lg:col-span-7 space-y-6">
              <div
                id="booking-stepper"
                className="flex flex-wrap items-center gap-3 text-xs font-semibold scroll-mt-24 sm:scroll-mt-20"
              >
                {[1, 2].map((step) => (
                  <Fragment key={step}>
                    {step === 2 && <span className="font-mono text-[#9E7D4E]">→</span>}
                    <button
                      type="button"
                      onClick={() => setWizardStep(step)}
                      className={`flex items-center gap-2 rounded-full px-4 py-2.5 transition-all cursor-pointer ${
                        wizardStep === step
                          ? 'bg-[#102E46] text-[#FAF7F2] shadow-sm'
                          : 'bg-white text-[#102E46]/75 border border-[#E6DDD0] hover:border-[#102E46]'
                      }`}
                    >
                      <span
                        className={`font-mono ${
                          wizardStep === step ? 'text-[#C2A06B]' : 'text-[#9E7D4E]'
                        }`}
                      >
                        {step}
                      </span>
                      {step === 1 ? 'Visit Dates & Guests' : 'Room & Extras'}
                    </button>
                  </Fragment>
                ))}
              </div>

              {/* --- STEP 1: VISIT, SCHEDULE, GUESTS & DATES --- */}
              {wizardStep === 1 && (
                <div className="space-y-6 animate-step-enter">
                  <div className="rounded-3xl border border-[#E6DDD0] bg-white p-6 shadow-sm space-y-5">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="font-brand-serif text-2xl font-medium text-[#102E46]">
                          What kind of visit are you planning?
                        </h3>
                        {!visitCollapsed && (
                          <p className="text-xs text-[#102E46]/65 mt-1">
                            Choose between an exclusive family/barkada resort stay or a large event
                            celebration.
                          </p>
                        )}
                      </div>
                      {visitCollapsed && (
                        <button
                          type="button"
                          onClick={() => setOpenPicker('visit')}
                          className="text-xs font-bold text-[#3C6E91] underline underline-offset-4 cursor-pointer shrink-0"
                        >
                          Change
                        </button>
                      )}
                    </div>

                    <div className={bothCollapsed ? 'grid grid-cols-2 gap-3 sm:gap-4' : 'space-y-6'}>
                      <div
                        className={`grid grid-cols-1 ${visitCollapsed ? '' : 'sm:grid-cols-2'} gap-4`}
                      >
                        {BOOKING_TYPES.filter(
                          (t) => !visitCollapsed || t.id === selectedBookingType
                        ).map((type) => {
                          const Icon = type.icon;
                          const isSelected = occasionChosen && selectedBookingType === type.id;
                          return (
                            <button
                              key={type.id}
                              type="button"
                              onClick={() =>
                                visitCollapsed
                                  ? setOpenPicker('visit')
                                  : (handleSwitchBookingType(type.id), setOpenPicker(null))
                              }
                              className={`text-left h-full ${
                                visitCollapsed ? 'p-3.5 sm:p-4 justify-center' : 'p-5 justify-between'
                              } rounded-2xl transition-all cursor-pointer flex flex-col ${
                                isSelected
                                  ? 'border-2 border-[#102E46] bg-[#F4EFE6]/60'
                                  : 'border border-[#E6DDD0] bg-white hover:border-[#3C6E91]'
                              }`}
                            >
                              {visitCollapsed ? (
                                <div className="flex items-center gap-2.5 sm:gap-3">
                                  <span className="w-9 h-9 rounded-xl bg-[#102E46] text-[#C2A06B] flex items-center justify-center shrink-0">
                                    <Icon className="w-4 h-4" />
                                  </span>
                                  <h4 className="font-brand-serif text-lg sm:text-xl font-medium text-[#102E46] leading-tight">
                                    {type.title}
                                  </h4>
                                </div>
                              ) : (
                                <div>
                                  <div className="flex items-center justify-between mb-3">
                                    <span
                                      className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                                        isSelected
                                          ? 'bg-[#102E46] text-[#C2A06B]'
                                          : 'bg-[#F4EFE6] text-[#102E46]'
                                      }`}
                                    >
                                      <Icon className="w-4 h-4" />
                                    </span>
                                    <span
                                      className={`font-mono text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-full ${
                                        isSelected
                                          ? 'bg-[#102E46] text-[#FAF7F2]'
                                          : 'bg-[#F4EFE6] text-[#9E7D4E]'
                                      }`}
                                    >
                                      {type.badge}
                                    </span>
                                  </div>
                                  <h4 className="font-brand-serif text-xl font-medium text-[#102E46]">
                                    {type.title}
                                  </h4>
                                  <p className="mt-1.5 text-xs text-[#102E46]/70 leading-relaxed">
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
                            <div className="flex items-center justify-between gap-3 mb-3">
                              <h4 className="font-brand-serif text-2xl font-medium text-[#102E46]">
                                {choiceCollapsed ? 'Selected' : 'Select'}{' '}
                                {selectedBookingType === 'resort' ? 'Schedule' : 'Celebration'}
                              </h4>
                              {choiceCollapsed && (
                                <button
                                  type="button"
                                  onClick={() => setOpenPicker('choice')}
                                  className="text-xs font-bold text-[#3C6E91] underline underline-offset-4 cursor-pointer shrink-0"
                                >
                                  Change
                                </button>
                              )}
                            </div>
                          )}

                          {selectedBookingType === 'resort' ? (
                            <div
                              className={`grid grid-cols-1 ${
                                choiceCollapsed ? 'h-full' : 'sm:grid-cols-3'
                              } gap-3`}
                            >
                              {[
                                {
                                  id: 'day',
                                  label: 'Day Tour',
                                  sub: '8AM–5PM · 9 Hrs'
                                },
                                {
                                  id: 'night',
                                  label: 'Night Tour',
                                  sub: '8PM–5AM · 9 Hrs'
                                },
                                {
                                  id: 'overnight',
                                  label: '22-Hr Overnight',
                                  sub: '2PM–12NN · 22 Hrs'
                                }
                              ]
                                .filter((m) => !choiceCollapsed || m.id === resortScheduleMode)
                                .map((m) => {
                                  const active = scheduleChosen && resortScheduleMode === m.id;
                                  const taken = freeOnPickedDate && !freeOnPickedDate.includes(m.id);
                                  return (
                                    <button
                                      key={m.id}
                                      type="button"
                                      disabled={taken}
                                      onClick={() =>
                                        choiceCollapsed
                                          ? setOpenPicker('choice')
                                          : (handleSwitchScheduleMode(m.id), setOpenPicker(null))
                                      }
                                      className={`h-full p-4 rounded-2xl text-left transition-all ${
                                        choiceCollapsed ? 'flex flex-col justify-center' : ''
                                      } ${
                                        taken
                                          ? 'bg-slate-50 text-slate-400 border border-slate-200 cursor-not-allowed'
                                          : active
                                          ? 'border-2 border-[#102E46] bg-[#F4EFE6]/60 cursor-pointer'
                                          : 'border border-[#E6DDD0] hover:border-[#3C6E91] cursor-pointer'
                                      }`}
                                    >
                                      <div className="font-semibold text-sm text-[#102E46]">
                                        {m.label}
                                      </div>
                                      <div className="font-mono text-[11px] text-[#102E46]/60 mt-0.5">
                                        {taken ? 'Booked on this date' : m.sub}
                                      </div>
                                    </button>
                                  );
                                })}
                            </div>
                          ) : (
                            <div
                              className={`grid grid-cols-1 ${
                                choiceCollapsed ? 'h-full' : 'sm:grid-cols-3'
                              } gap-2.5`}
                            >
                              {activePackages
                                .filter(
                                  (p) =>
                                    p.category === 'events' &&
                                    (!choiceCollapsed || p.id === selectedPackage.id)
                                )
                                .map((evPkg) => {
                                  const active = selectedPackage.id === evPkg.id;
                                  return (
                                    <button
                                      key={evPkg.id}
                                      type="button"
                                      onClick={() =>
                                        choiceCollapsed
                                          ? setOpenPicker('choice')
                                          : (setSelectedEventPkgId(evPkg.id),
                                            setEventPicked(true),
                                            setOpenPicker(null))
                                      }
                                      className={`h-full p-3.5 rounded-2xl text-left transition-all cursor-pointer ${
                                        choiceCollapsed ? 'flex flex-col justify-center' : ''
                                      } ${
                                        active
                                          ? 'border-2 border-[#102E46] bg-[#F4EFE6]/60'
                                          : 'border border-[#E6DDD0] hover:border-[#3C6E91]'
                                      }`}
                                    >
                                      <p className="font-semibold text-xs sm:text-sm text-[#102E46]">
                                        {evPkg.shortName}
                                      </p>
                                      <p className="font-mono text-[11px] text-[#102E46]/60 mt-0.5">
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
                  </div>

                  {/* CALENDAR CARD */}
                  <div className="bg-white rounded-3xl p-6 border border-[#E6DDD0] shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                      <div>
                        <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#9E7D4E]">
                          Selected Stay
                        </span>
                        <h3 className="font-brand-serif text-2xl font-medium text-[#102E46]">
                          {checkInDateKey
                            ? stayPicked && selectedPackage.isOvernightMultiDay
                              ? `${formatSlashDate(checkInDateKey)} (2PM) → ${formatSlashDate(
                                  checkOutDateKey
                                )} (12NN) · ${priceBreakdown.nightsCount} Night${
                                  priceBreakdown.nightsCount > 1 ? 's' : ''
                                }`
                              : `${formatSlashDate(checkInDateKey)}${
                                  stayPicked ? ` · ${selectedPackage.timeLabel}` : ''
                                }`
                            : 'Tap your check-in date'}
                        </h3>
                      </div>

                      <div className="relative flex w-full items-center justify-center gap-2 md:w-auto md:justify-end">
                        {selectedDates.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedDates([])}
                            className="absolute left-0 text-xs font-semibold text-[#3C6E91] underline underline-offset-4 cursor-pointer md:static md:mr-2"
                          >
                            Clear
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            currentMonth === 0
                              ? (setCurrentMonth(11), setCurrentYear((y) => y - 1))
                              : setCurrentMonth((m) => m - 1)
                          }
                          className="w-8 h-8 rounded-full border border-[#E6DDD0] flex items-center justify-center hover:bg-[#F4EFE6] transition-colors cursor-pointer"
                          aria-label="Previous Month"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        <span className="font-semibold text-sm min-w-[125px] text-center text-[#102E46] md:hidden">
                          {monthNames[currentMonth]} {currentYear}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            currentMonth === 11
                              ? (setCurrentMonth(0), setCurrentYear((y) => y + 1))
                              : setCurrentMonth((m) => m + 1)
                          }
                          className="w-8 h-8 rounded-full border border-[#E6DDD0] flex items-center justify-center hover:bg-[#F4EFE6] transition-colors cursor-pointer"
                          aria-label="Next Month"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div>
                        <div className="hidden md:flex h-8 items-center justify-center text-center font-semibold text-xs text-[#102E46]/70 mb-2">
                          {monthNames[currentMonth]} {currentYear}
                        </div>
                        {renderCleanMonthGrid(firstMonthCells)}
                      </div>
                      <div className="hidden md:block">
                        <div className="flex h-8 items-center justify-center text-center font-semibold text-xs text-[#102E46]/70 mb-2">
                          {monthNames[secondMonthYear.month]} {secondMonthYear.year}
                        </div>
                        {renderCleanMonthGrid(secondMonthCells)}
                      </div>
                    </div>

                    {(dateLimitNotice || bootstrapError) && (
                      <div
                        id="partly-booked-banner"
                        className="mt-4 px-4 py-2.5 rounded-xl bg-[#FEF3C7] border border-[#B47B1B]/25 text-xs text-[#B47B1B] font-medium flex items-center gap-2"
                      >
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{dateLimitNotice || bootstrapError}</span>
                      </div>
                    )}

                    <div className="mt-5 pt-4 border-t border-[#E6DDD0] flex flex-wrap items-center gap-5 text-xs text-[#102E46]/70">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full border border-[#102E46]/35 bg-white" />
                        Available
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#B47B1B]" />
                        Partly booked (tap to see free slot)
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#C05656]" />
                        Fully booked
                      </span>
                    </div>
                  </div>

                  {/* GUEST COUNT CARD */}
                  {occasionChosen && (
                    <div className="bg-white rounded-3xl p-6 border border-[#E6DDD0] shadow-sm space-y-5">
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="font-brand-serif text-2xl font-medium text-[#102E46]">
                            Guest Count
                          </div>
                          <div className="text-xs text-[#102E46]/60">
                            {selectedBookingType === 'events'
                              ? 'Events start at 31 guests up to 100+ guests'
                              : 'Auto-matches the right package & included rooms'}
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              setGuestsChosen(true);
                              setGuestCount((c) =>
                                Math.max(selectedBookingType === 'events' ? 31 : 1, c - 1)
                              );
                            }}
                            className="w-8 h-8 rounded-full border border-[#E6DDD0] flex items-center justify-center hover:bg-[#102E46] hover:text-[#FAF7F2] transition-colors cursor-pointer"
                            aria-label="Decrease guests"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="font-mono text-lg font-semibold w-10 text-center text-[#102E46] tabular-nums">
                            {guestCount}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setGuestsChosen(true);
                              setGuestCount((c) =>
                                Math.min(selectedPackage.maxPax + MAX_ADDITIONAL_HEADS, c + 1)
                              );
                            }}
                            className="w-8 h-8 rounded-full border border-[#E6DDD0] flex items-center justify-center hover:bg-[#102E46] hover:text-[#FAF7F2] transition-colors cursor-pointer"
                            aria-label="Increase guests"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {selectedBookingType === 'resort' && (
                        <div>
                          <input
                            type="range"
                            aria-label="Guest count"
                            min={1}
                            max={maxSliderGuests}
                            value={guestCount}
                            onChange={(event) => {
                              setGuestsChosen(true);
                              setGuestCount(Number(event.target.value));
                            }}
                            style={{
                              background: `linear-gradient(90deg, #102E46 0%, #102E46 ${sliderFillPercent}%, #E6DDD0 ${sliderFillPercent}%, #E6DDD0 100%)`
                            }}
                            className="forts-range-slider w-full"
                          />
                          <div className="flex justify-between text-[11px] font-mono text-[#102E46]/50 mt-1.5">
                            <span>1 Guest</span>
                            <span>{maxSliderGuests} Guests</span>
                          </div>
                          <div className="mt-3 flex flex-wrap gap-2">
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
                                className={`px-3 py-1 rounded-full text-[11px] font-medium border transition-all cursor-pointer ${
                                  guestsChosen && guestCount === preset.pax
                                    ? 'bg-[#102E46] text-[#FAF7F2] border-[#102E46]'
                                    : 'bg-[#F4EFE6] text-[#102E46] border-[#E6DDD0] hover:bg-[#102E46] hover:text-[#FAF7F2]'
                                }`}
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {checkInDateKey && !priceBreakdown.available && (
                        <div className="p-3.5 rounded-xl bg-[#FEF3C7] border border-[#B47B1B]/25 text-[#B47B1B] text-xs flex flex-wrap items-center gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0" />
                          <span className="flex-1 min-w-[180px]">
                            {formatReadableDate(checkInDateKey)} is not free for{' '}
                            {selectedBookingType === 'events' ? 'an event' : 'this schedule'}.
                            Please choose another date.
                          </span>
                        </div>
                      )}

                      <div className="pt-2 flex justify-end">
                        <button
                          type="button"
                          disabled={!(stayPicked && occasionChosen)}
                          onClick={() => {
                            setWizardStep(2);
                            window.requestAnimationFrame(() =>
                              document
                                .getElementById('booking-stepper')
                                ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                            );
                          }}
                          className={`inline-flex items-center gap-2 px-6 py-3 rounded-full text-xs font-semibold transition-all shadow-sm ${
                            stayPicked && occasionChosen
                              ? 'bg-[#102E46] text-[#FAF7F2] hover:bg-[#153B59] cursor-pointer'
                              : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                          }`}
                        >
                          {!occasionChosen
                            ? 'Choose Your Visit'
                            : !stayPicked
                            ? 'Pick a Date & Schedule'
                            : 'Continue to Room & Extras →'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* --- STEP 2: ROOM SELECTION, ADD-ONS & PROMO --- */}
              {wizardStep === 2 && (
                <div className="space-y-6 animate-step-enter">
                  {selectedPackage.isEvent ? (
                    <div className="bg-white rounded-3xl border border-[#E6DDD0] p-6 shadow-sm space-y-4">
                      <h3 className="font-brand-serif text-2xl font-medium text-[#102E46] flex items-center gap-2">
                        <PartyPopper className="w-5 h-5 text-[#9E7D4E]" />
                        Preferred Event Duration (Setup &amp; Cleanup Included)
                      </h3>
                      <div className="grid grid-cols-1 gap-2.5">
                        {[...EVENT_CHOICES.map((c) => c.label), CUSTOM_EVENT].map((sched) => (
                          <button
                            key={sched}
                            type="button"
                            onClick={() => setEventTimePreference(sched)}
                            className={`px-4 py-3 rounded-2xl text-left text-xs font-semibold flex items-center justify-between cursor-pointer transition-all ${
                              eventTimePreference === sched
                                ? 'border-2 border-[#102E46] bg-[#F4EFE6]/60 text-[#102E46]'
                                : 'bg-white text-[#102E46] border border-[#E6DDD0] hover:border-[#3C6E91]'
                            }`}
                          >
                            <span>{sched}</span>
                            {eventTimePreference === sched && <Check className="w-4 h-4" />}
                          </button>
                        ))}
                      </div>
                      {eventTimePreference === CUSTOM_EVENT && (
                        <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E6DDD0] space-y-2">
                          <div className="grid grid-cols-2 gap-3">
                            {[
                              ['Start time', customEventStart, setCustomEventStart],
                              ['End time', customEventEnd, setCustomEventEnd]
                            ].map(([label, value, set]) => (
                              <label
                                key={label}
                                className="text-xs font-semibold text-[#102E46] space-y-1"
                              >
                                <span className="block">{label}</span>
                                <select
                                  value={value}
                                  onChange={(e) => set(e.target.value)}
                                  className="w-full px-3 py-2.5 text-sm bg-white rounded-xl border border-[#E6DDD0] text-[#102E46]"
                                >
                                  {EVENT_TIME_OPTIONS.map((o) => (
                                    <option key={o.value} value={o.value}>
                                      {o.label}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            ))}
                          </div>
                          <p
                            className={`text-xs ${
                              eventTimes.valid ? 'text-[#102E46]/70' : 'text-[#C05656] font-semibold'
                            }`}
                          >
                            {eventTimes.valid
                              ? `${eventTimes.hours} hours${
                                  eventTimes.nextDay ? ' (ends the next day)' : ''
                                }`
                              : `An event can be 1 to ${MAX_EVENT_HOURS} hours long. Please change the start or end time.`}
                          </p>
                        </div>
                      )}
                      {eventClash && (
                        <div
                          role="alert"
                          className="p-3 rounded-xl bg-[#FDE8E8] border border-[#C05656]/30 text-[#C05656] text-xs flex items-start gap-2"
                        >
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>
                            Your event hours run until{' '}
                            {EVENT_TIME_OPTIONS.find((o) => o.value === eventTimes.end)?.label} on{' '}
                            {formatReadableDate(eventTimes.checkOutDate)}, which conflicts with
                            another booking. Please choose an earlier end time or another date.
                          </span>
                        </div>
                      )}
                      <p className="text-xs text-[#102E46]/65">
                        <span className="font-semibold text-[#102E46]">Note:</span> Our rooms and
                        beds can accommodate a maximum of 30 guests only.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="bg-white rounded-3xl border border-[#E6DDD0] p-6 shadow-sm">
                        <RoomAddonSelector
                          rooms={activeRoomsData}
                          includedIds={includedRoomIds}
                          addedIds={effectiveAddedRooms}
                          nightsCount={Math.max(1, priceBreakdown.nightsCount)}
                          onToggle={toggleRoom}
                        />
                      </div>

                      {/* OPTIONAL ADD-ONS */}
                      <div className="bg-white rounded-3xl border border-[#E6DDD0] shadow-sm overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setShowOptionalExtras(!showOptionalExtras)}
                          className="w-full p-6 text-left flex items-center justify-between gap-2 hover:bg-[#FAF7F2]/60 cursor-pointer transition-colors"
                        >
                          <div>
                            <span className="font-brand-serif text-2xl font-medium text-[#102E46] flex items-center gap-2">
                              Optional Add-Ons
                            </span>
                            <p className="text-xs text-[#102E46]/65 mt-0.5">
                              No corkage on outside food! Tap to customize LPG, mattresses, or
                              extended hours.
                            </p>
                          </div>
                          {showOptionalExtras ? (
                            <ChevronUp className="w-5 h-5 text-[#102E46]/60" />
                          ) : (
                            <ChevronDown className="w-5 h-5 text-[#102E46]/60" />
                          )}
                        </button>

                        {showOptionalExtras && (
                          <div className="px-6 pb-6 pt-3 border-t border-[#E6DDD0] space-y-3 text-xs sm:text-sm">
                            {offeredAddons.map((item) => {
                              const qty = effectiveAddonQty[item.itemKey] || 0;
                              const unit = item.per === 'night' ? '/night' : '';
                              return (
                                <div
                                  key={item.itemKey}
                                  className="flex items-center justify-between gap-3 p-4 rounded-2xl border border-[#E6DDD0]"
                                >
                                  <div className="min-w-0">
                                    <p className="text-sm font-semibold text-[#102E46]">
                                      {item.label}
                                    </p>
                                    <p className="text-xs text-[#102E46]/60">
                                      +{formatPHP(item.unitPrice)}
                                      {unit}
                                    </p>
                                  </div>
                                  {item.maxQty === 1 ? (
                                    <button
                                      type="button"
                                      aria-pressed={qty > 0}
                                      onClick={() => setAddon(item.itemKey, qty ? 0 : 1)}
                                      className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border cursor-pointer shrink-0 transition-all ${
                                        qty
                                          ? 'bg-[#102E46] text-[#FAF7F2] border-[#102E46]'
                                          : 'bg-[#FAF7F2] text-[#102E46] border-[#E6DDD0] hover:border-[#102E46]'
                                      }`}
                                    >
                                      {qty
                                        ? '✓ Added'
                                        : `+ Add (${formatPHP(item.unitPrice)}${unit})`}
                                    </button>
                                  ) : (
                                    <div className="flex items-center gap-3 shrink-0">
                                      <button
                                        type="button"
                                        aria-label={`Remove one ${item.label}`}
                                        onClick={() => setAddon(item.itemKey, qty - 1)}
                                        className="w-7 h-7 rounded-full border border-[#E6DDD0] flex items-center justify-center hover:bg-[#102E46] hover:text-[#FAF7F2] cursor-pointer"
                                      >
                                        −
                                      </button>
                                      <span className="font-mono text-sm w-5 text-center text-[#102E46] tabular-nums">
                                        {qty}
                                      </span>
                                      <button
                                        type="button"
                                        aria-label={`Add one ${item.label}`}
                                        onClick={() =>
                                          setAddon(item.itemKey, Math.min(item.maxQty, qty + 1))
                                        }
                                        className="w-7 h-7 rounded-full border border-[#E6DDD0] flex items-center justify-center hover:bg-[#102E46] hover:text-[#FAF7F2] cursor-pointer"
                                      >
                                        +
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })}

                            <div className="flex items-center justify-between p-4 rounded-2xl border border-[#E6DDD0]">
                              <div>
                                <div className="text-sm font-semibold text-[#102E46]">
                                  Extended Stay Hours
                                </div>
                                <div className="text-xs text-[#102E46]/60">
                                  +{formatPHP(selectedPackage.extendedHourRate || 500)}/hr (max 2 hrs)
                                </div>
                              </div>
                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => setExtendedHours((h) => Math.max(0, h - 1))}
                                  className="w-7 h-7 rounded-full border border-[#E6DDD0] flex items-center justify-center hover:bg-[#102E46] hover:text-[#FAF7F2] cursor-pointer"
                                >
                                  −
                                </button>
                                <span className="font-mono text-sm w-5 text-center text-[#102E46] tabular-nums">
                                  {extendedHours}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setExtendedHours((h) => Math.min(2, h + 1))}
                                  className="w-7 h-7 rounded-full border border-[#E6DDD0] flex items-center justify-center hover:bg-[#102E46] hover:text-[#FAF7F2] cursor-pointer"
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* PROMO CODE BOX */}
                      {promoSystemEnabled && (
                        <div className="bg-white rounded-3xl border border-[#E6DDD0] p-6 shadow-sm space-y-3">
                          <div className="flex items-center justify-between">
                            <h3 className="font-brand-serif text-2xl font-medium text-[#102E46]">
                              Resort Promos
                            </h3>
                            <span className="font-mono text-[10px] uppercase tracking-wider text-[#9E7D4E]">
                              Seasonal Offers
                            </span>
                          </div>
                          <p className="text-xs text-[#102E46]/65">
                            Follow{' '}
                            <span className="font-semibold text-[#3C6E91]">
                              facebook.com/theforts.ph
                            </span>{' '}
                            for seasonal weekday and barkada promo codes.
                          </p>
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={promoCodeInput}
                              onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                              placeholder="Enter promo code"
                              className="flex-1 px-4 py-2.5 rounded-xl border border-[#E6DDD0] text-sm focus:outline-none focus:border-[#102E46] uppercase font-mono text-[#102E46]"
                            />
                            {appliedPromo ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setAppliedPromo(null);
                                  setPromoCodeInput('');
                                  setPromoFeedback('');
                                }}
                                className="px-5 py-2.5 rounded-xl bg-[#FDE8E8] text-[#C05656] text-xs font-semibold cursor-pointer"
                              >
                                Remove
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => applyPromoCodeByString(promoCodeInput)}
                                className="px-5 py-2.5 rounded-xl bg-[#102E46] text-[#FAF7F2] text-xs font-semibold hover:bg-[#153B59] transition-colors cursor-pointer"
                              >
                                Apply
                              </button>
                            )}
                          </div>
                          {promoFeedback && (
                            <p
                              className={`text-xs font-semibold ${
                                appliedPromo ? 'text-[#26547C]' : 'text-[#C05656]'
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
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full border border-[#E6DDD0] bg-white text-[#102E46] text-xs font-semibold hover:border-[#102E46] transition-all cursor-pointer"
                    >
                      ← Back to Visit Dates &amp; Guests
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* RIGHT 5 COLUMNS: STICKY DEEP MARITIME NAVY STAY SUMMARY */}
            <div className="lg:col-span-5 lg:sticky lg:top-24">
              <div className="bg-[#102E46] text-[#FAF7F2] rounded-3xl p-6 sm:p-7 shadow-2xl border border-[#FAF7F2]/10">
                <div className="flex items-center justify-between pb-4 border-b border-[#FAF7F2]/15">
                  <div>
                    <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#C2A06B]">
                      Your Stay Summary
                    </span>
                    <h3 className="font-brand-serif text-2xl text-[#FAF7F2] mt-0.5">
                      {stayPicked ? selectedPackage.name : 'Start with your dates'}
                    </h3>
                  </div>
                  {occasionChosen && (
                    <span className="font-mono text-[10px] uppercase px-2.5 py-1 rounded-full bg-[#C2A06B]/20 text-[#C2A06B] border border-[#C2A06B]/40">
                      {guestCount} Pax
                    </span>
                  )}
                </div>

                <div className="py-4 space-y-2.5 text-xs border-b border-[#FAF7F2]/15 tabular-nums">
                  <div className="flex justify-between gap-4">
                    <span className="text-[#FAF7F2]/65">Selected Date</span>
                    <span className="font-medium text-[#FAF7F2] text-right">
                      {checkInDateKey
                        ? stayPicked && selectedPackage.isOvernightMultiDay
                          ? `${formatReadableDate(checkInDateKey)} → ${formatReadableDate(
                              checkOutDateKey
                            )}`
                          : formatReadableDate(checkInDateKey)
                        : 'Select on Step 1'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span className="text-[#FAF7F2]/65">Schedule</span>
                    <span className="font-medium text-[#FAF7F2] text-right">
                      {!stayPicked
                        ? 'Pick date & schedule'
                        : selectedPackage.isEvent
                        ? eventTimes.label
                        : priceBreakdown.stayDurationLabel}
                    </span>
                  </div>
                  {stayPicked && !selectedPackage.isEvent && includedRoomNames && (
                    <div className="flex justify-between items-start gap-4">
                      <span className="text-[#FAF7F2]/65 shrink-0">Included Rooms</span>
                      <span className="font-medium text-[#C2A06B] text-right">
                        {includedRoomNames}
                      </span>
                    </div>
                  )}
                </div>

                {stayPicked && !selectedPackage.isEvent && (
                  <>
                    <div className="py-4 space-y-2 text-xs border-b border-[#FAF7F2]/15 tabular-nums">
                      {priceBreakdown.nightlyDetails.map((n) => (
                        <div key={n.dateKey} className="flex justify-between text-[#FAF7F2]/90">
                          <span>
                            {selectedPackage.isOvernightMultiDay
                              ? `Night ${n.nightNumber} (${formatReadableDate(n.dateKey)})`
                              : n.tierLabel}
                          </span>
                          <span className="font-mono">{formatPHP(n.rate)}</span>
                        </div>
                      ))}

                      {priceBreakdown.roomLines.map((r) => (
                        <div key={r.id} className="flex justify-between text-[#FAF7F2]/80">
                          <span>Extra Room: {r.name}</span>
                          <span className="font-mono">+{formatPHP(r.amount)}</span>
                        </div>
                      ))}

                      {priceBreakdown.excessFee > 0 && (
                        <div className="flex justify-between text-[#FAF7F2]/80">
                          <span>Extra Guests ({priceBreakdown.excessGuests} pax)</span>
                          <span className="font-mono">+{formatPHP(priceBreakdown.excessFee)}</span>
                        </div>
                      )}

                      {priceBreakdown.addonLines.map((a) => (
                        <div key={a.key} className="flex justify-between text-[#FAF7F2]/80">
                          <span>
                            {a.label} × {a.qty}
                            {a.nights > 1 ? ` (${a.nights} nights)` : ''}
                          </span>
                          <span className="font-mono">+{formatPHP(a.amount)}</span>
                        </div>
                      ))}

                      {priceBreakdown.extendedFee > 0 && (
                        <div className="flex justify-between text-[#FAF7F2]/80">
                          <span>Extended Hours ({extendedHours}h)</span>
                          <span className="font-mono">+{formatPHP(priceBreakdown.extendedFee)}</span>
                        </div>
                      )}

                      {priceBreakdown.promoDiscount > 0 && appliedPromo && (
                        <div className="flex justify-between text-[#C2A06B]">
                          <span>Promo ({appliedPromo.code})</span>
                          <span className="font-mono">
                            −{formatPHP(priceBreakdown.promoDiscount)}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="py-4 space-y-2 tabular-nums">
                      <div className="flex items-baseline justify-between">
                        <span className="text-sm text-[#FAF7F2]/80">Estimated Total</span>
                        <span className="font-mono text-2xl font-semibold text-[#FAF7F2]">
                          {priceBreakdown.available ? formatPHP(priceBreakdown.total) : '—'}
                        </span>
                      </div>

                      {priceBreakdown.available && (
                        <div className="p-3.5 rounded-2xl bg-[#153B59]/80 border border-[#FAF7F2]/15 space-y-1.5 text-xs">
                          <div className="flex justify-between text-[#C2A06B] font-semibold">
                            <span>50% Down Payment (GCash / BDO)</span>
                            <span className="font-mono">
                              {formatPHP(priceBreakdown.downPayment50)}
                            </span>
                          </div>
                          <div className="flex justify-between text-[#FAF7F2]/70">
                            <span>50% Balance Upon Arrival</span>
                            <span className="font-mono">
                              {formatPHP(priceBreakdown.arrivalBalance50)}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}

                <button
                  type="button"
                  disabled={!readyToHold}
                  onClick={openBookingModal}
                  className={`mt-2 w-full py-3.5 rounded-full text-xs font-semibold uppercase tracking-[0.12em] transition-all shadow-lg ${
                    readyToHold
                      ? 'bg-[#FAF7F2] text-[#102E46] hover:bg-[#C2A06B] cursor-pointer'
                      : 'bg-[#FAF7F2]/10 text-[#FAF7F2]/40 border border-[#FAF7F2]/10 cursor-not-allowed'
                  }`}
                >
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
                    : 'Lock 24-Hour Hold & Generate Gate Pass'}
                </button>
                <p className="mt-3 text-[11px] text-center text-[#FAF7F2]/60">
                  24-hour reservation hold · Zero corkage on outside food &amp; drinks.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================
          4 RELAXING ROOMS (SOFT SAND #F4EFE6)
      ======================================================================== */}
      <section
        id="rooms"
        className="bg-[#F4EFE6] text-[#102E46] py-20 sm:py-28 px-5 sm:px-8 border-t border-[#E6DDD0]"
      >
        <div className="max-w-6xl mx-auto">
          <div className="max-w-2xl mb-12 reveal">
            <span className="font-mono text-xs uppercase tracking-[0.2em] text-[#9E7D4E]">
              Air-Conditioned Comfort · Add Extra Rooms
            </span>
            <h2 className="mt-3 font-brand-serif text-4xl sm:text-5xl font-medium tracking-[-0.015em] text-[#102E46]">
              Our 4 Relaxing Rooms
            </h2>
            <p className="mt-3 text-sm text-[#102E46]/75">
              Every package comes with its rooms included. Add any other room from{' '}
              <span className="font-mono font-semibold text-[#26547C]">
                {fillPrices('{roomFrom}', sitePrices)}
              </span>
              /night.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {activeRoomsData.map((room) => {
              const lockedForCurrentPax =
                selectedBookingType === 'resort' && guestCount > room.maxPax;

              return (
                <div
                  key={room.id}
                  className="reveal rounded-3xl overflow-hidden bg-white border border-[#E6DDD0] shadow-sm flex flex-col justify-between group hover:border-[#102E46]/40 transition-all"
                >
                  <div>
                    <div className="relative aspect-[16/9] overflow-hidden bg-[#F4EFE6]">
                      <SmartResortImage
                        uploadedSrc={room.uploadedSrc}
                        localSrc={room.localSrc}
                        fallbackSrc={room.image}
                        alt={room.name}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700"
                      />
                      <span className="absolute top-4 left-4 px-3.5 py-1.5 rounded-full bg-[#102E46] text-[#FAF7F2] text-xs font-semibold shadow-md">
                        {room.capacity}
                      </span>
                    </div>

                    <div className="p-6">
                      <div className="flex items-baseline justify-between gap-2">
                        <h3 className="font-brand-serif text-2xl font-semibold text-[#102E46]">
                          {room.name}
                        </h3>
                        <span className="font-mono text-[10px] uppercase tracking-wider text-[#9E7D4E] font-semibold">
                          {room.subtitle}
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-[#102E46]/75 leading-relaxed">
                        {room.tagline}
                      </p>

                      <div className="mt-4 flex flex-wrap gap-2">
                        {room.beds.map((bed, idx) => (
                          <span
                            key={idx}
                            className="px-3 py-1 rounded-full bg-[#FAF7F2] border border-[#E6DDD0] text-[11px] font-medium text-[#102E46]"
                          >
                            {bed}
                          </span>
                        ))}
                        {room.cr && (
                          <span className="px-3 py-1 rounded-full bg-[#FAF7F2] border border-[#E6DDD0] text-[11px] font-medium text-[#102E46]">
                            {room.cr}
                          </span>
                        )}
                      </div>

                      {room.features?.[0] && (
                        <p className="mt-4 text-[11px] text-[#26547C] font-medium">
                          ✓ {fillPrices(room.features[0], sitePrices)}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="px-6 pb-6">
                    <button
                      type="button"
                      disabled={lockedForCurrentPax}
                      onClick={() => handleBookRoomCard(room)}
                      className={`w-full py-2.5 rounded-full text-xs font-semibold transition-all ${
                        lockedForCurrentPax
                          ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                          : 'bg-[#102E46] text-[#FAF7F2] hover:bg-[#153B59] cursor-pointer'
                      }`}
                    >
                      {lockedForCurrentPax
                        ? `Max ${room.maxPax} Pax (You set ${guestCount})`
                        : 'Book This Room / Add to Stay →'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ========================================================================
          EXCLUSIVE RESORT PACKAGES (WARM CREAM #FAF7F2)
      ======================================================================== */}
      <section
        id="packages"
        className="bg-[#FAF7F2] text-[#102E46] py-20 sm:py-28 px-5 sm:px-8 border-t border-[#E6DDD0]"
      >
        <div className="max-w-6xl mx-auto">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12 reveal">
            <div>
              <span className="font-mono text-xs uppercase tracking-[0.2em] text-[#9E7D4E]">
                Transparent Rates · Zero Corkage
              </span>
              <h2 className="mt-3 font-brand-serif text-4xl sm:text-5xl font-medium tracking-[-0.015em] text-[#102E46]">
                Exclusive Resort Packages
              </h2>
            </div>

            <OptionToggleButton
              ariaLabel="Package rate period"
              options={[
                { value: 'weekday', label: 'Mon–Thu (Weekday)' },
                { value: 'weekend', label: 'Fri–Sun & Holidays' }
              ]}
              value={rateFocus}
              onChange={setRateFocus}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {activePackages
              .filter((p) => p.category === 'resort')
              .map((pkg) => {
                const isWknd = rateFocus === 'weekend';
                return (
                  <div
                    key={pkg.id}
                    className="reveal bg-white rounded-3xl p-6 border border-[#E6DDD0] shadow-sm flex flex-col justify-between hover:border-[#102E46] transition-all"
                  >
                    <div>
                      <div className="flex items-center justify-between text-[11px] font-mono text-[#9E7D4E] font-semibold mb-3">
                        <span>{pkg.paxLabel}</span>
                        <span>{pkg.timeLabel}</span>
                      </div>
                      <h3 className="font-brand-serif text-2xl font-medium text-[#102E46]">
                        {pkg.name}
                      </h3>
                      <p className="mt-2 text-xs text-[#102E46]/70 leading-relaxed">
                        {fillPrices(pkg.includedRooms, sitePrices)}
                      </p>

                      <div className="mt-5 pt-4 border-t border-[#E6DDD0] space-y-1.5 tabular-nums">
                        <div
                          className={`flex items-baseline justify-between ${
                            !isWknd ? 'text-[#102E46] font-semibold' : 'text-[#102E46]/50 text-xs'
                          }`}
                        >
                          <span className="text-xs">Mon–Thu</span>
                          <span className={`font-mono ${!isWknd ? 'text-xl' : 'text-sm'}`}>
                            {formatPHP(pkg.weekdayRate)}
                          </span>
                        </div>
                        <div
                          className={`flex items-baseline justify-between ${
                            isWknd ? 'text-[#102E46] font-semibold' : 'text-[#102E46]/50 text-xs'
                          }`}
                        >
                          <span className="text-xs">Fri–Sun &amp; Hol</span>
                          <span className={`font-mono ${isWknd ? 'text-xl' : 'text-sm'}`}>
                            {formatPHP(pkg.weekendRate)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => selectPackageFromCard(pkg)}
                      className="mt-6 w-full py-2.5 rounded-full bg-[#102E46] text-[#FAF7F2] text-xs font-semibold hover:bg-[#153B59] transition-all cursor-pointer"
                    >
                      Select Package &amp; Pick Dates
                    </button>
                  </div>
                );
              })}
          </div>
        </div>
      </section>

      {/* ========================================================================
          AMENITIES & SHARED SPACES — VILLA TOUR (DEEP NAVY + RIVER BLUE SCRIM)
      ======================================================================== */}
      <section id="amenities" className="bg-[#102E46] text-[#FAF7F2] py-20 sm:py-28 px-5 sm:px-8">
        <div className="max-w-6xl mx-auto">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12 reveal">
            <div>
              <span className="font-mono text-xs uppercase tracking-[0.2em] text-[#C2A06B]">
                Resort Photo Tour &amp; Facilities
              </span>
              <h2 className="mt-3 font-brand-serif text-4xl sm:text-5xl font-light tracking-[-0.015em]">
                Amenities &amp; Shared Spaces
              </h2>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  setActiveTourIndex(
                    (i) => (i - 1 + activeAmenities.length) % activeAmenities.length
                  )
                }
                aria-label="Previous Space"
                className="w-11 h-11 rounded-full forts-glass-dark flex items-center justify-center hover:bg-[#FAF7F2]/15 transition-colors cursor-pointer"
              >
                ←
              </button>
              <span className="font-mono text-xs tracking-widest text-[#C2A06B] px-2 tabular-nums">
                {String(activeTourIndex + 1).padStart(2, '0')} /{' '}
                {String(activeAmenities.length).padStart(2, '0')}
              </span>
              <button
                type="button"
                onClick={() => setActiveTourIndex((i) => (i + 1) % activeAmenities.length)}
                aria-label="Next Space"
                className="w-11 h-11 rounded-full forts-glass-dark flex items-center justify-center hover:bg-[#FAF7F2]/15 transition-colors cursor-pointer"
              >
                →
              </button>
            </div>
          </div>

          {currentTourItem && (
            <div
              key={currentTourItem.id}
              className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center animate-step-enter"
            >
              <button
                type="button"
                onClick={() => setActiveLightboxAmenity(currentTourItem)}
                className="lg:col-span-7 relative rounded-3xl overflow-hidden aspect-[16/11] bg-[#153B59] border border-[#FAF7F2]/15 shadow-2xl group cursor-pointer text-left"
              >
                <SmartResortImage
                  uploadedSrc={currentTourItem.uploadedSrc}
                  localSrc={currentTourItem.localSrc}
                  fallbackSrc={currentTourItem.fallbackSrc}
                  alt={currentTourItem.title}
                  className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-700"
                />
                <div className="absolute inset-0 river-scrim pointer-events-none" />

                <div className="absolute top-5 left-5">
                  <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#FAF7F2] text-[#102E46] text-xs font-semibold shadow-md">
                    {fillPrices(currentTourItem.tag, sitePrices)}
                  </span>
                </div>

                <div className="absolute top-3 right-6 font-brand-serif text-7xl sm:text-8xl font-light text-[#FAF7F2]/15 select-none pointer-events-none">
                  {String(activeTourIndex + 1).padStart(2, '0')}
                </div>

                <div className="absolute bottom-5 left-5 right-5 space-y-3">
                  <h3 className="font-brand-serif text-2xl sm:text-3xl text-[#FAF7F2] font-medium">
                    {currentTourItem.title}
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {currentTourItem.highlights.map((highlight, index) => (
                      <span
                        key={index}
                        className="px-3 py-1 rounded-full bg-[#FAF7F2] text-[#102E46] text-[11px] font-semibold shadow-sm"
                      >
                        ✓ {fillPrices(highlight, sitePrices)}
                      </span>
                    ))}
                  </div>
                </div>
              </button>

              <div className="lg:col-span-5 space-y-6">
                <div>
                  <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#C2A06B]">
                    Space {String(activeTourIndex + 1).padStart(2, '0')}
                  </span>
                  <h3 className="mt-2 font-brand-serif text-3xl sm:text-4xl font-light text-[#FAF7F2]">
                    {currentTourItem.title}
                  </h3>
                  <p className="mt-3 text-sm text-[#FAF7F2]/80 leading-relaxed">
                    {fillPrices(currentTourItem.description, sitePrices)}
                  </p>
                </div>

                <div className="divide-y divide-[#FAF7F2]/15 border-t border-b border-[#FAF7F2]/15">
                  {activeAmenities.map((item, index) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTourIndex(index)}
                      className={`w-full py-3 flex items-center justify-between text-left transition-all cursor-pointer ${
                        index === activeTourIndex
                          ? 'text-[#FAF7F2]'
                          : 'text-[#FAF7F2]/50 hover:text-[#FAF7F2]/85'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <span
                          className={`font-mono text-xs ${
                            index === activeTourIndex ? 'text-[#C2A06B]' : ''
                          }`}
                        >
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        <span className="text-sm font-medium">{item.title}</span>
                      </span>
                      <span className="text-xs text-[#C2A06B]">
                        {index === activeTourIndex ? '●' : ''}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ========================================================================
          HOUSE RULES & PAYMENT POLICIES (WARM CREAM #FAF7F2)
      ======================================================================== */}
      <section
        id="policies"
        className="bg-[#FAF7F2] text-[#102E46] py-20 sm:py-28 px-5 sm:px-8 border-t border-[#E6DDD0]"
      >
        <div className="max-w-6xl mx-auto">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10 reveal">
            <div>
              <span className="font-mono text-xs uppercase tracking-[0.2em] text-[#9E7D4E]">
                Official Resort Guidelines
              </span>
              <h2 className="mt-3 font-brand-serif text-4xl sm:text-5xl font-medium tracking-[-0.015em] text-[#102E46]">
                House Rules &amp; Payment Policies
              </h2>
            </div>

            <OptionToggleButton
              ariaLabel="Resort policies"
              options={[
                { value: 'rules', label: 'House Rules (01–08)' },
                { value: 'terms', label: 'Payment & Booking Terms' }
              ]}
              value={activePolicyTab}
              onChange={setActivePolicyTab}
            />
          </div>

          {activePolicyTab === 'rules' ? (
            <div className="grid md:grid-cols-2 gap-4">
              {STAYCATION_POLICIES_PDF.map((policy) => (
                <article
                  key={policy.num}
                  className="bg-white rounded-2xl p-5 border border-[#E6DDD0] shadow-sm space-y-2"
                >
                  <div className="font-mono text-[11px] text-[#9E7D4E] font-semibold">
                    POLICY {policy.num}
                  </div>
                  <h3 className="font-brand-serif text-xl font-medium text-[#102E46]">
                    {policy.title}
                  </h3>
                  <ul className="text-xs text-[#102E46]/75 space-y-1.5 leading-relaxed">
                    {policy.items.map((item, index) => (
                      <li key={index}>{fillPrices(item, sitePrices)}</li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          ) : (
            <div className="grid md:grid-cols-2 gap-5">
              {PAYMENT_CANCELLATION_PDF.map((section, index) => (
                <article
                  key={section.title}
                  className="bg-white rounded-3xl p-6 border border-[#E6DDD0] shadow-sm space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs text-[#9E7D4E] font-semibold">
                      TERM {String(index + 1).padStart(2, '0')}
                    </span>
                    {index === 0 && (
                      <span className="font-mono text-[10px] px-2.5 py-1 rounded-full bg-[#102E46] text-[#FAF7F2]">
                        50% Down Payment
                      </span>
                    )}
                  </div>
                  <h3 className="font-brand-serif text-2xl font-medium text-[#102E46]">
                    {section.title.replace(/^\d+\.\s*/, '')}
                  </h3>
                  <ul className="text-xs text-[#102E46]/75 space-y-2 list-disc pl-4 leading-relaxed">
                    {section.items.map((item, itemIndex) => (
                      <li key={itemIndex}>{fillPrices(item, sitePrices)}</li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ========================================================================
          GUEST REVIEWS & EXPERIENCES (SOFT SAND #F4EFE6)
      ======================================================================== */}
      <section
        id="reviews"
        className="bg-[#F4EFE6] text-[#102E46] py-20 sm:py-28 px-5 sm:px-8 border-t border-[#E6DDD0]"
      >
        <div className="max-w-6xl mx-auto reveal">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 mb-10">
            <div>
              <span className="font-mono text-xs uppercase tracking-[0.2em] text-[#9E7D4E]">
                Verified Guest Feedback
              </span>
              <h2 className="mt-3 font-brand-serif text-4xl sm:text-5xl font-medium tracking-[-0.015em] text-[#102E46]">
                Guest Reviews &amp; Experiences
              </h2>
            </div>

            <div className="inline-flex items-center gap-4 px-5 py-3 rounded-2xl bg-white border border-[#E6DDD0] shadow-sm">
              <div className="font-brand-serif text-4xl font-semibold text-[#102E46]">4.9</div>
              <div className="border-l border-[#E6DDD0] pl-4">
                <div className="text-[#C2A06B] text-sm tracking-widest">★★★★★</div>
                <div className="text-[11px] text-[#102E46]/65">
                  Exclusive Resort &amp; Event Guests
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {REVIEWS_DATA.map((rev) => (
              <article
                key={rev.id}
                className="bg-white rounded-3xl p-6 border border-[#E6DDD0] shadow-sm flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-[#C2A06B] text-xs tracking-widest">
                      {'★'.repeat(rev.rating)}
                    </span>
                    <span className="font-brand-serif text-3xl text-[#E6DDD0] leading-none">
                      ”
                    </span>
                  </div>
                  <h3 className="font-brand-serif text-2xl font-medium text-[#102E46] mb-2">
                    {rev.highlight}
                  </h3>
                  <p className="text-sm text-[#102E46]/75 leading-relaxed">
                    “{rev.comment}”
                  </p>
                </div>

                <div className="mt-5 pt-4 border-t border-[#E6DDD0] flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#102E46]">
                    {rev.name}{' '}
                    <span className="font-medium text-[#3C6E91]">· {rev.stayType}</span>
                  </span>
                  <span className="font-mono text-[#102E46]/50">{rev.date}</span>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* ========================================================================
          LOCATION RIVER MAP + FAQ ACCORDION (WARM CREAM #FAF7F2)
      ======================================================================== */}
      <section
        id="location"
        className="bg-[#FAF7F2] text-[#102E46] py-20 sm:py-28 px-5 sm:px-8 border-t border-[#E6DDD0]"
      >
        <div className="max-w-6xl mx-auto space-y-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center reveal">
            <div className="lg:col-span-5 space-y-4">
              <span className="font-mono text-xs uppercase tracking-[0.2em] text-[#9E7D4E]">
                How To Get Here
              </span>
              <h2 className="font-brand-serif text-4xl font-medium text-[#102E46] leading-tight">
                Directions to The Forts Riverside Private Resort
              </h2>
              <p className="text-sm text-[#102E46]/75 leading-relaxed">
                Located near the scenic <strong>Angat River</strong> and{' '}
                <strong>Beltran Street</strong>, The Forts Riverside Private Resort can be accessed
                by private car or public transport.
              </p>

              <a
                href="https://www.google.com/maps/search/?api=1&query=The+Forts+Riverside+Private+Resort+Angat+River+Beltran+Street"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-full bg-[#102E46] text-[#FAF7F2] text-xs font-semibold hover:bg-[#153B59] transition-all shadow-sm"
              >
                Open in Google Maps ↗
              </a>
            </div>

            <div className="lg:col-span-7">
              <div className="relative rounded-3xl overflow-hidden bg-[#F4EFE6] border border-[#E6DDD0] shadow-lg aspect-[16/9] flex items-center justify-center">
                <svg viewBox="0 0 800 420" className="w-full h-full" preserveAspectRatio="xMidYMid slice">
                  <rect width="800" height="420" fill="#F4EFE6" />
                  <path
                    d="M 220 -10 L 320 170 L 660 60"
                    fill="none"
                    stroke="#FFFFFF"
                    strokeWidth="16"
                    strokeLinecap="round"
                  />
                  <path
                    d="M 220 -10 L 320 170 L 660 60"
                    fill="none"
                    stroke="#C2A06B"
                    strokeWidth="3"
                    strokeDasharray="10 10"
                    strokeLinecap="round"
                  />
                  <text
                    x="485"
                    y="102"
                    fill="#9E7D4E"
                    fontFamily="JetBrains Mono, monospace"
                    fontSize="11"
                    fontWeight="600"
                    letterSpacing="2"
                  >
                    BELTRAN STREET
                  </text>
                  <path
                    d="M -20 220 C 160 175, 310 295, 520 220 C 660 170, 740 190, 820 165 L 820 315 C 710 345, 620 315, 490 355 C 310 405, 140 300, -20 345 Z"
                    fill="#4A7D9F"
                  />
                  <text
                    x="65"
                    y="295"
                    fill="#FAF7F2"
                    fillOpacity="0.85"
                    fontFamily="JetBrains Mono, monospace"
                    fontSize="11"
                    letterSpacing="3"
                  >
                    ANGAT RIVER BANK
                  </text>
                </svg>

                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <div className="bg-[#102E46] text-[#FAF7F2] px-5 py-3 rounded-2xl text-center mb-3 shadow-xl border border-[#C2A06B]/40">
                    <div className="font-brand-serif text-lg font-medium leading-tight">
                      The Forts Riverside Private Resort
                    </div>
                    <div className="font-mono text-[10px] text-[#C2A06B] tracking-wider mt-0.5">
                      theforts.ph • Open for Bookings
                    </div>
                  </div>
                  <div className="pulse-ring w-8 h-8 rounded-full bg-[#102E46] border-2 border-[#FAF7F2] shadow-lg flex items-center justify-center text-[#FAF7F2]">
                    <MapPin className="w-4 h-4" />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* FAQ Accordion */}
          <div id="faqs" className="reveal">
            <div className="max-w-2xl mb-8">
              <span className="font-mono text-xs uppercase tracking-[0.2em] text-[#9E7D4E]">
                Helpful Answers
              </span>
              <h2 className="mt-3 font-brand-serif text-4xl font-medium text-[#102E46]">
                Frequently Asked Questions
              </h2>
            </div>

            <div className="space-y-3">
              {activeFaqs.map((faq, index) => {
                const isOpen = openFaqIndex === index;
                return (
                  <div
                    key={index}
                    className="bg-white rounded-2xl border border-[#E6DDD0] overflow-hidden shadow-sm"
                  >
                    <button
                      type="button"
                      onClick={() => setOpenFaqIndex(isOpen ? -1 : index)}
                      className="w-full px-6 py-4 text-left flex items-center justify-between gap-4 cursor-pointer"
                    >
                      <span className="font-semibold text-sm text-[#102E46]">
                        {fillPrices(faq.question, sitePrices)}
                      </span>
                      <span className="font-mono text-lg text-[#9E7D4E]">
                        {isOpen ? '−' : '+'}
                      </span>
                    </button>
                    {isOpen && (
                      <div className="px-6 pb-5 text-xs text-[#102E46]/75 leading-relaxed border-t border-[#E6DDD0]/60 pt-3">
                        {fillPrices(faq.answer, sitePrices)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================
          DEEP NAVY FOOTER
      ======================================================================== */}
      <footer className="bg-[#102E46] text-[#FAF7F2] pt-16 pb-12 px-5 sm:px-8">
        <div className="max-w-6xl mx-auto">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-10 pb-12 border-b border-[#FAF7F2]/15">
            <div className="md:col-span-4 space-y-3">
              <div className="font-brand-serif text-2xl tracking-[0.18em]">THE FORTS RIVERSIDE</div>
              <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#C2A06B]">
                Private Resort · Bustos, Bulacan
              </div>
              <div className="pt-2 space-y-1.5 text-sm text-[#FAF7F2]/80">
                <div>+63 {activePaymentAccounts.contactPhone}</div>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href="https://www.facebook.com/theforts.ph/"
                    target="_blank"
                    rel="noreferrer"
                    className="hover:text-[#FAF7F2] transition-colors"
                  >
                    facebook.com/theforts.ph
                  </a>
                  <span>·</span>
                  <a
                    href="https://instagram.com/theforts.ph"
                    target="_blank"
                    rel="noreferrer"
                    className="hover:text-[#FAF7F2] transition-colors"
                  >
                    @theforts.ph
                  </a>
                </div>
              </div>
            </div>

            <div className="md:col-span-3 space-y-2.5 text-sm">
              <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#C2A06B] mb-3">
                Explore
              </div>
              <a href="#booking-calendar" className="block text-[#FAF7F2]/75 hover:text-[#FAF7F2]">
                Booking Calculator
              </a>
              <a href="#rooms" className="block text-[#FAF7F2]/75 hover:text-[#FAF7F2]">
                Rooms &amp; Upgrades
              </a>
              <a href="#packages" className="block text-[#FAF7F2]/75 hover:text-[#FAF7F2]">
                Packages &amp; Rates
              </a>
              <a href="#policies" className="block text-[#FAF7F2]/75 hover:text-[#FAF7F2]">
                House Rules &amp; Terms
              </a>
            </div>

            <div className="md:col-span-5">
              <div className="forts-glass-dark rounded-3xl p-6 space-y-3">
                <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#C2A06B]">
                  Already Reserved?
                </div>
                <p className="text-xs text-[#FAF7F2]/80 leading-relaxed">
                  Upload your 50% down payment screenshot, sign your pre-arrival pool safety waiver,
                  and open your QR Gate Pass anytime.
                </p>
                <a
                  href="/track"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#FAF7F2] text-[#102E46] text-xs font-semibold hover:bg-[#C2A06B] transition-all"
                >
                  Open Booking Tracker →
                </a>
              </div>
            </div>
          </div>

          <div className="pt-8 space-y-2 text-xs text-[#FAF7F2]/60">
            <p>© 2026 The Forts Riverside Private Resort | theforts.pages.dev</p>
            <p>
              Designed with <span className="text-[#C2A06B]">♥</span> by{' '}
              <a
                href="https://mjcamunggol.com"
                className="hover:text-[#FAF7F2] transition-colors"
              >
                mjcamunggol
              </a>{' '}
              and{' '}
              <a
                href="https://www.linkedin.com/in/jpcrisostomo02/"
                className="hover:text-[#FAF7F2] transition-colors"
              >
                jrmcrsstm
              </a>
            </p>
          </div>
        </div>
      </footer>

      {/* AMENITY LIGHTBOX */}
      {activeLightboxAmenity && (
        <div
          onClick={() => setActiveLightboxAmenity(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#102E46]/75 backdrop-blur-md"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#FAF7F2] rounded-3xl max-w-2xl w-full overflow-hidden border border-[#E6DDD0] shadow-2xl animate-modal-pop"
          >
            <div className="relative h-72 sm:h-96 bg-[#0C2235]">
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
                className="absolute top-4 right-4 w-8 h-8 rounded-full bg-[#102E46]/90 hover:bg-[#102E46] text-[#FAF7F2] flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="p-6 sm:p-7">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-[#9E7D4E]">
                {fillPrices(activeLightboxAmenity.tag, sitePrices)}
              </span>
              <h3 className="text-3xl font-brand-serif font-medium text-[#102E46] mt-1">
                {activeLightboxAmenity.title}
              </h3>
              <p className="text-xs sm:text-sm text-[#102E46]/75 mt-2 leading-relaxed">
                {fillPrices(activeLightboxAmenity.description, sitePrices)}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* RESERVATION & INSTANT QR GATE PASS MODAL */}
      {bookingModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#102E46]/75 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-[#FAF7F2] text-[#102E46] border border-[#E6DDD0] rounded-3xl max-w-md w-full p-6 sm:p-7 shadow-2xl relative animate-modal-pop">
            <button
              type="button"
              onClick={closeBookingModal}
              disabled={isSubmittingBooking}
              className="absolute top-5 right-5 w-8 h-8 rounded-full hover:bg-[#F4EFE6] text-[#102E46] flex items-center justify-center cursor-pointer"
            >
              ✕
            </button>

            {bookingSubmitResult?.status === 'success' ? (
              <div className="text-center space-y-4 max-h-[82vh] overflow-y-auto">
                <span className="inline-block font-mono text-[10px] uppercase tracking-widest px-3 py-1 rounded-full bg-[#3C6E91]/15 text-[#26547C] font-semibold">
                  {bookingSubmitResult.isEvent ? 'Event Inquiry Logged' : '24-Hour Hold Active'}
                </span>

                <h3 className="font-brand-serif text-3xl font-medium text-[#102E46]">
                  {bookingSubmitResult.isEvent
                    ? 'Event Inquiry Received'
                    : 'QR Gate Pass Preview'}
                </h3>

                <div className="font-mono text-xl text-[#102E46] tracking-widest bg-white py-2.5 rounded-xl border border-[#E6DDD0]">
                  {bookingSubmitResult.bookingId}
                </div>

                {!bookingSubmitResult.isEvent && (
                  <div className="p-4 rounded-2xl bg-white border border-[#E6DDD0] text-left text-xs space-y-2.5">
                    <p className="font-semibold text-[#102E46]">
                      Settle 50% Deposit ({formatPHP(bookingSubmitResult.downPayment50)}) Within
                      24h:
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
                        className="px-3 py-1 rounded-full bg-[#FAF7F2] border border-[#E6DDD0] font-semibold text-[#102E46] cursor-pointer"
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
                        onClick={() =>
                          handleCopyPayment(activePaymentAccounts.bdoCopyValue, 'bdo')
                        }
                        className="px-3 py-1 rounded-full bg-[#FAF7F2] border border-[#E6DDD0] font-semibold text-[#102E46] cursor-pointer"
                      >
                        {copiedPayment === 'bdo' ? 'Copied ✓' : 'Copy'}
                      </button>
                    </div>
                  </div>
                )}

                <p className="text-xs text-[#102E46]/70">
                  Settle your 50% down payment via GCash or BDO within 24 hours and upload your
                  screenshot in the Booking Tracker.
                </p>

                <a
                  href={`/track?code=${encodeURIComponent(bookingSubmitResult.bookingId)}`}
                  className="block w-full py-3 rounded-full bg-[#102E46] text-[#FAF7F2] text-xs font-semibold hover:bg-[#153B59] transition-all"
                >
                  Open Booking Tracker &amp; Upload Receipt
                </a>
              </div>
            ) : (
              <div>
                <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#9E7D4E]">
                  {selectedPackage.isEvent ? 'Event Venue Inquiry' : '24-Hour Reservation Hold'}
                </span>
                <h3 className="font-brand-serif text-3xl font-medium text-[#102E46] mt-1">
                  Lock Your Riverside Dates
                </h3>
                <p className="text-xs text-[#102E46]/70 mt-1 mb-5">
                  Enter your details to generate your Booking Reference &amp; QR Gate Pass.
                </p>

                <form
                  onSubmit={handleSubmitDirectBooking}
                  className="space-y-3.5 text-xs max-h-[75vh] overflow-y-auto"
                >
                  {bookingSubmitResult?.status === 'error' && (
                    <div className="p-3 rounded-xl bg-[#FDE8E8] border border-[#C05656]/30 text-[#C05656] font-semibold">
                      {bookingSubmitResult.message}
                    </div>
                  )}

                  <div>
                    <label className="block text-[#102E46]/80 font-medium mb-1">
                      Full Name<Req />
                    </label>
                    <input
                      type="text"
                      required
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                      placeholder="Juan Dela Cruz"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E6DDD0] text-[#102E46] focus:outline-none focus:border-[#102E46]"
                    />
                  </div>

                  <div>
                    <label className="block text-[#102E46]/80 font-medium mb-1">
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
                      placeholder="09XX XXX XXXX"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E6DDD0] text-[#102E46] focus:outline-none focus:border-[#102E46]"
                    />
                  </div>

                  <div>
                    <label className="block text-[#102E46]/80 font-medium mb-1">
                      Email Address<Req />
                    </label>
                    <input
                      type="email"
                      required
                      value={guestEmail}
                      onChange={(e) => setGuestEmail(e.target.value)}
                      placeholder="you@email.com"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E6DDD0] text-[#102E46] focus:outline-none focus:border-[#102E46]"
                    />
                  </div>

                  {!selectedPackage.isEvent && (
                    <div>
                      <label className="block text-[#102E46]/80 font-medium mb-1">
                        GCash / Bank Ref # (Optional)
                      </label>
                      <input
                        type="text"
                        value={paymentRef}
                        onChange={(e) => setPaymentRef(e.target.value)}
                        placeholder="Or upload later on Gate Pass"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E6DDD0] text-[#102E46] focus:outline-none focus:border-[#102E46]"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-[#102E46]/80 font-medium mb-1">
                      Special Notes / Arrival Requests (Optional)
                    </label>
                    <input
                      type="text"
                      value={guestNotes}
                      onChange={(e) => setGuestNotes(e.target.value)}
                      placeholder="e.g. Ice box, charcoal, celebrating birthday..."
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E6DDD0] text-[#102E46] focus:outline-none focus:border-[#102E46]"
                    />
                  </div>

                  {!selectedPackage.isEvent && (
                    <div className="p-3.5 rounded-2xl bg-white border border-[#E6DDD0] flex items-center justify-between tabular-nums">
                      <div>
                        <p className="font-semibold text-[#102E46]">
                          Total:{' '}
                          {formatPHP(serverQuote ? serverQuote.finalPrice : priceBreakdown.total)}
                        </p>
                        <p className="text-[11px] text-[#102E46]/65">
                          Arrival Balance:{' '}
                          {formatPHP(
                            serverQuote
                              ? serverQuote.finalPrice - serverQuote.requiredDeposit
                              : priceBreakdown.arrivalBalance50
                          )}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="block font-mono text-[10px] uppercase text-[#9E7D4E]">
                          50% Deposit
                        </span>
                        <span className="font-mono text-base font-semibold text-[#102E46]">
                          {formatPHP(
                            serverQuote ? serverQuote.requiredDeposit : priceBreakdown.downPayment50
                          )}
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
                    className="w-full mt-2 py-3 rounded-full bg-[#102E46] text-[#FAF7F2] font-semibold uppercase tracking-wider hover:bg-[#153B59] disabled:bg-slate-300 transition-all cursor-pointer"
                  >
                    {isSubmittingBooking
                      ? 'Reserving...'
                      : selectedPackage.isEvent
                      ? 'Submit Event Inquiry'
                      : 'Confirm 24-Hour Hold'}
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      <FortsAIChatbot prices={sitePrices} />
    </div>
  );
}