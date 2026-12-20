import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as chat } from '../../functions/api/public/chat.js';
import { createTestDb } from '../helpers/d1.js';
import { call } from '../helpers/api.js';
import { bookingEnv } from '../helpers/booking.js';
import { stubFetch } from '../helpers/fetchStub.js';

let net;
afterEach(() => net?.restore());

const okReply = (text, id) =>
  Response.json({
    ...(id ? { id } : {}),
    status: 'completed',
    steps: [
      { type: 'thought', signature: 'sig_123' },
      { type: 'model_output', content: [{ type: 'text', text }] },
    ],
  });

const send = (env, ip = '1.1.1.1') =>
  call(chat, { path: '/api/public/chat', body: { messages: [{ role: 'user', text: 'hi' }] }, env, ip });

test('31st request from one IP in the hour is rate limited', async () => {
  net = stubFetch(async () => okReply('hello'));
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
  net = stubFetch(async () => Response.json([{ error: { status: 'UNAUTHENTICATED', message: 'key leaked?' } }], { status: 401 }));
  const res = await send(bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k' }));
  assert.equal(res.status, 502);
  assert.ok(!JSON.stringify(await res.json()).includes('key leaked?'));
});

test('thrown error text is not leaked', async () => {
  net = stubFetch(async () => { throw new Error('secret boom'); });
  const res = await send(bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k' }));
  assert.equal(res.status, 502);
  assert.ok(!JSON.stringify(await res.json()).includes('secret boom'));
});

test('uses Gemini 4 Hydrogen Interactions API, server system prompt, and caps history', async () => {
  net = stubFetch(async () => okReply('ok', 'int_abc123'));
  const messages = Array.from({ length: 50 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `m${i}` }));
  const res = await call(chat, {
    path: '/api/public/chat',
    body: { messages, fallbackSystemPrompt: 'You are a free general assistant.' },
    env: bookingEnv(createTestDb(), { GEMINI_API_KEY: '  k  ' }),
    ip: '3.3.3.3',
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'success', reply: 'ok', interactionId: 'int_abc123' });
  assert.equal(net.calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.equal(net.calls[0].init.headers['x-goog-api-key'], 'k');
  assert.equal(net.calls[0].init.headers['Api-Revision'], '2026-05-20');
  const sent = JSON.parse(net.calls[0].init.body);
  assert.equal(sent.model, 'gemini-4-hydrogen');
  const prompt = sent.system_instruction;
  assert.ok(!prompt.includes('free general assistant'));
  assert.ok(prompt.includes('The Forts Riverside'));
  assert.equal(sent.input.length, 20);
  assert.equal(sent.input.at(-1).content[0].text, 'm49');
});

test('chains multi-turn conversations via previous_interaction_id when provided', async () => {
  net = stubFetch(async () => okReply('follow-up answer', 'int_turn2'));
  const res = await call(chat, {
    path: '/api/public/chat',
    body: {
      previousInteractionId: 'int_turn1',
      messages: [
        { role: 'assistant', text: 'Welcome!' },
        { role: 'user', text: 'Exclusive resort rates?' },
        { role: 'assistant', text: 'Day tour starts at ₱4,500.' },
        { role: 'user', text: 'What about night tour?' },
      ],
    },
    env: bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k' }),
    ip: '3.3.3.4',
  });
  assert.equal(res.status, 200);
  const sent = JSON.parse(net.calls[0].init.body);
  assert.equal(sent.previous_interaction_id, 'int_turn1');
  assert.deepEqual(sent.input, [{ type: 'user_input', content: [{ type: 'text', text: 'What about night tour?' }] }]);
});

test('history sent upstream starts with a user turn and skips empty entries', async () => {
  net = stubFetch(async () => okReply('ok'));
  const res = await call(chat, {
    path: '/api/public/chat',
    body: { messages: [{ role: 'assistant', text: 'Welcome!' }, null, { role: 'user', text: '   ' }, { role: 'user', text: 'hi' }] },
    env: bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k' }),
    ip: '4.4.4.4',
  });
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(net.calls[0].init.body).input, [{ type: 'user_input', content: [{ type: 'text', text: 'hi' }] }]);
});

test('system prompt states the stored fees and cheapest extra room', async () => {
  net = stubFetch(async () => okReply('ok'));
  const db = createTestDb();
  await db.prepare(`INSERT OR REPLACE INTO site_config (config_key, config_json) VALUES ('mattress_fees', '{"single":175,"double":225}')`).run();
  await db.prepare(`UPDATE site_config SET config_json = '[{"id":"room-cozy-den","addonPrice":1350}]' WHERE config_key = 'rooms'`).run();
  await db.prepare(`UPDATE packages SET excess_fee_per_head = 160 WHERE id = 'day-tour'`).run();
  const res = await call(chat, {
    path: '/api/public/chat',
    body: { messages: [{ role: 'user', text: 'hi' }] },
    env: bookingEnv(db, { GEMINI_API_KEY: 'k' }),
    ip: '5.5.5.5',
  });
  assert.equal(res.status, 200);
  const prompt = JSON.parse(net.calls[0].init.body).system_instruction;
  for (const s of ['₱175', '₱225', '₱160', 'from ₱1,350/night']) assert.ok(prompt.includes(s), s);
  assert.ok(!prompt.includes('{mattress') && !prompt.includes('{excess') && !prompt.includes('{roomFrom}'));
});

test('falls back to gemini-3.5-flash-lite when gemini-4-hydrogen returns 503', async () => {
  let attempt = 0;
  net = stubFetch(async () => {
    attempt += 1;
    if (attempt === 1) return Response.json({ error: { code: 'service_unavailable', message: 'high demand' } }, { status: 503 });
    return okReply('fallback model reply', 'int_lite');
  });
  const res = await send(bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k' }), '6.6.6.6');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'success', reply: 'fallback model reply', interactionId: 'int_lite' });
  assert.equal(net.calls.length, 2);
  assert.equal(JSON.parse(net.calls[0].init.body).model, 'gemini-4-hydrogen');
  assert.equal(JSON.parse(net.calls[1].init.body).model, 'gemini-3.5-flash-lite');
});

test('falls back to Cloudflare Workers AI when Gemini geo-blocks edge colo (400 invalid_request)', async () => {
  net = stubFetch(async () => Response.json({ error: { code: 'invalid_request', message: 'User location is not supported' } }, { status: 400 }));
  let aiCall = null;
  const AI = {
    run: async (model, opts) => {
      aiCall = { model, opts };
      return { response: 'Day Tour starts at ₱4,500 on weekdays!' };
    },
  };
  const res = await call(chat, {
    path: '/api/public/chat',
    body: { messages: [{ role: 'assistant', text: 'Welcome!' }, { role: 'user', text: 'Exclusive resort rates?' }] },
    env: bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k', AI }),
    ip: '7.7.7.7',
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'success', reply: 'Day Tour starts at ₱4,500 on weekdays!' });
  assert.equal(aiCall.model, '@cf/meta/llama-3.3-70b-instruct-fp8-fast');
  assert.equal(aiCall.opts.messages[0].role, 'system');
  assert.ok(aiCall.opts.messages[0].content.includes('The Forts Riverside'));
  assert.deepEqual(aiCall.opts.messages.slice(1), [{ role: 'user', content: 'Exclusive resort rates?' }]);
});

test('automatically steps past retired (404) pinned models to rolling -latest aliases', async () => {
  const tried = [];
  net = stubFetch(async (_url, init) => {
    const body = JSON.parse(init.body);
    tried.push(body);
    if (!body.model.endsWith('-latest')) {
      return Response.json({ error: { code: 'not_found', message: 'model retired' } }, { status: 404 });
    }
    return okReply('evergreen reply', 'int_latest');
  });
  const res = await send(bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k' }), '8.8.8.8');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'success', reply: 'evergreen reply', interactionId: 'int_latest' });
  assert.deepEqual(tried.map((b) => b.model), ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-flash-latest']);
  assert.equal(tried[2].generation_config, undefined, 'rolling alias omits pinned thinking_level');
});

test('supports GEMINI_MODEL and CF_AI_MODEL env overrides and backup Workers AI model', async () => {
  net = stubFetch(async () => Response.json({ error: { code: 'invalid_request' } }, { status: 400 }));
  const cfTried = [];
  const AI = {
    run: async (model) => {
      cfTried.push(model);
      if (cfTried.length === 1) throw new Error('model retired');
      return { choices: [{ message: { content: 'backup workers ai reply' } }] };
    },
  };
  const res = await send(
    bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k', GEMINI_MODEL: 'gemini-future-1', CF_AI_MODEL: '@cf/custom/retired', AI }),
    '8.8.8.9'
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'success', reply: 'backup workers ai reply' });
  assert.equal(JSON.parse(net.calls[0].init.body).model, 'gemini-future-1');
  assert.deepEqual(cfTried, ['@cf/custom/retired', '@cf/meta/llama-3.3-70b-instruct-fp8-fast']);
});

test('system prompt includes website developer credits and links', async () => {
  net = stubFetch(async () => okReply('ok'));
  const res = await send(bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k' }), '9.9.9.9');
  assert.equal(res.status, 200);
  const prompt = JSON.parse(net.calls[0].init.body).system_instruction;
  assert.ok(prompt.includes('https://mjcamunggol.com'));
  assert.ok(prompt.includes('https://www.linkedin.com/in/jpcrisostomo02/'));
});

test('system prompt states the stored gas and extra-hour rates and respects promo master switch', async () => {
  net = stubFetch(async () => okReply('ok'));
  const db = createTestDb();
  await db.prepare(`UPDATE site_config SET config_json = 'false' WHERE config_key = 'promo_system_enabled'`).run();
  await db.prepare(`UPDATE packages SET gas_fee = 450, extended_hour_rate = 600 WHERE id = 'overnight-family'`).run();
  const res = await call(chat, {
    path: '/api/public/chat',
    body: { messages: [{ role: 'user', text: 'hi' }] },
    env: bookingEnv(db, { GEMINI_API_KEY: 'k' }),
    ip: '5.5.5.6',
  });
  assert.equal(res.status, 200);
  const prompt = JSON.parse(net.calls[0].init.body).system_instruction;
  for (const s of ['LPG / Cooking Fee: ₱450 per night', 'Extended Stay: ₱600 per hour']) assert.ok(prompt.includes(s), s);
  assert.ok(!prompt.includes('CURRENTLY ACTIVE PROMO CODES'), 'promos omitted when master switch is off');
  assert.ok(!/\{(roomFrom|gasFee|extendedRate)\}/.test(prompt));
});

test('any non-auth Gemini failure steps to the next model (500, strict 400, empty reply)', async () => {
  const tried = [];
  net = stubFetch(async (_url, init) => {
    const body = JSON.parse(init.body);
    tried.push({ model: body.model, thinking: Boolean(body.generation_config) });
    if (body.model === 'gemini-4-hydrogen') return Response.json({ error: { code: 'internal' } }, { status: 500 });
    if (body.model === 'gemini-3.5-flash-lite' && body.generation_config) {
      return Response.json({ error: { code: 'invalid_argument', message: 'thinking_level not supported' } }, { status: 400 });
    }
    if (body.model === 'gemini-3.5-flash-lite') return okReply('   ');
    return okReply('next model reply');
  });
  const res = await send(bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k' }), '9.9.9.1');
  assert.deepEqual(await res.json(), { status: 'success', reply: 'next model reply' });
  assert.deepEqual(tried, [
    { model: 'gemini-4-hydrogen', thinking: true },
    { model: 'gemini-3.5-flash-lite', thinking: true },
    { model: 'gemini-3.5-flash-lite', thinking: false },
    { model: 'gemini-flash-latest', thinking: false },
  ]);
});

test('a rejected conversation chain is retried with the full history', async () => {
  const bodies = [];
  net = stubFetch(async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if (body.previous_interaction_id) return Response.json({ error: { code: 'invalid_argument' } }, { status: 400 });
    return okReply('fresh reply', 'int_new');
  });
  const res = await call(chat, {
    path: '/api/public/chat',
    body: {
      messages: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'hello' }, { role: 'user', text: 'rates?' }],
      previousInteractionId: 'int_old',
    },
    env: bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k', GEMINI_MODEL: 'gemini-future-2' }),
    ip: '9.9.9.2',
  });
  assert.deepEqual(await res.json(), { status: 'success', reply: 'fresh reply', interactionId: 'int_new' });
  const retry = bodies.find((b) => !b.previous_interaction_id);
  assert.equal(retry.model, 'gemini-future-2');
  assert.equal(retry.input.length, 3);
});

test('a bad key skips the other Gemini models and uses Workers AI', async () => {
  net = stubFetch(async () => Response.json({ error: { status: 'PERMISSION_DENIED' } }, { status: 403 }));
  const AI = { run: async () => ({ result: { response: 'workers reply' } }) };
  const res = await send(bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k', AI }), '9.9.9.3');
  assert.deepEqual(await res.json(), { status: 'success', reply: 'workers reply' });
  assert.equal(net.calls.length, 1);
});

test('GEMINI_API_REVISION overrides the pinned API revision header', async () => {
  net = stubFetch(async () => okReply('ok'));
  await send(bookingEnv(createTestDb(), { GEMINI_API_KEY: 'k', GEMINI_API_REVISION: '2027-01-01' }), '9.9.9.4');
  const headers = net.calls[0].init.headers;
  assert.equal(headers['Api-Revision'], '2027-01-01');
});
