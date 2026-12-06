import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as create } from '../../functions/api/public/bookings.js';
import { constraintOf, refs } from '../../functions/lib/bookings.js';
import { loadPricingContext } from '../../functions/lib/catalog.js';
import { priceBooking } from '../../functions/lib/pricing.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { callWithTasks } from '../helpers/api.js';
import { stubFetch } from '../helpers/fetchStub.js';
import { gmailOk, sendCalls, resetGmail } from '../helpers/gmail.js';
import { bookingEnv, bookingBody, fixedClock } from '../helpers/booking.js';

const NOW = '2026-12-04T02:00:00.000Z'; // 10:00 Manila, 2026-12-04
const IN_24H = '2026-12-05T02:00:00.000Z';
const TURNSTILE = 'https://challenges.cloudflare.com/';
const TELEGRAM = 'https://api.telegram.org/';

let cleanups = [];
afterEach(() => {
  for (const fn of cleanups.reverse()) fn();
  cleanups = [];
});

function setup({ turnstile = { success: true }, gmail = 200 } = {}) {
  cleanups.push(fixedClock(NOW));
  resetGmail();
  const net = stubFetch(async (url) => {
    if (url.startsWith(TURNSTILE)) return Response.json(turnstile);
    if (url.includes('google')) return gmailOk(gmail)(url);
    if (url.startsWith(TELEGRAM)) return new Response('{}', { status: 200 });
    throw new Error(`unexpected fetch ${url}`);
  });
  cleanups.push(() => net.restore());
  return net;
}

function silence(...methods) {
  const saved = methods.map((m) => [m, console[m]]);
  for (const m of methods) console[m] = () => {};
  cleanups.push(() => { for (const [m, fn] of saved) console[m] = fn; });
}

async function post(env, body, { ip = '1.1.1.1', headers = {} } = {}) {
  const { res, settle } = await callWithTasks(create, { path: '/api/public/bookings', body, env, ip, headers });
  await settle();
  return { res, out: await res.json() };
}

async function quoteFor(db, body) {
  const ctx = await loadPricingContext(db, { packageId: body.packageId, promoCode: body.promoCode ?? null });
  return priceBooking({
    ...ctx, today: '2026-12-04', checkInDate: body.checkInDate, nights: body.nights ?? 1,
    guestCount: body.guestCount, extras: body.extras,
  });
}

const all = async (db, sql, ...params) => (await db.prepare(sql).bind(...params).all()).results;
const one = (db, sql, ...params) => db.prepare(sql).bind(...params).first();
const gmailCalls = sendCalls;

