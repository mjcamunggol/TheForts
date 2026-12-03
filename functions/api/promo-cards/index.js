// GET /api/promo-cards -> every card incl. inactive. D1: 1 + middleware auth.
// POST /api/promo-cards -> D1: refs read 0-2 + batch 2 + middleware auth.
import { json, readJson } from '../../lib/http.js';
import { clientIp, requirePermission } from '../../lib/guard.js';
import { logStmt } from '../../lib/activity.js';
import { CARD_SPEC, cardOut, checkCardRefs, insertParams, insertSql, parseFields } from '../../lib/promoAdmin.js';

export async function onRequestGet(context) {
  requirePermission(context, 'promos.view');
  const { results } = await context.env.DB.prepare('SELECT * FROM promos_tab ORDER BY sort_order, id').all();
  return json({ items: results.map(cardOut) });
}

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'promos.manage');
  const { request, env } = context;
  const db = env.DB;
  const { next, after } = parseFields(CARD_SPEC, await readJson(request, { maxBytes: 8192 }), null);
  await checkCardRefs(db, next, ['promoCode', 'targetPackageId']);
  const results = await db.batch([
    db.prepare(insertSql('promos_tab', CARD_SPEC)).bind(...insertParams(CARD_SPEC, next)),
    logStmt(db, {
      entityType: 'promo_card', entityIdSql: { sql: '(SELECT last_insert_rowid())', params: [] },
      action: 'PROMO_CARD_CREATED', actor: auth.user, details: { after }, ip: clientIp(request),
    }),
  ]);
  return json({ id: results[0].meta.last_row_id }, 201);
}
