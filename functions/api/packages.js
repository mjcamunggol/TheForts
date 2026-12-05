// GET /api/packages -> every package incl. inactive. D1: 1 (+ middleware auth).
// PUT /api/packages -> edit prices/content. D1: 1 read + 2 per changed package (UPDATE + log) + middleware (Ruling D).
import { ApiError, json, readJson } from '../lib/http.js';
import { v } from '../lib/validate.js';
import { clientIp, requirePermission } from '../lib/guard.js';
import { logStmt } from '../lib/activity.js';
import { PACKAGE_DISPLAY_KEYS, serializePackage } from '../lib/catalog.js';

const MAX_MONEY = 1_000_000;
// API field -> [column, kind]; ranges follow the brief.
const FIELDS = {
  weekdayRate: ['weekday_rate', 'money'],
  weekendRate: ['weekend_rate', 'money'],
  excessFeePerHead: ['excess_fee_per_head', 'money'],
  extendedHourRate: ['extended_hour_rate', 'money'],
  maxExtendedHours: ['max_extended_hours', 'money'],
  gasFeeOption: ['gas_fee', 'money'],
  sortOrder: ['sort_order', 'money'],
  minPax: ['min_pax', 'pax'],
  maxPax: ['max_pax', 'pax'],
  name: ['name', 'name'],
  isActive: ['is_active', 'bool'],
};

// Keys GET returns that are read-only/derived: accepted (so a GET object can be PUT back) and ignored.
const READ_ONLY = ['id', 'category', 'timeSlot', 'isOvernightMultiDay', 'isEvent', 'defaultRoomTier', 'allowRoomUpgrade', 'allowExtraMattress', 'startTime'];

const bad = (message, field) => new ApiError(422, 'VALIDATION', message, { field });
const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const list = (db) => db.prepare("SELECT * FROM packages WHERE json_extract(display_json, '$.retired') IS NULL ORDER BY sort_order, id").all().then((r) => r.results);

function parseField(key, value) {
  const kind = FIELDS[key][1];
  if (kind === 'money') return v.int(value, key, { min: 0, max: MAX_MONEY });
  if (kind === 'pax') return v.int(value, key, { min: 1, max: 500 });
  if (kind === 'bool') return v.bool(value, key) ? 1 : 0;
  return v.string(value, key, { max: 120 });
}

function parseDisplay(raw) {
  if (!isObject(raw)) throw bad('display must be an object', 'display');
  const out = {};
  for (const [k, val] of Object.entries(raw)) {
    if (!PACKAGE_DISPLAY_KEYS.includes(k)) throw bad(`display.${k} is not allowed`, `display.${k}`);
    if (k === 'gasIncluded') out[k] = v.bool(val, `display.${k}`);
    else if (typeof val === 'string' && val.length <= 500) out[k] = val;
    else throw bad(`display.${k} must be a string up to 500 characters`, `display.${k}`);
  }
  return out;
}

export async function onRequestGet(context) {
  requirePermission(context, 'site.manage');
  return json({ items: (await list(context.env.DB)).map(serializePackage) });
}

export async function onRequestPut(context) {
  const auth = requirePermission(context, 'site.manage');
  const { request, env } = context;
  const db = env.DB;
  const body = await readJson(request, { maxBytes: 65536 });
  if (!Array.isArray(body.packages) || body.packages.length < 1 || body.packages.length > 20) {
    throw bad('packages must be an array of 1 to 20 entries', 'packages');
  }
  const rows = await list(db);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const seen = new Set();
  const stmts = [];
  const ip = clientIp(request);

  for (const entry of body.packages) {
    if (!isObject(entry)) throw bad('each package must be an object', 'packages');
    const id = v.string(entry.id, 'id', { max: 40 });
    const row = byId.get(id);
    if (!row) throw new ApiError(422, 'UNKNOWN_PACKAGE', `Unknown package: ${id}`, { id });
    if (seen.has(id)) throw bad(`duplicate package ${id}`, 'id');
    seen.add(id);

    // Fold top-level display keys (what GET returns) into display; anything else unknown is a 422.
    let rawDisplay = entry.display;
    for (const key of Object.keys(entry)) {
      if (key === 'display' || key in FIELDS || READ_ONLY.includes(key)) continue;
      if (!PACKAGE_DISPLAY_KEYS.includes(key)) throw bad(`${key} is not an editable package field`, key);
      if (isObject(rawDisplay) && key in rawDisplay) throw bad(`${key} given both at top level and in display`, key);
      rawDisplay = { ...(isObject(rawDisplay) ? rawDisplay : {}), [key]: entry[key] };
    }

    const before = {};
    const after = {};
    const sets = [];
    const params = [];
    const next = {};
    for (const key of Object.keys(FIELDS)) {
      if (entry[key] === undefined) continue;
      const [col] = FIELDS[key];
      const val = parseField(key, entry[key]);
      next[col] = val;
      if (val !== row[col]) {
        const bool = FIELDS[key][1] === 'bool';
        before[key] = bool ? !!row[col] : row[col];
        after[key] = bool ? !!val : val;
        sets.push(`${col} = ?`);
        params.push(val);
      }
    }
    if ((next.min_pax ?? row.min_pax) > (next.max_pax ?? row.max_pax)) throw bad('minPax must not exceed maxPax', 'minPax');

    if (rawDisplay !== undefined) {
      const display = parseDisplay(rawDisplay);
      const stored = JSON.parse(row.display_json || '{}');
      const current = serializePackage(row); // keys absent from display_json fall back to the DB-derived value GET shows
      const changed = Object.keys(display).filter((k) => (stored[k] ?? current[k]) !== display[k]);
      if (changed.length) {
        for (const k of changed) { before[k] = stored[k] ?? null; after[k] = display[k]; }
        sets.push('display_json = ?');
        params.push(JSON.stringify({ ...stored, ...display }));
      }
    }
    if (!sets.length) continue;
    stmts.push(
      db.prepare(`UPDATE packages SET ${sets.join(', ')} WHERE id = ?`).bind(...params, id),
      logStmt(db, { entityType: 'package', entityId: id, action: 'PACKAGE_UPDATED', actor: auth.user, details: { before, after }, ip })
    );
  }

  if (stmts.length) await db.batch(stmts);
  return json({ items: (await list(db)).map(serializePackage) });
}
