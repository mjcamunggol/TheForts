import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAdminSql } from '../../scripts/create-admin.mjs';
import { createTestDb } from '../helpers/d1.js';
import { sha256Hex, verifyPassword, normalizeRecoveryCode } from '../../functions/lib/crypto.js';
import { assertSafeInput, iterationsFromEnv, writeNewSecretFile } from '../../scripts/lib/cli.mjs';
import { mkdtempSync, readFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Runs a SQL file one statement at a time, carrying on after a failing statement
// (the worst case for how `wrangler d1 execute --file` might apply it).
async function applyStatementByStatement(db, sql) {
  const errors = [];
  for (const stmt of sql.split(/;\r?\n/).map((x) => x.trim()).filter(Boolean)) {
    try { await db.exec(stmt + ';'); } catch (e) { errors.push(e.message); }
  }
  return errors;
}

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
    assert.match(c, /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
    // exact normalization used by functions/api/auth/recovery-code.js, on a sloppily typed code
    const hash = await sha256Hex(normalizeRecoveryCode(` ${c.toLowerCase().replace(/-/g, ' ')} `));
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

test('rejects a non-integer or out-of-range iteration count', async () => {
  for (const iterations of [15000.5, 100001, 0, -1]) {
    await assert.rejects(buildAdminSql({ ...opts, iterations }), /iteration/i, String(iterations));
  }
});

test('iterationsFromEnv: default when unset, the value when valid, error when invalid', () => {
  assert.equal(iterationsFromEnv({}), 10000);
  assert.equal(iterationsFromEnv({ PBKDF2_ITERATIONS: '' }), 10000);
  assert.equal(iterationsFromEnv({ PBKDF2_ITERATIONS: '50000' }), 50000);
  for (const bad of ['15000.5', '100001', '-1', 'abc']) assert.throws(() => iterationsFromEnv({ PBKDF2_ITERATIONS: bad }), /iteration/i);
});

test('re-applying the file (or a second run for the same username) never adds codes to the existing Admin', async () => {
  const db = createTestDb();
  const first = await buildAdminSql(opts);
  assert.deepEqual(await applyStatementByStatement(db, first.sql), []);
  // same file again, statement by statement, continuing after the user INSERT fails
  // (the user INSERT fails on username; the 10 code INSERTs fail on code_hash)
  const errors = await applyStatementByStatement(db, first.sql);
  assert.equal(errors.length, 11);
  assert.match(errors[0], /UNIQUE.*users\.username/);
  for (const e of errors.slice(1)) assert.match(e, /UNIQUE.*recovery_codes\.code_hash/);
  // a file from a second run for the same username
  const second = await buildAdminSql(opts);
  assert.equal((await applyStatementByStatement(db, second.sql)).length, 1);
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM users').first('n'), 1);
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM recovery_codes').first('n'), 10);
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM activity_log WHERE action = 'ADMIN_BOOTSTRAPPED'").first('n'), 1);
  // and the codes that work are the first run's
  const h = await sha256Hex(first.recoveryCodes[0]);
  assert.ok(await db.prepare('SELECT id FROM recovery_codes WHERE code_hash = ?').bind(h).first());
});

test('assertSafeInput: refuses a non-TTY stdin unless --stdin is passed', () => {
  assert.doesNotThrow(() => assertSafeInput({ isTTY: true, argv: [] }));
  assert.doesNotThrow(() => assertSafeInput({ isTTY: false, argv: ['--stdin'] }));
  assert.throws(() => assertSafeInput({ isTTY: false, argv: [] }), /PowerShell.*--stdin/s);
});

test('writeNewSecretFile creates the file once and refuses to overwrite it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'forts-cli-'));
  try {
    const f = join(dir, 'admin-bootstrap.sql');
    writeNewSecretFile(f, 'one');
    assert.equal(readFileSync(f, 'utf8'), 'one');
    if (process.platform !== 'win32') assert.equal(statSync(f).mode & 0o777, 0o600);
    assert.throws(() => writeNewSecretFile(f, 'two'), /already exists/);
    assert.equal(readFileSync(f, 'utf8'), 'one');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
