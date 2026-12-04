// POST /api/gatepass/accept { code, guestsAdmitted }: admit a guest party; the unique partial index is the double-admission guard (P4-D6, P4-D7, P4-D15).
// D1 statements: rate limit 1 + pass 1 + batch (insert + log) 2 + middleware loadAuth 1-3 = max 7.
import { ApiError, json, readJson } from '../../lib/http.js';
import { requirePermission, clientIp } from '../../lib/guard.js';
import { clock } from '../../lib/clock.js';
import { logStmt } from '../../lib/activity.js';
import { constraintOf } from '../../lib/bookings.js';
import { normalizeGatepassCode } from '../../lib/gatepass.js';
import { bookingOut } from '../../lib/bookingView.js';
import { admissionOut, findPass, gateRateLimit, verdictFor } from '../../lib/gate.js';

const alreadyAdmitted = (row) => new ApiError(409, 'ALREADY_ADMITTED', 'This gatepass has already been used.',
  { staffUsername: row.admitted_by, at: row.admitted_at, guestsAdmitted: row.guests_admitted });

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'gatepass.accept');
  const db = context.env.DB;
  const body = await readJson(context.request);
  await gateRateLimit(db, auth.user.id);
  const guests = body.guestsAdmitted;
  if (!Number.isInteger(guests) || guests < 1 || guests > 200) throw new ApiError(422, 'INVALID_INPUT', 'guestsAdmitted must be a whole number from 1 to 200', { field: 'guestsAdmitted' });
  const code = normalizeGatepassCode(body.code);
  const row = code ? await findPass(db, code) : null;
  const now = clock.now().toISOString();
  const verdict = verdictFor(row, now);
  if (verdict === 'NOT_FOUND') throw new ApiError(404, 'NOT_FOUND', 'Gatepass not found');
  if (verdict === 'ALREADY_ADMITTED') throw alreadyAdmitted(row);
  if (verdict === 'OUTSIDE_WINDOW') throw new ApiError(422, 'OUTSIDE_WINDOW', 'This gatepass is outside its admission window.');
  if (verdict !== 'OK') throw new ApiError(409, 'INVALID_STATE', 'This gatepass cannot be accepted.', { verdict });

  let results;
  try {
    results = await db.batch([
      db.prepare(`INSERT INTO gatepass_admissions (booking_id, action, guests_admitted, staff_user_id, created_at)
        SELECT id, 'ACCEPTED', ?, ?, ? FROM bookings WHERE id = ? AND status = 'CONFIRMED' AND gatepass_code = ?`)
        .bind(guests, auth.user.id, now, row.id, code),
      logStmt(db, {
        bookingId: row.id, entityType: 'booking', entityId: row.id, action: 'GATEPASS_ACCEPTED', actor: auth.user, ip: clientIp(context.request),
        details: { guestsAdmitted: guests, bookedGuests: row.guest_count },
        when: { sql: 'changes() > 0', params: [] },
      }),
    ]);
  } catch (err) {
    if (constraintOf(err) !== 'admission_active') throw err;
    const winner = await findPass(db, code);
    if (winner?.admission_id) throw alreadyAdmitted(winner);
    throw new ApiError(409, 'INVALID_STATE', 'This gatepass cannot be accepted.', { verdict: verdictFor(winner, now) });
  }
  if (results[0].meta.changes === 0) throw new ApiError(409, 'INVALID_STATE', 'This gatepass cannot be accepted.');

  // Built from the batch result, not a re-read: the stay may have been completed or cancelled since.
  const fresh = { ...row, admission_id: results[0].meta.last_row_id, admitted_at: now, guests_admitted: guests, admitted_by: auth.user.username };
  return json({ admission: admissionOut(fresh), booking: bookingOut(fresh, auth, { now, full: false }) }, 201);
}
