import {
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  useRef
} from 'react';
import Req from './components/Req.jsx';
import { gsap } from 'gsap';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BedDouble,
  Building2,
  CalendarDays,
  Check,
  Clock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Flame,
  Loader2,
  MapPin,
  Menu,
  Minus,
  PartyPopper,
  Plus,
  QrCode,
  SlidersHorizontal,
  Smartphone,
  Tag,
  X
} from 'lucide-react';
import { createPortal } from 'react-dom';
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
  hasBdoAccount,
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
import GuestNumberField from './components/GuestNumberField';
import RoomAddonSelector from './components/RoomAddonSelector.jsx';
import OptionToggleButton from './components/OptionToggleButton.jsx';
import PromosSection from './components/PromosSection.jsx';

// "0960 503 8082" -> "+63 960 503 8082" for display and "+639605038082" for tel: links.
const displayPhone = (raw = '') => {
  const digits = String(raw).replace(/\D/g, '').replace(/^63/, '').replace(/^0/, '');
  return digits.length === 10
    ? `+63 ${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`
    : String(raw);
};
const telHref = (raw = '') => {
  const digits = String(raw).replace(/\D/g, '').replace(/^63/, '').replace(/^0/, '');
  return digits ? `+63${digits}` : '';
};

const QUOTE_KEYS = ['type', 'mode', 'event', 'guests', 'dates', 'rooms'];
const readQuoteParams = () => {
  if (typeof window === 'undefined') return {};
  const q = new URLSearchParams(window.location.search);
  const list = (key) => (q.get(key) || '').split(',').map((v) => v.trim()).filter(Boolean);
  const guests = Number.parseInt(q.get('guests') || '', 10);
  const dates = list('dates').filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0, 3);
  return {
    type: ['resort', 'events'].includes(q.get('type')) ? q.get('type') : null,
    mode: ['overnight', 'day', 'night'].includes(q.get('mode')) ? q.get('mode') : null,
    event: q.get('event') || null,
    guests: Number.isFinite(guests) && guests > 0 && guests <= 100 ? guests : null,
    dates: dates.length ? dates : null,
    rooms: list('rooms').length ? list('rooms').slice(0, 8) : null
  };
};

const SCHEDULE_NAMES = { overnight: 'Overnight Stay', day: 'Day Tour', night: 'Night Tour' };

