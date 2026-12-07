import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as quote } from '../../functions/api/public/quote.js';
import { loadPricingContext } from '../../functions/lib/catalog.js';
import { priceBooking } from '../../functions/lib/pricing.js';
import { BUILTIN_PH_HOLIDAYS } from '../../functions/lib/holidays.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { call } from '../helpers/api.js';
import { bookingEnv, bookingBody, fixedClock } from '../helpers/booking.js';

let restore = () => {};
afterEach(() => restore());
const NOW = '2026-12-04T02:00:00.000Z'; // 10:00 Manila, 2026-12-04

const post = (db, body, extra = {}) => call(quote, { path: '/api/public/quote', body, env: bookingEnv(db), ...extra });
const errOf = async (res) => (await res.json()).error;

async function pricedDirect(db, body) {
  const ctx = await loadPricingContext(db, { packageId: body.packageId, promoCode: body.promoCode });
  return priceBooking({ ...ctx, today: '2026-12-04', checkInDate: body.checkInDate, nights: body.nights, guestCount: body.guestCount });
}

test('quote equals priceBooking and ignores client prices', async () => {
  restore = fixedClock(NOW);
  const db = createTestDb();
  const body = bookingBody();
  const res = await post(db, { ...body, finalPrice: 1, originalPrice: 1, requiredDeposit: 1, baseAmount: 1 });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.deepEqual(out.quote, await pricedDirect(db, body));
  assert.ok(out.quote.finalPrice > 1);
  assert.equal(out.available, true);
});

test('holidays merge custom config with built-ins', async () => {
  restore = fixedClock(NOW);
  const db = createTestDb();
  await db.prepare("UPDATE site_config SET config_json = ? WHERE config_key = 'holidays'")
    .bind(JSON.stringify({ '2026-12-22': 'Custom Day', '2026-12-25': 'Overridden' })).run();
  const ctx = await loadPricingContext(db, { packageId: 'day-tour' });
  assert.equal(ctx.holidays['2026-12-22'], 'Custom Day');
  assert.equal(ctx.holidays['2026-12-25'], BUILTIN_PH_HOLIDAYS['2026-12-25']);
  assert.equal(ctx.promoEnabled, true);
  assert.deepEqual(ctx.rooms.map((r) => r.addonPrice), [1000, 1500, 1200, 1800]);
  assert.equal(ctx.addons[0].itemKey, 'lpg-cooking');
  assert.equal(ctx.promo, null);
});

test('available is false once a live booking holds a slot', async () => {
  restore = fixedClock(NOW);
  const db = createTestDb();
  const r = await db.prepare(
    `INSERT INTO bookings (reference, status, category, package_id, time_slot, check_in_date, check_out_date,
       check_in_time, check_out_time, guest_name, guest_phone, guest_count, created_at, updated_at)
     VALUES ('FORTS-100001','CONFIRMED','resort','day-tour','day','2026-12-10','2026-12-10','08:00','17:00','X','0917',4,?,?)`
  ).bind(NOW, NOW).run();
  await db.prepare('INSERT INTO booking_slots (slot_date, block, booking_id) VALUES (?,?,?)').bind('2026-12-10', 'PM', r.meta.last_row_id).run();
  const out = await (await post(db, bookingBody())).json();
  assert.equal(out.available, false);
  assert.ok(out.quote.finalPrice > 0);
});

test('an expired PENDING booking does not block availability', async () => {
  restore = fixedClock(NOW);
  const db = createTestDb();
  const r = await db.prepare(
    `INSERT INTO bookings (reference, status, category, package_id, time_slot, check_in_date, check_out_date,
       check_in_time, check_out_time, guest_name, guest_phone, guest_count, expires_at, created_at, updated_at)
     VALUES ('FORTS-100002','PENDING','resort','day-tour','day','2026-12-10','2026-12-10','08:00','17:00','X','0917',4,?,?,?)`
  ).bind('2026-12-04T01:00:00.000Z', NOW, NOW).run();
  await db.prepare('INSERT INTO booking_slots (slot_date, block, booking_id) VALUES (?,?,?)').bind('2026-12-10', 'PM', r.meta.last_row_id).run();
  assert.equal((await (await post(db, bookingBody())).json()).available, true);
});

