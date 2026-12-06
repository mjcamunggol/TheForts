// PATCH  /api/promos/:id -> partial edit. D1: read 1 + batch 2 + middleware auth.
// DELETE /api/promos/:id -> D1: read 1 + batch 2 (+ 0 extra) + middleware auth. A redeemed code is never deleted.
import { ApiError, json, readJson } from '../../lib/http.js';
import { clientIp, requirePermission } from '../../lib/guard.js';
import { logStmt } from '../../lib/activity.js';
import { parseId } from '../../lib/users.js';
import {
  PROMO_SPEC, dbValue, isUniqueViolation, parseFields, promoCross, promoOut, REDEEMED_SQL, HELD_SQL, updateSql,
} from '../../lib/promoAdmin.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Promo code not found');
const REDEEMED_MSG = 'This code has been used. Deactivate it instead.';
const load = (db, id) => db.prepare(`SELECT promo_codes.*, ${REDEEMED_SQL} AS redeemed, ${HELD_SQL} AS held_uses FROM promo_codes WHERE id = ?`).bind(id).first();

export async function onRequestPatch(context) {
  const auth = requirePermission(context, 'promos.manage');
  const { request, env } = context;
  const db = env.DB;
  const id = parseId(context.params, 'Promo code');
  const row = await load(db, id);
  if (!row) throw notFound();
  const { next, changed, before, after } = parseFields(PROMO_SPEC, await readJson(request, { maxBytes: 8192 }), { ...promoOut(row), validDays: row.valid_days }, promoCross);
  if (!changed.length) return json({ ok: true });
  if (changed.includes('code') && row.redeemed) throw new ApiError(422, 'PROMO_REDEEMED', 'The code of a used promo cannot be changed.', { field: 'code' });
  if (next.maxUses !== null && next.maxUses < row.current_uses) {
    throw new ApiError(422, 'VALIDATION', `maxUses cannot be below the ${row.current_uses} uses taken so far (bookings on hold included)`, { field: 'maxUses' });
  }
  // The redeemed guard re-checks inside the UPDATE so a redemption landing meanwhile still blocks a rename.
  const guard = changed.includes('code') ? ` AND NOT ${REDEEMED_SQL}` : '';
  let results;
  try {
    results = await db.batch([
      db.prepare(updateSql('promo_codes', PROMO_SPEC, changed) + guard).bind(...changed.map((k) => dbValue(next[k])), id),
      logStmt(db, {
        entityType: 'promo', entityId: id, action: 'PROMO_UPDATED', actor: auth.user, details: { before, after }, ip: clientIp(request),
        when: { sql: 'changes() > 0', params: [] },
      }),
    ]);
  } catch (err) {
    if (isUniqueViolation(err)) throw new ApiError(409, 'PROMO_CODE_TAKEN', 'That promo code already exists', { field: 'code' });
    throw err;
  }
  if (results[0].meta.changes === 0) throw new ApiError(422, 'PROMO_REDEEMED', 'The code of a used promo cannot be changed.', { field: 'code' });
  return json({ ok: true });
}

export async function onRequestDelete(context) {
  const auth = requirePermission(context, 'promos.manage');
  const { request, env } = context;
  const db = env.DB;
  const id = parseId(context.params, 'Promo code');
  const row = await load(db, id);
  if (!row) throw notFound();
  if (row.redeemed) throw new ApiError(409, 'PROMO_REDEEMED', REDEEMED_MSG);
  const results = await db.batch([
    db.prepare(`DELETE FROM promo_codes WHERE id = ? AND NOT ${REDEEMED_SQL}`).bind(id),
    logStmt(db, {
      entityType: 'promo', entityId: id, action: 'PROMO_DELETED', actor: auth.user, details: { before: promoOut(row) }, ip: clientIp(request),
      when: { sql: 'changes() > 0', params: [] },
    }),
  ]);
  if (results[0].meta.changes === 0) throw new ApiError(409, 'PROMO_REDEEMED', REDEEMED_MSG);
  return json({ ok: true });
}
