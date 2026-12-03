import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from '../helpers/d1.js';
import { logStmt } from '../../functions/lib/activity.js';

test('logStmt writes an append-only row with actor label', async () => {
  const db = createTestDb();
  await db.prepare("INSERT INTO users (id, username, display_name, role_id, password_hash, password_salt, password_iterations, created_at, updated_at) VALUES (1,'owner','Owner',1,'x','y',1,'t','t')").run();
  await logStmt(db, { entityType: 'user', entityId: 7, action: 'USER_CREATED', actor: { id: 1, username: 'owner' }, details: { username: 'clerk1' } }).run();
  const row = await db.prepare('SELECT actor_label, details_json FROM activity_log').first();
  assert.equal(row.actor_label, 'owner');
  assert.deepEqual(JSON.parse(row.details_json), { username: 'clerk1' });
});
test('logStmt defaults to system actor, null ids, and works in a batch', async () => {
  const db = createTestDb();
  await db.batch([logStmt(db, { entityType: 'booking', entityId: 'ABC', action: 'X', ip: '1.2.3.4' })]);
  const row = await db.prepare('SELECT * FROM activity_log').first();
  assert.equal(row.actor_label, 'system');
  assert.equal(row.actor_user_id, null);
  assert.equal(row.booking_id, null);
  assert.equal(row.ip, '1.2.3.4');
  assert.equal(row.details_json, '{}');
  assert.ok(row.created_at);
});
