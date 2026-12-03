import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAdminSql } from '../../scripts/create-admin.mjs';
import { createTestDb } from '../helpers/d1.js';
import { sha256Hex, verifyPassword } from '../../functions/lib/crypto.js';

const opts = { username: ' Owner ', displayName: "O'Brien", email: 'o@x.co', password: 'a-strong-pass-1', iterations: 1000 };

test('generated SQL creates a working Admin with 10 single-use recovery codes', async () => {
  const db = createTestDb();
  const { sql, recoveryCodes } = await buildAdminSql(opts);
  await db.exec(sql);
  assert.equal(recoveryCodes.length, 10);
  assert.equal(new Set(recoveryCodes).size, 10);
  const u = await db.prepare('SELECT username, display_name, email FROM users').first();
  assert.deepEqual({ ...u }, { username: 'owner', display_name: "O'Brien", email: 'o@x.co' });
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM recovery_codes WHERE used_at IS NULL').first('n'), 10);
  const role = await db.prepare('SELECT r.name, r.is_system FROM users u JOIN roles r ON r.id = u.role_id').first();
  assert.deepEqual({ ...role }, { name: 'Admin', is_system: 1 });
  const log = await db.prepare("SELECT entity_type, action FROM activity_log WHERE action = 'ADMIN_BOOTSTRAPPED'").first();
  assert.ok(log);
});

test('password verifies and plaintext secrets never appear in the SQL', async () => {
  const db = createTestDb();
  const { sql, recoveryCodes } = await buildAdminSql(opts);
  await db.exec(sql);
  const rec = await db.prepare('SELECT password_hash, password_salt, password_iterations FROM users').first();
  assert.equal(await verifyPassword(opts.password, rec), true);
  assert.equal(sql.includes(opts.password), false);
  for (const c of recoveryCodes) assert.equal(sql.includes(c), false);
});

test('bootstrap recovery codes match the hash the recovery-code endpoint compares', async () => {
  const db = createTestDb();
  const { sql, recoveryCodes } = await buildAdminSql(opts);
  await db.exec(sql);
  for (const c of recoveryCodes) {
    assert.match(c, /^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    // exact normalization used by functions/api/auth/recovery-code.js
    const hash = await sha256Hex(` ${c.toLowerCase()} `.trim().toUpperCase());
    const row = await db.prepare('SELECT id FROM recovery_codes WHERE code_hash = ? AND used_at IS NULL').bind(hash).first();
    assert.ok(row, `code ${c.slice(0, 2)}.. not found`);
  }
});

test('rejects weak password and bad username', async () => {
  await assert.rejects(buildAdminSql({ ...opts, password: 'short' }));
  await assert.rejects(buildAdminSql({ ...opts, username: 'a b' }));
  await assert.rejects(buildAdminSql({ ...opts, password: 'owner-owner-owner' }));
});

test('quotes in values are escaped', async () => {
  const db = createTestDb();
  const { sql } = await buildAdminSql({ ...opts, displayName: "x'); DROP TABLE users;--" });
  await db.exec(sql);
  const u = await db.prepare('SELECT display_name FROM users').first();
  assert.equal(u.display_name, "x'); DROP TABLE users;--");
});

test('mutable output suppresses writes only while muted (password echo off)', async () => {
  const { createMutableOutput } = await import('../../scripts/create-admin.mjs');
  const seen = [];
  const out = createMutableOutput({ write: (c) => seen.push(String(c)), isTTY: true });
  out.write('a');
  out.muted = true;
  out.write('secret');
  out.muted = false;
  out.write('b');
  assert.deepEqual(seen, ['a', 'b']);
  assert.equal(out.isTTY, true);
});
