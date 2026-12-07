// PATCH /api/bookings/:ref/operations { checklist } (operations.update). Floater deposits were removed 2026-12-07.
// D1 statements: read 1 + batch (update + log + re-read) 3 + middleware loadAuth 1-3 = max 7.
import { ApiError, json, readJson } from '../../../lib/http.js';
import { requirePermission, clientIp } from '../../../lib/guard.js';
import { logStmt } from '../../../lib/activity.js';
import { bookingOr404 } from '../../../lib/bookingView.js';
import { checklistOut, parseChecklist } from '../../../lib/operations.js';
import { invalid } from '../../../lib/validate.js';

export async function onRequestPatch(context) {
  const auth = requirePermission(context, 'operations.update');
  const db = context.env.DB;
  const body = await readJson(context.request);
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw invalid('body', 'must be an object');
  if (body.checklist === undefined) throw new ApiError(422, 'INVALID_INPUT', 'Send checklist.');
  const patch = parseChecklist(body.checklist);

  const row = await bookingOr404(db, context.params.ref);
  if (row.status !== 'PENDING' && row.status !== 'CONFIRMED') throw new ApiError(409, 'INVALID_STATE', `This booking is ${row.status}.`, { status: row.status });

  const old = checklistOut(row.turnover_checklist_json);
  const changedKeys = Object.keys(patch).filter((k) => patch[k] !== old[k]);
  let saved = row;
  if (changedKeys.length) {
    const before = { checklist: Object.fromEntries(changedKeys.map((k) => [k, old[k]])) };
    const after = { checklist: Object.fromEntries(changedKeys.map((k) => [k, patch[k]])) };
    // Merge the checklist in SQL, so a stale read cannot revert a rival's write.
    const [upd, , fresh] = await db.batch([
      db.prepare(`UPDATE bookings SET turnover_checklist_json = json_patch(CASE WHEN json_valid(turnover_checklist_json) THEN turnover_checklist_json ELSE '{}' END, ?)
        WHERE id = ? AND status IN ('PENDING','CONFIRMED')`).bind(JSON.stringify(patch), row.id),
      logStmt(db, {
        bookingId: row.id, entityType: 'booking', entityId: row.id, action: 'OPERATIONS_UPDATED', actor: auth.user,
        ip: clientIp(context.request), details: { before, after }, when: { sql: 'changes() > 0', params: [] },
      }),
      db.prepare('SELECT turnover_checklist_json FROM bookings WHERE id = ?').bind(row.id),
    ]);
    if (!upd.meta.changes) throw new ApiError(409, 'INVALID_STATE', 'This booking can no longer be changed.');
    saved = fresh.results[0];
  }
  return json({ reference: row.reference, checklist: checklistOut(saved.turnover_checklist_json) });
}
