// POST /api/public/track/receipt { code, image, method, reference? }: a guest uploads a payment receipt image.
// D1 statements: rate limit 2 + booking 1 + batch 2 + middleware loadAuth 1-3 = max 8.
import { logStmt } from '../../../lib/activity.js';
import { clock } from '../../../lib/clock.js';
import { clientIp } from '../../../lib/guard.js';
import { ApiError, json, readJson } from '../../../lib/http.js';
import { hit } from '../../../lib/rateLimit.js';
import { liveBookingByCode } from '../../../lib/trackBooking.js';

const MAX_BYTES = 153600;
const MAX_RECEIPTS = 5;
const bad = (message, field) => new ApiError(422, 'VALIDATION', message, { field });
const at = (b, i, s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
const MAGIC = {
  jpeg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  png: (b) => b[0] === 0x89 && at(b, 1, 'PNG'),
  webp: (b) => at(b, 0, 'RIFF') && at(b, 8, 'WEBP'),
};

export async function onRequestPost({ request, env }) {
  const db = env.DB;
  const ip = clientIp(request);
  if (!(await hit(db, `pub-receipt:${ip}`, 3600, 10)).allowed) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many uploads. Please try again later.');
  }
  const body = await readJson(request, { maxBytes: 220000 });
  const m = typeof body.image === 'string' && /^data:image\/(jpeg|png|webp);base64,/.exec(body.image);
  if (!m) throw bad('image must be a JPEG, PNG or WebP data URL', 'image');
  let bytes;
  try {
    const bin = atob(body.image.slice(m[0].length));
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch {
    throw bad('image is not valid base64', 'image');
  }
  if (bytes.length > MAX_BYTES) throw new ApiError(413, 'RECEIPT_TOO_LARGE', 'Receipt image must be 150 KB or smaller');
  if (!MAGIC[m[1]](bytes)) throw bad('image content does not match its type', 'image');
  if (!['GCASH', 'BDO', 'OTHER'].includes(body.method)) throw bad('method must be GCASH, BDO or OTHER', 'method');
  const reference = body.reference ?? null;
  if (reference !== null && (typeof reference !== 'string' || reference.length > 100)) throw bad('reference must be at most 100 characters', 'reference');

  const booking = await liveBookingByCode(db, body.code, ip);
  if (booking.receipts >= MAX_RECEIPTS) throw new ApiError(409, 'RECEIPT_LIMIT', 'Receipt limit reached for this booking');
  // The count sits in the INSERT so concurrent uploads cannot pass the cap; the log rides on changes() of that INSERT.
  const [ins] = await db.batch([
    db.prepare(`INSERT INTO booking_receipts (booking_id, mime, data, size, method, reference, uploaded_at)
      SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM booking_receipts WHERE booking_id = ? AND purged_at IS NULL) < ?`)
      .bind(booking.id, `image/${m[1]}`, bytes, bytes.length, body.method, reference, clock.now().toISOString(), booking.id, MAX_RECEIPTS),
    logStmt(db, {
      bookingId: booking.id, entityType: 'receipt', action: 'RECEIPT_UPLOADED', actor: { id: null, username: 'guest' }, ip,
      entityIdSql: { sql: '(SELECT MAX(id) FROM booking_receipts WHERE booking_id = ?)', params: [booking.id] },
      details: { size: bytes.length, method: body.method },
      when: { sql: 'changes() > 0', params: [] },
    }),
  ]);
  if (!ins.meta.changes) throw new ApiError(409, 'RECEIPT_LIMIT', 'Receipt limit reached for this booking');
  return json({ receiptsUploaded: booking.receipts + 1 }, 201);
}
