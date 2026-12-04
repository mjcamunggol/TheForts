// Shared fixtures for booking endpoint tests.
import { makeEnv } from './api.js';
import { clock } from '../../functions/lib/clock.js';
import { parseBookingInput } from '../../functions/api/public/quote.js';
import { createBookingStmts, quoteColumns, refs } from '../../functions/lib/bookings.js';
import { loadPricingContext } from '../../functions/lib/catalog.js';
import { slotKeysFor } from '../../functions/lib/blocks.js';
import { manilaToday } from '../../functions/lib/dates.js';
import { encryptGatepass, gatepassHash, newGatepassCode } from '../../functions/lib/gatepass.js';
import { recomputePaidStmts } from '../../functions/lib/money.js';
import { priceBooking } from '../../functions/lib/pricing.js';

export const GATEPASS_TEST_KEY = Buffer.alloc(32, 7).toString('base64');

export function bookingEnv(db, extra = {}) {
  return makeEnv(db, {
    GATEPASS_KEY: GATEPASS_TEST_KEY,
    TURNSTILE_SECRET_KEY: 'test-secret',
    OWNER_EMAIL: 'owner@example.com',
    PUBLIC_SITE_URL: 'https://theforts.pages.dev',
    ...extra,
  });
}

// Valid overnight-family body: 8 guests, 2 nights from 2026-12-10 (6 slots: 12-10 PM/NT, 12-11 AM/PM/NT, 12-12 AM).
export function bookingBody(overrides = {}) {
  return {
    packageId: 'overnight-family',
    checkInDate: '2026-12-10',
    nights: 2,
    guestCount: 8,
    guestName: 'Juan Dela Cruz',
    guestEmail: 'juan@example.com',
    guestPhone: '09170000000',
    turnstileToken: 'tok',
    ...overrides,
  };
}

// Sets clock.now to a fixed instant; returns a function that restores the real clock.
export function fixedClock(iso) {
  const real = clock.now;
  clock.now = () => new Date(iso);
  return () => { clock.now = real; };
}

// Inserts a priced booking the way the public endpoint does; returns { id, reference, code }.
export async function seedBooking(db, env, { status = 'PENDING', amountPaid = 0, body = {}, promoCode = null } = {}) {
  const now = clock.now().toISOString();
  const full = bookingBody({ ...(promoCode ? { promoCode } : {}), ...body });
  const input = parseBookingInput(full);
  const ctx = await loadPricingContext(db, input);
  const quote = priceBooking({ ...ctx, today: manilaToday(clock.now()), checkInDate: input.checkInDate, nights: input.nights,
    guestCount: input.guestCount, roomTierLevel: input.roomTierLevel, extras: input.extras });
  const code = newGatepassCode();
  const reference = refs.next();
  const stmts = createBookingStmts(db, {
    booking: {
      status: 'PENDING', ...quoteColumns(quote), guest_name: full.guestName, guest_email: full.guestEmail, guest_phone: full.guestPhone,
      guest_count: input.guestCount, amount_paid: 0, payment_status: 'UNPAID', source: 'WEBSITE', reference,
      expires_at: new Date(clock.now().getTime() + 24 * 3600 * 1000).toISOString(), gatepass_issued_at: now, created_at: now, updated_at: now,
      gatepass_hash: await gatepassHash(code), gatepass_enc: await encryptGatepass(env, code),
    },
    slotKeys: slotKeysFor(quote.timeSlot, quote.checkInDate, quote.nights), now, ownerEmail: null,
  });
  const results = await db.batch(stmts);
  const id = results[stmts.bookingIndex].meta.last_row_id;
  if (status !== 'PENDING') {
    await db.prepare('UPDATE bookings SET status = ?, confirmed_at = ?, expires_at = NULL WHERE id = ?').bind(status, status === 'CONFIRMED' ? now : null, id).run();
  }
  if (status === 'CANCELLED' || status === 'EXPIRED') {
    await db.batch([
      db.prepare('DELETE FROM booking_slots WHERE booking_id = ?').bind(id),
      db.prepare('UPDATE bookings SET gatepass_hash = NULL, gatepass_enc = NULL WHERE id = ?').bind(id),
    ]);
  }
  if (amountPaid > 0) {
    await db.batch([
      db.prepare("INSERT INTO payments (booking_id, kind, amount, method, paid_on, created_at) VALUES (?, 'PAYMENT', ?, 'CASH', ?, ?)")
        .bind(id, amountPaid, manilaToday(clock.now()), now),
      ...recomputePaidStmts(db, { whereSql: 'id = ?', params: [id], now }),
    ]);
  }
  return { id, reference, code };
}
