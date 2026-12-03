// Break-glass Admin password reset (controller Ruling 14). For when the owner cannot log in, e.g.
// someone holding the password keeps 3 login challenges alive so every new login gets 429.
// Writes reset-admin.sql (gitignored, hashes only) that, for ONE username:
//   - sets a new password (must_change_password = 0),
//   - revokes all of that user's sessions,
//   - consumes all of that user's unconsumed 2FA challenges,
//   - logs ADMIN_PASSWORD_RESET_BREAKGLASS (actor 'system'),
//   - with --new-recovery-codes: deletes the user's unused recovery codes and adds 10 new ones.
// Run from PowerShell/Windows Terminal: node scripts/reset-admin-password.mjs [--new-recovery-codes]
// (pass --stdin to pipe the answers in instead of typing them).
import { pathToFileURL } from 'node:url';
import { hashPassword, recoveryCode, sha256Hex, checkIterations, DEFAULT_PBKDF2_ITERATIONS } from '../functions/lib/crypto.js';
import { normalizeUsername, checkPasswordRules } from '../functions/lib/users.js';
import { assertSafeInput, iterationsFromEnv, openPrompter, q, refuseIfExists, writeNewSecretFile } from './lib/cli.mjs';

export const OUT_FILE = 'reset-admin.sql';

export async function buildResetSql({ username, password, iterations = DEFAULT_PBKDF2_ITERATIONS, newRecoveryCodes = false }) {
  checkIterations(iterations);
  const uname = normalizeUsername(username);
  checkPasswordRules(password, uname);
  const h = await hashPassword(password, iterations);
  const at = new Date().toISOString();
  const codes = newRecoveryCodes ? Array.from({ length: 10 }, () => recoveryCode()) : [];
  const hashes = await Promise.all(codes.map((c) => sha256Hex(c)));

  // Every statement after the UPDATE finds the user by username AND the hash generated in THIS
  // run, so it acts only if the UPDATE applied (unknown username -> the whole file is a no-op).
  const fromThisUser = `FROM users WHERE username = ${q(uname)} AND password_hash = ${q(h.hash)}`;
  const thisUser = `SELECT id ${fromThisUser}`;
  const details = { username: uname, sessionsRevoked: true, challengesConsumed: true, recoveryCodesReplaced: newRecoveryCodes };
  const lines = [
    `UPDATE users SET password_hash = ${q(h.hash)}, password_salt = ${q(h.salt)}, password_iterations = ${h.iterations}, must_change_password = 0, updated_at = ${q(at)}
WHERE username = ${q(uname)};`,
    `UPDATE sessions SET revoked_at = ${q(at)} WHERE revoked_at IS NULL AND user_id IN (${thisUser});`,
    `UPDATE auth_challenges SET consumed_at = ${q(at)} WHERE consumed_at IS NULL AND user_id IN (${thisUser});`,
  ];
  if (newRecoveryCodes) {
    lines.push(`DELETE FROM recovery_codes WHERE used_at IS NULL AND user_id IN (${thisUser});`);
    for (const x of hashes) lines.push(`INSERT INTO recovery_codes (user_id, code_hash) SELECT id, ${q(x)} ${fromThisUser};`);
  }
  lines.push(
    `INSERT INTO activity_log (entity_type, entity_id, action, actor_user_id, actor_label, details_json, created_at)
SELECT 'user', CAST(id AS TEXT), 'ADMIN_PASSWORD_RESET_BREAKGLASS', NULL, 'system', ${q(JSON.stringify(details))}, ${q(at)} ${fromThisUser};`
  );
  return { sql: lines.join('\n') + '\n', recoveryCodes: codes };
}

async function main() {
  const argv = process.argv.slice(2);
  assertSafeInput({ isTTY: !!process.stdin.isTTY, argv });
  const newRecoveryCodes = argv.includes('--new-recovery-codes');
  const iterations = iterationsFromEnv();
  refuseIfExists(OUT_FILE);
  const { ask, close } = openPrompter();
  try {
    const username = await ask('Username of the account to reset: ');
    const password = await ask('New password: ', { secret: true });
    const repeat = await ask('Repeat new password: ', { secret: true });
    if (password !== repeat) throw new Error('Passwords do not match');
    const { sql, recoveryCodes } = await buildResetSql({ username, password, iterations, newRecoveryCodes });
    writeNewSecretFile(OUT_FILE, sql);
    console.log(`\nWrote ${OUT_FILE} (contains hashes only).`);
    if (recoveryCodes.length) {
      console.log('\nNEW recovery codes (shown ONCE; the old unused ones stop working). Store these offline:');
      for (const c of recoveryCodes) console.log('  ' + c);
    }
    console.log(`\nNext: npx wrangler d1 execute theforts-db --local --file=${OUT_FILE}   (use --remote for the live database)`);
    console.log("Check it applied: the activity log gets an 'ADMIN_PASSWORD_RESET_BREAKGLASS' row (none if the username does not exist).");
    console.log(`Delete ${OUT_FILE} after applying it.`);
  } finally {
    close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
}
