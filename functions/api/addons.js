// GET /api/addons (inventory.view) and PUT /api/addons { items } (inventory.manage): the one add-on list.
// Saving also writes mattress_fees and every package's gas_fee from the mattress and LPG items, so the price
// tokens and the chatbot's stored fees follow it. D1: GET 2; PUT read 1-2 + batch 3-5 (+ middleware auth).
import { json, readJson } from '../lib/http.js';
import { clientIp, requirePermission } from '../lib/guard.js';
import { logStmt } from '../lib/activity.js';
import { clock } from '../lib/clock.js';
import { LPG_KEY, MATTRESS_KEYS, parseAddons, parseCategories, validateAddons, validateCategories } from '../lib/addons.js';

const read = (db) => db.prepare("SELECT config_json FROM site_config WHERE config_key = 'addons'").first('config_json');
const readCategories = async (db) => parseCategories(await db.prepare("SELECT config_json FROM site_config WHERE config_key = 'addon_categories'").first('config_json'));

export async function onRequestGet(context) {
  requirePermission(context, 'inventory.view');
  const db = context.env.DB;
  return json({ items: parseAddons(await read(db)), categories: await readCategories(db) });
}

export async function onRequestPut(context) {
  const auth = requirePermission(context, 'inventory.manage');
  const db = context.env.DB;
  const body = await readJson(context.request, { maxBytes: 65536 });
  const categories = body?.categories === undefined ? await readCategories(db) : validateCategories(body.categories);
  const items = validateAddons(body?.items, categories);
  const before = parseAddons(await read(db));
  const now = clock.now().toISOString();
  const byKey = Object.fromEntries(items.map((i) => [i.itemKey, i]));
  const stmts = [
    db.prepare(`INSERT INTO site_config (config_key, config_json, updated_at, is_public) VALUES ('addons', ?, ?, 1)
      ON CONFLICT(config_key) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`).bind(JSON.stringify(items), now),
    db.prepare(`INSERT INTO site_config (config_key, config_json, updated_at) VALUES ('addon_categories', ?, ?)
      ON CONFLICT(config_key) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`).bind(JSON.stringify(categories), now),
    logStmt(db, { entityType: 'setting', entityId: 'addons', action: 'ADDONS_UPDATED', actor: auth.user, details: { before, after: items }, ip: clientIp(context.request) }),
  ];
  const single = byKey[MATTRESS_KEYS.single];
  const double = byKey[MATTRESS_KEYS.double];
  if (single && double) {
    stmts.push(db.prepare("UPDATE site_config SET config_json = ?, updated_at = ? WHERE config_key = 'mattress_fees'")
      .bind(JSON.stringify({ single: single.unitPrice, double: double.unitPrice }), now));
  }
  if (byKey[LPG_KEY]) stmts.push(db.prepare('UPDATE packages SET gas_fee = ?').bind(byKey[LPG_KEY].unitPrice));
  await db.batch(stmts);
  return json({ items, categories });
}
