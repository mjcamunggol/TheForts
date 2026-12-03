import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as chat } from '../../functions/api/public/chat.js';
import { createTestDb } from '../helpers/d1.js';
import { call } from '../helpers/api.js';
import { bookingEnv } from '../helpers/booking.js';
import { stubFetch } from '../helpers/fetchStub.js';

let net;
afterEach(() => net?.restore());

const send = (env, ip = '1.1.1.1') =>
  call(chat, { path: '/api/public/chat', body: { messages: [{ role: 'user', text: 'hi' }] }, env, ip });

test('31st request from one IP in the hour is rate limited', async () => {
  net = stubFetch(async () => Response.json({ candidates: [{ content: { parts: [{ text: 'hello' }] } }] }));
  const env = bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k' });
  for (let i = 0; i < 30; i++) {
    const res = await send(env);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'success', reply: 'hello' });
  }
  const res = await send(env);
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error.code, 'RATE_LIMITED');
  assert.equal((await send(env, '2.2.2.2')).status, 200);
});

test('upstream error text is not leaked', async () => {
  net = stubFetch(async () => Response.json({ error: { message: 'key leaked?' } }, { status: 400 }));
  const res = await send(bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k' }));
  assert.equal(res.status, 502);
  assert.ok(!JSON.stringify(await res.json()).includes('key leaked?'));
});

test('thrown error text is not leaked', async () => {
  net = stubFetch(async () => { throw new Error('secret boom'); });
  const res = await send(bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k' }));
  assert.equal(res.status, 500);
  assert.ok(!JSON.stringify(await res.json()).includes('secret boom'));
});
