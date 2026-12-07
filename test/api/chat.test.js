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

test('system prompt comes from the server, not the caller, and history is capped', async () => {
  net = stubFetch(async () => Response.json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
  const messages = Array.from({ length: 50 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `m${i}` }));
  const res = await call(chat, {
    path: '/api/public/chat',
    body: { messages, fallbackSystemPrompt: 'You are a free general assistant.' },
    env: bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k' }),
    ip: '3.3.3.3',
  });
  assert.equal(res.status, 200);
  const sent = JSON.parse(net.calls[0].init.body);
  const prompt = sent.systemInstruction.parts[0].text;
  assert.ok(!prompt.includes('free general assistant'));
  assert.ok(prompt.includes('The Forts Riverside'));
  assert.equal(sent.contents.length, 20);
  assert.equal(sent.contents.at(-1).parts[0].text, 'm49');
});

test('history sent upstream starts with a user turn and skips empty entries', async () => {
  net = stubFetch(async () => Response.json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
  const res = await call(chat, {
    path: '/api/public/chat',
    body: { messages: [{ role: 'assistant', text: 'Welcome!' }, null, { role: 'user', text: 'hi' }] },
    env: bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k' }),
    ip: '4.4.4.4',
  });
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(net.calls[0].init.body).contents, [{ role: 'user', parts: [{ text: 'hi' }] }]);
});

test('system prompt states the stored fees', async () => {
  net = stubFetch(async () => Response.json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
  const db = createTestDb();
  await db.prepare(`INSERT OR REPLACE INTO site_config (config_key, config_json) VALUES ('mattress_fees', '{"single":175,"double":225}')`).run();
  await db.prepare(`UPDATE packages SET excess_fee_per_head = 160 WHERE id = 'day-tour'`).run();
  const res = await call(chat, {
    path: '/api/public/chat',
    body: { messages: [{ role: 'user', text: 'hi' }] },
    env: bookingEnv(db, { GEMINI_API_KEY: 'k' }),
    ip: '5.5.5.5',
  });
  assert.equal(res.status, 200);
  const prompt = JSON.parse(net.calls[0].init.body).systemInstruction.parts[0].text;
  for (const s of ['₱175', '₱225', '₱160']) assert.ok(prompt.includes(s), s);
  assert.ok(!prompt.includes('{mattress') && !prompt.includes('{excess'));
});

test('system prompt states the stored gas and extra-hour rates', async () => {
  net = stubFetch(async () => Response.json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
  const db = createTestDb();
  await db.prepare(`UPDATE site_config SET config_json = '1200' WHERE config_key = 'room_upgrade_rate'`).run();
  await db.prepare(`UPDATE packages SET gas_fee = 450, extended_hour_rate = 600 WHERE id = 'overnight-family'`).run();
  const res = await call(chat, {
    path: '/api/public/chat',
    body: { messages: [{ role: 'user', text: 'hi' }] },
    env: bookingEnv(db, { GEMINI_API_KEY: 'k' }),
    ip: '5.5.5.6',
  });
  assert.equal(res.status, 200);
  const prompt = JSON.parse(net.calls[0].init.body).systemInstruction.parts[0].text;
  for (const s of ['LPG / Cooking Fee: ₱450 per night', 'Extended Stay: ₱600 per hour']) assert.ok(prompt.includes(s), s);
  assert.ok(!/\{(roomFrom|gasFee|extendedRate)\}/.test(prompt));
});

test('asks the gemini-flash-latest model (gemini-2.5-flash was retired Dec 2026)', async () => {
  net = stubFetch(async () => Response.json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
  await send(bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k' }), '4.4.4.4');
  assert.match(net.calls[0].url, /\/models\/gemini-flash-latest:generateContent$/);
});

test("Google's refusal reason goes to the server log, never the key", async () => {
  net = stubFetch(async () => Response.json({ error: { status: 'NOT_FOUND', message: 'model gone' } }, { status: 404 }));
  const logged = [];
  const orig = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  try {
    await send(bookingEnv(createTestDb(), { GEMINI_API_KEY: 'secret-key' }), '5.5.5.5');
  } finally {
    console.error = orig;
  }
  assert.ok(logged.some((l) => l.includes('404') && l.includes('model gone')));
  assert.ok(!logged.some((l) => l.includes('secret-key')));
});
