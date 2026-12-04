// POST /api/public/track/waiver { code, signerName }: a guest signs the waiver once.
// D1 statements: rate limit 2 + booking 1 + batch 2 + middleware loadAuth 1-3 = max 8.
import { logStmt } from '../../../lib/activity.js';
import { clock } from '../../../lib/clock.js';
import { clientIp } from '../../../lib/guard.js';
import { ApiError, json, readJson } from '../../../lib/http.js';
import { hit } from '../../../lib/rateLimit.js';
import { liveBookingByCode } from '../../../lib/trackBooking.js';

export async function onRequestPost({ request, env }) {
  const db = env.DB;
  const ip = clientIp(request);
  if (!(await hit(db, `pub-waiver:${ip}`, 3600, 20)).allowed) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many attempts. Please try again later.');
  }
  const body = await readJson(request);
  const name = typeof body.signerName === 'string' ? body.signerName.trim() : '';
  if (name.length < 2 || name.length > 100) throw new ApiError(422, 'VALIDATION', 'signerName must be 2 to 100 characters', { field: 'signerName' });
  const booking = await liveBookingByCode(db, body.code, ip);
  if (booking.waiver_signed_at) throw new ApiError(409, 'ALREADY_SIGNED', 'The waiver is already signed');
  const now = clock.now().toISOString();
  const [upd] = await db.batch([
    db.prepare('UPDATE bookings SET waiver_signed_at = ?, waiver_signer_name = ?, updated_at = ? WHERE id = ? AND waiver_signed_at IS NULL')
      .bind(now, name, now, booking.id),
    logStmt(db, {
      bookingId: booking.id, entityType: 'booking', entityId: booking.id, action: 'WAIVER_SIGNED', actor: { id: null, username: 'guest' }, ip,
      when: { sql: 'EXISTS (SELECT 1 FROM bookings WHERE id = ? AND waiver_signed_at = ?)', params: [booking.id, now] },
    }),
  ]);
  if (!upd.meta.changes) throw new ApiError(409, 'ALREADY_SIGNED', 'The waiver is already signed');
  return json({ waiverSignedAt: now });
}
