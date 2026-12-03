// First-Admin bootstrap. Writes admin-bootstrap.sql (gitignored); never stores the plaintext
// password or recovery codes in it. Run from PowerShell/Windows Terminal: node scripts/create-admin.mjs
// (pass --stdin to pipe the answers in instead of typing them).
import { pathToFileURL } from 'node:url';
import { hashPassword, recoveryCode, sha256Hex, checkIterations, DEFAULT_PBKDF2_ITERATIONS } from '../functions/lib/crypto.js';
import { normalizeUsername, checkPasswordRules } from '../functions/lib/users.js';
import { assertSafeInput, iterationsFromEnv, openPrompter, q, refuseIfExists, writeNewSecretFile } from './lib/cli.mjs';

export { createMutableOutput } from './lib/cli.mjs';

export const OUT_FILE = 'admin-bootstrap.sql';

export async function buildAdminSql({ username, displayName, email, password, iterations = DEFAULT_PBKDF2_ITERATIONS }) {
  checkIterations(iterations);
  const uname = normalizeUsername(username);
  checkPasswordRules(password, uname);
  const name = String(displayName ?? '').trim();
  if (!name) throw new Error('Display name is required');
  const mail = email ? String(email).trim() : null;
  const h = await hashPassword(password, iterations);
  const at = new Date().toISOString();
  const codes = Array.from({ length: 10 }, () => recoveryCode());
  const hashes = await Promise.all(codes.map((c) => sha256Hex(c))); // canonical XXXX-XXXX-XXXX-XXXX form

  // Dependent rows select the user by username AND the hash generated in THIS run (unique per run),
  // so if the file is applied again (or a file from another run for the same username), the user
  // INSERT fails and these rows attach to nobody instead of adding codes to an existing Admin.
  // Re-applying the SAME file matches the same user: the code INSERTs then fail on code_hash UNIQUE
  // and the log row is skipped by its NOT EXISTS.
  const thisUser = `FROM users WHERE username = ${q(uname)} AND password_hash = ${q(h.hash)}`;
  const lines = [
    `INSERT INTO users (username, display_name, email, role_id, password_hash, password_salt, password_iterations, is_active, must_change_password, created_at, updated_at)
VALUES (${q(uname)}, ${q(name)}, ${q(mail)}, (SELECT id FROM roles WHERE name = 'Admin' AND is_system = 1), ${q(h.hash)}, ${q(h.salt)}, ${h.iterations}, 1, 0, ${q(at)}, ${q(at)});`,
    ...hashes.map((x) => `INSERT INTO recovery_codes (user_id, code_hash) SELECT id, ${q(x)} ${thisUser};`),
    `INSERT INTO activity_log (entity_type, entity_id, action, actor_user_id, actor_label, details_json, created_at)
SELECT 'user', CAST(id AS TEXT), 'ADMIN_BOOTSTRAPPED', NULL, 'create-admin script', ${q(JSON.stringify({ username: uname }))}, ${q(at)} ${thisUser}
  AND NOT EXISTS (SELECT 1 FROM activity_log WHERE action = 'ADMIN_BOOTSTRAPPED' AND entity_id = CAST(users.id AS TEXT));`,
  ];
  return { sql: lines.join('\n') + '\n', recoveryCodes: codes };
}

async function main() {
  assertSafeInput({ isTTY: !!process.stdin.isTTY, argv: process.argv.slice(2) });
  const iterations = iterationsFromEnv();
  refuseIfExists(OUT_FILE);
  const { ask, close } = openPrompter();
  try {
    const username = await ask('Username: ');
    const displayName = await ask('Display name: ');
    const email = await ask('Email (optional): ');
    const password = await ask('Password: ', { secret: true });
    const repeat = await ask('Repeat password: ', { secret: true });
    if (password !== repeat) throw new Error('Passwords do not match');
    const { sql, recoveryCodes } = await buildAdminSql({ username, displayName, email, password, iterations });
    writeNewSecretFile(OUT_FILE, sql);
    console.log(`\nWrote ${OUT_FILE} (contains hashes only).`);
    console.log('\nRecovery codes (shown ONCE). Store these offline:');
    for (const c of recoveryCodes) console.log('  ' + c);
    console.log(`\nNext: npx wrangler d1 execute theforts-db --local --file=${OUT_FILE}   (use --remote later)`);
    console.log(`Delete ${OUT_FILE} after applying it.`);
  } finally {
    close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
}
