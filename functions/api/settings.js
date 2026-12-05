// GET /api/settings -> all site_config values except promo_system_enabled. D1: 1 (+ middleware auth).
// PUT /api/settings { key, value } -> validated UPSERT. D1: 1 read + batch of 2 (+ middleware auth).
import { ApiError, json, readJson } from '../lib/http.js';
import { v } from '../lib/validate.js';
import { clientIp, requirePermission } from '../lib/guard.js';
import { logStmt } from '../lib/activity.js';
import { clock } from '../lib/clock.js';
import { isDateKey } from '../lib/dates.js';
import { ROOM_IDS, AMENITY_IDS } from '../lib/sitePhotos.js';

const bad = (message, field = 'value') => new ApiError(422, 'VALIDATION', message, { field });
const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const array = (x) => { if (!Array.isArray(x)) throw bad('value must be an array'); return x; };
const strMap = (x) => {
  if (!isObject(x)) throw bad('value must be an object');
  return Object.fromEntries(Object.entries(x).map(([k, s]) => [k, v.string(s, k, { min: 0, max: 500 })]));
};

function holidays(x) {
  if (!isObject(x)) throw bad('value must be an object');
  const entries = Object.entries(x);
  if (entries.length > 200) throw bad('at most 200 holidays');
  return Object.fromEntries(entries.map(([d, name]) => {
    if (!isDateKey(d)) throw bad(`${d} is not a valid date`, d);
    return [d, v.string(name, d, { max: 80 })];
  }));
}

function roomTiers(x) {
  if (!Array.isArray(x) || x.length < 1 || x.length > 10) throw bad('value must be 1 to 10 tiers');
  const levels = new Set();
  return x.map((t) => {
    if (!isObject(t)) throw bad('each tier must be an object');
    const tierLevel = v.int(t.tierLevel, 'tierLevel', { min: 1, max: 20 });
    if (levels.has(tierLevel)) throw bad(`duplicate tierLevel ${tierLevel}`, 'tierLevel');
    levels.add(tierLevel);
    const minPax = v.int(t.minPax, 'minPax', { min: 1, max: 500 });
    const maxPax = v.int(t.maxPax, 'maxPax', { min: 1, max: 500 });
    if (minPax > maxPax) throw bad('minPax must not exceed maxPax', 'minPax');
    // Extra fields (id, shortName, roomIds, ...) are kept only when plain strings / string arrays.
    const extras = Object.fromEntries(Object.entries(t).filter(([, val]) =>
      typeof val === 'string' || (Array.isArray(val) && val.every((s) => typeof s === 'string'))));
    return { ...extras, tierLevel, minPax, maxPax, name: v.string(t.name, 'name', { max: 120 }) };
  });
}

const KEY_RE = /^[a-z0-9-]{1,40}$/;
function posCatalog(x) {
  if (!Array.isArray(x) || x.length < 1 || x.length > 50) throw bad('value must be 1 to 50 items');
  const seen = new Set();
  return x.map((t) => {
    if (!isObject(t)) throw bad('each item must be an object');
    const itemKey = v.string(t.itemKey, 'itemKey', { max: 40 });
    if (!KEY_RE.test(itemKey)) throw bad('itemKey must be lowercase letters, digits and dashes', 'itemKey');
    if (seen.has(itemKey)) throw bad(`duplicate itemKey ${itemKey}`, 'itemKey');
    seen.add(itemKey);
    if (t.inventoryKey !== null && !(typeof t.inventoryKey === 'string' && KEY_RE.test(t.inventoryKey))) throw bad('inventoryKey must be a key or null', 'inventoryKey');
    return { itemKey, label: v.string(t.label, 'label', { max: 80 }), unitPrice: v.int(t.unitPrice, 'unitPrice', { min: 0, max: 100000 }), inventoryKey: t.inventoryKey };
  });
}

