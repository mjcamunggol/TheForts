import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  newGatepassCode, normalizeGatepassCode, gatepassHash, encryptGatepass, decryptGatepass,
} from '../../functions/lib/gatepass.js';

const keyOf = (n) => btoa(String.fromCharCode(...new Uint8Array(n).fill(7)));
const env = { GATEPASS_KEY: keyOf(32) };

test('newGatepassCode format and uniqueness', () => {
  const re = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/;
  const set = new Set();
  for (let i = 0; i < 200; i++) { const c = newGatepassCode(); assert.match(c, re); set.add(c); }
  assert.equal(set.size, 200);
});

test('normalizeGatepassCode', () => {
  assert.equal(normalizeGatepassCode('k7qm 3xrp 9dta'), 'K7QM-3XRP-9DTA');
  assert.equal(normalizeGatepassCode('OIL0-0000-0000'), '0110-0000-0000');
  assert.equal(normalizeGatepassCode('K7QM-3XRP-9DT'), null);
  assert.equal(normalizeGatepassCode('K7QM-3XRP-9DTAA'), null);
  assert.equal(normalizeGatepassCode('UUUU-0000-0000'), null);
  assert.equal(normalizeGatepassCode(null), null);
});

test('gatepassHash is sha256 hex', async () => {
  assert.match(await gatepassHash('K7QM-3XRP-9DTA'), /^[0-9a-f]{64}$/);
});

test('encrypt/decrypt round trip, random IV', async () => {
  const c = 'K7QM-3XRP-9DTA';
  const a = await encryptGatepass(env, c);
  const b = await encryptGatepass(env, c);
  assert.notEqual(a, b);
  assert.equal(await decryptGatepass(env, a), c);
});

test('decrypt under another key rejects', async () => {
  const enc = await encryptGatepass(env, 'K7QM-3XRP-9DTA');
  const other = { GATEPASS_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(9))) };
  await assert.rejects(decryptGatepass(other, enc));
});

test('missing or short key throws CONFIG', async () => {
  for (const e of [{}, { GATEPASS_KEY: keyOf(16) }, { GATEPASS_KEY: '!!notb64' }]) {
    await assert.rejects(encryptGatepass(e, 'K7QM-3XRP-9DTA'), (err) => err.status === 503 && err.code === 'CONFIG');
    await assert.rejects(decryptGatepass(e, 'AAAA'), (err) => err.code === 'CONFIG');
  }
});
