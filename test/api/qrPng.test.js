import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as qr } from '../../functions/api/public/qr.png.js';
import { onRequestGet as track } from '../../functions/api/public/track/index.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { call } from '../helpers/api.js';
import { bookingEnv, seedBooking, fixedClock } from '../helpers/booking.js';
import { decodeQrPng } from '../helpers/qrDecode.js';

let restore;
afterEach(() => { restore?.(); restore = undefined; });

const get = (env, code, ip) => call(qr, { path: `/api/public/qr.png?code=${encodeURIComponent(code)}`, method: 'GET', env, ...(ip ? { ip } : {}) });
async function setup(status = 'PENDING') {
  restore = fixedClock('2026-12-04T02:00:00.000Z');
  const raw = createTestDb();
  const env = bookingEnv(raw);
  return { raw, env, b: await seedBooking(raw, env, { status }) };
}

test('live booking: PNG that decodes to the reference, within budget', async () => {
  const { raw, env, b } = await setup();
  const { db, counter } = countStatements(raw);
  const res = await get({ ...env, DB: db }, b.reference);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Content-Type'), 'image/png');
  assert.equal(res.headers.get('Cache-Control'), 'public, max-age=3600');
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(decodeQrPng(new Uint8Array(await res.arrayBuffer())), b.reference);
  assert.ok(counter.n <= 10, `statements: ${counter.n}`);
  // compact lowercase input is normalised
  assert.equal((await get(env, b.reference.replace('-', '').toLowerCase())).status, 200);
});

test('cancelled booking and garbage codes are 404', async () => {
  const { env, b } = await setup('CANCELLED');
  assert.equal((await get(env, b.reference)).status, 404);
  assert.equal((await get(env, 'nonsense')).status, 404);
  assert.equal((await get(env, 'FORTS-000000')).status, 404);
});

test('the 61st call in a minute is 429', async () => {
  const { env, b } = await setup();
  for (let i = 0; i < 60; i++) assert.equal((await get(env, b.reference, '9.9.9.9')).status, 200, String(i));
  const res = await get(env, b.reference, '9.9.9.9');
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error.code, 'RATE_LIMITED');
});

test('guess bucket: 30 misses then 429 (even for a valid code); other IPs and live hits unaffected', async () => {
  const { raw, env, b } = await setup();
  for (let i = 0; i < 40; i++) assert.equal((await get(env, b.reference, '8.8.8.8')).status, 200); // live hits never count
  for (let i = 0; i < 30; i++) assert.equal((await get(env, 'FORTS-000000', '9.9.9.9')).status, 404);
  const res = await get(env, 'FORTS-000000', '9.9.9.9');
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error.code, 'RATE_LIMITED');
  assert.equal((await get(env, b.reference, '9.9.9.9')).status, 429); // no liveness oracle once over the limit
  assert.equal((await get(env, b.reference, '8.8.8.8')).status, 200);
  assert.equal(await raw.prepare("SELECT count FROM rate_limits WHERE bucket = 'pub-guess:8.8.8.8'").first(), null);
});

test('guess bucket is shared with the tracker', async () => {
  const { env } = await setup();
  for (let i = 0; i < 30; i++) assert.equal((await get(env, 'FORTS-000000', '7.7.7.7')).status, 404);
  const res = await call(track, { path: '/api/public/track?code=FORTS-000001', method: 'GET', env, ip: '7.7.7.7' });
  assert.equal(res.status, 429); // the 31st miss crosses the limit
});
