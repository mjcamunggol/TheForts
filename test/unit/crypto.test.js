import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  randomToken, sha256Hex, timingSafeEqual, hashPassword, verifyPassword,
  sixDigitCode, recoveryCode, iterationsFrom, DEFAULT_PBKDF2_ITERATIONS,
} from '../../functions/lib/crypto.js';

test('hash/verify round-trip; wrong password fails; salts differ', async () => {
  const a = await hashPassword('correct horse 1', 1000);
  const b = await hashPassword('correct horse 1', 1000);
  assert.notEqual(a.salt, b.salt);
  assert.equal(a.iterations, 1000);
  assert.equal(await verifyPassword('correct horse 1', { password_hash: a.hash, password_salt: a.salt, password_iterations: 1000 }), true);
  assert.equal(await verifyPassword('wrong', { password_hash: a.hash, password_salt: a.salt, password_iterations: 1000 }), false);
});
test('verifyPassword returns false on malformed records', async () => {
  assert.equal(await verifyPassword('x', { password_hash: '!!', password_salt: '??', password_iterations: 1000 }), false);
  assert.equal(await verifyPassword('x', { password_hash: null, password_salt: null, password_iterations: null }), false);
  assert.equal(await verifyPassword('x', undefined), false);
});
test('sixDigitCode is 6 digits', () => { for (let i = 0; i < 200; i++) assert.match(sixDigitCode(), /^\d{6}$/); });
test('recoveryCode format', () => assert.match(recoveryCode(), /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/));
test('sha256Hex known vector', async () => assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'));
test('timingSafeEqual', () => {
  assert.equal(timingSafeEqual('a', 'a'), true);
  assert.equal(timingSafeEqual('a', 'ab'), false);
  assert.equal(timingSafeEqual('abc', 'abd'), false);
});
test('randomToken is base64url without padding, correct length, unique', () => {
  const t = randomToken();
  assert.match(t, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(t, randomToken());
  assert.match(randomToken(16), /^[A-Za-z0-9_-]{22}$/);
});
test('iterationsFrom', () => {
  assert.equal(iterationsFrom({ PBKDF2_ITERATIONS: '5000' }), 5000);
  assert.equal(iterationsFrom({}), DEFAULT_PBKDF2_ITERATIONS);
  assert.equal(iterationsFrom({ PBKDF2_ITERATIONS: 'abc' }), DEFAULT_PBKDF2_ITERATIONS);
});
