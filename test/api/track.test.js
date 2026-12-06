import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as create } from '../../functions/api/public/bookings.js';
import { onRequestGet as track } from '../../functions/api/public/track/index.js';
import { onRequestPost as lookup } from '../../functions/api/public/track/lookup.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { call, callWithTasks } from '../helpers/api.js';
import { stubFetch } from '../helpers/fetchStub.js';
import { gmailOk, sendCalls, decodeMail, resetGmail } from '../helpers/gmail.js';
import { bookingEnv, bookingBody, fixedClock } from '../helpers/booking.js';

const NOW = '2026-12-04T02:00:00.000Z';
const MSG = { message: "If the details match, we've emailed your link." };
let cleanups = [];
afterEach(() => { for (const fn of cleanups.reverse()) fn(); cleanups = []; });

async function seed() {
  cleanups.push(fixedClock(NOW));
  resetGmail();
  const net = stubFetch(async (url) => (url.startsWith('https://challenges.cloudflare.com/')
    ? Response.json({ success: true }) : gmailOk()(url)));
  cleanups.push(() => net.restore());
  const raw = createTestDb();
  const env = bookingEnv(raw);
  const { res, settle } = await callWithTasks(create, { path: '/api/public/bookings', body: bookingBody(), env });
  await settle();
  const out = await res.json();
  net.calls.length = 0;
  return { raw, env, net, out };
}

const get = (env, code) => call(track, { path: `/api/public/track?code=${encodeURIComponent(code)}`, method: 'GET', env });
const outbox = async (db, kind) => (await db.prepare('SELECT * FROM email_outbox WHERE kind = ?').bind(kind).all()).results;

const KEYS = ['reference', 'status', 'packageName', 'category', 'timeSlot', 'checkInDate', 'checkOutDate', 'checkInTime',
  'checkOutTime', 'nights', 'guestName', 'guestCount', 'roomTierName', 'breakdown', 'prep', 'promoCode', 'amountPaid', 'balance',
  'paymentStatus', 'expiresAt', 'gatepassCode', 'waiverSignedAt', 'waiverSignerName', 'receiptsUploaded'];

test('GET returns the booking for canonical, compact lowercase, spaced and digits-only variants', async () => {
  const { raw, env, out } = await seed();
  const { db, counter } = countStatements(raw);
  const base = await (await get({ ...env, DB: db }, out.gatepassCode)).json();
  assert.ok(counter.n <= 3, `statements: ${counter.n}`); // rate hit + guess check + lookup
  assert.deepEqual(Object.keys(base), KEYS);
  assert.deepEqual(Object.keys(base.breakdown), ['baseAmount', 'upgradeAmount', 'extrasAmount', 'originalPrice', 'discountAmount', 'finalPrice', 'requiredDeposit', 'lines']);
  assert.equal(base.breakdown.lines[0].kind, 'package');
  assert.deepEqual(Object.keys(base.prep), ['rooms', 'extraRooms', 'addons']);
  assert.equal(base.reference, out.reference);
  assert.equal(base.gatepassCode, out.gatepassCode);
  assert.equal(base.status, 'PENDING');
  assert.equal(base.balance, out.finalPrice);
  const compact = out.gatepassCode.replace(/-/g, '').toLowerCase();
  assert.deepEqual(await (await get(env, compact)).json(), base);
  assert.deepEqual(await (await get(env, out.gatepassCode.slice(6))).json(), base);
  assert.deepEqual(await (await get(env, `  ${compact.replace('forts', 'forts ')} `)).json(), base);
});

test('overdue PENDING reports EXPIRED; unknown and empty are 404', async () => {
  const { env, out } = await seed();
  cleanups.push(fixedClock('2026-12-06T00:00:00.000Z'));
  assert.equal((await (await get(env, out.gatepassCode)).json()).status, 'EXPIRED');
  for (const code of ['FORTS-000000', '']) {
    const res = await get(env, code);
    assert.equal(res.status, 404);
    const e = (await res.json()).error;
    assert.equal(e.code, 'NOT_FOUND');
    assert.equal(e.message, 'Booking not found');
  }
});

