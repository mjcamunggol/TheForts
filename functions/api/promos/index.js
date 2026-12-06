// GET /api/promos -> codes (+ redeemed flag) and the global switch. D1: 2 + middleware auth.
// POST /api/promos -> create. D1: batch of 2 (INSERT + log) + middleware auth. UNIQUE code -> 409.
import { ApiError, json, readJson } from '../../lib/http.js';
import { clientIp, requirePermission } from '../../lib/guard.js';
import { logStmt } from '../../lib/activity.js';
import { PROMO_SPEC, insertParams, insertSql, isUniqueViolation, parseFields, promoCross, promoOut, REDEEMED_SQL, HELD_SQL } from '../../lib/promoAdmin.js';

export async function onRequestGet(context) {
  requirePermission(context, 'promos.view');
  const db = context.env.DB;
  const [rows, cfg] = await Promise.all([
    db.prepare(`SELECT promo_codes.*, ${REDEEMED_SQL} AS redeemed, ${HELD_SQL} AS held_uses FROM promo_codes ORDER BY id`).all(),
    db.prepare("SELECT config_json FROM site_config WHERE config_key = 'promo_system_enabled'").first(),
  ]);
  return json({
    items: rows.results.map((r) => ({ ...promoOut(r), redeemed: !!r.redeemed })),
    systemEnabled: cfg ? JSON.parse(cfg.config_json) !== false : true,
  });
}

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'promos.manage');
  const { request, env } = context;
  const db = env.DB;
  const { next, after } = parseFields(PROMO_SPEC, await readJson(request, { maxBytes: 8192 }), null, promoCross);
  let results;
  try {
    results = await db.batch([
      db.prepare(insertSql('promo_codes', PROMO_SPEC)).bind(...insertParams(PROMO_SPEC, next)),
      logStmt(db, {
        entityType: 'promo', entityIdSql: { sql: '(SELECT id FROM promo_codes WHERE code = ?)', params: [next.code] },
        action: 'PROMO_CREATED', actor: auth.user, details: { after }, ip: clientIp(request),
      }),
    ]);
  } catch (err) {
    if (isUniqueViolation(err)) throw new ApiError(409, 'PROMO_CODE_TAKEN', 'That promo code already exists', { field: 'code' });
    throw err;
  }
  return json({ id: results[0].meta.last_row_id }, 201);
}
