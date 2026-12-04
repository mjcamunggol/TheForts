// POST /api/public/track/lookup: re-emails the tracker link. The answer never reveals whether a booking matched.
import { logStmt } from '../../../lib/activity.js';
import { clock } from '../../../lib/clock.js';
import { clientIp } from '../../../lib/guard.js';
import { ApiError, json, readJson } from '../../../lib/http.js';
import { deliverDue, enqueueStmt } from '../../../lib/outbox.js';
import { normalizePhone } from '../../../lib/phone.js';
import { hit } from '../../../lib/rateLimit.js';

const MESSAGE = "If the details match, we've emailed your link.";

export async function onRequestPost(context) {
  const { request, env } = context;
  const db = env.DB;
  const ip = clientIp(request);
  if (!(await hit(db, `pub-lookup:${ip}`, 3600, 10)).allowed) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many lookups. Please try again later.');
  }
  const body = await readJson(request).catch(() => ({})); // any body problem falls through to the generic answer
  const ok = (x, max) => typeof x === 'string' && x.length > 0 && x.length <= max;
  const phone = ok(body.phone, 30) ? normalizePhone(body.phone) : null;
  if (!ok(body.reference, 20) || !phone) return json({ message: MESSAGE });

  const booking = await db.prepare(
    `SELECT id FROM bookings WHERE reference = ? AND guest_phone = ? AND guest_email IS NOT NULL
       AND gatepass_code IS NOT NULL AND status IN ('PENDING','CONFIRMED')`
  ).bind(body.reference.trim().toUpperCase(), phone).first();
  if (booking) {
    const now = clock.now();
    await db.batch([
      enqueueStmt(db, {
        kind: 'GUEST_TRACKER_LINK', recipient: 'guest', whereSql: 'b.id = ?', params: [booking.id],
        now: now.toISOString(), dedupeSuffix: ':' + now.toISOString().slice(0, 13),
      }),
      logStmt(db, { bookingId: booking.id, entityType: 'booking', entityId: booking.id, action: 'TRACKER_LINK_REQUESTED', ip }),
    ]);
    context.waitUntil(deliverDue(env, { bookingId: booking.id, limit: 1 }).catch(() => {}));
  }
  return json({ message: MESSAGE });
}
