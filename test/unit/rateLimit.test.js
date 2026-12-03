import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { hit, loginLocked } from '../../functions/lib/rateLimit.js';

async function fail(db, username, ip, at = new Date().toISOString(), event = 'LOGIN_FAIL') {
  await db.prepare('INSERT INTO auth_events (username_tried, ip, event, created_at) VALUES (?,?,?,?)').bind(username, ip, event, at).run();
}

test('lockout per username+ip at 5 failures; other ip unaffected', async () => {
  const db = createTestDb();
  for (let i = 0; i < 4; i++) await fail(db, 'owner', '1.1.1.1');
  assert.equal(await loginLocked(db, 'owner', '1.1.1.1'), false);
  await fail(db, 'owner', '1.1.1.1');
  assert.equal(await loginLocked(db, 'owner', '1.1.1.1'), true);
  assert.equal(await loginLocked(db, 'owner', '2.2.2.2'), false);
  assert.equal(await loginLocked(db, 'other', '1.1.1.1'), false);
});
test('old failures and other events do not count', async () => {
  const db = createTestDb();
  const old = new Date(Date.now() - 16 * 60000).toISOString();
  for (let i = 0; i < 5; i++) await fail(db, 'owner', '1.1.1.1', old);
  for (let i = 0; i < 5; i++) await fail(db, 'owner', '1.1.1.1', undefined, 'LOGIN_OK');
  assert.equal(await loginLocked(db, 'owner', '1.1.1.1'), false);
});
test('wrong 2FA codes count; LOCKED and 2FA_SEND_FAIL do not', async () => {
  const db = createTestDb();
  for (let i = 0; i < 3; i++) await fail(db, 'owner', '1.1.1.1');
  for (let i = 0; i < 5; i++) await fail(db, 'owner', '1.1.1.1', undefined, 'LOCKED');
  for (let i = 0; i < 5; i++) await fail(db, 'owner', '1.1.1.1', undefined, '2FA_SEND_FAIL');
  await fail(db, 'owner', '1.1.1.1', undefined, '2FA_FAIL');
  assert.equal(await loginLocked(db, 'owner', '1.1.1.1'), false);
  await fail(db, 'owner', '1.1.1.1', undefined, '2FA_FAIL');
  assert.equal(await loginLocked(db, 'owner', '1.1.1.1'), true);
  assert.equal(await loginLocked(db, 'owner', '2.2.2.2'), false);
});
test('ip lockout at 30 failures across usernames', async () => {
  const db = createTestDb();
  for (let i = 0; i < 29; i++) await fail(db, `user${i}`, '9.9.9.9');
  assert.equal(await loginLocked(db, 'fresh', '9.9.9.9'), false);
  await fail(db, 'user29', '9.9.9.9');
  assert.equal(await loginLocked(db, 'fresh', '9.9.9.9'), true);
  assert.equal(await loginLocked(db, 'fresh', '8.8.8.8'), false);
});
test('hit() allows up to limit within a window', async () => {
  const db = createTestDb();
  const r = [];
  for (let i = 0; i < 3; i++) r.push(await hit(db, 'b1', 3600, 2));
  assert.deepEqual(r.map((x) => x.allowed), [true, true, false]);
  assert.deepEqual(r.map((x) => x.count), [1, 2, 3]);
  assert.equal((await hit(db, 'b2', 3600, 2)).allowed, true);
});
test('hit() is a single statement', async () => {
  const { db, counter } = countStatements(createTestDb());
  assert.deepEqual(await hit(db, 'b3', 60, 5), { allowed: true, count: 1 });
  assert.equal(counter.n, 1);
  assert.deepEqual(await hit(db, 'b3', 60, 1), { allowed: false, count: 2 });
  assert.equal(counter.n, 2);
});
