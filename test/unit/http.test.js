import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, json, errorResponse, readJson } from '../../functions/lib/http.js';

const post = (body, headers) => new Request('http://x', { method: 'POST', body, headers });

test('errorResponse maps ApiError to its status and shape', async () => {
  const r = errorResponse(new ApiError(409, 'SLOT_TAKEN', 'Taken', { date: 'x' }));
  assert.equal(r.status, 409);
  assert.equal(r.headers.get('Content-Type'), 'application/json');
  assert.deepEqual(await r.json(), { error: { code: 'SLOT_TAKEN', message: 'Taken', details: { date: 'x' } } });
});
test('ApiError details default to {}', async () => {
  const r = errorResponse(new ApiError(404, 'NOT_FOUND', 'Nope'));
  assert.deepEqual((await r.json()).error.details, {});
});
test('unknown errors become 500 INTERNAL without leaking the message', async () => {
  const orig = console.error;
  console.error = () => {};
  try {
    const r = errorResponse(new Error('secret db detail'));
    assert.equal(r.status, 500);
    const body = await r.json();
    assert.equal(body.error.code, 'INTERNAL');
    assert.equal(body.error.message, 'Something went wrong');
    assert.deepEqual(body.error.details, {});
  } finally { console.error = orig; }
});
test('json sets status and content type', async () => {
  const r = json({ a: 1 }, 201, { 'X-Test': '1' });
  assert.equal(r.status, 201);
  assert.equal(r.headers.get('Content-Type'), 'application/json');
  assert.equal(r.headers.get('X-Test'), '1');
  assert.deepEqual(await r.json(), { a: 1 });
  assert.equal(json({}).status, 200);
});
test('readJson parses an object body', async () => {
  assert.deepEqual(await readJson(post('{"a":1}')), { a: 1 });
});
test('readJson rejects malformed JSON with 400', async () => {
  await assert.rejects(readJson(post('{bad')), (e) => e.status === 400 && e.code === 'BAD_REQUEST');
});
test('readJson rejects an empty body with 400', async () => {
  await assert.rejects(readJson(post('')), (e) => e.status === 400 && e.code === 'BAD_REQUEST');
});
test('readJson rejects arrays and oversize bodies', async () => {
  await assert.rejects(readJson(post('[]')), (e) => e.status === 400 && e.code === 'BAD_REQUEST');
  await assert.rejects(readJson(post('null')), (e) => e.status === 400);
  const big = JSON.stringify({ s: 'x'.repeat(70 * 1024) });
  await assert.rejects(readJson(post(big)), (e) => e.status === 413 && e.code === 'BAD_REQUEST');
});
test('readJson enforces maxBytes by bytes, ignoring a false Content-Length', async () => {
  const big = JSON.stringify({ s: 'é'.repeat(40) }); // multibyte
  await assert.rejects(readJson(post(big, { 'Content-Length': '5' }), { maxBytes: 50 }), (e) => e.status === 413);
});
