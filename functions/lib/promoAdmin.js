// Shared validation + serialization for the promo-code and promo-card admin endpoints.
import { ApiError } from './http.js';
import { v } from './validate.js';
import { isDateKey } from './dates.js';
import { normalizePromoCode } from './promos.js';
import { parseValidDays, validDaysOut } from './promoDays.js';

const bad = (message, field) => new ApiError(422, 'VALIDATION', message, { field });
const dateOrNull = (x, f) => {
  if (x === null) return null;
  if (!isDateKey(x)) throw bad(`${f} must be a YYYY-MM-DD date or null`, f);
  return x;
};
const fail = (err) => { throw err; };

// key -> [column, parser, default for create (undefined = required)]
export const PROMO_SPEC = {
  code: ['code', (x) => normalizePromoCode(x) ?? fail(bad('code must be 3-32 letters, digits, - or _', 'code')), undefined],
  description: ['description', (x) => v.string(x, 'description', { min: 0, max: 200 }), ''],
  discountType: ['discount_type', (x) => v.oneOf(x, 'discountType', ['FIXED', 'PERCENT']), undefined],
  discountValue: ['discount_value', (x) => v.int(x, 'discountValue', { min: 1, max: 1_000_000 }), undefined],
  minSpend: ['min_spend', (x) => v.int(x, 'minSpend', { min: 0, max: 1_000_000 }), 0],
  applicableCategory: ['applicable_category', (x) => v.oneOf(x, 'applicableCategory', ['all', 'resort', 'events']), 'all'],
  validFrom: ['valid_from', (x) => dateOrNull(x, 'validFrom'), null],
  validUntil: ['valid_until', (x) => dateOrNull(x, 'validUntil'), null],
  validDays: ['valid_days', parseValidDays, null],
  maxUses: ['max_uses', (x) => (x === null ? null : v.int(x, 'maxUses', { min: 1, max: 100_000 })), null],
  isActive: ['is_active', (x) => v.bool(x, 'isActive'), true],
};

export const CARD_SPEC = {
  title: ['title', (x) => v.string(x, 'title', { max: 120 }), undefined],
  badgeLabel: ['badge_label', (x) => v.string(x, 'badgeLabel', { max: 40 }), 'Special Promo'],
  description: ['description', (x) => v.string(x, 'description', { max: 500 }), undefined],
  promoCode: ['promo_code', (x) => (x === null ? null : normalizePromoCode(x) ?? fail(new ApiError(422, 'UNKNOWN_PROMO', 'Unknown promo code', { field: 'promoCode' }))), null],
  targetPackageId: ['target_package_id', (x) => (x === null ? null : v.string(x, 'targetPackageId', { max: 40 })), null],
  validUntil: ['valid_until', (x) => dateOrNull(x, 'validUntil'), null],
  isActive: ['is_active', (x) => v.bool(x, 'isActive'), true],
  sortOrder: ['sort_order', (x) => v.int(x, 'sortOrder', { min: 0, max: 1000 }), 0],
};

export function promoCross(m) {
  if (m.discountType === 'PERCENT' && m.discountValue > 100) throw bad('discountValue must be at most 100 for PERCENT', 'discountValue');
  if (m.validFrom && m.validUntil && m.validFrom > m.validUntil) throw bad('validFrom must not be after validUntil', 'validFrom');
}

// Parses `body` against `spec`. `current` is the API-shaped existing row, or null for create.
// Returns { next (merged API shape), changed: [keys], before, after } (before/after only the changed keys).
export function parseFields(spec, body, current, cross) {
  const next = {};
  const changed = [];
  const before = {};
  const after = {};
  for (const [key, [, parse, dflt]] of Object.entries(spec)) {
    if (body[key] !== undefined) {
      next[key] = parse(body[key]);
    } else if (current) {
      next[key] = current[key];
      continue;
    } else if (dflt === undefined) {
      throw bad(`${key} is required`, key);
    } else next[key] = dflt;
    if (!current || next[key] !== current[key]) {
      changed.push(key);
      if (current) before[key] = current[key];
      after[key] = next[key];
    }
  }
  if (cross) cross(next);
  return { next, changed, before, after };
}

export const dbValue = (x) => (typeof x === 'boolean' ? (x ? 1 : 0) : x);
export const insertSql = (table, spec) => {
  const cols = Object.values(spec).map(([c]) => c);
  return `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
};
export const insertParams = (spec, next) => Object.keys(spec).map((k) => dbValue(next[k]));
export const updateSql = (table, spec, keys) => `UPDATE ${table} SET ${keys.map((k) => `${spec[k][0]} = ?`).join(', ')} WHERE id = ?`;

// In use = has ever had a redemption row (held or kept), or is on a PENDING booking (made before holds existed).
export const REDEEMED_SQL = `(EXISTS (SELECT 1 FROM promo_redemptions r WHERE r.promo_code_id = promo_codes.id)
  OR EXISTS (SELECT 1 FROM bookings b WHERE b.promo_code = promo_codes.code AND b.status = 'PENDING'))`;

// Uses currently held by PENDING bookings (part of current_uses); the rest are kept by confirmed stays.
export const HELD_SQL = `(SELECT COUNT(*) FROM promo_redemptions r JOIN bookings b ON b.id = r.booking_id
  WHERE r.promo_code_id = promo_codes.id AND r.released_at IS NULL AND b.status = 'PENDING')`;

export const promoOut = (r) => ({
  id: r.id, code: r.code, description: r.description ?? '', discountType: r.discount_type, discountValue: r.discount_value,
  minSpend: r.min_spend, applicableCategory: r.applicable_category, validFrom: r.valid_from, validUntil: r.valid_until,
  validDays: validDaysOut(r.valid_days),
  maxUses: r.max_uses, currentUses: r.current_uses, heldUses: r.held_uses ?? 0, isActive: !!r.is_active,
});
export const cardOut = (r) => ({
  id: r.id, title: r.title, badgeLabel: r.badge_label, description: r.description, promoCode: r.promo_code,
  targetPackageId: r.target_package_id, validUntil: r.valid_until, isActive: !!r.is_active, sortOrder: r.sort_order,
});
export const isUniqueViolation = (err) => /UNIQUE/i.test(String(err?.message ?? err));

// 422 UNKNOWN_PROMO / UNKNOWN_PACKAGE when a card points at a code or package that does not exist.
export async function checkCardRefs(db, next, keys) {
  if (keys.includes('promoCode') && next.promoCode !== null
    && !(await db.prepare('SELECT 1 AS x FROM promo_codes WHERE code = ?').bind(next.promoCode).first())) {
    throw new ApiError(422, 'UNKNOWN_PROMO', 'Unknown promo code', { field: 'promoCode' });
  }
  if (keys.includes('targetPackageId') && next.targetPackageId !== null
    && !(await db.prepare('SELECT 1 AS x FROM packages WHERE id = ?').bind(next.targetPackageId).first())) {
    throw new ApiError(422, 'UNKNOWN_PACKAGE', 'Unknown package', { field: 'targetPackageId' });
  }
}