test('creates a pending booking', async () => {
  const net = setup();
  const raw = createTestDb();
  const { db, counter } = countStatements(raw);
  const env = bookingEnv(db, { TELEGRAM_BOT_TOKEN: 'tg', TELEGRAM_CHAT_ID: '9' });
  const body = bookingBody();

  const { res, out } = await post(env, body);
  assert.equal(res.status, 201);
  assert.match(out.reference, /^FORTS-\d{6}$/);
  assert.equal(out.status, 'PENDING');
  assert.equal(out.gatepassCode, out.reference);
  assert.equal(out.trackerUrl, `https://theforts.pages.dev/track?code=${out.reference}`);
  assert.equal(out.expiresAt, IN_24H);
  const n = counter.n;
  assert.ok(n <= 20, `statements: ${n}`);

  const quote = await quoteFor(raw, body);
  assert.equal(out.finalPrice, quote.finalPrice);
  assert.equal(out.requiredDeposit, quote.requiredDeposit);
  const row = await one(raw, 'SELECT * FROM bookings WHERE reference = ?', out.reference);
  assert.deepEqual(
    [row.base_amount, row.upgrade_amount, row.extras_amount, row.original_price, row.discount_amount, row.final_price, row.required_deposit],
    [quote.baseAmount, quote.upgradeAmount, quote.extrasAmount, quote.originalPrice, quote.discountAmount, quote.finalPrice, quote.requiredDeposit],
  );
  assert.equal(row.status, 'PENDING');
  assert.equal(row.source, 'WEBSITE');
  assert.equal(row.payment_status, 'UNPAID');
  assert.equal(row.amount_paid, 0);
  assert.equal(row.expires_at, IN_24H);
  assert.equal(row.created_at, NOW);
  assert.equal(row.gatepass_issued_at, NOW);
  assert.equal(row.room_tier_level, quote.roomTierLevel);
  assert.equal(row.check_out_date, '2026-12-12');
  assert.equal(row.gatepass_code, out.reference);
  assert.deepEqual(JSON.parse(row.extras_json), {
    ...quote.extras, upgradeTiers: quote.upgradeTiers, excessGuests: quote.excessGuests, excessAmount: quote.excessAmount,
    mattressAmount: quote.mattressAmount, gasAmount: quote.gasAmount, extendedAmount: quote.extendedAmount,
  });

  const slots = await all(raw, 'SELECT slot_date || \':\' || block AS k FROM booking_slots WHERE booking_id = ? ORDER BY k', row.id);
  assert.deepEqual(slots.map((s) => s.k), ['2026-12-10:NT', '2026-12-10:PM', '2026-12-11:AM', '2026-12-11:NT', '2026-12-11:PM', '2026-12-12:AM']);

  const logs = await all(raw, "SELECT * FROM activity_log WHERE action = 'BOOKING_CREATED'");
  assert.equal(logs.length, 1);
  assert.equal(logs[0].booking_id, row.id);
  assert.equal(logs[0].entity_type, 'booking');
  assert.equal(logs[0].entity_id, String(row.id));
  assert.equal(logs[0].ip, '1.1.1.1');
  assert.deepEqual(JSON.parse(logs[0].details_json), { source: 'WEBSITE', status: 'PENDING', finalPrice: quote.finalPrice });

  const outbox = await all(raw, 'SELECT kind, status, to_email FROM email_outbox ORDER BY kind');
  assert.deepEqual(outbox, [
    { kind: 'GUEST_RECEIVED', status: 'SENT', to_email: 'juan@example.com' },
    { kind: 'OWNER_NEW_BOOKING', status: 'SENT', to_email: 'owner@example.com' },
  ]);
  assert.equal(gmailCalls(net).length, 2);
  const tg = net.calls.filter((c) => c.url.startsWith(TELEGRAM));
  assert.equal(tg.length, 1);
  assert.match(JSON.parse(tg[0].init.body).text, new RegExp(out.reference));
});

test('event inquiry: price 0, no expiry, inquiry email, 3 slots', async () => {
  setup();
  const db = createTestDb();
  const { res, out } = await post(bookingEnv(db), bookingBody({ packageId: 'event-birthday', guestCount: 50, nights: undefined, checkInDate: '2026-12-15' }));
  assert.equal(res.status, 201);
  assert.equal(out.finalPrice, 0);
  assert.equal(out.requiredDeposit, 0);
  assert.equal(out.expiresAt, null);
  const row = await one(db, 'SELECT * FROM bookings WHERE reference = ?', out.reference);
  assert.equal(row.category, 'events');
  assert.equal(row.expires_at, null);
  assert.equal((await one(db, 'SELECT COUNT(*) AS n FROM booking_slots WHERE booking_id = ?', row.id)).n, 3);
  const kinds = (await all(db, 'SELECT kind FROM email_outbox ORDER BY kind')).map((r) => r.kind);
  assert.deepEqual(kinds, ['GUEST_INQUIRY', 'OWNER_NEW_BOOKING']);
});

test('client price, status and id fields are ignored', async () => {
  setup();
  const db = createTestDb();
  const body = bookingBody();
  const { res, out } = await post(bookingEnv(db), {
    ...body, finalPrice: 1, originalPrice: 1, requiredDeposit: 1, baseAmount: 1, discountAmount: 99999,
    status: 'CONFIRMED', paymentStatus: 'PAID', amountPaid: 99999, reference: 'FORTS-000001', id: 7, source: 'ADMIN',
  });
  assert.equal(res.status, 201);
  const quote = await quoteFor(db, body);
  const row = await one(db, 'SELECT * FROM bookings WHERE reference = ?', out.reference);
  assert.notEqual(out.reference, 'FORTS-000001');
  assert.equal(row.final_price, quote.finalPrice);
  assert.equal(row.original_price, quote.originalPrice);
  assert.equal(row.discount_amount, 0);
  assert.equal(row.required_deposit, quote.requiredDeposit);
  assert.equal(row.status, 'PENDING');
  assert.equal(row.payment_status, 'UNPAID');
  assert.equal(row.amount_paid, 0);
  assert.equal(row.source, 'WEBSITE');
});

