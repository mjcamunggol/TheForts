// The create loop shared by the public endpoint and manual (staff) booking: one batch, reference retry, error mapping.
import { createBookingStmts, constraintOf, refs } from './bookings.js';
import { clock } from './clock.js';
import { encryptGatepass, gatepassHash, newGatepassCode } from './gatepass.js';
import { ApiError } from './http.js';

// `base` is the booking row minus reference/gatepass columns. `extraStmts(reference)` run after the owner outbox row, same batch.
export async function insertBooking(env, {
  base, slotKeys, ownerEmail, actor = null, ip = null, guestKind = null, extraStmts = () => [], logDetails = {}, now = clock.now().toISOString(),
}) {
  const db = env.DB;
  for (let attempt = 0; ; attempt++) {
    const reference = refs.next();
    const code = newGatepassCode();
    const booking = { ...base, reference, gatepass_hash: await gatepassHash(code), gatepass_enc: await encryptGatepass(env, code) };
    const stmts = createBookingStmts(db, { booking, slotKeys, now, ownerEmail, actor, ip, guestKind, extraStmts: extraStmts(reference), logDetails });
    let results;
    try {
      results = await db.batch(stmts);
    } catch (err) {
      const kind = constraintOf(err);
      if (kind === 'slot') throw new ApiError(409, 'SLOT_TAKEN', 'Those dates were just booked. Please choose another date.');
      // shortcut: the retry re-runs the whole batch, so manual create can reach ~35 and public create ~25 statements (still < the 50 cap); upgrade if budgets tighten.
      if (kind === 'reference' && attempt === 0) continue;
      if (kind === 'idempotency') return { replay: true };
      if (kind === 'promo_limit') throw new ApiError(409, 'PROMO_LIMIT', 'Promo limit reached');
      throw err;
    }
    return { reference, code, bookingId: results[stmts.bookingIndex].meta.last_row_id };
  }
}
