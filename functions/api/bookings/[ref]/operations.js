// PATCH /api/bookings/:ref/operations { checklist?, floaterDepositStatus? } (operations.update).
// D1 statements: read 1 + batch (update + log + re-read) 3 + middleware loadAuth 1-3 = max 7.
import { ApiError, json, readJson } from '../../../lib/http.js';
import { requirePermission, clientIp } from '../../../lib/guard.js';
import { logStmt } from '../../../lib/activity.js';
import { bookingOr404 } from '../../../lib/bookingView.js';
import { FLOATER_STATUSES, checklistOut, parseChecklist } from '../../../lib/operations.js';
import { invalid } from '../../../lib/validate.js';

export async function onRequestPatch(context) {
  const auth = requirePermission(context, 'operations.update');
  const db = context.env.DB;
  const body = await readJson(context.request);
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw invalid('body', 'must be an object');
  const hasList = body.checklist !== undefined;
  const hasFloater = body.floaterDepositStatus !== undefined;
  if (!hasList && !hasFloater) throw new ApiError(422, 'INVALID_INPUT', 'Send checklist or floaterDepositStatus.');
  const patch = hasList ? parseChecklist(body.checklist) : {};
  if (hasFloater && !FLOATER_STATUSES.includes(body.floaterDepositStatus)) throw invalid('floaterDepositStatus', `must be one of ${FLOATER_STATUSES.join(', ')}`);

  const row = await bookingOr404(db, context.params.ref);
  if (row.status !== 'PENDING' && row.status !== 'CONFIRMED') throw new ApiError(409, 'INVALID_STATE', `This booking is ${row.status}.`, { status: row.status });

  const old = checklistOut(row.turnover_checklist_json);
  const before = {};
  const after = {};
  const changedKeys = Object.keys(patch).filter((k) => patch[k] !== old[k]);
  if (changedKeys.length) {
    before.checklist = Object.fromEntries(changedKeys.map((k) => [k, old[k]]));
    after.checklist = Object.fromEntries(changedKeys.map((k) => [k, patch[k]]));
  }
  if (hasFloater && body.floaterDepositStatus !== row.floater_deposit_status) {
    before.floaterDepositStatus = row.floater_deposit_status;
    after.floaterDepositStatus = body.floaterDepositStatus;
  }
  let saved = row;
  if (Object.keys(after).length) {
    // SET only the sent columns and merge the checklist in SQL, so a stale read cannot revert a rival's write.
    const sets = [];
    const binds = [];
    if (hasList) {
      sets.push("turnover_checklist_json = json_patch(CASE WHEN json_valid(turnover_checklist_json) THEN turnover_checklist_json ELSE '{}' END, ?)");
      binds.push(JSON.stringify(patch));
    }
    if (hasFloater) {
      sets.push('floater_deposit_status = ?');
      binds.push(body.floaterDepositStatus);
    }
    const [upd, , fresh] = await db.batch([
      db.prepare(`UPDATE bookings SET ${sets.join(', ')} WHERE id = ? AND status IN ('PENDING','CONFIRMED')`).bind(...binds, row.id),
      logStmt(db, {
        bookingId: row.id, entityType: 'booking', entityId: row.id, action: 'OPERATIONS_UPDATED', actor: auth.user,
        ip: clientIp(context.request), details: { before, after }, when: { sql: 'changes() > 0', params: [] },
      }),
      db.prepare('SELECT turnover_checklist_json, floater_deposit_status FROM bookings WHERE id = ?').bind(row.id),
    ]);
    if (!upd.meta.changes) throw new ApiError(409, 'INVALID_STATE', 'This booking can no longer be changed.');
    saved = fresh.results[0];
  }
  return json({ reference: row.reference, checklist: checklistOut(saved.turnover_checklist_json), floaterDepositStatus: saved.floater_deposit_status });
}
