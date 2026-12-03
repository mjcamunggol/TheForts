// PATCH  /api/promo-cards/:id -> D1: read 1 + refs 0-2 + batch 2 + middleware auth.
// DELETE /api/promo-cards/:id -> D1: read 1 + batch 2 + middleware auth.
import { ApiError, json, readJson } from '../../lib/http.js';
import { clientIp, requirePermission } from '../../lib/guard.js';
import { logStmt } from '../../lib/activity.js';
import { parseId } from '../../lib/users.js';
import { CARD_SPEC, cardOut, checkCardRefs, dbValue, parseFields, updateSql } from '../../lib/promoAdmin.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Promo card not found');
const load = (db, id) => db.prepare('SELECT * FROM promos_tab WHERE id = ?').bind(id).first();

export async function onRequestPatch(context) {
  const auth = requirePermission(context, 'promos.manage');
  const { request, env } = context;
  const db = env.DB;
  const id = parseId(context.params, 'Promo card');
  const row = await load(db, id);
  if (!row) throw notFound();
  const { next, changed, before, after } = parseFields(CARD_SPEC, await readJson(request, { maxBytes: 8192 }), cardOut(row));
  if (!changed.length) return json({ ok: true });
  await checkCardRefs(db, next, changed.filter((k) => k === 'promoCode' || k === 'targetPackageId'));
  const results = await db.batch([
    db.prepare(updateSql('promos_tab', CARD_SPEC, changed)).bind(...changed.map((k) => dbValue(next[k])), id),
    logStmt(db, {
      entityType: 'promo_card', entityId: id, action: 'PROMO_CARD_UPDATED', actor: auth.user, details: { before, after }, ip: clientIp(request),
      when: { sql: 'changes() > 0', params: [] },
    }),
  ]);
  if (results[0].meta.changes === 0) throw notFound();
  return json({ ok: true });
}

export async function onRequestDelete(context) {
  const auth = requirePermission(context, 'promos.manage');
  const { request, env } = context;
  const db = env.DB;
  const id = parseId(context.params, 'Promo card');
  const row = await load(db, id);
  if (!row) throw notFound();
  const results = await db.batch([
    db.prepare('DELETE FROM promos_tab WHERE id = ?').bind(id),
    logStmt(db, {
      entityType: 'promo_card', entityId: id, action: 'PROMO_CARD_DELETED', actor: auth.user, details: { before: cardOut(row) }, ip: clientIp(request),
      when: { sql: 'changes() > 0', params: [] },
    }),
  ]);
  if (results[0].meta.changes === 0) throw notFound();
  return json({ ok: true });
}
