import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { insertBooking } from '../../functions/lib/createBooking.js';
import { quoteColumns, refs } from '../../functions/lib/bookings.js';
import { loadPricingContext } from '../../functions/lib/catalog.js';
import { slotKeysFor } from '../../functions/lib/blocks.js';
import { clock } from '../../functions/lib/clock.js';
import { manilaToday } from '../../functions/lib/dates.js';
import { priceBooking } from '../../functions/lib/pricing.js';
import { parseBookingInput } from '../../functions/api/public/quote.js';
import { ApiError } from '../../functions/lib/http.js';
import { createTestDb } from '../helpers/d1.js';
import { bookingEnv, bookingBody, fixedClock } from '../helpers/booking.js';

const NOW = '2026-12-04T02:00:00.000Z';
let cleanups = [];
afterEach(() => { for (const fn of cleanups.reverse()) fn(); cleanups = []; });

async function prepare() {
  cleanups.push(fixedClock(NOW));
  const db = await createTestDb();
  const env = bookingEnv(db);
  const input = parseBookingInput(bookingBody());
  const ctx = await loadPricingContext(db, input);
  const quote = priceBooking({ ...ctx, today: manilaToday(clock.now()), checkInDate: input.checkInDate, nights: input.nights,
    guestCount: input.guestCount, roomTierLevel: input.roomTierLevel, extras: input.extras });
  const base = {
    status: 'PENDING', ...quoteColumns(quote), guest_name: 'Juan', guest_email: 'juan@example.com', guest_phone: '09170000000',
    guest_count: input.guestCount, amount_paid: 0, payment_status: 'UNPAID', source: 'WEBSITE', expires_at: null,
    gatepass_issued_at: NOW, created_at: NOW, updated_at: NOW,
  };
  const slotKeys = slotKeysFor(quote.timeSlot, quote.checkInDate, quote.nights);
  return { db, env, base, slotKeys, now: NOW };
}

const kinds = async (db) => (await db.prepare('SELECT kind FROM email_outbox').all()).results.map((r) => r.kind);

test('guestKind override queues that kind and no GUEST_RECEIVED', async () => {
  const { db, env, base, slotKeys, now } = await prepare();
  await insertBooking(env, { base, slotKeys, now, ownerEmail: null, guestKind: 'GUEST_CONFIRMED' });
  const k = await kinds(db);
  assert.ok(k.includes('GUEST_CONFIRMED'));
  assert.ok(!k.includes('GUEST_RECEIVED'));
});

test('extraStmts run in the same batch (a failing one rolls the booking back)', async () => {
  const { db, env, base, slotKeys, now } = await prepare();
  let ref;
  await assert.rejects(insertBooking(env, {
    base, slotKeys, now, ownerEmail: null,
    extraStmts: (reference) => { ref = reference; return [db.prepare('UPDATE bookings SET payment_status = ? WHERE reference = ?').bind('BOGUS', reference)]; },
  }));
  assert.ok(ref);
  assert.equal(await db.prepare('SELECT id FROM bookings WHERE reference = ?').bind(ref).first(), null);
});

test('promo_limit maps to 409 PROMO_LIMIT', async () => {
  const { db, env, base, slotKeys, now } = await prepare();
  await db.prepare("UPDATE promo_codes SET max_uses = 1 WHERE code = 'RIVERSIDE500'").run();
  await assert.rejects(insertBooking(env, {
    base, slotKeys, now, ownerEmail: null,
    extraStmts: () => [db.prepare("UPDATE promo_codes SET current_uses = max_uses + 1 WHERE code = 'RIVERSIDE500'")],
  }), (e) => e instanceof ApiError && e.status === 409 && e.code === 'PROMO_LIMIT');
});

test('reference collision retries once', async () => {
  const { db, env, base, slotKeys, now } = await prepare();
  const first = await insertBooking(env, { base, slotKeys, now, ownerEmail: null });
  await db.prepare('DELETE FROM booking_slots').run();
  const real = refs.next;
  const seq = [first.reference, 'FORTS-999999'];
  refs.next = () => seq.shift();
  cleanups.push(() => { refs.next = real; });
  const second = await insertBooking(env, { base, slotKeys, now, ownerEmail: null });
  assert.equal(second.reference, 'FORTS-999999');
});
