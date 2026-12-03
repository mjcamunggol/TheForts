import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildResetSql } from '../../scripts/reset-admin-password.mjs';
import { buildAdminSql } from '../../scripts/create-admin.mjs';
import { createTestDb } from '../helpers/d1.js';
import { seedUser, sessionFor } from '../helpers/api.js';
import { sha256Hex, verifyPassword, normalizeRecoveryCode } from '../../functions/lib/crypto.js';

const OLD_PW = 'old-admin-pass-1';
const NEW_PW = 'brand-new-pass-2';
const FUTURE = '2999-01-01T00:00:00.000Z';

// An Admin with 10 bootstrap codes (one used), 2 live sessions and 3 live challenges, plus a
// second user with a session and a challenge that the reset must not touch.
async function setup() {
  const db = createTestDb();
  const boot = await buildAdminSql({ username: 'owner', displayName: 'Owner', email: null, password: OLD_PW, iterations: 1000 });
  await db.exec(boot.sql);
  await db.exec("UPDATE users SET must_change_password = 1 WHERE username = 'owner'");
  const ownerId = await db.prepare("SELECT id FROM users WHERE username = 'owner'").first('id');
  await db.prepare('UPDATE recovery_codes SET used_at = ? WHERE code_hash = ?').bind(FUTURE, await sha256Hex(boot.recoveryCodes[0])).run();
  const otherId = await seedUser(db, { username: 'clerk1', password: 'clerk-password-1', roleName: 'Front Desk' });
  for (const uid of [ownerId, ownerId, otherId]) await sessionFor(db, uid);
  let n = 0;
  for (const uid of [ownerId, ownerId, ownerId, otherId]) {
    await db.prepare('INSERT INTO auth_challenges (user_id, token_hash, code_hash, expires_at, attempts) VALUES (?,?,?,?,0)')
      .bind(uid, `t${n++}`, 'c', FUTURE).run();
  }
  return { db, ownerId, otherId, boot };
}

const one = (db, sql, ...a) => db.prepare(sql).bind(...a).first('n');

test('reset SQL sets the password, revokes sessions, consumes challenges and logs, for that user only', async () => {
  const { db, ownerId, otherId, boot } = await setup();
  const { sql, recoveryCodes } = await buildResetSql({ username: ' Owner ', password: NEW_PW, iterations: 1000 });
  assert.deepEqual(recoveryCodes, []);
  assert.equal(sql.includes(NEW_PW), false);
  await db.exec(sql);

  const rec = await db.prepare('SELECT password_hash, password_salt, password_iterations, must_change_password FROM users WHERE id = ?').bind(ownerId).first();
  assert.equal(await verifyPassword(NEW_PW, rec), true);
  assert.equal(await verifyPassword(OLD_PW, rec), false);
  assert.equal(rec.must_change_password, 0);
  assert.equal(await one(db, 'SELECT COUNT(*) n FROM sessions WHERE user_id = ? AND revoked_at IS NULL', ownerId), 0);
  assert.equal(await one(db, 'SELECT COUNT(*) n FROM auth_challenges WHERE user_id = ? AND consumed_at IS NULL', ownerId), 0);
  // the other user is untouched
  assert.equal(await one(db, 'SELECT COUNT(*) n FROM sessions WHERE user_id = ? AND revoked_at IS NULL', otherId), 1);
  assert.equal(await one(db, 'SELECT COUNT(*) n FROM auth_challenges WHERE user_id = ? AND consumed_at IS NULL', otherId), 1);
  // recovery codes kept without the flag
  assert.equal(await one(db, 'SELECT COUNT(*) n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL', ownerId), 9);
  assert.ok(await db.prepare('SELECT id FROM recovery_codes WHERE code_hash = ?').bind(await sha256Hex(boot.recoveryCodes[1])).first());

  const log = await db.prepare("SELECT entity_type, entity_id, actor_user_id, actor_label, details_json FROM activity_log WHERE action = 'ADMIN_PASSWORD_RESET_BREAKGLASS'").all();
  assert.equal(log.results.length, 1);
  const row = log.results[0];
  assert.deepEqual({ ...row, details_json: JSON.parse(row.details_json) }, {
    entity_type: 'user', entity_id: String(ownerId), actor_user_id: null, actor_label: 'system',
    details_json: { username: 'owner', sessionsRevoked: true, challengesConsumed: true, recoveryCodesReplaced: false },
  });
});

test('--new-recovery-codes replaces the unused codes with 10 working new ones', async () => {
  const { db, ownerId, otherId, boot } = await setup();
  await db.prepare('INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)').bind(otherId, 'other-code').run();
  const { sql, recoveryCodes } = await buildResetSql({ username: 'owner', password: NEW_PW, iterations: 1000, newRecoveryCodes: true });
  assert.equal(recoveryCodes.length, 10);
  for (const c of recoveryCodes) assert.equal(sql.includes(c), false);
  await db.exec(sql);

  // old unused codes are gone; the used one stays as history; the other user's code stays
  for (const c of boot.recoveryCodes.slice(1)) {
    assert.equal(await db.prepare('SELECT id FROM recovery_codes WHERE code_hash = ?').bind(await sha256Hex(c)).first(), null);
  }
  assert.equal(await one(db, 'SELECT COUNT(*) n FROM recovery_codes WHERE user_id = ? AND used_at IS NOT NULL', ownerId), 1);
  assert.equal(await one(db, 'SELECT COUNT(*) n FROM recovery_codes WHERE user_id = ?', otherId), 1);
  for (const c of recoveryCodes) {
    const hash = await sha256Hex(normalizeRecoveryCode(c.toLowerCase()));
    assert.ok(await db.prepare('SELECT id FROM recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL').bind(ownerId, hash).first());
  }
  assert.equal(await one(db, 'SELECT COUNT(*) n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL', ownerId), 10);
  const details = JSON.parse(await db.prepare("SELECT details_json n FROM activity_log WHERE action = 'ADMIN_PASSWORD_RESET_BREAKGLASS'").first('n'));
  assert.equal(details.recoveryCodesReplaced, true);
});

test('an unknown username changes nothing', async () => {
  const { db } = await setup();
  const snapshot = async () => JSON.stringify(await Promise.all(
    ['users', 'sessions', 'auth_challenges', 'recovery_codes', 'activity_log'].map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY 1`).all())
  ));
  const before = await snapshot();
  const { sql } = await buildResetSql({ username: 'nobody', password: NEW_PW, iterations: 1000, newRecoveryCodes: true });
  await db.exec(sql);
  assert.equal(await snapshot(), before);
});

test('validates username, password rules and iteration count', async () => {
  await assert.rejects(buildResetSql({ username: 'a b', password: NEW_PW }));
  await assert.rejects(buildResetSql({ username: 'owner', password: 'short' }));
  await assert.rejects(buildResetSql({ username: 'owner', password: 'owner-owner-owner' }));
  for (const iterations of [15000.5, 100001, 0, -1]) {
    await assert.rejects(buildResetSql({ username: 'owner', password: NEW_PW, iterations }), /iteration/i);
  }
});