// x must hold exactly the given ids (any order); returns them keyed by id.
function byExactIds(x, ids, what) {
  if (!Array.isArray(x) || x.length !== ids.length) throw bad(`value must list exactly the ${ids.length} ${what}`);
  const map = new Map();
  for (const it of x) {
    if (!isObject(it) || !ids.includes(it.id) || map.has(it.id)) throw bad(`each of the ${what} must appear exactly once`, 'id');
    map.set(it.id, it);
  }
  return map;
}

// Only the four text fields are editable; everything else stays as stored.
function rooms(x, prev) {
  if (!Array.isArray(prev)) throw bad('Rooms are not set up');
  const sent = byExactIds(x, ROOM_IDS, 'rooms');
  return prev.map((r) => {
    const n = sent.get(r.id);
    return { ...r,
      name: v.string(n.name, 'name', { max: 200 }),
      subtitle: v.string(n.subtitle, 'subtitle', { min: 0, max: 200 }),
      tagline: v.string(n.tagline, 'tagline', { min: 0, max: 200 }),
      capacity: v.string(n.capacity, 'capacity', { min: 0, max: 200 }) };
  });
}

function amenities(x) {
  const sent = byExactIds(x, AMENITY_IDS, 'amenities');
  return AMENITY_IDS.map((id) => {
    const a = sent.get(id);
    return { id, title: v.string(a.title, 'title', { max: 80 }), tag: v.string(a.tag, 'tag', { min: 0, max: 80 }),
      description: v.string(a.description, 'description', { max: 500 }) };
  });
}

function mattressFees(x) {
  if (!isObject(x)) throw bad('value must be an object');
  return { single: v.int(x.single, 'single', { min: 0, max: 10000 }), double: v.int(x.double, 'double', { min: 0, max: 10000 }) };
}

const VALIDATORS = {
  pos_catalog: posCatalog,
  room_upgrade_rate: (x) => v.int(x, 'value', { min: 0, max: 100000 }),
  holidays,
  room_tiers: roomTiers,
  banner: strMap,
  payment_accounts: strMap,
  rooms,
  amenities,
  mattress_fees: mattressFees,
  faqs: array,
};

export async function onRequestGet(context) {
  requirePermission(context, 'site.manage');
  const { results } = await context.env.DB
    .prepare("SELECT config_key, config_json FROM site_config WHERE config_key <> 'promo_system_enabled' ORDER BY config_key")
    .all();
  return json({ items: Object.fromEntries(results.map((r) => [r.config_key, JSON.parse(r.config_json)])) });
}

export async function onRequestPut(context) {
  const auth = requirePermission(context, 'site.manage');
  const { request, env } = context;
  const db = env.DB;
  const body = await readJson(request, { maxBytes: 65536 });
  const key = v.string(body.key, 'key', { max: 60 });
  if (key === 'promo_system_enabled') throw new ApiError(422, 'USE_PROMOS_ENDPOINT', 'Use the promos endpoint for this setting.');
  if (!Object.hasOwn(VALIDATORS, key)) throw new ApiError(422, 'UNKNOWN_SETTING', `Unknown setting: ${key}`, { key });
  const prev = await db.prepare('SELECT config_json FROM site_config WHERE config_key = ?').bind(key).first();
  const value = VALIDATORS[key](body.value, prev ? JSON.parse(prev.config_json) : null);
  const text = JSON.stringify(value);
  if (text.length > 32768) throw bad('value must be at most 32 KB');
  await db.batch([
    // is_public 0 only applies to a brand-new key; existing rows keep their flag.
    db.prepare(
      `INSERT INTO site_config (config_key, config_json, updated_at, is_public) VALUES (?, ?, ?, 0)
       ON CONFLICT(config_key) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`
    ).bind(key, text, clock.now().toISOString()),
    logStmt(db, {
      entityType: 'setting', entityId: key, action: 'SETTING_UPDATED', actor: auth.user,
      details: { before: prev ? JSON.parse(prev.config_json) : null, after: value }, ip: clientIp(request),
    }),
  ]);
  return json({ key, value });
}
