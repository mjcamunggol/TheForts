// First-Admin bootstrap. Writes admin-bootstrap.sql (gitignored); never stores the plaintext
// password or recovery codes in it. Run: node scripts/create-admin.mjs
import { createInterface } from 'node:readline/promises';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { hashPassword, recoveryCode, sha256Hex, DEFAULT_PBKDF2_ITERATIONS } from '../functions/lib/crypto.js';
import { normalizeUsername, checkPasswordRules } from '../functions/lib/users.js';

const q = (v) => (v == null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);

export async function buildAdminSql({ username, displayName, email, password, iterations = DEFAULT_PBKDF2_ITERATIONS }) {
  const uname = normalizeUsername(username);
  checkPasswordRules(password, uname);
  const name = String(displayName ?? '').trim();
  if (!name) throw new Error('Display name is required');
  const mail = email ? String(email).trim() : null;
  const h = await hashPassword(password, iterations);
  const at = new Date().toISOString();
  const codes = Array.from({ length: 10 }, () => recoveryCode());
  const hashes = await Promise.all(codes.map((c) => sha256Hex(c))); // as generated: uppercase, with hyphen

  const userId = `(SELECT id FROM users WHERE username = ${q(uname)})`;
  const lines = [
    `INSERT INTO users (username, display_name, email, role_id, password_hash, password_salt, password_iterations, is_active, must_change_password, created_at, updated_at)
VALUES (${q(uname)}, ${q(name)}, ${q(mail)}, (SELECT id FROM roles WHERE name = 'Admin' AND is_system = 1), ${q(h.hash)}, ${q(h.salt)}, ${h.iterations}, 1, 0, ${q(at)}, ${q(at)});`,
    ...hashes.map((x) => `INSERT INTO recovery_codes (user_id, code_hash) VALUES (${userId}, ${q(x)});`),
    `INSERT INTO activity_log (entity_type, entity_id, action, actor_user_id, actor_label, details_json, created_at)
VALUES ('user', CAST(${userId} AS TEXT), 'ADMIN_BOOTSTRAPPED', NULL, 'create-admin script', ${q(JSON.stringify({ username: uname }))}, ${q(at)});`,
  ];
  return { sql: lines.join('\n') + '\n', recoveryCodes: codes };
}

async function main() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  // Note: input is echoed (including the password).
  // Line iterator (not rl.question) so piped stdin works as well as a terminal.
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (s) => {
    process.stdout.write(s);
    const { value } = await lines.next();
    return value ?? '';
  };
  try {
    const username = await ask('Username: ');
    const displayName = await ask('Display name: ');
    const email = await ask('Email (optional): ');
    const password = await ask('Password (echoed): ');
    const repeat = await ask('Repeat password: ');
    if (password !== repeat) throw new Error('Passwords do not match');
    const iterations = Number(process.env.PBKDF2_ITERATIONS) || DEFAULT_PBKDF2_ITERATIONS;
    const { sql, recoveryCodes } = await buildAdminSql({ username, displayName, email, password, iterations });
    writeFileSync('admin-bootstrap.sql', sql);
    console.log('\nWrote admin-bootstrap.sql (contains hashes only).');
    console.log('\nRecovery codes (shown ONCE). Store these offline:');
    for (const c of recoveryCodes) console.log('  ' + c);
    console.log('\nNext: npx wrangler d1 execute theforts-db --local --file=admin-bootstrap.sql   (use --remote later)');
  } finally {
    rl.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
}
