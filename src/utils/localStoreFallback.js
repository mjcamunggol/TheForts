import { API_BASE_URL, LOCAL_DEMO_STORAGE_KEY } from '../config.js';
import {
  DEFAULT_PH_HOLIDAYS,
  PACKAGES_DATA,
  ROOMS_DATA,
  ROOM_TIERS,
  ROOM_UPGRADE_RATE_PER_TIER
} from '../data/bookingData.js';
import {
  DEFAULT_ANNOUNCEMENT_BANNER,
  DEFAULT_PAYMENT_ACCOUNTS,
  DEFAULT_PROMOS_TAB,
  DEFAULT_PROMO_CODES,
  FAQS_DATA,
  STAYCATION_POLICIES_PDF
} from '../data/siteContent.js';

const DEFAULT_INVENTORY = [
  { item_key: 'lpg-tank', item_name: 'Filled LPG Cooking Tanks', unit_label: 'tanks', stock_count: 4, low_stock_threshold: 2, unit_price: 400 },
  { item_key: 'ice-box', item_name: 'Ice Box (6 Packs)', unit_label: 'boxes', stock_count: 10, low_stock_threshold: 3, unit_price: 210 },
  { item_key: 'ice-pack', item_name: 'Ice Pack (5kg)', unit_label: 'packs', stock_count: 25, low_stock_threshold: 8, unit_price: 35 },
  { item_key: 'charcoal', item_name: 'Charcoal (Uling)', unit_label: 'packs', stock_count: 30, low_stock_threshold: 10, unit_price: 20 },
  { item_key: 'pool-floater', item_name: 'Pool Floaters', unit_label: 'floaters', stock_count: 8, low_stock_threshold: 2, unit_price: 75 }
];

function stripIconsFromPackages(pkgs) {
  return pkgs.map((p) => {
    const copy = { ...p };
    delete copy.icon;
    return copy;
  });
}

function stripIconsFromPolicies(policies) {
  return policies.map((p) => {
    const copy = { ...p };
    delete copy.icon;
    return copy;
  });
}

export function getLocalDemoState() {
  try {
    const raw = localStorage.getItem(LOCAL_DEMO_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore storage errors
  }

  const seed = {
    promoSystemEnabled: true,
    paymongoEnabled: false,
    siteConfig: {
      banner: DEFAULT_ANNOUNCEMENT_BANNER,
      payment_accounts: DEFAULT_PAYMENT_ACCOUNTS,
      room_upgrade_rate: ROOM_UPGRADE_RATE_PER_TIER,
      packages: stripIconsFromPackages(PACKAGES_DATA),
      room_tiers: ROOM_TIERS,
      rooms: ROOMS_DATA,
      policies: stripIconsFromPolicies(STAYCATION_POLICIES_PDF),
      faqs: FAQS_DATA,
      holidays: DEFAULT_PH_HOLIDAYS
    },
    promoCodes: DEFAULT_PROMO_CODES,
    promosTab: DEFAULT_PROMOS_TAB,
    bookings: [],
    expenses: [],
    inventory: DEFAULT_INVENTORY
  };
  saveLocalDemoState(seed);
  return seed;
}

export function saveLocalDemoState(nextState) {
  try {
    localStorage.setItem(LOCAL_DEMO_STORAGE_KEY, JSON.stringify(nextState));
  } catch {
    // ignore quota errors
  }
}

export async function apiFetchWithFallback(path, options = {}, fallbackHandler = null) {
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    });
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const json = await res.json();
      if (res.ok || json?.status === 'error') {
        return { fromApi: true, ok: res.ok, data: json };
      }
    }
  } catch {
    // Running in standalone Vite preview without Cloudflare Pages Functions attached yet
  }

  if (fallbackHandler) {
    const fallbackData = await fallbackHandler();
    return { fromApi: false, ok: fallbackData?.status !== 'error', data: fallbackData };
  }
  return { fromApi: false, ok: false, data: { status: 'error', message: 'API unreachable' } };
}
