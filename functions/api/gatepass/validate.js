// POST /api/gatepass/validate { code }: read-only verdict for a scanned or typed gatepass (P4-D5..D7).
// D1 statements: rate limit 1 + pass 1 + middleware loadAuth 1-3 = max 5.
import { ApiError, json, readJson } from '../../lib/http.js';
import { requirePermission } from '../../lib/guard.js';
import { clock } from '../../lib/clock.js';
import { hit } from '../../lib/rateLimit.js';
import { normalizeGatepassCode } from '../../lib/gatepass.js';
import { bookingOut } from '../../lib/bookingView.js';
import { admissionWindow, findPass, verdictFor } from '../../lib/gate.js';

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'gatepass.validate');
  const db = context.env.DB;
  const body = await readJson(context.request);
  if (!(await hit(db, `gate:${auth.user.id}`, 60, 60)).allowed) throw new ApiError(429, 'RATE_LIMITED', 'Too many scans. Please wait a moment.');
  const code = normalizeGatepassCode(body.code);
  const row = code ? await findPass(db, code) : null;
  const now = clock.now().toISOString();
  return json({
    verdict: verdictFor(row, now),
    booking: row ? bookingOut(row, auth, { now, full: false }) : null,
    admission: row?.admission_id ? { id: row.admission_id, staffUsername: row.admitted_by, at: row.admitted_at, guestsAdmitted: row.guests_admitted } : null,
    window: row ? admissionWindow(row) : null,
  });
}