test('20 parallel creates on the same blocks -> exactly one 201', async () => {
  setup();
  const db = createTestDb();
  const env = bookingEnv(db);
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => post(env, bookingBody(), { ip: `10.0.0.${i}` })));
  const statuses = results.map((r) => r.res.status);
  assert.equal(statuses.filter((s) => s === 201).length, 1, String(statuses));
  const losers = results.filter((r) => r.res.status !== 201);
  assert.equal(losers.length, 19);
  for (const { res, out } of losers) {
    assert.equal(res.status, 409);
    assert.equal(out.error.code, 'SLOT_TAKEN');
    assert.equal(out.error.message, 'Those dates were just booked. Please choose another date.');
  }
  assert.equal((await one(db, 'SELECT COUNT(*) AS n FROM bookings')).n, 1);
  assert.equal((await one(db, 'SELECT COUNT(*) AS n FROM booking_slots')).n, 6);
  assert.equal((await one(db, 'SELECT COUNT(*) AS n FROM email_outbox')).n, 2);
});

test('lazy expiry frees an overdue hold on the same blocks', async () => {
  setup();
  const db = createTestDb();
  const old = await db.prepare(
    `INSERT INTO bookings (reference, status, category, package_id, time_slot, check_in_date, check_out_date,
       check_in_time, check_out_time, guest_name, guest_email, guest_phone, guest_count, expires_at, gatepass_code, created_at, updated_at)
     VALUES ('FORTS-100001','PENDING','resort','day-tour','day','2026-12-10','2026-12-10','08:00','17:00','Old','old@example.com','09170000001',4,
       '2026-12-03T00:00:00.000Z','FORTS-100001','2026-12-02T00:00:00.000Z','2026-12-02T00:00:00.000Z')`
  ).run();
  const oldId = old.meta.last_row_id;
  await db.prepare('INSERT INTO booking_slots (slot_date, block, booking_id) VALUES (?,?,?)').bind('2026-12-10', 'PM', oldId).run();

  const { res, out } = await post(bookingEnv(db), bookingBody());
  assert.equal(res.status, 201);
  const prev = await one(db, 'SELECT status, gatepass_code FROM bookings WHERE id = ?', oldId);
  assert.deepEqual(prev, { status: 'EXPIRED', gatepass_code: null });
  const created = await one(db, 'SELECT id FROM bookings WHERE reference = ?', out.reference);
  assert.equal((await one(db, "SELECT booking_id FROM booking_slots WHERE slot_date = '2026-12-10' AND block = 'PM'")).booking_id, created.id);
  assert.ok(await one(db, "SELECT id FROM email_outbox WHERE booking_id = ? AND kind = 'GUEST_EXPIRED'", oldId));
  assert.ok(await one(db, "SELECT id FROM activity_log WHERE booking_id = ? AND action = 'BOOKING_EXPIRED'", oldId));
});

test('idempotent retry returns the same booking and code with 200', async () => {
  setup();
  const db = createTestDb();
  const env = bookingEnv(db);
  const headers = { 'Idempotency-Key': 'retry-key_0001' };
  const first = await post(env, bookingBody(), { headers });
  const second = await post(env, bookingBody(), { headers, ip: '2.2.2.2' });
  assert.equal(first.res.status, 201);
  assert.equal(second.res.status, 200);
  assert.deepEqual(second.out, first.out);
  assert.equal((await one(db, 'SELECT COUNT(*) AS n FROM bookings')).n, 1);
  assert.equal((await one(db, 'SELECT COUNT(*) AS n FROM email_outbox')).n, 2);
  assert.equal((await one(db, "SELECT COUNT(*) AS n FROM activity_log WHERE action = 'BOOKING_CREATED'")).n, 1);
});

