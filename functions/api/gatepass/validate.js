// POST /api/gatepass/validate { code }: read-only verdict for a scanned or typed gatepass (P4-D5..D7).
// D1 statements: rate limit 1 + pass 1 + middleware loadAuth 1-3 = max 5.
import { json, readJson } from '../../lib/http.js';
import { requirePermission } from '../../lib/guard.js';
import { clock } from '../../lib/clock.js';
import { normalizeGatepassCode } from '../../lib/gatepass.js';
import { bookingOut } from '../../lib/bookingView.js';
import { admissionOut, admissionWindow, findPass, gateRateLimit, verdictFor } from '../../lib/gate.js';

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'gatepass.validate');
  const db = context.env.DB;
  const body = await readJson(context.request);
  await gateRateLimit(db, auth.user.id);
  const code = normalizeGatepassCode(body.code);
  const row = code ? await findPass(db, code) : null;
  const now = clock.now().toISOString();
  return json({
    verdict: verdictFor(row, now),
    booking: row ? bookingOut(row, auth, { now, full: false }) : null,
    admission: row?.admission_id ? admissionOut(row) : null,
    window: row ? admissionWindow(row) : null,
  });
}