const formatRoomTitle = (name = '') =>
  /^[A-Z0-9\s•&-]+$/.test(name)
    ? name.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase())
    : name;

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
  const [uxToast, setUxToast] = useState('');
  const toastTimerRef = useRef(null);

  const flashToast = useCallback((msg) => {
    if (!msg) return;
    setUxToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setUxToast(''), 3200);
  }, []);

  useEffect(() => () => clearTimeout(toastTimerRef.current), []);

  // UI & Motion States
  const [navScrolled, setNavScrolled] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [activeSection, setActiveSection] = useState('home');
  const [heroNightProgress, setHeroNightProgress] = useState(0);
  const [heroParallax, setHeroParallax] = useState({ x: 0, y: 0 });
  const [activeTourIndex, setActiveTourIndex] = useState(0);
  // Auto-advance stops while the visitor hovers/focuses the tour, or when they press Pause.
  const [tourPaused, setTourPaused] = useState(false);
  const [tourHover, setTourHover] = useState(false);
  const [rateFocus, setRateFocus] = useState('weekday');
  const causticCanvasRef = useRef(null);
  const heroNightProgressRef = useRef(0);
  const heroIntroRef = useRef(null);

  const MAX_ADDITIONAL_HEADS = 60;

  // Live Hydrated CMS + Bookings State from Cloudflare D1
  const [takenBlocks, setTakenBlocks] = useState(() => new Set());
  // 'loading' until the first bootstrap answers; 'error' means availability is unknown.
  const [availabilityStatus, setAvailabilityStatus] = useState('loading');
  const [cmsConfig, setCmsConfig] = useState(null);
  const [promosTab, setPromosTab] = useState([]);
  const [promoSystemEnabled, setPromoSystemEnabled] = useState(true);

  const activeBanner = cmsConfig?.banner || DEFAULT_ANNOUNCEMENT_BANNER;
  const activePaymentAccounts = cmsConfig?.payment_accounts || DEFAULT_PAYMENT_ACCOUNTS;
  const showBdo = hasBdoAccount(activePaymentAccounts);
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
  const hasActivePromos = useMemo(
    () =>
      (promosTab || []).some(
        (p) => p.is_active === undefined || Number(p.is_active) === 1 || p.is_active === true
      ),
    [promosTab]
  );

  const activePackages = useMemo(() => {
    if (!cmsConfig?.packages?.length) return PACKAGES_DATA;
    return cmsConfig.packages.map((p) => {
      const staticMatch = PACKAGES_DATA.find((sp) => sp.id === p.id);
      return { ...staticMatch, ...p, icon: staticMatch?.icon || BedDouble };
    });
  }, [cmsConfig]);

  const applyBootstrapPayload = useCallback(({ ok, data }) => {
    if (!ok || !data) {
      setAvailabilityStatus('error');
      return;
    }
    setAvailabilityStatus('ready');
    setTakenBlocks(new Set(data.takenBlocks || []));
    if (data.siteConfig && Object.keys(data.siteConfig).length > 0) {
      setCmsConfig(data.siteConfig);
    }
    if (Array.isArray(data.promosTab)) {
      setPromosTab(data.promosTab);
    }
    setPromoSystemEnabled(data.promoSystemEnabled !== false);
  }, []);

  const refreshBootstrap = useCallback(async () => {
    applyBootstrapPayload(await api('/public/bootstrap', { timeoutMs: 12000 }));
  }, [applyBootstrapPayload]);

  const retryAvailability = useCallback(async () => {
    setAvailabilityStatus('loading');
    await refreshBootstrap();
  }, [refreshBootstrap]);

  // The tracker page renames the tab; put the resort's name back when the homepage mounts.
  useEffect(() => {
    document.title = 'The Forts Riverside';
  }, []);

  useEffect(() => {
    let cancelled = false;
    api('/public/bootstrap', { timeoutMs: 12000 }).then((res) => {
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
      setScrollProgress(Math.min(1, Math.max(0, window.scrollY / maxScroll)));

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
        'promos',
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

  // Scroll-Reveal Intersection Observer (re-observes newly mounted dynamic cards)
  // One observer for the page's lifetime; a MutationObserver hands it any .reveal node that
  // mounts later (CMS data, tab switches), so content can never stay stuck at opacity 0.
  useEffect(() => {
    const selector = '.reveal:not(.is-visible), .forts-reveal:not(.is-visible)';
    const showAll = () =>
      document.querySelectorAll(selector).forEach((n) => n.classList.add('is-visible'));
    if (
      !('IntersectionObserver' in window) ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      showAll();
      const mo = new MutationObserver(showAll);
      mo.observe(document.body, { childList: true, subtree: true });
      return () => mo.disconnect();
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
      { threshold: 0.08, rootMargin: '0px 0px -28px 0px' }
    );
    const observeNew = () => document.querySelectorAll(selector).forEach((n) => io.observe(n));
    observeNew();
    const mo = new MutationObserver(observeNew);
    // attributes: React rewriting a card's className drops is-visible; re-observe it.
    mo.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class']
    });
    return () => {
      io.disconnect();
      mo.disconnect();
    };
  }, []);

  // Keyboard Navigation for Villa Tour & Lightbox Escape
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && activeLightboxAmenity) {
        setActiveLightboxAmenity(null);
        return;
      }
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      // Only steer the spaces carousel when focus is inside it, never page-wide.
      const tour = document.getElementById('amenities');
      if (!tour || !(event.target instanceof Node) || !tour.contains(event.target)) return;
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
  }, [activeAmenities.length, activeLightboxAmenity]);

  useEffect(() => {
    if (
      activeAmenities.length < 2 ||
      activeLightboxAmenity ||
      tourPaused ||
      tourHover ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    ) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      setActiveTourIndex((index) => (index + 1) % activeAmenities.length);
    }, 10000);

    return () => window.clearTimeout(timer);
  }, [activeAmenities.length, activeLightboxAmenity, activeTourIndex, tourPaused, tourHover]);

  // Ambient Angat River Water Caustics Canvas in Hero
  useEffect(() => {
    const canvas = causticCanvasRef.current;
    if (!canvas) return undefined;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (reduced) return undefined;

    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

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
      ctx.strokeStyle = HERO_AMBIANCES[ambiance].causticTint;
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
    if (!heroIntro || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;

    const context = gsap.context(() => {
      gsap.fromTo(
        '.hero-intro-item',
        { autoAlpha: 0, y: 10 },
        {
          autoAlpha: 1,
          y: 0,
          duration: 0.48,
          delay: 0.1,
          stagger: 0.08,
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
    setHeroParallax({ x: nx * -12, y: ny * -12 });
  };

  const nightHeroSrc = SITE_IMAGES.heroBackground
    ? SITE_IMAGES.heroBackground.replace(/[^/]+$/, 'herobg_night.jpg')
    : '/herobg_night.jpg';

  // ==========================================================================
  // CONVERSATIONAL 2-STEP BOOKING WIZARD STATE
  // ==========================================================================
  // A quote can arrive by link (?type=&mode=&event=&guests=&dates=&rooms=) from a group chat.
  const sharedQuote = useMemo(() => readQuoteParams(), []);
  const [wizardStep, setWizardStep] = useState(1);
  const [selectedBookingType, setSelectedBookingType] = useState(sharedQuote.type || 'resort');
  const [resortScheduleMode, setResortScheduleMode] = useState(sharedQuote.mode || 'overnight');
  const [selectedEventPkgId, setSelectedEventPkgId] = useState(sharedQuote.event || 'event-birthday');
  const [heroBookingPanel, setHeroBookingPanel] = useState(null);

  useEffect(() => {
    if (!heroBookingPanel) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setHeroBookingPanel(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [heroBookingPanel]);

  const [scheduleChosen, setScheduleChosen] = useState(Boolean(sharedQuote.mode));
  // Start with the date & schedule picker expanded so first-time visitors never hunt for "Change"
  const [openPicker, setOpenPicker] = useState('quick-edit');
  const [occasionChosen, setOccasionChosen] = useState(Boolean(sharedQuote.type));

  const [guestCount, setGuestCount] = useState(sharedQuote.guests || 8);
  const [addedRooms, setAddedRooms] = useState(sharedQuote.rooms || []);
  const [stepTwoCustomizeTab, setStepTwoCustomizeTab] = useState('rooms');

  const [addonQty, setAddonQty] = useState({});
  const [extendedHours, setExtendedHours] = useState(0);
  const [eventTimePreference, setEventTimePreference] = useState(EVENT_CHOICES[0].label);
  const [customEventStart, setCustomEventStart] = useState('09:00');
  const [customEventEnd, setCustomEventEnd] = useState('17:00');

  // Promo Code States
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState(null);
  const [promoFeedback, setPromoFeedback] = useState('');
  const [isApplyingPromo, setIsApplyingPromo] = useState(false);
  const [queuedPromoCode, setQueuedPromoCode] = useState('');

  // Calendar States
  const today = useMemo(() => new Date(), []);
  const [currentMonth, setCurrentMonth] = useState(today.getMonth());
  const [currentYear, setCurrentYear] = useState(today.getFullYear());
  const [selectedDates, setSelectedDates] = useState(sharedQuote.dates || []);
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
  const [isLoadingQuote, setIsLoadingQuote] = useState(false);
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

  // Guest range for the steppers and the typed field. Overnight packages scale with the group,
  // so the ceiling comes from the largest one rather than the package picked for today's count.
  const guestMin = selectedBookingType === 'events' ? 31 : 1;
  const guestMax = (() => {
    if (selectedBookingType === 'resort' && resortScheduleMode === 'overnight') {
      const biggest = Math.max(
        0,
        ...activePackages.filter((p) => p.category === 'resort' && p.isOvernightMultiDay).map((p) => p.maxPax || 0)
      );
      if (biggest) return biggest + MAX_ADDITIONAL_HEADS;
    }
    return (selectedPackage?.maxPax || 30) + MAX_ADDITIONAL_HEADS;
  })();

  const includedRoomIds = useMemo(
    () =>
      selectedPackage.isEvent
        ? []
        : activeRoomTiers.find((t) => t.tierLevel === selectedPackage.defaultRoomTier)?.roomIds || [],
    [selectedPackage, activeRoomTiers]
  );
  const roomCatalog = useMemo(() => (cmsConfig?.rooms?.length ? cmsConfig.rooms : ROOMS_DATA), [cmsConfig]);
  const includedRoomNames = includedRoomIds
    .map((id) => formatRoomTitle(roomCatalog.find((r) => r.id === id)?.name || id))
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
  const selectedAddonCount =
    Object.values(effectiveAddonQty).reduce((sum, qty) => sum + qty, 0) + extendedHours;

  const toggleRoom = (id) => {
    const room = roomCatalog.find((r) => r.id === id);
    const label = formatRoomTitle(room?.name || id);
    setAddedRooms((prev) => {
      const removing = prev.includes(id);
      flashToast(removing ? `Removed ${label}` : `Added ${label} to your stay`);
      return removing ? prev.filter((x) => x !== id) : [...prev, id];
    });
  };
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
      setScheduleChosen(true);
      setGuestCount((prev) => (prev > 30 ? 10 : Math.max(1, prev)));
      setSelectedDates((prev) => normalizeDatesForMode(resortScheduleMode === 'overnight', prev));
    }
  };

  const handleSwitchScheduleMode = (mode) => {
    setResortScheduleMode(mode);
    setOccasionChosen(true);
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

  const setDatesAndApplyQueuedPromo = (nextDates) => {
    setSelectedDates(nextDates);
    if (queuedPromoCode && nextDates[0] && !selectedPackage.isEvent) {
      applyPromoCodeByString(queuedPromoCode, nextDates[0], nextDates.length);
    }
  };

  const handleDayClick = (dayItem, asCheckout = false) => {
    if (!dayItem || dayItem.isPast) return;
    setDateLimitNotice('');
    setOccasionChosen(true);

    // One-click date picking: if the guest hasn't clicked a schedule pill yet, default cleanly to
    // their active schedule (or the available slot if the day is partly booked).
    if (selectedBookingType === 'resort' && !scheduleChosen) {
      const availModes = dayItem.avail?.modes || [];
      const chosenMode =
        !dayItem.isBlocked || availModes.includes(resortScheduleMode)
          ? resortScheduleMode
          : availModes[0];
      if (!chosenMode) return;
      setResortScheduleMode(chosenMode);
      setScheduleChosen(true);
      // Overnight: this is the check-in; a second tap within 2 days sets the check-out.
      setDatesAndApplyQueuedPromo([dayItem.dateKey]);
      if (chosenMode !== resortScheduleMode) {
        const names = availModes.map((m) => SCHEDULE_NAMES[m]).join(' or ');
        setDateLimitNotice(
          `${formatReadableDate(dayItem.dateKey)} is partly booked: only ${names} is free, so we switched your schedule to ${SCHEDULE_NAMES[chosenMode]}.`
        );
      }
      return;
    }

    if (dayItem.isBlocked && !asCheckout) {
      const mode = dayItem.avail?.modes[0];
      if (selectedBookingType !== 'resort' || !mode) return;
      const names = dayItem.avail.modes.map((m) => SCHEDULE_NAMES[m]).join(' or ');
      setResortScheduleMode(mode);
      setScheduleChosen(true);
      setDatesAndApplyQueuedPromo([dayItem.dateKey]);
      setDateLimitNotice(
        `${formatReadableDate(dayItem.dateKey)} is partly booked: only ${names} is free, so we switched your schedule to ${SCHEDULE_NAMES[mode]}.`
      );
      return;
    }

    if (!selectedPackage.isOvernightMultiDay) {
      setDatesAndApplyQueuedPromo([dayItem.dateKey]);
      return;
    }

    if (selectedDates.length !== 1) {
      setDatesAndApplyQueuedPromo([dayItem.dateKey]);
      return;
    }

    const startKey = selectedDates[0];
    const diff = diffDaysBetweenKeys(startKey, dayItem.dateKey);

    if (diff === 0) {
      setDatesAndApplyQueuedPromo([startKey, addDaysToKey(startKey, 1)]);
      return;
    }

    if (diff > 0 && diff <= 2) {
      const range = [];
      for (let i = 0; i <= diff; i++) {
        range.push(addDaysToKey(startKey, i));
      }
      setDatesAndApplyQueuedPromo(range);
      return;
    }

    if (diff > 2) {
      setDateLimitNotice('Maximum overnight stay is 3 Days & 2 Nights (capped automatically).');
      setDatesAndApplyQueuedPromo([startKey, addDaysToKey(startKey, 1), addDaysToKey(startKey, 2)]);
      return;
    }

    setDatesAndApplyQueuedPromo([dayItem.dateKey]);
  };

  // Hero search bar: an overnight check-in keeps the calendar open for the check-out tap
  // (up to 3 days / 2 nights); a check-out tap or a single-day visit moves on to group size.
  const handleHeroDatePick = (dayItem) => {
    const overnight =
      selectedBookingType === 'resort' &&
      (scheduleChosen ? selectedPackage.isOvernightMultiDay : resortScheduleMode === 'overnight');
    // selectedDates is the state before this tap: one date means this tap is the check-out.
    const diff =
      selectedDates.length === 1 ? diffDaysBetweenKeys(selectedDates[0], dayItem.dateKey) : -1;
    const isCheckoutTap = diff >= 0 && diff <= 2;
    if (!overnight || isCheckoutTap) setHeroBookingPanel('who');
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
      return {
        id,
        name: formatRoomTitle(room?.name || id),
        amount: (Number(room?.addonPrice) || 0) * roomNights
      };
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

  // Keep the current quote in the address bar once a date is picked, so a refresh or a
  // shared link restores it. Other params (e.g. ?preview) and the hash are left alone.
  useEffect(() => {
    const url = new URL(window.location.href);
    QUOTE_KEYS.forEach((key) => url.searchParams.delete(key));
    if (selectedDates.length) {
      url.searchParams.set('type', selectedBookingType);
      if (selectedBookingType === 'events') url.searchParams.set('event', selectedEventPkgId);
      else url.searchParams.set('mode', resortScheduleMode);
      url.searchParams.set('guests', String(guestCount));
      url.searchParams.set('dates', selectedDates.join(','));
      if (addedRooms.length) url.searchParams.set('rooms', addedRooms.join(','));
    }
    const next = `${url.pathname}${url.search}${url.hash}`;
    if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history.replaceState(window.history.state, '', next);
    }
  }, [selectedBookingType, selectedEventPkgId, resortScheduleMode, guestCount, selectedDates, addedRooms]);

  const shareQuote = async () => {
    const url = window.location.href.split('#')[0];
    const total = priceBreakdown.available ? ` · ${formatPHP(priceBreakdown.total)}` : '';
    const text = `${selectedPackage.name}${
      checkInDateKey ? ` on ${formatReadableDate(checkInDateKey)}` : ''
    } for ${guestCount} at The Forts Riverside${total}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'The Forts Riverside quote', text, url });
        return;
      }
      await navigator.clipboard.writeText(`${text}\n${url}`);
      flashToast('Quote link copied. Paste it in your group chat.');
    } catch (error) {
      if (error?.name !== 'AbortError') flashToast('Could not copy the link. Copy it from the address bar.');
    }
  };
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
  const stepOneReady = stayPicked && occasionChosen && priceBreakdown.available && !eventProblem;

  // Mobile: keep total + next step in thumb reach while the booking section is on screen.
  const [bookingInView, setBookingInView] = useState(false);
  useEffect(() => {
    const node = document.getElementById('booking-calendar');
    if (!node || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(([entry]) => setBookingInView(entry.isIntersecting), {
      rootMargin: '0px 0px -35% 0px'
    });
    io.observe(node);
    return () => io.disconnect();
  }, []);
  const showMobileBar = bookingInView && !bookingModalOpen;
  useEffect(() => {
    const root = document.documentElement;
    const isMobile = window.matchMedia?.('(max-width: 1023px)')?.matches;
    root.style.setProperty('--forts-bottom-bar', showMobileBar && isMobile ? '84px' : '0px');
    return () => root.style.setProperty('--forts-bottom-bar', '0px');
  }, [showMobileBar]);
  const readyToHold = stepOneReady && wizardStep === 2;

  const checkOutDateKey = useMemo(() => {
    if (!selectedDates.length) return '';
    if (!selectedPackage.isOvernightMultiDay) return selectedDates[0];
    if (selectedDates.length >= 2) return selectedDates[selectedDates.length - 1];
    return addDaysToKey(selectedDates[0], 1);
  }, [selectedDates, selectedPackage]);

  // ==========================================================================
  // PROMO CODE VALIDATION & CLAIMING
  // ==========================================================================
  const currentSelection = useCallback(
    (promoCode) => ({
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
    }),
    [
      selectedPackage,
      checkInDateKey,
      priceBreakdown.nightsCount,
      guestCount,
      effectiveAddedRooms,
      effectiveAddonQty,
      extendedHours,
      eventTimes.extras
    ]
  );

  const applyPromoCodeByString = useCallback(
    async (rawCode, overrideDateKey = checkInDateKey, overrideDatesLen = selectedDates.length) => {
      const clean = String(rawCode || '').trim().toUpperCase();
      if (!clean) return;
      setPromoFeedback('');
      if (!overrideDateKey) {
        setPromoCodeInput(clean);
        setQueuedPromoCode(clean);
        setOpenPicker('quick-edit');
        setPromoFeedback('Code saved — pick your check-in date and it will apply automatically.');
        flashToast(`Promo ${clean} saved · pick your dates on the calendar`);
        return;
      }

      const nightsForQuote = selectedPackage.isOvernightMultiDay
        ? Math.max(1, Math.max(2, overrideDatesLen || 2) - 1)
        : 1;
      setIsApplyingPromo(true);
      const { ok, data, error } = await api('/public/quote', {
        method: 'POST',
        body: bookingRequest({
          ...currentSelection(clean),
          checkInDate: overrideDateKey,
          nights: nightsForQuote
        })
      });
      setIsApplyingPromo(false);
      setQueuedPromoCode('');

      const promo = ok ? data.quote?.promo : null;
      if (promo) {
        setAppliedPromo({ code: promo.code, discountType: promo.type, discountValue: promo.value });
        setPromoCodeInput(promo.code);
        setPromoFeedback(`Promo ${promo.code} applied`);
        flashToast(`Promo ${promo.code} applied to your rate breakdown`);
      } else {
        setAppliedPromo(null);
        setPromoFeedback(error?.message || 'Invalid promo code for this stay.');
      }
    },
    [checkInDateKey, selectedDates.length, selectedPackage.isOvernightMultiDay, currentSelection, flashToast]
  );

  const handleClaimPromoCard = (promo) => {
    setSelectedBookingType('resort');
    setOccasionChosen(true);
    setScheduleChosen(true);
    if (promo.target_package_id === 'day-tour') setResortScheduleMode('day');
    else if (promo.target_package_id === 'night-tour') setResortScheduleMode('night');
    else {
      setResortScheduleMode('overnight');
      const targetPkg = activePackages.find((p) => p.id === promo.target_package_id);
      if (targetPkg?.minPax) setGuestCount((c) => Math.max(c, targetPkg.minPax));
    }
    setWizardStep(1);
    if (!checkInDateKey) setOpenPicker('quick-edit');
    document.getElementById('booking-calendar')?.scrollIntoView({ behavior: 'smooth' });
    if (promoSystemEnabled && promo.promo_code) {
      applyPromoCodeByString(promo.promo_code);
    } else {
      flashToast(`Selected ${promo.title} · choose your dates below`);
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
    if (!checkInDateKey) setOpenPicker('quick-edit');
    flashToast(
      `Selected ${formatRoomTitle(room.name)} · ${
        checkInDateKey ? 'review your stay below' : 'pick your check-in date'
      }`
    );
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
      setGuestCount((count) => Math.min(Math.max(count, pkg.minPax || 8), pkg.maxPax));
    }
    setWizardStep(1);
    if (!checkInDateKey) setOpenPicker('quick-edit');
    flashToast(
      `Selected ${pkg.shortName} · ${
        checkInDateKey ? 'rate updated below' : 'pick your check-in date'
      }`
    );
    document.getElementById('booking-calendar')?.scrollIntoView({ behavior: 'smooth' });
  };

  const goToStepTwo = () => {
    if (!stepOneReady) {
      setOpenPicker('quick-edit');
      flashToast(
        !stayPicked
          ? 'Pick your check-in date on the calendar first'
          : eventProblem
          ? 'Adjust your event hours so they do not conflict'
          : 'Selected date is unavailable — pick another date'
      );
      return;
    }
    setWizardStep(2);
    window.requestAnimationFrame(() =>
      document.getElementById('booking-stepper')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    );
  };

  // ==========================================================================
  // FORM VALIDATION & SUBMISSION TO CLOUDFLARE D1
  // ==========================================================================
  const isValidMobile = (num) => /^09\d{9}$/.test(num);
  // Accepts "+63 917 123 4567", "63917…", "0917-123-4567" or "917…" and stores 09XXXXXXXXX.
  const normalizeMobile = (raw) => {
    let digits = String(raw).replace(/\D/g, '');
    if (digits.startsWith('63')) digits = `0${digits.slice(2)}`;
    else if (digits.startsWith('9')) digits = `0${digits}`;
    return digits.slice(0, 11);
  };
  const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/.test(email.trim());

  const modalValidationHint = useMemo(() => {
    if (!guestName.trim()) return 'Enter the lead guest full name to continue';
    if (!isValidMobile(guestContact)) {
      return guestContact.length === 11
        ? 'Philippine mobile numbers start with 09 (or +63 9)'
        : `Enter your mobile number, e.g. 0917 123 4567 (${guestContact.length}/11 digits)`;
    }
    if (!isValidEmail(guestEmail)) return 'Enter a valid email address for your Gate Pass link';
    return '';
  }, [guestName, guestContact, guestEmail]);

  const handleCopyPayment = (text, key) => {
    navigator.clipboard?.writeText(text);
    setCopiedPayment(key);
    flashToast(`Copied ${key.toUpperCase()} account number`);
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
    setIsLoadingQuote(true);
    setBookingModalOpen(true);
    const { ok, data, error } = await api('/public/quote', {
      method: 'POST',
      body: bookingRequest(currentSelection(appliedPromo?.code))
    });
    if (idempotencyKeyRef.current !== key || submitStartedRef.current) return;
    setIsLoadingQuote(false);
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
    setIsLoadingQuote(false);
    setBookingModalOpen(false);
    setBookingSubmitResult(null);
  };

  // Hold dialog: move focus in, trap Tab, close on Escape, return focus to the trigger.
  const bookingDialogRef = useRef(null);
  const closeBookingModalRef = useRef(closeBookingModal);
  useEffect(() => {
    closeBookingModalRef.current = closeBookingModal;
  });
  useEffect(() => {
    if (!bookingModalOpen) return undefined;
    const trigger = document.activeElement;
    const focusables = () =>
      Array.from(
        bookingDialogRef.current?.querySelectorAll(
          'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'
        ) || []
      );
    const first = bookingDialogRef.current?.querySelector('input') || focusables()[0];
    first?.focus({ preventScroll: true });
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeBookingModalRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (!items.length) return;
      const head = items[0];
      const tail = items[items.length - 1];
      if (event.shiftKey && document.activeElement === head) {
        event.preventDefault();
        tail.focus();
      } else if (!event.shiftKey && document.activeElement === tail) {
        event.preventDefault();
        head.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      // The mobile bar unmounts while the dialog is open, so fall back to the in-page hold button.
      const target =
        trigger instanceof HTMLElement && trigger.isConnected && trigger !== document.body
          ? trigger
          : document.getElementById('hold-dates-trigger');
      target?.focus({ preventScroll: true });
    };
  }, [bookingModalOpen]);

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

  const navItems = [
    { href: '#rooms', label: 'Rooms', id: 'rooms' },
    { href: '#packages', label: 'Packages', id: 'packages' },
    ...(hasActivePromos ? [{ href: '#promos', label: 'Promos', id: 'promos' }] : []),
    { href: '#amenities', label: 'Spaces', id: 'amenities' },
    { href: '#policies', label: 'House Rules', id: 'policies' },
    { href: '#reviews', label: 'Reviews', id: 'reviews' },
    { href: '#location', label: 'Directions', id: 'location' }
  ];

  // Shown above every calendar: honest availability state + what each kind of day costs.
  const renderCalendarStatus = () => (
    <div className="space-y-2">
      {availabilityStatus === 'error' && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
        >
          <span className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <span>
              We couldn&rsquo;t load live availability, so booked dates aren&rsquo;t marked. Your
              dates are checked again before any hold is placed.
            </span>
          </span>
          <button
            type="button"
            onClick={retryAvailability}
            className="rounded-full border border-amber-400 bg-white px-3 py-1.5 font-semibold text-amber-950 hover:bg-amber-100 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}
      {availabilityStatus === 'loading' && (
        <p role="status" className="flex items-center gap-2 text-xs text-[#102E46]/75">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking live availability…
        </p>
      )}
      {!selectedPackage.isEvent && selectedPackage.weekdayRate > 0 && (
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#102E46]/80 tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-full border border-[#102E46]/30 bg-white" aria-hidden="true" />
            Mon–Thu {formatPHP(selectedPackage.weekdayRate)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-full bg-[#EADFCB]" aria-hidden="true" />
            Fri–Sun &amp; holidays {formatPHP(selectedPackage.weekendRate)}
          </span>
        </p>
      )}
    </div>
  );

  const renderCleanMonthGrid = (cells, onSelect) => (
    <div>
      <div className="grid grid-cols-7 text-center text-xs font-medium text-[#102E46]/75 pb-2.5" aria-hidden="true">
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
                  className={`absolute inset-y-0.5 bg-[#F1EFEA] ${
                    isStart ? 'left-1/2 right-0' : isEnd ? 'left-0 right-1/2' : 'inset-x-0'
                  }`}
                />
              )}

              <button
                type="button"
                disabled={dayItem.isPast || (dayItem.isBlocked && !canSelectAsCheckout && !switchable)}
                onClick={() => {
                  handleDayClick(dayItem, canSelectAsCheckout);
                  onSelect?.(dayItem, canSelectAsCheckout);
                }}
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
                className={`relative z-10 w-9 h-9 rounded-full flex items-center justify-center text-xs sm:text-sm select-none ${
                  dayItem.isPast
                    ? 'text-[#102E46]/25 line-through cursor-not-allowed'
                    : switchable && !isStart && !isEnd && !canSelectAsCheckout
                    ? 'bg-amber-50 text-amber-800 font-semibold cursor-pointer hover:ring-1 hover:ring-amber-400'
                    : dayItem.isBlocked && !isStart && !isEnd && !canSelectAsCheckout
                    ? 'bg-rose-50/80 text-rose-300 line-through cursor-not-allowed'
                    : isStart || isEnd
                    ? 'bg-[#102E46] text-[#FAF7F2] font-semibold shadow-sm ring-2 ring-[#C2A06B] cursor-pointer'
                    : isMiddle
                    ? 'bg-[#102E46]/12 text-[#102E46] font-semibold cursor-pointer'
                    : `${
                        dayItem.isPeakDay && !selectedPackage.isEvent ? 'bg-[#EADFCB]/70' : ''
                      } hover:bg-[#F1EFEA] hover:ring-1 hover:ring-[#102E46]/30 text-[#102E46] font-medium cursor-pointer`
                }`}
                aria-label={`${formatReadableDate(dayItem.dateKey)}${
                  !selectedPackage.isEvent && dayItem.rate ? `, ${formatPHP(dayItem.rate)}` : ''
                }${dayItem.holidayName ? `, ${dayItem.holidayName}` : ''}${
                  dayItem.isBlocked && !canSelectAsCheckout && !switchable ? ', booked' : partly ? ', partly booked' : ''
                }`}
                aria-pressed={isSelected}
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
  const reviewAverage =
    REVIEWS_DATA.reduce((sum, r) => sum + (Number(r.rating) || 0), 0) / Math.max(1, REVIEWS_DATA.length);

  return (
    <div className="min-h-screen bg-white text-[#102E46] selection:bg-[#C2A06B]/30 selection:text-[#102E46]">
      <a href="#main" className="skip-link">
        Skip to content
      </a>

      {/* GPU-ACCELERATED SCROLL PROGRESS HAIRLINE */}
      <div
        id="scroll-progress"
        aria-hidden="true"
        className="fixed top-0 inset-x-0 z-[70] h-[2.5px] origin-left pointer-events-none"
        style={{
          transform: `scaleX(${scrollProgress})`,
          background: 'linear-gradient(90deg, #3C6E91 0%, #C2A06B 100%)'
        }}
      />

      {/* FLOATING ACTION FEEDBACK TOAST */}
      {uxToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-20 sm:top-20 inset-x-0 z-[65] flex justify-center px-4 pointer-events-none"
        >
          <div className="pointer-events-auto forts-glass-dark text-[#FAF7F2] px-4 py-2.5 rounded-full text-xs font-medium flex items-center gap-2 animate-step-enter">
            <Check className="w-3.5 h-3.5 text-[#C2A06B] shrink-0" />
            <span>{uxToast}</span>
          </div>
        </div>
      )}

      {/* ADAPTIVE FLOATING LIQUID-GLASS NAVBAR */}
      <header
        id="main-nav"
        className="fixed top-0 inset-x-0 z-40 px-0 sm:top-4 sm:px-6 pointer-events-none"
      >
        <div
          className={`forts-mobile-nav pointer-events-auto max-w-6xl mx-auto rounded-none sm:rounded-full border-x-0 border-t-0 sm:border px-5 sm:px-6 py-4 sm:py-2.5 flex items-center justify-between transition-[background-color,border-color,box-shadow] duration-300 ${
            navScrolled ? 'forts-glass-light' : 'forts-glass-dark'
          }`}
        >
          <a href="#home" className="flex flex-col leading-none group shrink-0">
            <span
              className={`font-brand-serif text-base sm:text-lg tracking-[0.16em] font-semibold transition-colors ${
                navScrolled ? 'text-[#102E46]' : 'text-[#FAF7F2]'
              }`}
            >
              THE FORTS RIVERSIDE
            </span>
            <span
              className={`tabular-nums text-xs tracking-[0.18em] mt-0.5 transition-colors ${
                navScrolled ? 'text-[#7A5E36]' : 'text-[#C2A06B]'
              }`}
            >
              Private Resort
            </span>
          </a>

          <nav
            className={`hidden lg:flex items-center gap-1 text-xs font-medium transition-colors ${
              navScrolled ? 'text-[#102E46]' : 'text-[#FAF7F2]'
            }`}
          >
            {navItems.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className={`px-3 py-1.5 rounded-full border ${
                  activeSection === item.id
                    ? navScrolled
                      ? 'border-[#C2A06B] bg-[#102E46]/5 opacity-100'
                      : 'border-[#C2A06B] bg-white/10 opacity-100'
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
              className={`hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border ${
                navScrolled
                  ? 'border-[#E3DFD7] bg-white/60 hover:border-[#C2A06B] text-[#102E46]'
                  : 'border-[#FAF7F2]/25 hover:border-[#C2A06B] text-[#FAF7F2]'
              }`}
            >
              <QrCode className="w-3.5 h-3.5 text-[#C2A06B]" />
              My booking
            </a>
            <a
              href="#booking-calendar"
              className={`hidden sm:inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-semibold shadow-sm ${
                navScrolled
                  ? 'bg-[#102E46] text-[#FAF7F2] hover:bg-[#153B59]'
                  : 'bg-[#F6F5F2] text-[#102E46] hover:bg-[#C2A06B]'
              }`}
            >
              Reserve Now
            </a>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className={`lg:hidden p-2 rounded-full border ${
                navScrolled
                  ? 'border-[#E3DFD7] text-[#102E46] hover:bg-[#F1EFEA]'
                  : 'border-[#FAF7F2]/25 text-[#FAF7F2] hover:bg-white/10'
              }`}
              aria-label="Toggle Menu"
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="pointer-events-auto lg:hidden mt-2 mx-3 sm:mx-auto max-w-6xl rounded-3xl forts-glass-panel text-[#102E46] p-4 animate-step-enter">
            <nav aria-label="Site sections" className="flex flex-col gap-1 text-sm font-medium">
              {navItems.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="px-4 py-3 rounded-xl hover:bg-[#F1EFEA]"
                >
                  {link.label}
                </a>
              ))}
              <a
                href="#booking-calendar"
                onClick={() => setMobileMenuOpen(false)}
                className="px-4 py-3 rounded-xl bg-[#102E46] text-[#FAF7F2] mt-2 text-center font-semibold"
              >
                Reserve Now
              </a>
              <a
                href="/track"
                onClick={() => setMobileMenuOpen(false)}
                className="px-4 py-3 rounded-xl border border-[#E3DFD7] text-center font-semibold"
              >
                My booking
              </a>
            </nav>
          </div>
        )}
      </header>

      <main id="main">
      {/* ========================================================================
          SCROLL-DRIVEN DAY-TO-NIGHT HERO
      ======================================================================== */}
      <section id="home" className="relative h-[150svh] sm:h-[200svh]">
        <div
          onMouseMove={handleHeroPointerMove}
          onMouseLeave={() => setHeroParallax({ x: 0, y: 0 })}
          className="sticky top-0 h-screen flex flex-col justify-between overflow-hidden bg-[#102E46] text-[#FAF7F2] pt-24 sm:pt-28 pb-0"
        >
          <div
            id="hero-bg-layer"
            className="absolute inset-0 transition-transform duration-300 ease-out will-change-transform"
            style={{
              transform: `translate3d(${heroParallax.x}px, ${heroParallax.y}px, 0) scale(1.05)`
            }}
          >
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

            <div
              className="md:hidden absolute inset-0"
              style={{
                background: `
                  linear-gradient(90deg, rgba(11, 34, 54, 0.88) 0%, rgba(16, 46, 70, 0.58) 58%, rgba(16, 46, 70, 0.2) 100%),
                  linear-gradient(180deg, rgba(11, 34, 54, 0.22) 0%, rgba(11, 34, 54, 0.12) 58%, rgba(11, 34, 54, 0.2) 100%)
                `
              }}
            />

            <div
              className="hidden md:block absolute inset-0"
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
              <div className="absolute inset-0" style={{ opacity: 1 - heroNightProgress }}>
                <SmartResortImage
                  uploadedSrc={photoUrl(cmsConfig?.site_photos, 'cover')}
                  localSrc={SITE_IMAGES.heroBackground}
                  fallbackSrc={FALLBACK_IMAGES.heroBackground}
                  alt=""
                  className="w-full h-full object-cover opacity-90"
                />
              </div>
              <div className="absolute inset-0" style={{ opacity: heroNightProgress }}>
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
            <div className="mb-6 hero-intro-item">
              <p className="inline-flex items-center gap-2 text-sm font-medium text-[#FAF7F2]/90">
                <MapPin className="w-4 h-4 text-[#C2A06B]" aria-hidden="true" />
                Private resort on the Angat River · Bustos, Bulacan
              </p>
            </div>

            <div className="grid lg:grid-cols-12 gap-10 lg:gap-12 items-end">
              <div className="lg:col-span-7">
                <h1 className="hero-intro-item font-brand-serif text-[clamp(2.9rem,12vw,6rem)] sm:text-[clamp(2.6rem,5.8vw,5.4rem)] tracking-[-0.015em] leading-[1.02] text-[#FAF7F2]">
                  The Forts <span className="block sm:inline">Riverside</span>
                </h1>
                <p className="hero-intro-item mt-5 text-sm sm:text-lg text-[#FAF7F2]/85 max-w-xl leading-relaxed font-normal">
                  Book the <strong className="font-medium text-[#FAF7F2]">whole resort</strong> for your
                  family or barkada, or host a{' '}
                  <strong className="font-medium text-[#FAF7F2]">private riverside event</strong> for up to 100
                  guests.
                </p>
              </div>
            </div>

            {/* HERO BOOKING BAR */}
            <div className="hero-intro-item relative z-30 mt-8 max-w-5xl">
              <div
                className={`forts-glass-pill w-full rounded-[1.75rem] lg:rounded-full text-[#102E46] flex flex-col lg:flex-row items-stretch lg:items-center ${
                  heroBookingPanel ? 'is-active' : ''
                }`}
              >
                {/* 1. WHAT BOOKING */}
                <div
                  role="button"
                  tabIndex={0}
                  aria-haspopup="dialog"
                  aria-expanded={heroBookingPanel === 'what'}
                  onClick={() => setHeroBookingPanel(heroBookingPanel === 'what' ? null : 'what')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setHeroBookingPanel('what');
                    }
                  }}
                  className={`forts-booking-field relative flex-1 min-w-0 px-5 py-3.5 lg:px-6 lg:py-4 rounded-t-[1.75rem] lg:rounded-full cursor-pointer flex items-center justify-between ${
                    heroBookingPanel === 'what' ? 'is-active z-10' : ''
                  }`}
                >
                  <div className="min-w-0 pr-2">
                    <span className="block tabular-nums text-xs text-[#102E46]/75 font-medium">
                      Stay or event
                    </span>
                    <span className="mt-0.5 block truncate text-sm font-semibold text-[#102E46]">
                      {selectedBookingType === 'events'
                        ? selectedPackage.shortName
                        : scheduleChosen
                        ? selectedPackage.shortName
                        : 'Choose a schedule'}
                    </span>
                  </div>
                </div>

                <div
                  className={`hidden lg:block w-[1px] h-8 bg-[#102E46]/12 transition-opacity ${
                    heroBookingPanel === 'what' || heroBookingPanel === 'when'
                      ? 'opacity-0'
                      : 'opacity-100'
                  }`}
                />

                {/* 2. WHEN */}
                <div
                  role="button"
                  tabIndex={0}
                  aria-haspopup="dialog"
                  aria-expanded={heroBookingPanel === 'when'}
                  onClick={() => setHeroBookingPanel(heroBookingPanel === 'when' ? null : 'when')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setHeroBookingPanel('when');
                    }
                  }}
                  className={`forts-booking-field relative flex-1 min-w-0 px-5 py-3.5 lg:px-6 lg:py-4 lg:rounded-full cursor-pointer flex items-center justify-between border-t lg:border-t-0 border-[#102E46]/10 ${
                    heroBookingPanel === 'when' ? 'is-active z-10' : ''
                  }`}
                >
                  <div className="min-w-0 pr-2">
                    <span className="block tabular-nums text-xs text-[#102E46]/75 font-medium">
                      Check-in dates
                    </span>
                    <span
                      className={`mt-0.5 block truncate text-sm font-semibold ${
                        checkInDateKey ? 'text-[#102E46]' : 'text-[#102E46]/75'
                      }`}
                    >
                      {checkInDateKey
                        ? selectedPackage.isOvernightMultiDay
                          ? `${formatReadableDate(checkInDateKey)} – ${formatReadableDate(checkOutDateKey)}`
                          : formatReadableDate(checkInDateKey)
                        : 'Add your dates'}
                    </span>
                  </div>

                  {selectedDates.length > 0 && heroBookingPanel === 'when' && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedDates([]);
                      }}
                      aria-label="Clear dates"
                      className="w-6 h-6 rounded-full bg-[#F1EFEA] hover:bg-[#E6DDD0] text-[#102E46] flex items-center justify-center shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div
                  className={`hidden lg:block w-[1px] h-8 bg-[#102E46]/12 transition-opacity ${
                    heroBookingPanel === 'when' || heroBookingPanel === 'who'
                      ? 'opacity-0'
                      : 'opacity-100'
                  }`}
                />

                {/* 3. WHO + PRIMARY CTA */}
                <div
                  role="button"
                  tabIndex={0}
                  aria-haspopup="dialog"
                  aria-expanded={heroBookingPanel === 'who'}
                  onClick={() => setHeroBookingPanel(heroBookingPanel === 'who' ? null : 'who')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setHeroBookingPanel('who');
                    }
                  }}
                  className={`forts-booking-field relative flex-[1.15] min-w-0 pl-5 pr-2.5 py-2.5 lg:pl-6 lg:pr-2 lg:py-2 rounded-b-[1.75rem] lg:rounded-full cursor-pointer flex items-center justify-between gap-2 border-t lg:border-t-0 border-[#102E46]/10 ${
                    heroBookingPanel === 'who' ? 'is-active z-10' : ''
                  }`}
                >
                  <div className="min-w-0 py-1">
                    <span className="block tabular-nums text-xs text-[#102E46]/75 font-medium">
                      Group size
                    </span>
                    <span className="mt-0.5 block truncate text-sm font-semibold text-[#102E46]">
                      {guestCount} {guestCount === 1 ? 'guest' : 'guests'}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setWizardStep(1);
                      setOpenPicker(checkInDateKey ? null : 'quick-edit');
                      setHeroBookingPanel(null);
                      document
                        .getElementById('booking-calendar')
                        ?.scrollIntoView({ behavior: 'smooth' });
                    }}
                    className="inline-flex bg-[#102E46] text-white hover:bg-[#153B59] items-center justify-center gap-2 whitespace-nowrap rounded-full px-5 py-3.5 text-xs lg:text-sm font-semibold shrink-0 cursor-pointer"
                  >
                    <CalendarDays className="h-4 w-4" />
                    <span>{checkInDateKey ? 'View rate' : 'Check availability'}</span>
                    <ArrowRight className="h-4 w-4 hidden md:inline" />
                  </button>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 pl-2 text-xs tabular-nums text-[#FAF7F2]/75">
                <span className="inline-flex items-center gap-1.5">
                  <ChevronDown className="h-3.5 w-3.5 text-[#C2A06B]" />
                  Scroll down
                </span>
              </div>
            </div>
          </div>

          {/* HERO POPOVER DIALOG (WHAT / WHEN / WHO) */}
          {heroBookingPanel &&
            createPortal(
              <div
                className="fixed inset-0 z-[80] flex items-center justify-center bg-[#0C2235]/55 p-4 backdrop-blur-sm animate-fade-in"
                onMouseDown={(event) => {
                  if (event.target === event.currentTarget) setHeroBookingPanel(null);
                }}
              >
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="hero-booking-dialog-title"
                  onMouseDown={(event) => event.stopPropagation()}
                  className="forts-glass-panel animate-modal-pop max-h-[min(88vh,760px)] w-full max-w-2xl overflow-y-auto rounded-[1.75rem] p-5 text-[#102E46] sm:p-7"
                >
                  <div className="mb-5 flex items-start justify-between gap-4">
                    <div>
                      <h2
                        id="hero-booking-dialog-title"
                        className="font-brand-serif text-3xl"
                      >
                        {heroBookingPanel === 'what'
                          ? 'What booking are you planning?'
                          : heroBookingPanel === 'when'
                          ? 'Choose your dates'
                          : 'Who is joining you?'}
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setHeroBookingPanel(null)}
                      aria-label="Close booking options"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E3DFD7] bg-white/80 text-[#102E46]/80 hover:bg-white hover:text-[#102E46] cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {heroBookingPanel === 'what' && (
                    <div className="space-y-5">
                      <div className="grid gap-3 sm:grid-cols-2">
                        {BOOKING_TYPES.map((type) => {
                          const Icon = type.icon;
                          const selected = selectedBookingType === type.id;
                          return (
                            <button
                              key={type.id}
                              type="button"
                              onClick={() => handleSwitchBookingType(type.id)}
                              className={`rounded-2xl border p-4 text-left cursor-pointer ${
                                selected
                                  ? 'border-[#102E46] bg-[#F1EFEA] shadow-sm'
                                  : 'border-[#E3DFD7] bg-white hover:border-[#C2A06B]'
                              }`}
                            >
                              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#102E46] text-[#C2A06B]">
                                <Icon className="h-5 w-5" />
                              </span>
                              <span className="mt-3 block font-semibold">{type.title}</span>
                              <span className="mt-1 block text-xs leading-relaxed text-[#102E46]/80">
                                {type.subtitle}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {selectedBookingType === 'resort' ? (
                        <div>
                          <p className="mb-2 tabular-nums text-xs text-[#7A5E36]">
                            Exclusive resort schedule
                          </p>
                          <div className="grid gap-2 sm:grid-cols-3">
                            {[
                              { id: 'day', packageId: 'day-tour' },
                              { id: 'night', packageId: 'night-tour' },
                              { id: 'overnight', packageId: 'overnight-family' }
                            ].map(({ id, packageId }) => {
                              const pkg = activePackages.find((item) => item.id === packageId);
                              if (!pkg) return null;
                              const Icon = pkg.icon || BedDouble;
                              const selected = scheduleChosen && resortScheduleMode === id;
                              return (
                                <button
                                  key={id}
                                  type="button"
                                  onClick={() => {
                                    handleSwitchScheduleMode(id);
                                    setHeroBookingPanel('when');
                                  }}
                                  className={`rounded-2xl border p-3.5 text-left cursor-pointer ${
                                    selected
                                      ? 'border-[#102E46] bg-[#F1EFEA]'
                                      : 'border-[#E3DFD7] bg-white hover:border-[#C2A06B]'
                                  }`}
                                >
                                  <span className="flex items-center gap-2 font-semibold text-sm">
                                    <Icon className="h-4 w-4 text-[#7A5E36]" />
                                    {pkg.shortName}
                                  </span>
                                  <span className="mt-1 block text-xs text-[#102E46]/80">
                                    {pkg.timeLabel}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : (
                        <div>
                          <p className="mb-2 tabular-nums text-xs text-[#7A5E36]">
                            Events &amp; celebrations
                          </p>
                          <div className="grid gap-2 sm:grid-cols-2">
                            {activePackages
                              .filter((pkg) => pkg.isEvent)
                              .map((pkg) => {
                                const Icon = pkg.icon || BedDouble;
                                const selected = selectedEventPkgId === pkg.id;
                                return (
                                  <button
                                    key={pkg.id}
                                    type="button"
                                    onClick={() => {
                                      setSelectedEventPkgId(pkg.id);
                                      setOccasionChosen(true);
                                      setHeroBookingPanel('when');
                                    }}
                                    className={`rounded-2xl border p-3.5 text-left cursor-pointer ${
                                      selected
                                        ? 'border-[#102E46] bg-[#F1EFEA]'
                                        : 'border-[#E3DFD7] bg-white hover:border-[#C2A06B]'
                                    }`}
                                  >
                                    <span className="flex items-center gap-2 font-semibold text-sm">
                                      <Icon className="h-4 w-4 text-[#7A5E36]" />
                                      {pkg.shortName}
                                    </span>
                                    <span className="mt-1 block text-xs text-[#102E46]/80">
                                      {pkg.paxLabel}
                                    </span>
                                  </button>
                                );
                              })}
                          </div>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => setHeroBookingPanel('when')}
                        className="inline-flex items-center gap-2 rounded-full bg-[#102E46] px-5 py-3 text-xs font-semibold text-[#FAF7F2] hover:bg-[#153B59] cursor-pointer"
                      >
                        Choose dates <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  {heroBookingPanel === 'when' && (
                    <div>
                      <div className="mb-4 flex items-center justify-between gap-3">
                        <p className="text-sm text-[#102E46]/80" aria-live="polite">
                          {!selectedPackage.isOvernightMultiDay
                            ? 'Select a date to check availability for this visit.'
                            : selectedDates.length === 1
                            ? `Check-in ${formatReadableDate(selectedDates[0])}. Now tap your check-out date (up to 2 nights).`
                            : 'Tap your check-in date, then your check-out date. Stay up to 2 nights.'}
                        </p>
                        <div className="flex shrink-0 items-center gap-2">
                          {selectedDates.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setSelectedDates([])}
                              className="px-2 text-xs font-semibold text-[#3C6E91] underline underline-offset-4 cursor-pointer"
                            >
                              Clear
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              currentMonth === 0
                                ? (setCurrentMonth(11), setCurrentYear((year) => year - 1))
                                : setCurrentMonth((month) => month - 1)
                            }
                            aria-label="Previous month"
                            className="flex h-8 w-8 items-center justify-center rounded-full border border-[#E3DFD7] bg-white hover:bg-[#F1EFEA] cursor-pointer"
                          >
                            <ChevronLeft className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              currentMonth === 11
                                ? (setCurrentMonth(0), setCurrentYear((year) => year + 1))
                                : setCurrentMonth((month) => month + 1)
                            }
                            aria-label="Next month"
                            className="flex h-8 w-8 items-center justify-center rounded-full border border-[#E3DFD7] bg-white hover:bg-[#F1EFEA] cursor-pointer"
                          >
                            <ChevronRight className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                      <div className="mb-3">{renderCalendarStatus()}</div>
                      <div className="grid gap-6 md:grid-cols-2 bg-white/85 rounded-2xl border border-[#E3DFD7] p-4">
                        <div>
                          <h3 className="mb-2 text-center font-semibold text-sm">
                            {monthNames[currentMonth]} {currentYear}
                          </h3>
                          {renderCleanMonthGrid(firstMonthCells, handleHeroDatePick)}
                        </div>
                        <div className="hidden md:block">
                          <h3 className="mb-2 text-center font-semibold text-sm">
                            {monthNames[secondMonthYear.month]} {secondMonthYear.year}
                          </h3>
                          {renderCleanMonthGrid(secondMonthCells, handleHeroDatePick)}
                        </div>
                      </div>
                      {selectedPackage.isOvernightMultiDay && selectedDates.length === 1 && (
                        <div className="mt-4 flex justify-end">
                          <button
                            type="button"
                            onClick={() => setHeroBookingPanel('who')}
                            className="inline-flex items-center gap-2 rounded-full bg-[#102E46] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#153B59] cursor-pointer"
                          >
                            Continue with 1 night <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                      {availabilityStatus === 'ready' && (
                      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 pt-2 text-xs text-[#102E46]/80">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
                          Partly booked
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-full bg-rose-400" />
                          Fully booked
                        </span>
                      </div>
                      )}
                    </div>
                  )}

                  {heroBookingPanel === 'who' && (
                    <div>
                      <p className="mb-4 text-sm text-[#102E46]/80">
                        {selectedBookingType === 'events'
                          ? 'Events begin at 31 guests.'
                          : 'We match the right package and included rooms to your group.'}
                      </p>
                      <div className="flex items-center justify-between gap-4 rounded-2xl border border-[#E3DFD7] bg-white p-4">
                        <div>
                          <p className="font-semibold">Guests</p>
                          <p className="text-xs text-[#102E46]/80">Adults and children</p>
                        </div>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            aria-label="Decrease guest count"
                            disabled={guestCount <= guestMin}
                            onClick={() => setGuestCount((count) => Math.max(guestMin, count - 1))}
                            className="flex h-9 w-9 items-center justify-center rounded-full border border-[#E3DFD7] hover:bg-[#F1EFEA] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                          >
                            <Minus className="h-4 w-4" />
                          </button>
                          <GuestNumberField
                            value={guestCount}
                            min={guestMin}
                            max={guestMax}
                            onChange={setGuestCount}
                            label="Number of guests"
                            className="w-16 py-1 text-lg"
                          />
                          <button
                            type="button"
                            aria-label="Increase guest count"
                            disabled={guestCount >= guestMax}
                            onClick={() => setGuestCount((count) => Math.min(guestMax, count + 1))}
                            className="flex h-9 w-9 items-center justify-center rounded-full border border-[#E3DFD7] hover:bg-[#F1EFEA] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                      <div className="mt-5 flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => setHeroBookingPanel(null)}
                          className="rounded-full border border-[#E3DFD7] bg-white px-5 py-3 text-xs font-semibold text-[#102E46] hover:border-[#102E46] cursor-pointer"
                        >
                          Done
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setWizardStep(1);
                            setOpenPicker(checkInDateKey ? null : 'quick-edit');
                            setHeroBookingPanel(null);
                            document
                              .getElementById('booking-calendar')
                              ?.scrollIntoView({ behavior: 'smooth' });
                          }}
                          className="inline-flex items-center gap-2 rounded-full bg-[#102E46] px-5 py-3 text-xs font-semibold text-[#FAF7F2] hover:bg-[#153B59] cursor-pointer"
                        >
                          {checkInDateKey ? 'Review rate breakdown' : 'Pick dates on calendar'}{' '}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>,
              document.body
            )}

          {/* Owner's announcement line (CMS banner), static and readable */}
          <div className="relative z-10 border-t border-white/10 bg-[#0C2235] text-[#FAF7F2] px-5 py-3.5">
            <p className="max-w-6xl mx-auto flex flex-wrap items-center justify-center gap-x-6 gap-y-1 text-center text-sm">
              <span className="font-semibold">{fillPrices(activeBanner.highlight, sitePrices)}</span>
              <span className="text-[#FAF7F2]/85">{fillPrices(activeBanner.subtext1, sitePrices)}</span>
              <span className="text-[#FAF7F2]/85">{fillPrices(activeBanner.subtext2, sitePrices)}</span>
            </p>
          </div>
        </div>
      </section>

      {/* ========================================================================
          2-STEP LIVE RESERVATION CALCULATOR
      ======================================================================== */}
      <section
        id="booking-calendar"
        className="forts-section-wash py-16 sm:py-24 bg-[#F6F5F2] text-[#102E46] px-5 sm:px-8"
      >
        <div className="max-w-6xl mx-auto">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            <div>
              <h2 className="font-brand-serif text-4xl sm:text-5xl tracking-[-0.015em] text-[#102E46]">
                {wizardStep === 1
                  ? 'Plan your stay'
                  : selectedPackage.isEvent
                  ? 'Event schedule & quotation'
                  : 'Review & hold your dates'}
              </h2>
              <p className="mt-2 text-sm text-[#102E46]/80">
                Book direct with the resort. No platform fees, and the price you see is the price you pay.
              </p>
            </div>

            {/* Compact 2-Step Pill Stepper with Completion Feedback */}
            <div
              id="booking-stepper"
              role="group"
              aria-label="Reservation steps"
              className="inline-flex items-center bg-white border border-[#E3DFD7] p-1 rounded-full self-start sm:self-auto scroll-mt-24"
            >
              <button
                type="button"
                aria-current={wizardStep === 1 ? 'step' : undefined}
                onClick={() => setWizardStep(1)}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap cursor-pointer ${
                  wizardStep === 1
                    ? 'bg-[#102E46] text-[#FAF7F2] shadow-sm'
                    : 'text-[#102E46]/75 hover:text-[#102E46]'
                }`}
              >
                <span
                  className={`w-4 h-4 rounded-full tabular-nums text-xs flex items-center justify-center font-semibold ${
                    wizardStep === 1
                      ? 'bg-[#C2A06B] text-[#102E46]'
                      : stepOneReady
                      ? 'bg-emerald-600 text-white'
                      : 'bg-[#F1EFEA] text-[#7A5E36]'
                  }`}
                >
                  {stepOneReady && wizardStep !== 1 ? <Check className="w-2.5 h-2.5 stroke-[3]" /> : '1'}
                </span>
                <span>Plan</span>
              </button>

              <ChevronRight className="w-3.5 h-3.5 text-[#7A5E36] mx-0.5" />

              <button
                type="button"
                aria-current={wizardStep === 2 ? 'step' : undefined}
                onClick={goToStepTwo}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap cursor-pointer ${
                  wizardStep === 2
                    ? 'bg-[#102E46] text-[#FAF7F2] shadow-sm'
                    : stepOneReady
                    ? 'text-[#102E46] hover:bg-[#102E46]/5'
                    : 'text-[#102E46]/80'
                }`}
              >
                <span
                  className={`w-4 h-4 rounded-full tabular-nums text-xs flex items-center justify-center font-semibold ${
                    wizardStep === 2
                      ? 'bg-[#C2A06B] text-[#102E46]'
                      : 'bg-[#F1EFEA] text-[#7A5E36]'
                  }`}
                >
                  2
                </span>
                <span>{selectedPackage.isEvent ? 'Event schedule' : 'Review & hold'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* LEFT COLUMN (7 cols) */}
            <div className="lg:col-span-7 space-y-4">
              {wizardStep === 1 ? (
                <div key="step-1" className="space-y-4 animate-step-enter">
                  {/* 1. SCHEDULE & CALENDAR CARD */}
                  <div className="forts-surface rounded-3xl overflow-hidden">
                    <div className="px-4 py-3.5 sm:px-5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-[#102E46] text-[#C2A06B] flex items-center justify-center shrink-0">
                          <Clock className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[#102E46] truncate">
                            {selectedPackage.shortName}{' '}
                            <span className="font-normal text-[#102E46]/80 text-xs">
                              ({selectedPackage.timeLabel})
                            </span>
                          </div>
                          <div className="text-xs text-[#102E46]/80 flex items-center gap-1.5 mt-0.5 truncate">
                            <span className={checkInDateKey ? 'font-medium text-[#102E46]' : 'text-[#7A5E36] font-medium'}>
                              {checkInDateKey
                                ? selectedPackage.isOvernightMultiDay
                                  ? `${formatReadableDate(checkInDateKey)} – ${formatReadableDate(
                                      checkOutDateKey
                                    )}`
                                  : formatReadableDate(checkInDateKey)
                                : 'Pick a date below'}
                            </span>
                            <span className="text-[#102E46]/40" aria-hidden="true">•</span>
                            <span>
                              {guestCount} {guestCount === 1 ? 'guest' : 'guests'}
                            </span>
                            {stayPicked && !selectedPackage.isEvent && priceBreakdown.available && (
                              <>
                                <span className="text-[#102E46]/40 lg:hidden" aria-hidden="true">•</span>
                                <span className="tabular-nums font-semibold text-[#26547C] lg:hidden ">
                                  {formatPHP(priceBreakdown.total)}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setOpenPicker(openPicker === 'quick-edit' ? null : 'quick-edit')
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[#E3DFD7] bg-[#F6F5F2] hover:border-[#102E46] text-xs font-semibold text-[#102E46] shrink-0 cursor-pointer"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5 text-[#7A5E36]" />
                        <span>{openPicker === 'quick-edit' ? 'Collapse' : 'Dates & Guests'}</span>
                      </button>
                    </div>

                    {openPicker === 'quick-edit' && (
                      <div className="px-4 pb-5 pt-4 sm:px-5 border-t border-[#E3DFD7] bg-[#F6F5F2]/65 space-y-4 animate-step-enter">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="inline-flex p-1 rounded-full bg-white border border-[#E3DFD7]">
                            {BOOKING_TYPES.map((type) => (
                              <button
                                key={type.id}
                                type="button"
                                onClick={() => handleSwitchBookingType(type.id)}
                                className={`px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer ${
                                  selectedBookingType === type.id
                                    ? 'bg-[#102E46] text-[#FAF7F2]'
                                    : 'text-[#102E46]/80 hover:text-[#102E46]'
                                }`}
                              >
                                {type.title}
                              </button>
                            ))}
                          </div>

                          <div className="px-3 py-1 rounded-full bg-white border border-[#E3DFD7] flex items-center gap-2.5 text-xs">
                            <span className="text-[#102E46]/80 font-medium">Guests</span>
                            <button
                              type="button"
                              aria-label="Decrease guests"
                              disabled={guestCount <= guestMin}
                              onClick={() => setGuestCount((c) => Math.max(guestMin, c - 1))}
                              className="w-6 h-6 rounded-full bg-[#F1EFEA] hover:bg-[#102E46] hover:text-[#FAF7F2] flex items-center justify-center font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-[#F1EFEA] disabled:hover:text-[#102E46]"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <GuestNumberField
                              value={guestCount}
                              min={guestMin}
                              max={guestMax}
                              onChange={setGuestCount}
                              label="Number of guests"
                              className="w-10 py-0.5 text-xs"
                            />
                            <button
                              type="button"
                              aria-label="Increase guests"
                              disabled={guestCount >= guestMax}
                              onClick={() => setGuestCount((c) => Math.min(guestMax, c + 1))}
                              className="w-6 h-6 rounded-full bg-[#F1EFEA] hover:bg-[#102E46] hover:text-[#FAF7F2] flex items-center justify-center font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-[#F1EFEA] disabled:hover:text-[#102E46]"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        <div>
                          <div className="tabular-nums text-xs font-medium text-[#7A5E36] mb-2">
                            {selectedBookingType === 'resort'
                              ? 'Schedule'
                              : 'Celebration package'}
                          </div>
                          {selectedBookingType === 'resort' ? (
                            <div className="flex flex-wrap gap-2">
                              {[
                                { id: 'day', label: 'Day Tour · 8AM–5PM' },
                                { id: 'night', label: 'Night Tour · 8PM–5AM' },
                                { id: 'overnight', label: 'Overnight Stay · 2PM–12NN' }
                              ].map((m) => {
                                const active = resortScheduleMode === m.id;
                                return (
                                  <button
                                    key={m.id}
                                    type="button"
                                    onClick={() => handleSwitchScheduleMode(m.id)}
                                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border cursor-pointer ${
                                      active
                                        ? 'bg-[#102E46] text-[#FAF7F2] border-[#102E46]'
                                        : 'bg-white text-[#102E46] border-[#E3DFD7] hover:border-[#102E46]'
                                    }`}
                                  >
                                    {m.label}
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <div className="flex flex-wrap gap-2">
                              {activePackages
                                .filter((p) => p.category === 'events')
                                .map((evPkg) => {
                                  const active = selectedPackage.id === evPkg.id;
                                  return (
                                    <button
                                      key={evPkg.id}
                                      type="button"
                                      onClick={() => {
                                        setSelectedEventPkgId(evPkg.id);
                                        setOccasionChosen(true);
                                      }}
                                      className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border cursor-pointer ${
                                        active
                                          ? 'bg-[#102E46] text-[#FAF7F2] border-[#102E46]'
                                          : 'bg-white text-[#102E46] border-[#E3DFD7] hover:border-[#102E46]'
                                      }`}
                                    >
                                      {evPkg.shortName} ({evPkg.paxLabel})
                                    </button>
                                  );
                                })}
                            </div>
                          )}
                        </div>

                        <div className="pt-3 border-t border-[#E3DFD7]">
                          <div className="flex items-center justify-between mb-3">
                            <span className="tabular-nums text-xs font-medium text-[#7A5E36]">
                              Select date · {monthNames[currentMonth]} {currentYear}
                              {selectedPackage.isOvernightMultiDay ? ' (up to 2 nights)' : ''}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {selectedDates.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setSelectedDates([])}
                                  className="text-xs font-semibold text-[#3C6E91] underline mr-2 cursor-pointer"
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
                                className="w-7 h-7 rounded-full border border-[#E3DFD7] bg-white flex items-center justify-center hover:bg-[#F1EFEA] cursor-pointer"
                                aria-label="Previous Month"
                              >
                                <ChevronLeft className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  currentMonth === 11
                                    ? (setCurrentMonth(0), setCurrentYear((y) => y + 1))
                                    : setCurrentMonth((m) => m + 1)
                                }
                                className="w-7 h-7 rounded-full border border-[#E3DFD7] bg-white flex items-center justify-center hover:bg-[#F1EFEA] cursor-pointer"
                                aria-label="Next Month"
                              >
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="mb-3">{renderCalendarStatus()}</div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 bg-white p-4 rounded-2xl border border-[#E3DFD7]">
                            <div>
                              <div className="text-center text-xs font-semibold text-[#102E46] mb-2 md:block hidden">
                                {monthNames[currentMonth]} {currentYear}
                              </div>
                              {renderCleanMonthGrid(firstMonthCells)}
                            </div>
                            <div className="hidden md:block">
                              <div className="text-center text-xs font-semibold text-[#102E46] mb-2">
                                {monthNames[secondMonthYear.month]} {secondMonthYear.year}
                              </div>
                              {renderCleanMonthGrid(secondMonthCells)}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 2. ROOMS & ADD-ONS / EVENT HOURS */}
                  {selectedPackage.isEvent ? (
                    <div className="forts-surface rounded-3xl p-5 sm:p-6 space-y-4">
                      <h3 className="font-brand-serif text-2xl text-[#102E46] flex items-center gap-2">
                        <PartyPopper className="w-5 h-5 text-[#7A5E36]" />
                        Preferred Event Duration (Setup &amp; Cleanup Included)
                      </h3>
                      <div className="grid grid-cols-1 gap-2">
                        {[...EVENT_CHOICES.map((c) => c.label), CUSTOM_EVENT].map((sched) => (
                          <button
                            key={sched}
                            type="button"
                            onClick={() => setEventTimePreference(sched)}
                            className={`px-4 py-3 rounded-2xl text-left text-xs font-semibold flex items-center justify-between cursor-pointer ${
                              eventTimePreference === sched
                                ? 'border-2 border-[#102E46] bg-[#F1EFEA]/70 text-[#102E46]'
                                : 'bg-white text-[#102E46] border border-[#E3DFD7] hover:border-[#3C6E91]'
                            }`}
                          >
                            <span>{sched}</span>
                            {eventTimePreference === sched && <Check className="w-4 h-4 text-[#7A5E36]" />}
                          </button>
                        ))}
                      </div>
                      {eventTimePreference === CUSTOM_EVENT && (
                        <div className="p-4 rounded-2xl bg-[#F6F5F2] border border-[#E3DFD7] space-y-2 animate-step-enter">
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
                                  className="w-full px-3 py-2 text-sm bg-white rounded-xl border border-[#E3DFD7] text-[#102E46]"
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
                              eventTimes.valid ? 'text-[#102E46]/80' : 'text-rose-700 font-semibold'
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
                          className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2"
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
                    </div>
                  ) : (
                    <div className="forts-surface rounded-3xl p-5 sm:p-6">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#E3DFD7]">
                        <div className="inline-flex p-1 rounded-full bg-[#F1EFEA] border border-[#E3DFD7] self-start">
                          <button
                            type="button"
                            onClick={() => setStepTwoCustomizeTab('rooms')}
                            className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-semibold whitespace-nowrap cursor-pointer ${
                              stepTwoCustomizeTab === 'rooms'
                                ? 'bg-[#102E46] text-[#FAF7F2] shadow-sm'
                                : 'text-[#102E46]/80 hover:text-[#102E46]'
                            }`}
                          >
                            <BedDouble className="w-3.5 h-3.5 text-[#C2A06B]" />
                            <span>Extra rooms</span>
                            {effectiveAddedRooms.length > 0 && (
                              <span className="ml-0.5 px-1.5 rounded-full text-xs tabular-nums font-semibold bg-[#C2A06B] text-[#102E46]">
                                {effectiveAddedRooms.length}
                              </span>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => setStepTwoCustomizeTab('addons')}
                            className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-semibold whitespace-nowrap cursor-pointer ${
                              stepTwoCustomizeTab === 'addons'
                                ? 'bg-[#102E46] text-[#FAF7F2] shadow-sm'
                                : 'text-[#102E46]/80 hover:text-[#102E46]'
                            }`}
                          >
                            <Flame className="w-3.5 h-3.5 text-[#C2A06B]" />
                            <span>Add-ons</span>
                            {selectedAddonCount > 0 && (
                              <span className="ml-0.5 px-1.5 rounded-full text-xs tabular-nums font-semibold bg-[#C2A06B] text-[#102E46]">
                                {selectedAddonCount}
                              </span>
                            )}
                          </button>
                        </div>

                        <span className="text-xs font-medium text-[#26547C] bg-[#F6F5F2] border border-[#E3DFD7] px-3 py-1 rounded-full self-start sm:self-auto">
                          Zero corkage on outside food
                        </span>
                      </div>

                      {stepTwoCustomizeTab === 'rooms' ? (
                        <div key="tab-rooms" className="pt-4 animate-step-enter">
                          <RoomAddonSelector
                            rooms={activeRoomsData}
                            includedIds={includedRoomIds}
                            addedIds={effectiveAddedRooms}
                            nightsCount={Math.max(1, priceBreakdown.nightsCount)}
                            onToggle={toggleRoom}
                          />
                        </div>
                      ) : (
                        <div key="tab-addons" className="pt-4 animate-step-enter">
                          {offeredAddons.length === 0 && (
                            <p className="mb-3 text-sm text-[#102E46]/80">
                              LPG cooking, extra mattresses, ice and charcoal can also be arranged
                              at the resort on arrival. See the prices in Questions guests ask.
                            </p>
                          )}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            {offeredAddons.map((item) => {
                              const qty = effectiveAddonQty[item.itemKey] || 0;
                              const unit = item.per === 'night' ? '/night' : '';
                              return (
                                <div
                                  key={item.itemKey}
                                  className={`px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-2 ${
                                    qty > 0
                                      ? 'border-[#102E46] bg-[#F1EFEA]/70'
                                      : 'border-[#E3DFD7] bg-white'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="font-semibold text-sm text-[#102E46]">
                                      {item.label}
                                    </div>
                                    <div className="text-xs tabular-nums text-[#102E46]/80 ">
                                      +{formatPHP(item.unitPrice)}
                                      {unit}
                                    </div>
                                  </div>

                                  {item.maxQty === 1 ? (
                                    <button
                                      type="button"
                                      aria-pressed={qty > 0}
                                      onClick={() => setAddon(item.itemKey, qty ? 0 : 1)}
                                      className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                                        qty
                                          ? 'border-[#102E46] bg-[#102E46] text-[#FAF7F2]'
                                          : 'border-[#E3DFD7] bg-[#F6F5F2] text-[#102E46] hover:border-[#102E46]'
                                      }`}
                                    >
                                      {qty ? (
                                        <>
                                          <Check className="w-3 h-3 text-[#C2A06B]" />
                                          <span>Added</span>
                                        </>
                                      ) : (
                                        <>
                                          <Plus className="w-3 h-3" />
                                          <span>Add</span>
                                        </>
                                      )}
                                    </button>
                                  ) : (
                                    <div className="flex items-center gap-2 shrink-0">
                                      <button
                                        type="button"
                                        disabled={qty === 0}
                                        onClick={() => setAddon(item.itemKey, qty - 1)}
                                        aria-label={`Decrease ${item.label}`}
                                        className={`w-7 h-7 rounded-full border flex items-center justify-center ${
                                          qty === 0
                                            ? 'border-[#E3DFD7] text-[#102E46]/30 cursor-not-allowed'
                                            : 'border-[#E3DFD7] text-[#102E46] hover:bg-[#102E46] hover:text-[#FAF7F2] cursor-pointer'
                                        }`}
                                      >
                                        <Minus className="w-3 h-3" />
                                      </button>
                                      <span className="w-4 text-center tabular-nums text-xs font-semibold text-[#102E46] ">
                                        {qty}
                                      </span>
                                      <button
                                        type="button"
                                        disabled={qty >= item.maxQty}
                                        onClick={() =>
                                          setAddon(item.itemKey, Math.min(item.maxQty, qty + 1))
                                        }
                                        aria-label={`Increase ${item.label}`}
                                        className="w-7 h-7 rounded-full border border-[#E3DFD7] text-[#102E46] hover:bg-[#102E46] hover:text-[#FAF7F2] flex items-center justify-center cursor-pointer disabled:opacity-40"
                                      >
                                        <Plus className="w-3 h-3" />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })}

                            <div
                              className={`px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-2 ${
                                extendedHours > 0
                                  ? 'border-[#102E46] bg-[#F1EFEA]/70'
                                  : 'border-[#E3DFD7] bg-white'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="font-semibold text-sm text-[#102E46]">
                                  Extended Stay Hours
                                </div>
                                <div className="text-xs tabular-nums text-[#102E46]/80 ">
                                  +{formatPHP(selectedPackage.extendedHourRate || 500)}/hr (max 2)
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  disabled={extendedHours === 0}
                                  onClick={() => setExtendedHours((h) => Math.max(0, h - 1))}
                                  aria-label="Decrease extended hours"
                                  className={`w-7 h-7 rounded-full border flex items-center justify-center ${
                                    extendedHours === 0
                                      ? 'border-[#E3DFD7] text-[#102E46]/30 cursor-not-allowed'
                                      : 'border-[#E3DFD7] text-[#102E46] hover:bg-[#102E46] hover:text-[#FAF7F2] cursor-pointer'
                                  }`}
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <span className="w-4 text-center tabular-nums text-xs font-semibold text-[#102E46] ">
                                  {extendedHours}
                                </span>
                                <button
                                  type="button"
                                  disabled={extendedHours >= 2}
                                  onClick={() => setExtendedHours((h) => Math.min(2, h + 1))}
                                  aria-label="Increase extended hours"
                                  className="w-7 h-7 rounded-full border border-[#E3DFD7] text-[#102E46] hover:bg-[#102E46] hover:text-[#FAF7F2] flex items-center justify-center cursor-pointer disabled:opacity-40"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {dateLimitNotice && (
                    <div
                      id="partly-booked-banner"
                      role="status"
                      className="px-4 py-2.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium flex items-center gap-2 animate-step-enter"
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 text-amber-700" />
                      <span>{dateLimitNotice}</span>
                    </div>
                  )}
                </div>
              ) : (
                /* STEP 2: RESERVATION DETAILS & PAYMENT SUMMARY */
                <div key="step-2" className="forts-surface rounded-3xl p-5 sm:p-6 space-y-4 animate-step-enter">
                  <div className="flex items-center justify-between border-b border-[#E3DFD7] pb-3.5">
                    <div>
                      <h3 className="font-brand-serif text-2xl text-[#102E46]">
                        {selectedPackage.isEvent
                          ? 'Review Event Details'
                          : 'Review Stay & Payment'}
                      </h3>
                      <p className="text-xs text-[#102E46]/80 mt-0.5">
                        Verify your selected package, included rooms, and 50% downpayment terms.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setWizardStep(1)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#E3DFD7] bg-[#F6F5F2] text-xs font-semibold text-[#102E46] hover:border-[#102E46] cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Edit Stay</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="p-4 rounded-2xl bg-[#F6F5F2] border border-[#E3DFD7] space-y-1">
                      <span className="tabular-nums text-xs text-[#7A5E36]">
                        Selected schedule
                      </span>
                      <div className="font-semibold text-sm text-[#102E46]">
                        {selectedPackage.name}
                      </div>
                      <div className="text-[#102E46]/80">
                        {checkInDateKey ? formatReadableDate(checkInDateKey) : 'Date pending'} ·{' '}
                        {guestCount} guests
                      </div>
                    </div>

                    <div className="p-4 rounded-2xl bg-[#F6F5F2] border border-[#E3DFD7] space-y-1">
                      <span className="tabular-nums text-xs text-[#7A5E36]">
                        Accommodations
                      </span>
                      <div className="font-semibold text-sm text-[#102E46]">
                        {includedRoomNames || 'Full Resort Grounds'}
                      </div>
                      <div className="text-[#102E46]/80">
                        {effectiveAddedRooms.length > 0
                          ? `+ ${effectiveAddedRooms.length} extra room${effectiveAddedRooms.length > 1 ? 's' : ''} added`
                          : 'Package rooms included'}
                      </div>
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-[#F1EFEA]/70 border border-[#E3DFD7] space-y-2.5">
                    <div className="tabular-nums text-xs font-medium text-[#7A5E36]">
                      Accepted 50% downpayment channels
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      <div className="p-3 rounded-xl bg-white border border-[#E3DFD7] flex items-center justify-between">
                        <div>
                          <div className="font-semibold text-[#102E46]">GCash Direct</div>
                          <div className="tabular-nums text-[#102E46]/80 mt-0.5">
                            {activePaymentAccounts.gcashNumber}
                          </div>
                        </div>
                        <Smartphone className="w-4 h-4 text-[#3C6E91]" />
                      </div>
                      {showBdo && (
                      <div className="p-3 rounded-xl bg-white border border-[#E3DFD7] flex items-center justify-between">
                        <div>
                          <div className="font-semibold text-[#102E46]">BDO Bank Transfer</div>
                          <div className="tabular-nums text-[#102E46]/80 mt-0.5">
                            InstaPay / QR Transfer
                          </div>
                        </div>
                        <Building2 className="w-4 h-4 text-[#7A5E36]" />
                      </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* RIGHT COLUMN (5 cols): STICKY LIQUID-GLASS RATE BREAKDOWN */}
            <div className="lg:col-span-5 lg:sticky lg:top-24">
              <div className="forts-glass-dark text-[#FAF7F2] rounded-3xl p-5 sm:p-6">
                <div className="flex items-center justify-between pb-3.5 border-b border-[#FAF7F2]/15">
                  <div>
                    <h4 className="font-brand-serif text-2xl text-[#FAF7F2] mt-0.5">
                      Rate Breakdown
                    </h4>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-white/10 border border-[#FAF7F2]/15 text-xs tabular-nums text-[#FAF7F2]">
                    {checkInDateKey ? formatReadableDate(checkInDateKey) : 'Pick date'}
                  </span>
                </div>

                {stayPicked && !selectedPackage.isEvent ? (
                  <>
                    <div className="py-4 border-b border-[#FAF7F2]/15 space-y-2 text-xs sm:text-[13px] tabular-nums">
                      {priceBreakdown.nightlyDetails.map((n) => (
                        <div
                          key={n.dateKey}
                          className="flex items-center justify-between text-[#FAF7F2]/90"
                        >
                          <span>
                            {selectedPackage.isOvernightMultiDay
                              ? `Night ${n.nightNumber} (${formatReadableDate(n.dateKey)})`
                              : `${selectedPackage.shortName} (${n.tierLabel})`}
                          </span>
                          <span className="tabular-nums font-medium">{formatPHP(n.rate)}</span>
                        </div>
                      ))}

                      {priceBreakdown.excessFee > 0 && (
                        <div className="flex items-center justify-between text-[#FAF7F2]/80">
                          <span>Extra guests ({priceBreakdown.excessGuests} pax)</span>
                          <span className="tabular-nums font-medium">
                            +{formatPHP(priceBreakdown.excessFee)}
                          </span>
                        </div>
                      )}

                      {priceBreakdown.roomLines.map((room) => (
                        <div
                          key={room.id}
                          className="flex items-center justify-between text-[#FAF7F2]/80"
                        >
                          <span>Extra room: {room.name}</span>
                          <span className="tabular-nums font-medium">
                            +{formatPHP(room.amount)}
                          </span>
                        </div>
                      ))}

                      {priceBreakdown.addonLines.map((addon) => (
                        <div
                          key={addon.key}
                          className="flex items-center justify-between text-[#FAF7F2]/80"
                        >
                          <span>
                            {addon.label} × {addon.qty}
                          </span>
                          <span className="tabular-nums font-medium">
                            +{formatPHP(addon.amount)}
                          </span>
                        </div>
                      ))}

                      {priceBreakdown.extendedFee > 0 && (
                        <div className="flex items-center justify-between text-[#FAF7F2]/80">
                          <span>Extended hours ({extendedHours}h)</span>
                          <span className="tabular-nums font-medium">
                            +{formatPHP(priceBreakdown.extendedFee)}
                          </span>
                        </div>
                      )}

                      {priceBreakdown.promoDiscount > 0 && appliedPromo && (
                        <div className="flex items-center justify-between text-[#C2A06B] font-medium">
                          <span className="flex items-center gap-1.5">
                            <span>Promo ({appliedPromo.code})</span>
                            <button
                              type="button"
                              onClick={() => {
                                setAppliedPromo(null);
                                setPromoCodeInput('');
                                setPromoFeedback('');
                              }}
                              className="text-xs underline text-[#FAF7F2]/80 hover:text-[#FAF7F2] cursor-pointer"
                            >
                              Remove
                            </button>
                          </span>
                          <span className="tabular-nums">
                            −{formatPHP(priceBreakdown.promoDiscount)}
                          </span>
                        </div>
                      )}
                    </div>

                    {promoSystemEnabled && !appliedPromo && (
                      <div className="py-3 border-b border-[#FAF7F2]/15">
                        {openPicker !== 'promo' && !promoCodeInput ? (
                          <button
                            type="button"
                            onClick={() => setOpenPicker('promo')}
                            className="w-full flex items-center justify-between text-xs font-medium text-[#C2A06B] hover:text-[#FAF7F2] cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-1.5">
                              <Tag className="w-3.5 h-3.5" />
                              <span>Have a promo code?</span>
                            </span>
                            <ChevronDown className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <div className="space-y-1.5 animate-step-enter">
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                placeholder="PROMO CODE"
                                value={promoCodeInput}
                                onChange={(e) =>
                                  setPromoCodeInput(e.target.value.toUpperCase())
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    applyPromoCodeByString(promoCodeInput);
                                  }
                                }}
                                className="flex-1 min-w-0 px-3 py-1.5 rounded-xl border border-[#FAF7F2]/20 bg-[#153B59]/70 text-xs tabular-nums uppercase text-[#FAF7F2] placeholder:text-[#FAF7F2]/40 focus:outline-none focus:border-[#C2A06B]"
                              />
                              <button
                                type="button"
                                disabled={isApplyingPromo || !promoCodeInput.trim()}
                                onClick={() => applyPromoCodeByString(promoCodeInput)}
                                className="px-3.5 py-1.5 rounded-xl bg-[#C2A06B] hover:bg-[#F6F5F2] text-[#102E46] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                              >
                                {isApplyingPromo && <Loader2 className="w-3 h-3 animate-spin" />}
                                <span>{isApplyingPromo ? 'Checking…' : 'Apply'}</span>
                              </button>
                            </div>
                            {promoFeedback && (
                              <p className="text-xs text-[#E8C98F]">{promoFeedback}</p>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="pt-4 space-y-3 tabular-nums">
                      <div className="flex items-center justify-between text-sm sm:text-base font-semibold text-[#FAF7F2]">
                        <span>Total Exclusive Rate</span>
                        <span
                          key={priceBreakdown.total}
                          className="tabular-nums text-xl animate-price-pulse"
                        >
                          {priceBreakdown.available ? formatPHP(priceBreakdown.total) : '—'}
                        </span>
                      </div>

                      {priceBreakdown.available && (
                        <div className="p-3.5 rounded-2xl bg-white/8 border border-[#FAF7F2]/15 flex items-center justify-between gap-2">
                          <div>
                            <div className="text-xs font-semibold text-[#C2A06B]">
                              50% Downpayment to Lock Date
                            </div>
                            <div className="text-xs text-[#FAF7F2]/80">
                              Balance of {formatPHP(priceBreakdown.arrivalBalance50)} on check-in
                            </div>
                          </div>
                          <div className="tabular-nums text-base font-semibold text-[#FAF7F2] shrink-0">
                            {formatPHP(priceBreakdown.downPayment50)}
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="py-5 border-b border-[#FAF7F2]/15 text-xs text-[#FAF7F2]/75 space-y-1.5">
                    <p>
                      {selectedPackage.isEvent
                        ? checkInDateKey
                          ? `${selectedPackage.shortName} on ${formatReadableDate(checkInDateKey)} for ${guestCount} guests. Custom event pricing follows your hours and headcount.`
                          : 'Pick your event date on the calendar to request a quote.'
                        : 'Pick a check-in date on the calendar to see your price.'}
                    </p>
                  </div>
                )}

                <div className="pt-4">
                  {availabilityStatus === 'error' && (
                    <div role="alert" className="mb-3 rounded-2xl border border-amber-300/60 bg-amber-100/10 p-3.5 text-xs text-[#FAF7F2]">
                      <p className="font-semibold text-[#F3D9A4]">Online booking is having trouble right now.</p>
                      <p className="mt-1 text-[#FAF7F2]/85">
                        You can still try; we re-check your dates before holding them. Or reach us
                        directly:
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        <a
                          href={activePaymentAccounts.facebookUrl || 'https://www.facebook.com/theforts.ph/'}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded-full bg-[#F6F5F2] px-3 py-1.5 font-semibold text-[#102E46] hover:bg-white"
                        >
                          Message us on Facebook
                        </a>
                        <a
                          href={`tel:${telHref(activePaymentAccounts.contactPhone)}`}
                          className="rounded-full border border-[#FAF7F2]/40 px-3 py-1.5 font-semibold text-[#FAF7F2] hover:bg-white/10"
                        >
                          Call {displayPhone(activePaymentAccounts.contactPhone)}
                        </a>
                        <button
                          type="button"
                          onClick={retryAvailability}
                          className="rounded-full border border-[#FAF7F2]/40 px-3 py-1.5 font-semibold text-[#FAF7F2] hover:bg-white/10 cursor-pointer"
                        >
                          Retry
                        </button>
                      </div>
                    </div>
                  )}
                  {wizardStep === 2 && !selectedPackage.isEvent && (
                    <ul className="mb-3 space-y-1.5 rounded-2xl border border-[#FAF7F2]/15 bg-white/5 p-3.5 text-xs text-[#FAF7F2]/90">
                      <li>
                        <strong className="text-[#FAF7F2]">Your dates are held for 24 hours.</strong>{' '}
                        Unpaid holds are released automatically.
                      </li>
                      <li>
                        <strong className="text-[#FAF7F2]">The 50% deposit is non-refundable.</strong>{' '}
                        One reschedule is allowed at least 7 days before check-in.
                      </li>
                      <li>
                        <a href="#policies" className="underline underline-offset-4 hover:text-white">
                          Read the full payment terms
                        </a>
                      </li>
                    </ul>
                  )}
                  {wizardStep === 1 ? (
                    <button
                      type="button"
                      disabled={!stepOneReady}
                      onClick={goToStepTwo}
                      className={`w-full py-3.5 rounded-full font-semibold text-xs tracking-wide flex items-center justify-center gap-2 shadow-sm ${
                        stepOneReady
                          ? 'forts-booking-cta text-[#102E46] cursor-pointer'
                          : 'bg-[#F6F5F2]/10 text-[#FAF7F2]/80 border border-[#FAF7F2]/10 cursor-not-allowed'
                      }`}
                    >
                      <span>
                        {!stayPicked
                          ? 'Pick a date first'
                          : !priceBreakdown.available
                          ? 'That date is taken'
                          : eventProblem
                          ? 'Adjust Event Schedule'
                          : 'Continue to Guest Details'}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                          id="hold-dates-trigger"
                      type="button"
                      disabled={!readyToHold}
                      onClick={openBookingModal}
                      className={`w-full py-3.5 rounded-full font-semibold text-xs tracking-wide flex items-center justify-center gap-2 shadow-sm ${
                        readyToHold
                          ? 'forts-booking-cta text-[#102E46] cursor-pointer'
                          : 'bg-[#F6F5F2]/10 text-[#FAF7F2]/80 border border-[#FAF7F2]/10 cursor-not-allowed'
                      }`}
                    >
                      <Check className="w-4 h-4 stroke-[2.5]" />
                      <span>
                        {selectedPackage.isEvent
                          ? 'Request Event Quotation'
                          : 'Enter Your Details to Hold Dates'}
                      </span>
                    </button>
                  )}

                  {stayPicked && (
                    <button
                      type="button"
                      onClick={shareQuote}
                      className="mt-2.5 w-full py-3 rounded-full border border-[#FAF7F2]/30 text-[#FAF7F2] text-xs font-semibold hover:bg-white/10 inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <ArrowUpRight className="w-4 h-4" />
                      <span>Send this quote to your group</span>
                    </button>
                  )}
                  <p className="mt-3 text-xs text-center text-[#FAF7F2]/75">
                    24-hour reservation hold · Zero corkage on outside food &amp; drinks
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {showMobileBar && (
        <div className="lg:hidden fixed inset-x-0 bottom-0 z-40 border-t border-[#E3DFD7] bg-white/95 backdrop-blur px-4 py-3 shadow-[0_-8px_24px_-12px_rgba(16,46,70,0.25)] animate-step-enter">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 tabular-nums">
              {stayPicked && priceBreakdown.available && !selectedPackage.isEvent ? (
                <>
                  <p className="text-base font-semibold text-[#102E46]">
                    {formatPHP(priceBreakdown.total)}
                  </p>
                  <p className="text-xs text-[#102E46]/80 truncate">
                    {formatPHP(priceBreakdown.downPayment50)} deposit ·{' '}
                    {checkInDateKey ? formatReadableDate(checkInDateKey) : ''}
                  </p>
                </>
              ) : (
                <p className="text-sm font-medium text-[#102E46]/80">
                  {selectedPackage.isEvent ? 'Pick your event date' : 'Pick a date to see your price'}
                </p>
              )}
            </div>
            {wizardStep === 1 ? (
              <button
                type="button"
                disabled={!stepOneReady}
                onClick={goToStepTwo}
                className="shrink-0 rounded-full bg-[#102E46] px-5 py-3 text-sm font-semibold text-white disabled:bg-[#E3DFD7] disabled:text-[#102E46]/60"
              >
                Continue
              </button>
            ) : (
              <button
                type="button"
                disabled={!readyToHold}
                onClick={openBookingModal}
                className="shrink-0 rounded-full bg-[#102E46] px-5 py-3 text-sm font-semibold text-white disabled:bg-[#E3DFD7] disabled:text-[#102E46]/60"
              >
                {selectedPackage.isEvent ? 'Request quote' : 'Hold dates'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================
          4 RELAXING ROOMS (SOFT SAND #F4EFE6)
      ======================================================================== */}
      <section
        id="rooms"
        className="forts-section-wash bg-[#F1EFEA] text-[#102E46] py-20 sm:py-28 px-5 sm:px-8 border-t border-[#E3DFD7]"
      >
        <div className="max-w-6xl mx-auto">
          <div className="max-w-2xl mb-12 reveal">
            <h2 className="font-brand-serif text-4xl sm:text-5xl tracking-[-0.015em] text-[#102E46]">
              Rooms
            </h2>
            <p className="mt-3 text-sm text-[#102E46]/80">
              Four air-conditioned rooms. Every package already includes the rooms your group
              needs; add any other room from{' '}
              <span className="tabular-nums font-semibold text-[#26547C]">
                {fillPrices('{roomFrom}', sitePrices)}
              </span>
              /night.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {activeRoomsData.map((room, idx) => {
              const lockedForCurrentPax =
                selectedBookingType === 'resort' && guestCount > room.maxPax;
              const isAddedOrIncluded =
                includedRoomIds.includes(room.id) || effectiveAddedRooms.includes(room.id);

              return (
                <div
                  key={room.id}
                  style={{ '--reveal-delay': `${Math.min(idx, 5) * 60}ms` }}
                  className="reveal forts-surface forts-surface-interactive rounded-3xl overflow-hidden flex flex-col justify-between group"
                >
                  <div>
                    <div className="relative aspect-[16/9] overflow-hidden bg-[#F1EFEA]">
                      <SmartResortImage
                        uploadedSrc={room.uploadedSrc}
                        localSrc={room.localSrc}
                        fallbackSrc={room.image}
                        alt={formatRoomTitle(room.name)}
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-700"
                      />
                      <span className="absolute top-4 left-4 px-3.5 py-1.5 rounded-full bg-[#102E46] text-white text-xs font-medium">
                        {room.capacity}
                      </span>
                      {room.addonPrice && (
                        <span className="absolute top-4 right-4 px-3 py-1 rounded-full bg-white text-[#102E46] tabular-nums text-xs font-semibold shadow">
                          +{formatPHP(room.addonPrice)}/night
                        </span>
                      )}
                    </div>

                    <div className="p-6">
                      <div className="flex items-baseline justify-between gap-2">
                        <h3 className="font-brand-serif text-2xl text-[#102E46]">
                          {formatRoomTitle(room.name)}
                        </h3>
                      </div>
                      <p className="mt-2 text-sm text-[#102E46]/80 leading-relaxed">
                        {room.tagline}
                      </p>

                      <div className="mt-4 flex flex-wrap gap-2">
                        {room.beds.map((bed, bedIdx) => (
                          <span
                            key={bedIdx}
                            className="px-3 py-1 rounded-full bg-[#F6F5F2] border border-[#E3DFD7] text-xs font-medium text-[#102E46]"
                          >
                            {bed}
                          </span>
                        ))}
                        {room.cr && (
                          <span className="px-3 py-1 rounded-full bg-[#F6F5F2] border border-[#E3DFD7] text-xs font-medium text-[#102E46]">
                            {room.cr}
                          </span>
                        )}
                      </div>

                      {room.features?.[0] && (
                        <p className="mt-4 text-xs text-[#26547C] font-medium flex items-center gap-1.5">
                          <Check className="w-3.5 h-3.5 text-[#7A5E36]" />
                          <span>{fillPrices(room.features[0], sitePrices)}</span>
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="px-6 pb-6">
                    <button
                      type="button"
                      disabled={lockedForCurrentPax}
                      onClick={() => handleBookRoomCard(room)}
                      className={`w-full py-2.5 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
                        lockedForCurrentPax
                          ? 'bg-[#E6DDD0]/70 text-[#102E46]/80 cursor-not-allowed'
                          : isAddedOrIncluded
                          ? 'bg-[#F1EFEA] text-[#102E46] border border-[#102E46] cursor-pointer'
                          : 'bg-[#102E46] text-[#FAF7F2] hover:bg-[#153B59] cursor-pointer'
                      }`}
                    >
                      {lockedForCurrentPax ? (
                        <span>Sleeps up to {room.maxPax} · your group is {guestCount}</span>
                      ) : isAddedOrIncluded ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#7A5E36]" />
                          <span>In your stay · See your price</span>
                        </>
                      ) : (
                        <>
                          <span>Add to my stay</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </>
                      )}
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
        className="forts-section-wash bg-[#F6F5F2] text-[#102E46] py-20 sm:py-28 px-5 sm:px-8 border-t border-[#E3DFD7]"
      >
        <div className="max-w-6xl mx-auto">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12 reveal">
            <div>
              <h2 className="font-brand-serif text-4xl sm:text-5xl tracking-[-0.015em] text-[#102E46]">
                Packages &amp; rates
              </h2>
              <p className="mt-3 max-w-xl text-sm text-[#102E46]/80">
                Every package is the whole resort for your group only. Switch the days to see
                weekday or weekend prices.
              </p>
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
              .map((pkg, idx) => {
                const isWknd = rateFocus === 'weekend';
                const isCurrent = selectedBookingType === 'resort' && selectedPackage.id === pkg.id;
                return (
                  <div
                    key={pkg.id}
                    style={{ '--reveal-delay': `${Math.min(idx, 5) * 55}ms` }}
                    className={`reveal forts-surface forts-surface-interactive rounded-3xl p-6 flex flex-col justify-between ${
                      isCurrent ? 'ring-2 ring-[#C2A06B]' : ''
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between text-xs tabular-nums text-[#7A5E36] font-medium mb-3">
                        <span>{pkg.paxLabel}</span>
                        <span>{pkg.timeLabel}</span>
                      </div>
                      <h3 className="font-brand-serif text-2xl text-[#102E46]">
                        {pkg.name}
                      </h3>
                      <p className="mt-2 text-sm text-[#102E46]/80 leading-relaxed">
                        {fillPrices(pkg.includedRooms, sitePrices)}
                      </p>

                      <div className="mt-5 pt-4 border-t border-[#E3DFD7] tabular-nums">
                        <p className="flex items-baseline gap-1.5 text-[#102E46]">
                          <span className="text-2xl font-semibold">
                            {formatPHP(isWknd ? pkg.weekendRate : pkg.weekdayRate)}
                          </span>
                          <span className="text-sm text-[#102E46]/80">
                            {isWknd ? 'Fri–Sun & holidays' : 'Mon–Thu'}
                          </span>
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => selectPackageFromCard(pkg)}
                      className={`mt-6 w-full py-2.5 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                        isCurrent
                          ? 'bg-[#F1EFEA] text-[#102E46] border border-[#102E46]'
                          : 'bg-[#102E46] text-[#FAF7F2] hover:bg-[#153B59]'
                      }`}
                    >
                      {isCurrent ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#7A5E36]" />
                          <span>Selected · Pick your dates</span>
                        </>
                      ) : (
                        <>
                          <span>Choose this package</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
          </div>
        </div>
      </section>

      {/* RECONNECTED D1 SEASONAL PROMOS SECTION */}
      {hasActivePromos && (
        <PromosSection
          promos={promosTab}
          promoSystemEnabled={promoSystemEnabled}
          onClaimPromo={handleClaimPromoCard}
        />
      )}

      {/* ========================================================================
          AMENITIES & SHARED SPACES — VILLA TOUR (DEEP NAVY + RIVER BLUE SCRIM)
      ======================================================================== */}
      <section
        id="amenities"
        onMouseEnter={() => setTourHover(true)}
        onMouseLeave={() => setTourHover(false)}
        onFocus={() => setTourHover(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setTourHover(false);
        }}
        className="bg-[#102E46] text-[#FAF7F2] py-20 sm:py-28 px-5 sm:px-8"
      >
        <div className="max-w-6xl mx-auto">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12 reveal">
            <div>
              <h2 className="font-brand-serif text-4xl sm:text-5xl tracking-[-0.015em]">
                The grounds
              </h2>
              <p className="mt-3 max-w-xl text-sm text-[#FAF7F2]/85">
                Pool, pavilion, kitchen and the riverside balcony are all yours for the whole stay.
              </p>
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
                className="w-11 h-11 rounded-full forts-glass-dark flex items-center justify-center hover:bg-[#F6F5F2]/15 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <span className="tabular-nums text-sm text-[#FAF7F2]/85 px-2" aria-live="polite">
                {activeTourIndex + 1} of {activeAmenities.length}
              </span>
              <button
                type="button"
                onClick={() => setActiveTourIndex((i) => (i + 1) % activeAmenities.length)}
                aria-label="Next Space"
                className="w-11 h-11 rounded-full forts-glass-dark flex items-center justify-center hover:bg-[#F6F5F2]/15 cursor-pointer"
              >
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setTourPaused((p) => !p)}
                aria-pressed={tourPaused}
                className="h-11 px-4 rounded-full border border-[#FAF7F2]/25 text-sm font-medium hover:bg-white/10 cursor-pointer"
              >
                {tourPaused ? 'Play' : 'Pause'}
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
                  className="absolute inset-0 w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-700"
                />
                <div className="absolute inset-0 river-scrim pointer-events-none" />

                <div className="absolute top-5 left-5">
                  <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white text-[#102E46] text-xs font-semibold">
                    {fillPrices(currentTourItem.tag, sitePrices)}
                  </span>
                </div>

                <span className="sr-only">Open a larger photo of {currentTourItem.title}</span>
                <div className="absolute bottom-5 left-5 right-5">
                  <div className="flex flex-wrap gap-2">
                    {currentTourItem.highlights.map((highlight, index) => (
                      <span
                        key={index}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-full forts-glass-dark text-[#FAF7F2] text-xs font-medium"
                      >
                        <Check className="w-3 h-3 text-[#C2A06B]" />
                        <span>{fillPrices(highlight, sitePrices)}</span>
                      </span>
                    ))}
                  </div>
                </div>
              </button>

              <div className="lg:col-span-5 space-y-6">
                <div>
                  <h3 className="font-brand-serif text-3xl sm:text-4xl text-[#FAF7F2]">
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
                      aria-current={index === activeTourIndex ? 'true' : undefined}
                      className={`w-full py-3 flex items-center justify-between text-left cursor-pointer ${
                        index === activeTourIndex
                          ? 'text-[#FAF7F2]'
                          : 'text-[#FAF7F2]/80 hover:text-[#FAF7F2]/90'
                      }`}
                    >
                      <span className="text-sm font-medium">{item.title}</span>
                      <span
                        className={`w-2 h-2 rounded-full transition-opacity ${
                          index === activeTourIndex ? 'bg-[#C2A06B] opacity-100' : 'opacity-0'
                        }`}
                      />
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
        className="forts-section-wash bg-[#F6F5F2] text-[#102E46] py-20 sm:py-28 px-5 sm:px-8 border-t border-[#E3DFD7]"
      >
        <div className="max-w-6xl mx-auto">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10 reveal">
            <div>
              <h2 className="font-brand-serif text-4xl sm:text-5xl tracking-[-0.015em] text-[#102E46]">
                Things to know
              </h2>
              <p className="mt-3 max-w-xl text-sm text-[#102E46]/80">
                Bring your own food with zero corkage, sing until 10PM, and treat the place like
                your own. The deposit rules are under Payment &amp; booking terms.
              </p>
            </div>

            <OptionToggleButton
              ariaLabel="Resort policies"
              options={[
                { value: 'rules', label: 'House rules' },
                { value: 'terms', label: 'Payment & booking terms' }
              ]}
              value={activePolicyTab}
              onChange={setActivePolicyTab}
            />
          </div>

          {activePolicyTab === 'rules' ? (
            <div
              key="policy-rules"
              className="grid md:grid-cols-2 gap-x-12 animate-step-enter border-t border-[#E3DFD7]"
            >
              {STAYCATION_POLICIES_PDF.map((policy) => {
                const Icon = policy.icon || Check;
                return (
                  <section key={policy.num} className="flex gap-4 py-6 border-b border-[#E3DFD7]">
                    <Icon className="w-5 h-5 mt-1 shrink-0 text-[#102E46]" aria-hidden="true" />
                    <div>
                      <h3 className="text-base font-semibold text-[#102E46]">{policy.title}</h3>
                      <ul className="mt-2 text-sm text-[#102E46]/80 space-y-1.5 leading-relaxed">
                        {policy.items.map((item, index) => (
                          <li key={index}>{fillPrices(item, sitePrices)}</li>
                        ))}
                      </ul>
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <div
              key="policy-terms"
              className="grid md:grid-cols-2 gap-x-12 animate-step-enter border-t border-[#E3DFD7]"
            >
              {PAYMENT_CANCELLATION_PDF.map((section) => (
                <section key={section.title} className="py-6 border-b border-[#E3DFD7]">
                  <h3 className="text-base font-semibold text-[#102E46]">
                    {section.title.replace(/^\d+\.\s*/, '')}
                  </h3>
                  <ul className="mt-2 text-sm text-[#102E46]/80 space-y-1.5 list-disc pl-4 leading-relaxed">
                    {section.items.map((item, itemIndex) => (
                      <li key={itemIndex}>{fillPrices(item, sitePrices)}</li>
                    ))}
                  </ul>
                </section>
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
        className="forts-section-wash bg-[#F1EFEA] text-[#102E46] py-20 sm:py-28 px-5 sm:px-8 border-t border-[#E3DFD7]"
      >
        <div className="max-w-6xl mx-auto">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 mb-10 reveal">
            <div>
              <h2 className="font-brand-serif text-4xl sm:text-5xl tracking-[-0.015em] text-[#102E46]">
                What guests say
              </h2>
            </div>

            <p className="flex items-center gap-3 text-sm text-[#102E46]">
              <span className="font-brand-serif text-4xl tabular-nums">{reviewAverage.toFixed(1)}</span>
              <span>
                <span className="block text-[#8A6A3B]" aria-hidden="true">★★★★★</span>
                <span className="block text-[#102E46]/80">
                  from {REVIEWS_DATA.length} guest reviews on{' '}
                  <a
                    href={activePaymentAccounts.facebookUrl || 'https://www.facebook.com/theforts.ph/'}
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-4"
                  >
                    Facebook
                  </a>{' '}
                  &amp; Google
                </span>
              </span>
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-12 border-t border-[#E3DFD7]">
            {REVIEWS_DATA.map((rev) => (
              <figure key={rev.id} className="py-7 border-b border-[#E3DFD7]">
                <figcaption className="flex items-center gap-3">
                  <span
                    className="flex h-10 w-10 items-center justify-center rounded-full bg-[#102E46] text-sm font-semibold text-white"
                    aria-hidden="true"
                  >
                    {rev.name.charAt(0)}
                  </span>
                  <span>
                    <span className="block text-sm font-semibold text-[#102E46]">{rev.name}</span>
                    <span className="block text-xs text-[#102E46]/80">
                      {rev.stayType} · {rev.date}
                    </span>
                  </span>
                </figcaption>
                <p className="mt-3 text-[#8A6A3B] text-sm" aria-label={`${rev.rating} out of 5 stars`}>
                  {'★'.repeat(rev.rating)}
                </p>
                <blockquote className="mt-2 text-base text-[#102E46] leading-relaxed">
                  “{rev.highlight} {rev.comment}”
                </blockquote>
              </figure>
            ))}
          </div>
        </div>
      </section>

      {/* ========================================================================
          LOCATION RIVER MAP + FAQ ACCORDION (WARM CREAM #FAF7F2)
      ======================================================================== */}
      <section
        id="location"
        className="forts-section-wash bg-[#F6F5F2] text-[#102E46] py-20 sm:py-28 px-5 sm:px-8 border-t border-[#E3DFD7]"
      >
        <div className="max-w-6xl mx-auto space-y-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center reveal">
            <div className="lg:col-span-5 space-y-4">
              <h2 className="font-brand-serif text-4xl font-medium text-[#102E46] leading-tight">
                Directions to The Forts Riverside
              </h2>
              <p className="text-sm text-[#102E46]/75 leading-relaxed">
                On <strong>Beltran Street</strong> in Bustos, Bulacan, right beside the{' '}
                <strong>Angat River</strong>. Come by car or public transport; there is parking
                inside the gate.
              </p>

              <a
                href="https://www.google.com/maps/search/?api=1&query=The+Forts+Riverside+Private+Resort+Angat+River+Beltran+Street"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-full bg-[#102E46] text-[#FAF7F2] text-xs font-semibold hover:bg-[#153B59] shadow-sm"
              >
                <span>Open in Google Maps</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-[#C2A06B]" />
              </a>
            </div>

            <div className="lg:col-span-7">
              <div className="relative rounded-3xl overflow-hidden bg-[#F1EFEA] border border-[#E3DFD7] shadow-md aspect-[16/9] flex items-center justify-center">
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
                    fontFamily="Figtree, sans-serif"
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
                    fontFamily="Figtree, sans-serif"
                    fontSize="11"
                    letterSpacing="3"
                  >
                    ANGAT RIVER BANK
                  </text>
                </svg>

                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <div className="bg-white text-[#102E46] px-5 py-3 rounded-2xl text-center mb-3 shadow-lg">
                    <div className="font-brand-serif text-lg leading-tight">
                      The Forts Riverside
                    </div>
                    <div className="text-xs text-[#102E46]/80 mt-0.5">
                      Beltran St., Bustos, Bulacan
                    </div>
                  </div>
                  <div className="w-8 h-8 rounded-full bg-[#102E46] border-2 border-[#FAF7F2] shadow-lg flex items-center justify-center text-[#C2A06B]">
                    <MapPin className="w-4 h-4" />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Smooth Animated FAQ Accordion */}
          <div id="faqs" className="reveal">
            <div className="max-w-2xl mb-8">
              <h2 className="font-brand-serif text-4xl sm:text-5xl text-[#102E46]">
                Questions guests ask
              </h2>
            </div>

            <div className="border-t border-[#E3DFD7]">
              {activeFaqs.map((faq, index) => {
                const isOpen = openFaqIndex === index;
                return (
                  <div key={index} className="border-b border-[#E3DFD7]">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaqIndex(isOpen ? -1 : index)}
                      className="w-full py-5 text-left flex items-center justify-between gap-4 cursor-pointer"
                    >
                      <span className="font-semibold text-base text-[#102E46]">
                        {fillPrices(faq.question, sitePrices)}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-[#7A5E36] shrink-0 transition-transform duration-300 ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    <div className={`forts-accordion ${isOpen ? 'is-open' : ''}`}>
                      <div>
                        <div className="pb-5 max-w-3xl text-sm text-[#102E46]/85 leading-relaxed">
                          {fillPrices(faq.answer, sitePrices)}
                        </div>
                      </div>
                    </div>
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
      </main>

      <footer className="bg-[#102E46] text-[#FAF7F2] pt-16 pb-28 px-5 sm:px-8">
        <div className="max-w-6xl mx-auto">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-10 pb-12 border-b border-[#FAF7F2]/15">
            <div className="md:col-span-4 space-y-3">
              <div className="font-brand-serif text-2xl tracking-[0.12em]">THE FORTS RIVERSIDE</div>
              <div className="text-sm text-[#FAF7F2]/85">
                Private resort on the Angat River · Bustos, Bulacan
              </div>
              <div className="pt-2 space-y-1.5 text-sm text-[#FAF7F2]/80">
                <a
                  href={`tel:${telHref(activePaymentAccounts.contactPhone)}`}
                  className="inline-block text-sm tabular-nums text-[#FAF7F2] underline-offset-4 hover:underline"
                >
                  {displayPhone(activePaymentAccounts.contactPhone)}
                </a>
                <div className="flex flex-wrap items-center gap-2 text-xs">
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
              <h2 className="text-sm font-semibold text-[#FAF7F2] mb-3">Explore</h2>
              <a href="#booking-calendar" className="block text-[#FAF7F2]/85 hover:text-[#FAF7F2]">
                Booking Calculator
              </a>
              <a href="#rooms" className="block text-[#FAF7F2]/85 hover:text-[#FAF7F2]">
                Rooms &amp; Extra Rooms
              </a>
              <a href="#packages" className="block text-[#FAF7F2]/85 hover:text-[#FAF7F2]">
                Packages &amp; Rates
              </a>
              <a href="#policies" className="block text-[#FAF7F2]/85 hover:text-[#FAF7F2]">
                House Rules &amp; Terms
              </a>
            </div>

            <div className="md:col-span-5">
              <div className="rounded-3xl border border-[#FAF7F2]/15 p-6 space-y-3">
                <h2 className="text-base font-semibold text-[#FAF7F2]">Already reserved?</h2>
                <p className="text-sm text-[#FAF7F2]/85 leading-relaxed">
                  Upload your 50% down payment screenshot, sign your pre-arrival pool safety waiver,
                  and open your QR Gate Pass anytime.
                </p>
                <a
                  href="/track"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#F6F5F2] text-[#102E46] text-xs font-semibold hover:bg-[#C2A06B]"
                >
                  <span>Open my booking</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          </div>

          <div className="pt-8 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#FAF7F2]/80">
            <p>© 2026 The Forts Riverside Private Resort · theforts.pages.dev</p>
            <p>
              Designed by{' '}
              <a
                href="https://mjcamunggol.com"
                className="text-[#FAF7F2]/80 hover:text-[#FAF7F2] transition-colors"
              >
                mjcamunggol
              </a>{' '}
              and{' '}
              <a
                href="https://www.linkedin.com/in/jpcrisostomo02/"
                className="text-[#FAF7F2]/80 hover:text-[#FAF7F2] transition-colors"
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
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0C2235]/70 backdrop-blur-md"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={activeLightboxAmenity.title}
            onClick={(e) => e.stopPropagation()}
            className="forts-glass-panel rounded-3xl max-w-2xl w-full overflow-hidden animate-modal-pop"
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
                aria-label="Close photo preview"
                onClick={() => setActiveLightboxAmenity(null)}
                className="absolute top-4 right-4 w-9 h-9 rounded-full forts-glass-dark text-[#FAF7F2] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 sm:p-7">
              <span className="tabular-nums text-xs font-medium text-[#7A5E36]">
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
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeBookingModal();
          }}
          className="fixed inset-0 z-[60] bg-[#0C2235]/70 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div
            ref={bookingDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Confirm reservation"
            className="forts-glass-panel text-[#102E46] rounded-3xl max-w-md w-full p-6 sm:p-7 relative animate-modal-pop"
          >
            <button
              type="button"
              aria-label="Close reservation dialog"
              onClick={closeBookingModal}
              disabled={isSubmittingBooking}
              className="absolute top-5 right-5 w-8 h-8 rounded-full border border-[#E3DFD7] bg-white/80 hover:bg-white text-[#102E46] flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            {bookingSubmitResult?.status === 'success' ? (
              <div className="text-center space-y-4 max-h-[82vh] overflow-y-auto animate-step-enter">
                <span className="inline-block tabular-nums text-xs px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-medium">
                  {bookingSubmitResult.isEvent ? 'Event Inquiry Logged' : '24-Hour Hold Active'}
                </span>

                <h3 className="font-brand-serif text-3xl text-[#102E46]">
                  {bookingSubmitResult.isEvent
                    ? 'Event Inquiry Received'
                    : 'Reservation Hold Created'}
                </h3>

                <div className="font-mono text-xl font-semibold text-[#102E46] tracking-wider bg-white py-3 rounded-xl border border-[#E3DFD7]">
                  {bookingSubmitResult.bookingId}
                </div>

                {!bookingSubmitResult.isEvent && (
                  <div className="p-4 rounded-2xl bg-white border border-[#E3DFD7] text-left text-xs space-y-2.5">
                    <p className="font-semibold text-[#102E46]">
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
                        className="px-3 py-1 rounded-full bg-[#F6F5F2] border border-[#E3DFD7] font-semibold text-[#102E46] inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedPayment === 'gcash' ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedPayment === 'gcash' ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                    {showBdo && (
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
                        className="px-3 py-1 rounded-full bg-[#F6F5F2] border border-[#E3DFD7] font-semibold text-[#102E46] inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedPayment === 'bdo' ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedPayment === 'bdo' ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                    )}
                  </div>
                )}

                <p className="text-xs text-[#102E46]/80">
                  Settle your 50% down payment via {showBdo ? 'GCash or BDO' : 'GCash'} within 24 hours and upload your
                  screenshot on your Booking Tracker page.
                </p>

                <a
                  href={`/track?code=${encodeURIComponent(bookingSubmitResult.bookingId)}`}
                  onClick={() => setBookingModalOpen(false)}
                  className="inline-flex items-center justify-center gap-2 w-full py-3 rounded-full bg-[#102E46] text-[#FAF7F2] text-xs font-semibold hover:bg-[#153B59]"
                >
                  <span>Open Booking Tracker &amp; Upload Receipt</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </a>
              </div>
            ) : (
              <div>
                <h3 className="font-brand-serif text-3xl text-[#102E46]">
                  {selectedPackage.isEvent ? 'Send your event inquiry' : 'Hold your dates'}
                </h3>
                <p className="text-sm text-[#102E46]/80 mt-1 mb-4">
                  {selectedPackage.isEvent
                    ? 'We will reply with a quotation for your event.'
                    : 'We keep these dates for you for 24 hours. You will get a booking reference and a gate pass link.'}
                </p>

                <form
                  onSubmit={handleSubmitDirectBooking}
                  className="space-y-3.5 text-xs max-h-[75vh] overflow-y-auto pr-0.5"
                >
                  {bookingSubmitResult?.status === 'error' && (
                    <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 space-y-1.5">
                      <p className="font-semibold">{bookingSubmitResult.message}</p>
                      <p>
                        Your details are kept. Try again, or{' '}
                        <a
                          href={activePaymentAccounts.facebookUrl || 'https://www.facebook.com/theforts.ph/'}
                          target="_blank"
                          rel="noreferrer"
                          className="font-semibold underline underline-offset-2"
                        >
                          message us on Facebook
                        </a>{' '}
                        or call{' '}
                        <a
                          href={`tel:${telHref(activePaymentAccounts.contactPhone)}`}
                          className="font-semibold underline underline-offset-2"
                        >
                          {displayPhone(activePaymentAccounts.contactPhone)}
                        </a>
                        .
                      </p>
                    </div>
                  )}

                  <div>
                    <label htmlFor="hold-name" className="block text-[#102E46]/85 font-medium mb-1">
                      Full Name<Req />
                    </label>
                    <input
                      id="hold-name"
                      name="name"
                      autoComplete="name"
                      type="text"
                      required
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                      placeholder="Juan Dela Cruz"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E3DFD7] text-[#102E46] focus:outline-none focus:border-[#102E46]"
                    />
                  </div>

                  <div>
                    <label htmlFor="hold-phone" className="block text-[#102E46]/85 font-medium mb-1">
                      Mobile Number<Req />
                    </label>
                    <input
                      id="hold-phone"
                      name="tel"
                      autoComplete="tel"
                      type="tel"
                      inputMode="tel"
                      required
                      value={guestContact}
                      onChange={(e) => setGuestContact(normalizeMobile(e.target.value))}
                      placeholder="09171234567"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E3DFD7] text-[#102E46] tabular-nums focus:outline-none focus:border-[#102E46]"
                    />
                  </div>

                  <div>
                    <label htmlFor="hold-email" className="block text-[#102E46]/85 font-medium mb-1">
                      Email Address<Req />
                    </label>
                    <input
                      id="hold-email"
                      name="email"
                      autoComplete="email"
                      type="email"
                      required
                      value={guestEmail}
                      onChange={(e) => setGuestEmail(e.target.value)}
                      placeholder="you@email.com"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E3DFD7] text-[#102E46] focus:outline-none focus:border-[#102E46]"
                    />
                  </div>

                  {!selectedPackage.isEvent && (
                    <div>
                      <label htmlFor="hold-payref" className="block text-[#102E46]/85 font-medium mb-1">
                        GCash / Bank Ref # (Optional)
                      </label>
                      <input
                        id="hold-payref"
                        autoComplete="off"
                        type="text"
                        value={paymentRef}
                        onChange={(e) => setPaymentRef(e.target.value)}
                        placeholder="Or upload later on Gate Pass"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E3DFD7] text-[#102E46] focus:outline-none focus:border-[#102E46]"
                      />
                    </div>
                  )}

                  <div>
                    <label htmlFor="hold-notes" className="block text-[#102E46]/85 font-medium mb-1">
                      Special Notes / Arrival Requests (Optional)
                    </label>
                    <input
                      id="hold-notes"
                      type="text"
                      value={guestNotes}
                      onChange={(e) => setGuestNotes(e.target.value)}
                      placeholder="e.g. Celebrating birthday, early prep..."
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E3DFD7] text-[#102E46] focus:outline-none focus:border-[#102E46]"
                    />
                  </div>

                  {!selectedPackage.isEvent && (
                    <div className="p-3.5 rounded-2xl bg-white border border-[#E3DFD7] flex items-center justify-between tabular-nums">
                      <div>
                        <p className="font-semibold text-[#102E46] flex items-center gap-1.5">
                          <span>
                            Total:{' '}
                            {formatPHP(serverQuote ? serverQuote.finalPrice : priceBreakdown.total)}
                          </span>
                          {isLoadingQuote && (
                            <Loader2 className="w-3.5 h-3.5 text-[#3C6E91] animate-spin" />
                          )}
                        </p>
                        <p className="text-xs text-[#102E46]/80">
                          Arrival balance:{' '}
                          {formatPHP(
                            serverQuote
                              ? serverQuote.finalPrice - serverQuote.requiredDeposit
                              : priceBreakdown.arrivalBalance50
                          )}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="block tabular-nums text-xs text-[#7A5E36]">
                          50% Deposit
                        </span>
                        <span className="tabular-nums text-base font-semibold text-[#102E46]">
                          {formatPHP(
                            serverQuote ? serverQuote.requiredDeposit : priceBreakdown.downPayment50
                          )}
                        </span>
                      </div>
                    </div>
                  )}

                  {modalValidationHint && (
                    <p className="text-xs text-[#7A5E36] font-medium">
                      {modalValidationHint}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={isSubmittingBooking || Boolean(modalValidationHint)}
                    className="w-full mt-1 py-3 rounded-full bg-[#102E46] text-[#FAF7F2] font-semibold tracking-wide hover:bg-[#153B59] disabled:bg-[#E6DDD0] disabled:text-[#102E46]/80 inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {isSubmittingBooking && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>
                      {isSubmittingBooking
                        ? 'Reserving Dates…'
                        : selectedPackage.isEvent
                        ? 'Submit Event Inquiry'
                        : 'Confirm 24-Hour Hold'}
                    </span>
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
