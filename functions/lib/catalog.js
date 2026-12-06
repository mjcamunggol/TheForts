import { ApiError } from './http.js';
import { overdueSql } from './expiry.js';
import { BUILTIN_PH_HOLIDAYS } from './holidays.js';
import { clock } from './clock.js';
import { parseAddons } from './addons.js';

// Catalog row -> v2 camelCase shape. display_json (v2 labels) is spread last so it wins
// over the 24-hour DB columns for checkInTime / checkOutTime.

export const PACKAGE_DISPLAY_KEYS = [
  'bookingType',
  'subGroup',
  'shortName',
  'timeLabel',
  'duration',
  'checkInTime',
  'checkOutTime',
  'paxLabel',
  'badge',
  'includedRooms',
  'description',
  'gasIncluded',
];

export function serializePackage(row) {
  return {
    id: row.id,
    category: row.category,
    bookingType: row.category,
    timeSlot: row.time_slot,
    name: row.name,
    checkInTime: row.check_in_time,
    checkOutTime: row.check_out_time,
    startTime: row.check_in_time, // raw 'HH:MM' for the calendar's lead-time rule; display_json does not override it
    isOvernightMultiDay: row.time_slot === 'overnight',
    isEvent: row.time_slot === 'event',
    defaultRoomTier: row.default_room_tier,
    allowRoomUpgrade: !!row.allow_room_upgrade,
    minPax: row.min_pax,
    maxPax: row.max_pax,
    weekdayRate: row.weekday_rate,
    weekendRate: row.weekend_rate,
    excessFeePerHead: row.excess_fee_per_head,
    allowExtraMattress: !!row.allow_extra_mattress,
    gasFeeOption: row.gas_fee,
    maxExtendedHours: row.max_extended_hours,
    extendedHourRate: row.extended_hour_rate,
    isActive: !!row.is_active,
    sortOrder: row.sort_order,
    ...JSON.parse(row.display_json || '{}'),
  };
}

const BLOCK_ORDER = ['AM', 'PM', 'NT'];

function decodeConfig(rows) {
  const out = {};
  for (const { config_key, config_json } of rows) {
    try { out[config_key] = JSON.parse(config_json); } catch { out[config_key] = config_json; }
  }
  return out;
}

export const TAKEN_SQL = `SELECT s.slot_date, s.block FROM booking_slots s JOIN bookings b ON b.id = s.booking_id
   WHERE s.slot_date BETWEEN ? AND ? AND b.status IN ('PENDING','CONFIRMED')
   AND NOT (${overdueSql('b')})`;

function takenKeys(rows) {
  const keys = [...new Set(rows.map((r) => `${r.slot_date}:${r.block}`))];
  const rank = (k) => BLOCK_ORDER.indexOf(k.slice(11));
  return keys.sort((a, b) => (a.slice(0, 10) < b.slice(0, 10) ? -1 : a.slice(0, 10) > b.slice(0, 10) ? 1 : rank(a) - rank(b)));
}

// Slot keys ('YYYY-MM-DD:BLOCK') held by live bookings in [from, to]; 1 statement.
export async function loadTakenBlocks(db, { from, to, now }) {
  const { results } = await db.prepare(TAKEN_SQL).bind(from, to, now).all();
  return takenKeys(results);
}

// Everything the public site needs, in one 4-statement batch.
export async function loadCatalog(db, { from, to, now }) {
  const [cfg, pkgs, promos, taken] = await db.batch([
    db.prepare('SELECT config_key, config_json FROM site_config WHERE is_public = 1'),
    db.prepare('SELECT * FROM packages WHERE is_active = 1 ORDER BY sort_order, id'),
    db.prepare(
      `SELECT id, title, badge_label, description, promo_code, target_package_id, valid_until, sort_order
       FROM promos_tab WHERE is_active = 1 ORDER BY sort_order, id DESC`
    ),
    db.prepare(TAKEN_SQL).bind(from, to, now),
  ]);
  const siteConfig = decodeConfig(cfg.results);
  return {
    siteConfig,
    packages: pkgs.results.map(serializePackage),
    promosTab: promos.results,
    promoSystemEnabled: siteConfig.promo_system_enabled !== false,
    takenBlocks: takenKeys(taken.results),
  };
}

// Inputs priceBooking needs, in one 3-statement batch. `pkg` is the requested row (possibly inactive,
// fetched via OR id = ?; priceBooking rejects it). A well-formed promoCode with no row is rejected here
// because priceBooking treats promo: null as "no promo".
// promo.current_uses leaves out overdue holds: the create batch expires them, so they must not block this booking.
export async function loadPricingContext(db, { packageId, promoCode, now = clock.now().toISOString() }) {
  const [pkgs, cfg, promos] = await db.batch([
    db.prepare('SELECT * FROM packages WHERE is_active = 1 OR id = ? ORDER BY sort_order, id').bind(packageId),
    db.prepare(
      "SELECT config_key, config_json FROM site_config WHERE config_key IN ('room_tiers','rooms','addons','holidays','promo_system_enabled')"
    ),
    db.prepare(`SELECT pc.*, (SELECT COUNT(*) FROM promo_redemptions r JOIN bookings b ON b.id = r.booking_id
      WHERE r.promo_code_id = pc.id AND r.released_at IS NULL AND ${overdueSql('b')}) AS overdue_holds FROM promo_codes pc WHERE pc.code = ?`)
      .bind(now, promoCode ?? null),
  ]);
  const config = decodeConfig(cfg.results);
  const found = promos.results[0];
  const promo = found ? (({ overdue_holds: overdue, ...p }) => ({ ...p, current_uses: p.current_uses - overdue }))(found) : null;
  const promoEnabled = config.promo_system_enabled !== false;
  if (promoCode && !promo) throw new ApiError(422, 'PROMO_INVALID', 'Invalid or inactive promo code.');
  const custom = config.holidays && typeof config.holidays === 'object' ? config.holidays : {};
  return {
    pkg: pkgs.results.find((p) => p.id === packageId) || null,
    packages: pkgs.results.filter((p) => p.is_active),
    tiers: Array.isArray(config.room_tiers) ? config.room_tiers : [],
    rooms: Array.isArray(config.rooms) ? config.rooms : [],
    addons: parseAddons(config.addons),
    holidays: { ...custom, ...BUILTIN_PH_HOLIDAYS },
    promoEnabled,
    promo,
  };
}