test('reused Idempotency-Key with another guest email -> 409, no code revealed', async () => {
  setup();
  const db = createTestDb();
  const env = bookingEnv(db);
  const headers = { 'Idempotency-Key': 'retry-key_0002' };
  assert.equal((await post(env, bookingBody(), { headers })).res.status, 201);
  const { res, out } = await post(env, bookingBody({ guestEmail: 'attacker@example.com' }), { headers, ip: '3.3.3.3' });
  assert.equal(res.status, 409);
  assert.equal(out.error.code, 'IDEMPOTENCY_CONFLICT');
  assert.equal(out.gatepassCode, undefined);
  assert.equal((await one(db, 'SELECT COUNT(*) AS n FROM bookings')).n, 1);
});

test('malformed Idempotency-Key -> 422', async () => {
  setup();
  const db = createTestDb();
  const { res, out } = await post(bookingEnv(db), bookingBody(), { headers: { 'Idempotency-Key': 'short' } });
  assert.equal(res.status, 422);
  assert.equal(out.error.code, 'VALIDATION');
  assert.equal((await one(db, 'SELECT COUNT(*) AS n FROM bookings')).n, 0);
});

test('Gmail down still books; outbox rows FAILED after 1 attempt', async () => {
  setup({ gmail: 500 });
  silence('error');
  const db = createTestDb();
  const { res } = await post(bookingEnv(db), bookingBody());
  assert.equal(res.status, 201);
  const rows = await all(db, 'SELECT status, attempts FROM email_outbox');
  assert.deepEqual(rows, [{ status: 'FAILED', attempts: 1 }, { status: 'FAILED', attempts: 1 }]);
});

test('Turnstile failure -> 403 and no booking', async () => {
  setup({ turnstile: { success: false, 'error-codes': ['invalid-input-response'] } });
  const db = createTestDb();
  const { res, out } = await post(bookingEnv(db), bookingBody());
  assert.equal(res.status, 403);
  assert.equal(out.error.code, 'BOT_CHECK_FAILED');
  assert.equal(out.error.message, 'Please complete the security check and try again');
  assert.equal((await one(db, 'SELECT COUNT(*) AS n FROM bookings')).n, 0);
});

