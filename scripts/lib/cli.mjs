// Shared helpers for the local admin scripts (create-admin, reset-admin-password).
import { createInterface } from 'node:readline/promises';
import { existsSync, writeFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { checkIterations, DEFAULT_PBKDF2_ITERATIONS } from '../../functions/lib/crypto.js';

// SQL string literal (or NULL). Values only ever come from the owner typing at the prompt.
export const q = (v) => (v == null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);

// PBKDF2_ITERATIONS from the environment, or the default. A set-but-invalid value is an error
// (rather than a silent fallback) so the owner gets the count they asked for.
export function iterationsFromEnv(env = process.env) {
  const raw = env.PBKDF2_ITERATIONS;
  if (raw === undefined || raw === '') return DEFAULT_PBKDF2_ITERATIONS;
  return checkIterations(Number(raw));
}

// Passwords are only hidden when stdin is a terminal. Under Git Bash/mintty on Windows stdin is
// not a TTY and the terminal would echo the password, so refuse unless --stdin says the input
// is deliberately piped.
export function assertSafeInput({ isTTY, argv }) {
  if (isTTY || argv.includes('--stdin')) return;
  throw new Error(
    'stdin is not a terminal, so the password would be shown as you type it.\n' +
    'Run this from PowerShell or Windows Terminal (not Git Bash/mintty), or pass --stdin when piping input.'
  );
}

// Output wrapper whose writes can be suppressed: readline echoes typed characters to its output
// stream, so muting it while a password is read turns echo off.
export function createMutableOutput(target) {
  const out = new Writable({
    write(chunk, enc, cb) {
      if (!out.muted) target.write(chunk, enc);
      cb();
    },
  });
  out.muted = false;
  for (const k of ['isTTY', 'columns', 'rows']) {
    Object.defineProperty(out, k, { get: () => target[k] });
  }
  return out;
}

// Line prompter over process.stdin. ask(prompt, { secret }) hides input on a TTY.
export function openPrompter() {
  const output = createMutableOutput(process.stdout);
  const rl = createInterface({ input: process.stdin, output, terminal: !!process.stdin.isTTY });
  // Ctrl-C: close (restores the terminal) and exit non-zero.
  rl.on('SIGINT', () => { rl.close(); process.stdout.write('\n'); process.exit(130); });
  // Line iterator (not rl.question) so piped stdin works as well as a terminal.
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (s, { secret = false } = {}) => {
    process.stdout.write(s);
    output.muted = secret && !!process.stdin.isTTY;
    try {
      const { value } = await lines.next();
      return value ?? '';
    } finally {
      if (output.muted) process.stdout.write('\n');
      output.muted = false;
    }
  };
  return { ask, close: () => rl.close() };
}

const existsMessage = (path) => `${path} already exists. Apply or delete it first, then run this script again.`;

// Checked before prompting, so the owner is not asked for a password that cannot be written.
export function refuseIfExists(path) {
  if (existsSync(path)) throw new Error(existsMessage(path));
}

// Creates `path` readable by the owner only; never overwrites an existing file.
// (On Windows, Node can only honour the read-only bit of the mode; the file inherits the folder's ACL.)
export function writeNewSecretFile(path, content) {
  try {
    writeFileSync(path, content, { flag: 'wx', mode: 0o600 });
  } catch (err) {
    if (err?.code === 'EEXIST') {
      throw new Error(existsMessage(path));
    }
    throw err;
  }
}
