// The one add-on list (site_config 'addons'): booking extras and gate POS items (spec 2026-12-06 Part B).
import { ApiError } from './http.js';
import { v } from './validate.js';

export const LPG_KEY = 'lpg-cooking';
export const MATTRESS_KEYS = { single: 'mattress-single', double: 'mattress-double' };

// The booking already pays for LPG (picked online, or the pre-Part B includeGas flag), so the gate must not sell it again.
export function lpgBooked(extrasJson) {
  try { const x = JSON.parse(extrasJson) ?? {}; return Boolean(x.includeGas) || x.addons?.[LPG_KEY] > 0; } catch { return false; }
}
const KEY_RE = /^[a-z0-9-]{1,40}$/;
const bad = (message, field = 'value') => new ApiError(422, 'VALIDATION', message, { field });
const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

export function parseAddons(raw) {
  try { const a = typeof raw === 'string' ? JSON.parse(raw) : raw; return Array.isArray(a) ? a.filter(isObject) : []; } catch { return []; }
}

export const parseCategories = (raw) => {
  try { const a = JSON.parse(raw); return Array.isArray(a) ? a.filter((s) => typeof s === 'string') : []; } catch { return []; }
};

// Category names staff created (an item's category '' shows under Other).
export function validateCategories(x) {
  if (!Array.isArray(x) || x.length > 20) throw bad('categories must be a list of at most 20 names', 'categories');
  const seen = new Set();
  return x.map((c) => {
    const name = v.string(typeof c === 'string' ? c.trim() : c, 'categories', { max: 40 });
    if (seen.has(name.toLowerCase())) throw bad(`duplicate category ${name}`, 'categories');
    seen.add(name.toLowerCase());
    return name;
  });
}

export function validateAddons(x, categories = []) {
  if (!Array.isArray(x) || x.length > 40) throw bad('value must be a list of at most 40 items');
  const seen = new Set();
  return x.map((t) => {
    if (!isObject(t)) throw bad('each item must be an object');
    const itemKey = v.string(t.itemKey, 'itemKey', { max: 40 });
    if (!KEY_RE.test(itemKey)) throw bad('itemKey must be lowercase letters, digits and dashes', 'itemKey');
    if (seen.has(itemKey)) throw bad(`duplicate itemKey ${itemKey}`, 'itemKey');
    seen.add(itemKey);
    return {
      itemKey,
      category: (() => {
        const c = v.string(t.category ?? '', 'category', { min: 0, max: 40 });
        if (c && !categories.includes(c)) throw bad(`${c} is not one of the categories`, 'category');
        return c;
      })(),
      label: v.string(t.label, 'label', { max: 80 }),
      description: v.string(t.description ?? '', 'description', { min: 0, max: 200 }),
      unitPrice: v.int(t.unitPrice, 'unitPrice', { min: 0, max: 100000 }),
      per: v.oneOf(t.per, 'per', ['night', 'stay']),
      maxQty: v.int(t.maxQty, 'maxQty', { min: 1, max: 50 }),
      online: v.bool(t.online, 'online'),
      walkIn: v.bool(t.walkIn, 'walkIn'),
      enabled: v.bool(t.enabled, 'enabled'),
      mattress: v.bool(t.mattress ?? false, 'mattress'),
    };
  });
}

// What guests may see: bookable items only, no staff notes.
export const publicAddons = (items) => items.filter((i) => i.enabled && i.online)
  .map(({ itemKey, label, unitPrice, per, maxQty, mattress }) => ({ itemKey, label, unitPrice, per, maxQty, mattress: !!mattress }));

// What the gate POS may sell.
export const walkInItems = (items) => items.filter((i) => i.enabled && i.walkIn);
