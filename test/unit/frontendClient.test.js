import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { api, SERVICE_DOWN_MESSAGE } from '../../src/api/client.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const stub = (status, body, type = 'application/json') => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } });
  };
  return calls;
};

test('GET returns data and no X-Forts-Request header', async () => {
  const calls = stub(200, { a: 1 });
  const r = await api('/public/bootstrap');
  assert.deepEqual(r, { ok: true, status: 200, data: { a: 1 }, error: null });
  assert.equal(calls[0].url, '/api/public/bootstrap');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.headers['X-Forts-Request'], undefined);
});

test('POST sends X-Forts-Request: 1, JSON body, credentials same-origin', async () => {
  const calls = stub(201, { id: 1 });
  const r = await api('/public/bookings', { method: 'POST', body: { x: 1 }, headers: { 'Idempotency-Key': 'k' } });
  assert.equal(r.ok, true);
  const { init } = calls[0];
  assert.equal(init.method, 'POST');
  assert.equal(init.credentials, 'same-origin');
  assert.equal(init.headers['X-Forts-Request'], '1');
  assert.equal(init.headers['Content-Type'], 'application/json');
  assert.equal(init.headers['Idempotency-Key'], 'k');
  assert.equal(init.body, '{"x":1}');
});

test('422 returns the server error object, data null', async () => {
  const error = { code: 'VALIDATION', message: 'Bad dates', details: { f: 1 } };
  stub(422, { error });
  const r = await api('/x', { method: 'POST', body: {} });
  assert.deepEqual(r, { ok: false, status: 422, data: null, error });
});

test('a message that starts with the API field name reads in plain words', async () => {
  const say = async (message, field) => {
    stub(422, { error: { code: 'VALIDATION', message, details: { field } } });
    return (await api('/x', { method: 'POST', body: {} })).error.message;
  };
  assert.equal(await say('expenseDate cannot be in the future', 'expenseDate'), 'Expense date cannot be in the future');
  assert.equal(await say('priceOverride.finalPrice is invalid', 'priceOverride.finalPrice'), 'Final price is invalid');
  assert.equal(await say('guestPhone has an invalid format', 'guestPhone'), 'Guest phone has an invalid format');
  assert.equal(await say('Pick a date first', 'checkInDate'), 'Pick a date first');
});

test('500 JSON returns SERVICE_DOWN_MESSAGE with the server code', async () => {
  stub(500, { error: { code: 'INTERNAL', message: 'boom', details: { s: 1 } } });
  const r = await api('/x');
  assert.deepEqual(r.error, { code: 'INTERNAL', message: SERVICE_DOWN_MESSAGE, details: {} });
  assert.equal(r.data, null);
});

test('HTML 404 (text/html) returns UNAVAILABLE + SERVICE_DOWN_MESSAGE', async () => {
  stub(404, '<html>nope</html>', 'text/html');
  const r = await api('/x');
  assert.equal(r.ok, false);
  assert.deepEqual(r.error, { code: 'UNAVAILABLE', message: SERVICE_DOWN_MESSAGE, details: {} });
});

test('fetch throwing returns status 0, UNAVAILABLE', async () => {
  globalThis.fetch = async () => { throw new TypeError('offline'); };
  const r = await api('/x');
  assert.deepEqual(r, { ok: false, status: 0, data: null, error: { code: 'UNAVAILABLE', message: SERVICE_DOWN_MESSAGE, details: {} } });
});

test('200 text/html returns UNAVAILABLE, ok false', async () => {
  stub(200, '<html>spa</html>', 'text/html');
  const r = await api('/public/nope');
  assert.deepEqual(r, { ok: false, status: 200, data: null, error: { code: 'UNAVAILABLE', message: SERVICE_DOWN_MESSAGE, details: {} } });
});

test('4xx JSON error without message falls back to the down error, keeping the code', async () => {
  stub(400, { error: { code: 'BAD' } });
  const r = await api('/x');
  assert.deepEqual(r.error, { code: 'BAD', message: SERVICE_DOWN_MESSAGE, details: {} });
});

test('204 No Content is ok with null data', async () => {
  globalThis.fetch = async () => new Response(null, { status: 204 });
  assert.deepEqual(await api('/admin/x', { method: 'DELETE' }), { ok: true, status: 204, data: null, error: null });
});

test('Blob body is sent raw with its own type', async () => {
  const calls = stub(200, { slot: 'cover' });
  const blob = new Blob([new Uint8Array([1, 2])], { type: 'image/webp' });
  await api('/photos/cover', { method: 'POST', body: blob });
  const { init } = calls[0];
  assert.equal(init.body, blob);
  assert.equal(init.headers['Content-Type'], 'image/webp');
  assert.equal(init.headers['X-Forts-Request'], '1');
  assert.equal(init.credentials, 'same-origin');
});