test('promo on a weekday day tour below min spend -> PROMO_INVALID', async () => {
  restore = fixedClock(NOW);
  const db = createTestDb();
  const res = await post(db, bookingBody({ packageId: 'day-tour', nights: 1, guestCount: 4, checkInDate: '2026-12-07', promoCode: 'riverside500' }));
  assert.equal(res.status, 422);
  const e = await errOf(res);
  assert.equal(e.code, 'PROMO_INVALID');
  assert.match(e.message, /Minimum subtotal of/);
});

test('promo applies when the subtotal qualifies', async () => {
  restore = fixedClock(NOW);
  const db = createTestDb();
  const out = await (await post(db, bookingBody({ promoCode: ' riverside500 ' }))).json();
  assert.equal(out.quote.discountAmount, 500);
  assert.equal(out.quote.promo.code, 'RIVERSIDE500');
});

test('well-formed but unknown promo code -> PROMO_INVALID, not a silent no-promo quote', async () => {
  restore = fixedClock(NOW);
  const db = createTestDb();
  const res = await post(db, bookingBody({ promoCode: 'NOSUCHCODE' }));
  assert.equal(res.status, 422);
  const e = await errOf(res);
  assert.equal(e.code, 'PROMO_INVALID');
  assert.equal(e.message, 'Invalid or inactive promo code.');
});

test('malformed promo code format -> PROMO_INVALID', async () => {
  restore = fixedClock(NOW);
  const db = createTestDb();
  const res = await post(db, bookingBody({ promoCode: 'no spaces!' }));
  assert.equal(res.status, 422);
  assert.equal((await errOf(res)).code, 'PROMO_INVALID');
});

test('inactive promo row is rejected by priceBooking', async () => {
  restore = fixedClock(NOW);
  const db = createTestDb();
  await db.prepare("UPDATE promo_codes SET is_active = 0 WHERE code = 'RIVERSIDE500'").run();
  const e = await errOf(await post(db, bookingBody({ promoCode: 'RIVERSIDE500' })));
  assert.equal(e.code, 'PROMO_INVALID');
  assert.equal(e.message, 'Invalid or inactive promo code.');
});

test('unknown and inactive packages -> INVALID_PACKAGE', async () => {
  restore = fixedClock(NOW);
  const db = createTestDb();
  let res = await post(db, bookingBody({ packageId: 'nope' }));
  assert.equal(res.status, 422);
  assert.equal((await errOf(res)).code, 'INVALID_PACKAGE');
  await db.prepare("UPDATE packages SET is_active = 0 WHERE id = 'overnight-family'").run();
  res = await post(db, bookingBody());
  assert.equal((await errOf(res)).code, 'INVALID_PACKAGE');
});

test('past date -> INVALID_DATES; 3 overnight nights reach priceBooking -> INVALID_DATES', async () => {
  restore = fixedClock(NOW);
  const db = createTestDb();
  let res = await post(db, bookingBody({ checkInDate: '2026-12-03' }));
  assert.equal(res.status, 422);
  assert.equal((await errOf(res)).code, 'INVALID_DATES');
  res = await post(db, bookingBody({ nights: 3 }));
  assert.equal(res.status, 422);
  assert.equal((await errOf(res)).code, 'INVALID_DATES');
});

test('an event that runs into a booked next morning is not available; one that ends earlier is', async () => {
  restore = fixedClock(NOW);
  const db = createTestDb();
  const r = await db.prepare(
    `INSERT INTO bookings (reference, status, category, package_id, time_slot, check_in_date, check_out_date,
       check_in_time, check_out_time, guest_name, guest_phone, guest_count, created_at, updated_at)
     VALUES ('FORTS-100002','CONFIRMED','resort','day-tour','day','2026-12-11','2026-12-11','08:00','17:00','X','0917',4,?,?)`
  ).bind(NOW, NOW).run();
  await db.prepare('INSERT INTO booking_slots (slot_date, block, booking_id) VALUES (?,?,?)').bind('2026-12-11', 'AM', r.meta.last_row_id).run();
  const ev = (extras) => post(db, bookingBody({ packageId: 'event-birthday', nights: 1, guestCount: 50, extras }));
  const late = await (await ev({ eventStart: '15:00', eventEnd: '09:00' })).json();
  assert.equal(late.available, false);
  assert.equal(late.quote.checkOutDate, '2026-12-11');
  assert.equal((await (await ev({ eventDuration: 22 })).json()).available, false, '22 hours ends 7 AM, after 5 AM');
  assert.equal((await (await ev({ eventStart: '15:00', eventEnd: '04:30' })).json()).available, true);
});

