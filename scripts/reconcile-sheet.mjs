// Plan 7a: compare the last import plan (migration-out/plan.json, written by import-sheet.mjs) with what D1 holds.
// Read-only: runs three SELECTs through wrangler and writes migration-out/reconcile.md. Exits 1 when they differ.
// Usage: node scripts/reconcile-sheet.mjs --db <name> [--plan migration-out/plan.json] [--seed N] [wrangler flags: --env preview --remote | --local ...]
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { reconcile, D1_QUERIES } from './lib/sheetReconcile.mjs';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const WRANGLER = join(REPO, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

export function parseArgs(argv) {
  const out = { db: null, plan: join(REPO, 'migration-out', 'plan.json'), seed: Date.now(), wrangler: [] };
  const value = (i, name) => {
    if (!argv[i] || argv[i].startsWith('--')) throw new Error(`${name} needs a value`);
    return argv[i];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--db') out.db = value(++i, a);
    else if (a === '--plan') out.plan = resolve(value(++i, a));
    else if (a === '--seed') {
      out.seed = Number(argv[++i]);
      if (!Number.isInteger(out.seed)) throw new Error('--seed needs a whole number');
    } else out.wrangler.push(a);
  }
  if (!out.db) throw new Error('Usage: node scripts/reconcile-sheet.mjs --db <name> [--plan <plan.json>] [--seed N] [--env preview --remote | --local]');
  return out;
}

// Node runs wrangler's own script directly: no shell, so the SQL needs no quoting.
function query(db, flags, sql) {
  const stdout = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', db, ...flags, '--json', '--command', sql], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(stdout)[0].results;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const { generatedAt, plan } = JSON.parse(readFileSync(args.plan, 'utf8'));
  const d1 = Object.fromEntries(Object.entries(D1_QUERIES).map(([k, sql]) => [k, query(args.db, args.wrangler, sql)]));
  const { ok, report } = reconcile(plan, d1, { seed: args.seed });
  const outPath = join(dirname(args.plan), 'reconcile.md');
  writeFileSync(outPath, `${report}\nPlan generated ${generatedAt}.\n`);
  console.log(`${ok ? 'MATCHES' : 'DIFFERENCES FOUND'}: wrote ${outPath}`);
  if (!ok) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) { console.error(e.message); process.exit(1); }
}