test('Turnstile posts secret, token and ip as form data', async () => {
  const net = setup();
  const db = createTestDb();
  await post(bookingEnv(db), bookingBody({ turnstileToken: 'tok-123' }), { ip: '5.6.7.8' });
  const call = net.calls.find((c) => c.url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
  assert.ok(call);
  assert.equal(call.init.method, 'POST');
  assert.ok(call.init.body instanceof FormData);
  assert.equal(call.init.body.get('secret'), 'test-secret');
  assert.equal(call.init.body.get('response'), 'tok-123');
  assert.equal(call.init.body.get('remoteip'), '5.6.7.8');
  assert.ok(call.init.signal);
});

test('Turnstile network error -> 403', async () => {
  cleanups.push(fixedClock(NOW));
  resetGmail();
  const net = stubFetch(async () => { throw new TypeError('network down'); });
  cleanups.push(() => net.restore());
  const db = createTestDb();
  const { res, out } = await post(bookingEnv(db), bookingBody());
  assert.equal(res.status, 403);
  assert.equal(out.error.code, 'BOT_CHECK_FAILED');
});

test('no Turnstile secret: 503 CONFIG outside local, allowed in local', async () => {
  setup();
  silence('warn', 'log');
  const db = createTestDb();
  let r = await post(bookingEnv(db, { TURNSTILE_SECRET_KEY: undefined, ENVIRONMENT: 'test' }), bookingBody());
  assert.equal(r.res.status, 503);
  assert.equal(r.out.error.code, 'CONFIG');
  r = await post(bookingEnv(db, { TURNSTILE_SECRET_KEY: undefined, ENVIRONMENT: 'local' }), bookingBody());
  assert.equal(r.res.status, 201);
});

test('rate limit: 6th request from one IP within the hour -> 429', async () => {
  setup();
  const db = createTestDb();
  const env = bookingEnv(db);
  const statuses = [];
  for (let i = 0; i < 6; i++) statuses.push((await post(env, bookingBody(), { ip: '7.7.7.7' })).res.status);
  assert.deepEqual(statuses, [201, 409, 409, 409, 409, 429]);
  const { out } = await post(env, bookingBody(), { ip: '7.7.7.7' });
  assert.equal(out.error.code, 'RATE_LIMITED');
  assert.equal((await post(env, bookingBody(), { ip: '8.8.8.8' })).res.status, 409);
});

test('validation: email, name and phone normalisation', async () => {
  setup();
  const bad = async (overrides, field) => {
    const db = createTestDb();
    const { res, out } = await post(bookingEnv(db), bookingBody(overrides));
    assert.equal(res.status, 422, JSON.stringify(overrides));
    assert.equal(out.error.code, 'VALIDATION');
    assert.equal(out.error.details.field, field);
  };
  await bad({ guestEmail: 'not-an-email' }, 'guestEmail');
  await bad({ guestEmail: undefined }, 'guestEmail');
  await bad({ guestName: 'J' }, 'guestName');
  await bad({ guestPhone: '12345' }, 'guestPhone');
  await bad({ remarks: 'x'.repeat(1001) }, 'remarks');
  await bad({ turnstileToken: 'x'.repeat(2049) }, 'turnstileToken');

  for (const [input, stored] of [['0917 123 4567', '09171234567'], ['+63 917 123 4567', '09171234567']]) {
    const db = createTestDb();
    const { res, out } = await post(bookingEnv(db), bookingBody({ guestPhone: input, guestEmail: 'Juan@Example.COM', remarks: 'Late arrival' }));
    assert.equal(res.status, 201);
    const row = await one(db, 'SELECT guest_phone, guest_email, customer_remarks FROM bookings WHERE reference = ?', out.reference);
    assert.deepEqual(row, { guest_phone: stored, guest_email: 'juan@example.com', customer_remarks: 'Late arrival' });
  }
});

test('reference collision retries once with a fresh reference', async () => {
  setup();
  const db = createTestDb();
  await db.prepare(
    `INSERT INTO bookings (reference, status, category, package_id, time_slot, check_in_date, check_out_date,
       check_in_time, check_out_time, guest_name, guest_phone, guest_count, created_at, updated_at)
     VALUES ('FORTS-111111','CONFIRMED','resort','day-tour','day','2026-12-20','2026-12-20','08:00','17:00','X','09170000002',4,?,?)`
  ).bind(NOW, NOW).run();
  const real = refs.next;
  const queue = ['FORTS-111111', 'FORTS-222222'];
  refs.next = () => queue.shift();
  cleanups.push(() => { refs.next = real; });

  const { res, out } = await post(bookingEnv(db), bookingBody());
  assert.equal(res.status, 201);
  assert.equal(out.reference, 'FORTS-222222');
  assert.equal(queue.length, 0);
  const row = await one(db, 'SELECT gatepass_code FROM bookings WHERE reference = ?', 'FORTS-222222');
  assert.equal(row.gatepass_code, 'FORTS-222222');
  assert.equal((await one(db, 'SELECT COUNT(*) AS n FROM bookings')).n, 2);
});

test('refs.next yields FORTS- plus 6 digits in 100000..999999', () => {
  for (let i = 0; i < 200; i++) {
    const r = refs.next();
    assert.match(r, /^FORTS-[1-9]\d{5}$/);
  }
});

test('two customers booking the last promo use at the same moment: one gets it, the other 409 PROMO_LIMIT', async () => {
  setup();
  const db = createTestDb();
  await db.prepare("UPDATE promo_codes SET max_uses = 1 WHERE code = 'RIVERSIDE500'").run();
  const rs = await Promise.all([
    post(bookingEnv(db), bookingBody({ promoCode: 'RIVERSIDE500' }), { ip: '2.2.2.2' }),
    post(bookingEnv(db), bookingBody({ promoCode: 'RIVERSIDE500', checkInDate: '2026-12-20' }), { ip: '3.3.3.3' }),
  ]);
  assert.deepEqual(rs.map((r) => r.res.status).sort(), [201, 409]);
  assert.equal(rs.find((r) => r.res.status === 409).out.error.code, 'PROMO_LIMIT');
  assert.equal((await one(db, 'SELECT COUNT(*) AS n FROM bookings')).n, 1);
  assert.equal((await one(db, "SELECT current_uses AS n FROM promo_codes WHERE code = 'RIVERSIDE500'")).n, 1);
});

test('constraintOf matches node:sqlite and D1 messages', () => {
  const e = (m) => new Error(m);
  assert.equal(constraintOf(e('UNIQUE constraint failed: booking_slots.slot_date, booking_slots.block')), 'slot');
  assert.equal(constraintOf(e('D1_ERROR: UNIQUE constraint failed: booking_slots.slot_date, booking_slots.block: SQLITE_CONSTRAINT')), 'slot');
  assert.equal(constraintOf(e('UNIQUE constraint failed: bookings.reference')), 'reference');
  assert.equal(constraintOf(e('D1_ERROR: UNIQUE constraint failed: bookings.idempotency_key: SQLITE_CONSTRAINT')), 'idempotency');
  assert.equal(constraintOf(e('UNIQUE constraint failed: bookings.gatepass_code')), 'reference');
  assert.equal(constraintOf(e('something else')), null);
  assert.equal(constraintOf(null), null);
});

test('create with a promo code stores the quote promo snapshot and holds one use', async () => {
  setup();
  const db = createTestDb();
  const body = bookingBody({ promoCode: 'RIVERSIDE500' });
  const { res, out } = await post(bookingEnv(db), body);
  assert.equal(res.status, 201);
  const quote = await quoteFor(db, body);
  assert.ok(quote.promo && quote.discountAmount > 0);
  const row = await one(db, 'SELECT * FROM bookings WHERE reference = ?', out.reference);
  assert.deepEqual(
    [row.promo_code, row.promo_type, row.promo_value, row.discount_amount, row.final_price],
    [quote.promo.code, quote.promo.type, quote.promo.value, quote.discountAmount, quote.finalPrice],
  );
  assert.equal((await one(db, 'SELECT COUNT(*) AS n FROM promo_redemptions WHERE released_at IS NULL')).n, 1);
  assert.equal((await one(db, "SELECT current_uses AS n FROM promo_codes WHERE code = 'RIVERSIDE500'")).n, 1);
});

test('a 1-use promo: the second booking is refused and gets no row; it is free again once the first expires', async () => {
  setup();
  const db = createTestDb();
  await db.prepare("UPDATE promo_codes SET max_uses = 1 WHERE code = 'RIVERSIDE500'").run();
  const first = await post(bookingEnv(db), bookingBody({ promoCode: 'RIVERSIDE500' }));
  assert.equal(first.res.status, 201);
  const other = { promoCode: 'RIVERSIDE500', checkInDate: '2026-12-20' };
  const second = await post(bookingEnv(db), bookingBody(other));
  assert.equal(second.res.status, 422);
  assert.equal(second.out.error.message, 'Promo limit reached');
  assert.equal((await one(db, 'SELECT COUNT(*) AS n FROM bookings')).n, 1);
  // The first hold runs out unpaid: the next booking with the promo (other dates) takes the use.
  await db.prepare('UPDATE bookings SET expires_at = ? WHERE reference = ?').bind('2026-12-04T01:00:00.000Z', first.out.reference).run();
  const third = await post(bookingEnv(db), bookingBody(other));
  assert.equal(third.res.status, 201);
  assert.equal((await one(db, 'SELECT status FROM bookings WHERE reference = ?', first.out.reference)).status, 'EXPIRED');
  assert.equal((await one(db, "SELECT current_uses AS n FROM promo_codes WHERE code = 'RIVERSIDE500'")).n, 1);
});