test('malformed input -> VALIDATION', async () => {
  restore = fixedClock(NOW);
  const db = createTestDb();
  for (const over of [{ nights: 0 }, { nights: 31 }, { guestCount: 0 }, { guestCount: 201 }, { checkInDate: '2026-02-30' },
    { packageId: 5 }, { extras: 'x' }, { extras: { rooms: 'room-vista' } }, { extras: { addons: { charcoal: -1 } } }, { extras: { addons: [1] } }, { extras: { eventStart: 900 } }, { extras: { eventEnd: 'x'.repeat(9) } }]) {
    const res = await post(db, bookingBody(over));
    assert.equal(res.status, 422, JSON.stringify(over));
    assert.equal((await errOf(res)).code, 'VALIDATION', JSON.stringify(over));
  }
});

test('Manila midnight: 2026-12-05 is today at 16:30Z on 12-04', async () => {
  restore = fixedClock('2026-12-04T16:30:00.000Z');
  const db = createTestDb();
  // 12-05 passes the date window (it is today in Manila) and then hits the 24h lead time; 12-04 is in the past.
  assert.equal((await errOf(await post(db, bookingBody({ checkInDate: '2026-12-05', nights: 1 })))).code, 'TOO_SOON');
  assert.equal((await errOf(await post(db, bookingBody({ checkInDate: '2026-12-04', nights: 1 })))).code, 'INVALID_DATES');
});

test('statement count is 5', async () => {
  restore = fixedClock(NOW);
  const { db, counter } = countStatements(createTestDb());
  const res = await call(quote, { path: '/api/public/quote', body: bookingBody({ promoCode: 'RIVERSIDE500' }), env: bookingEnv(db) });
  assert.equal(res.status, 200);
  assert.equal(counter.n, 5);
});

test('missing X-Forts-Request -> 403 CSRF_FAILED', async () => {
  restore = fixedClock(NOW);
  const db = createTestDb();
  const res = await post(db, bookingBody(), { headers: { 'X-Forts-Request': null } });
  assert.equal(res.status, 403);
  assert.equal((await errOf(res)).code, 'CSRF_FAILED');
});

test('unknown promo code is rejected even when promos are disabled', async () => {
  restore = fixedClock(NOW);
  const db = createTestDb();
  await db.prepare("UPDATE site_config SET config_json = 'false' WHERE config_key = 'promo_system_enabled'").run();
  const res = await post(db, bookingBody({ promoCode: 'NOSUCHCODE' }));
  assert.equal(res.status, 422);
  assert.equal((await errOf(res)).code, 'PROMO_INVALID');
});

test('121st quote from one IP in an hour -> 429 RATE_LIMITED before pricing', async () => {
  restore = fixedClock(NOW);
  const db = createTestDb();
  await db.prepare("INSERT INTO rate_limits (bucket, window_start, count) VALUES ('pub-quote:1.1.1.1', ?, 120)").bind(Math.floor(new Date(NOW).getTime() / 3600000) * 3600).run();
  const res = await post(db, bookingBody());
  assert.equal(res.status, 429);
  assert.equal((await errOf(res)).code, 'RATE_LIMITED');
});

test('quote refuses a stay that starts less than 24 hours from now', async () => {
  restore = fixedClock('2026-12-10T07:00:00.000Z'); // 15:00 Manila, Dec 10
  const db = createTestDb();
  for (const checkInDate of ['2026-12-10', '2026-12-11']) {
    const res = await post(db, bookingBody({ packageId: 'day-tour', checkInDate, nights: 1, guestCount: 10 }));
    assert.equal(res.status, 422, checkInDate);
    const e = await errOf(res);
    assert.equal(e.code, 'TOO_SOON');
    assert.match(e.message, /24 hours/);
  }
  assert.equal((await post(db, bookingBody({ packageId: 'day-tour', checkInDate: '2026-12-12', nights: 1, guestCount: 10 }))).status, 200);
});

test('quote add-on lines leave out the staff note', async () => {
  restore = fixedClock(NOW);
  const db = createTestDb();
  const res = await post(db, bookingBody({ extras: { addons: { charcoal: 2 } } }));
  const line = (await res.json()).quote.addonLines[0];
  assert.equal(line.key, 'charcoal');
  assert.equal('prep' in line, false);
});