const ask = (env, body, ip) => callWithTasks(lookup, { path: '/api/public/track/lookup', body, env, ip });

test('lookup emails the link once per hour and never reveals a match', async () => {
  const { raw, env, net, out } = await seed();
  const good = { reference: ` ${out.reference.toLowerCase()} `, phone: '0917 000 0000' };
  const { res, settle } = await ask(env, good);
  await settle();
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), MSG);
  assert.equal(sendCalls(net).length, 1);
  assert.ok(decodeMail(sendCalls(net)[0]).html.includes(`https://theforts.pages.dev/track?code=${out.gatepassCode}`));
  assert.equal((await raw.prepare("SELECT COUNT(*) n FROM activity_log WHERE action = 'TRACKER_LINK_REQUESTED'").first()).n, 1);

  const again = await ask(env, good);
  await again.settle();
  assert.deepEqual(await again.res.json(), MSG);
  assert.equal((await outbox(raw, 'GUEST_TRACKER_LINK')).length, 1);
  assert.equal(sendCalls(net).length, 1);
});

test('lookup: wrong phone, junk input and missing email give the same body and no row', async () => {
  const { raw, env, out } = await seed();
  for (const body of [{ reference: out.reference, phone: '09179999999' }, { reference: 'x'.repeat(50), phone: '09170000000' }, { reference: 5 }, {}]) {
    const { res, settle } = await ask(env, body);
    await settle();
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), MSG);
  }
  await raw.prepare('UPDATE bookings SET guest_email = NULL').run();
  const { res, settle } = await ask(env, { reference: out.reference, phone: '09170000000' });
  await settle();
  assert.deepEqual(await res.json(), MSG);
  assert.equal((await outbox(raw, 'GUEST_TRACKER_LINK')).length, 0);
});

test('lookup: the 11th request per IP per hour is 429', async () => {
  const { env } = await seed();
  for (let i = 0; i < 10; i++) assert.equal((await ask(env, {})).res.status, 200);
  const { res } = await ask(env, {});
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error.code, 'RATE_LIMITED');
});

test('lookup uses at most 10 statements on a match', async () => {
  const { raw, env, out } = await seed();
  const { db, counter } = countStatements(raw);
  const { res, settle } = await ask({ ...env, DB: db }, { reference: out.reference, phone: '09170000000' });
  assert.equal(res.status, 200);
  await settle();
  assert.ok(counter.n <= 10, `statements: ${counter.n}`);
});

test('lookup: malformed body gets the generic 200 and counts toward the limit', async () => {
  const { env } = await seed();
  for (let i = 0; i < 10; i++) {
    const { res } = await ask(env, 'not json{');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), MSG);
  }
  assert.equal((await ask(env, {})).res.status, 429);
});

test('create returns the reference as gatepassCode; track accepts the full or digits-only form', async () => {
  const { env, out } = await seed();
  assert.equal(env.GATEPASS_KEY, undefined); // create succeeded without a key
  assert.equal(out.gatepassCode, out.reference);
  for (const code of [out.reference, out.reference.slice(6)]) {
    const res = await call(track, { path: `/api/public/track?code=${code}`, method: 'GET', env, ip: '5.5.5.5' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.reference, out.reference);
    assert.equal(body.gatepassCode, out.reference);
  }
});

test('track rate limit: the 121st call from one IP in an hour is 429', async () => {
  const { env, out } = await seed();
  const go = () => call(track, { path: `/api/public/track?code=${out.reference}`, method: 'GET', env, ip: '6.6.6.6' });
  for (let i = 0; i < 120; i++) assert.equal((await go()).status, 200);
  const res = await go();
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error.code, 'RATE_LIMITED');
});

test('tracker prep lists add-ons without the staff note', async () => {
  const { raw, env, out } = await seed();
  await raw.prepare('UPDATE bookings SET extras_json = ?').bind(JSON.stringify({ addonLines: [{ key: 'charcoal', label: 'Charcoal', prep: 'Key under the mat', qty: 2, amount: 40 }] })).run();
  const body = await (await get(env, out.gatepassCode)).json();
  assert.deepEqual(body.prep.addons, [{ label: 'Charcoal', qty: 2 }]);
});
