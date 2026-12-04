import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as list } from '../../functions/api/email-outbox.js';
import { createTestDb } from '../helpers/d1.js';
import { call, staffCookie } from '../helpers/api.js';
import { bookingEnv } from '../helpers/booking.js';
import { countStatements } from '../helpers/countDb.js';

const put = (db, key, status, attempts) => db.prepare(
  `INSERT INTO email_outbox (dedupe_key, kind, to_email, status, attempts, last_error, created_at) VALUES (?, 'GUEST_EXPIRED', 'g@example.com', ?, ?, 'SEND_FAILED', '2026-12-04T00:00:00Z')`)
  .bind(key, status, attempts).run();

test('requires settings.manage', async () => {
  const db = createTestDb();
  const res = await call(list, { path: '/api/email-outbox', method: 'GET', env: bookingEnv(db), cookies: await staffCookie(db, ['bookings.view']) });
  assert.equal(res.status, 403);
});

test('lists dead and exhausted rows only', async () => {
  const raw = createTestDb();
  await put(raw, 'dead', 'DEAD', 6);
  await put(raw, 'failed6', 'FAILED', 6);
  await put(raw, 'failed2', 'FAILED', 2);
  await put(raw, 'sent', 'SENT', 1);
  const cookies = await staffCookie(raw, ['settings.manage', 'bookings.view_contact']);
  const { db, counter } = countStatements(raw);
  const res = await call(list, { path: '/api/email-outbox', method: 'GET', env: bookingEnv(db), cookies });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.total, 2);
  assert.equal(body.pageSize, 25);
  assert.deepEqual(body.items.map((i) => i.reference), [null, null]);
  assert.deepEqual(body.items.map((i) => i.attempts).sort(), [6, 6]);
  assert.equal(body.items[0].status, 'DEAD');
  assert.equal(body.items[0].toEmail, 'g@example.com');
  assert.equal(body.items[0].lastError, 'SEND_FAILED');
  assert.ok(counter.n <= 10, `statements: ${counter.n}`);
  const noContact = await staffCookie(raw, ['settings.manage', 'bookings.view'], 'staff2');
  const hidden = await (await call(list, { path: '/api/email-outbox', method: 'GET', env: bookingEnv(raw), cookies: noContact })).json();
  assert.deepEqual(hidden.items.map((i) => i.toEmail), [null, null]);
});
