// Plan 7a: turn CSV exports of the v1 Bookings Sheet into migration-out/import.sql + plan-report.md.
// Writes local files only; applying the SQL to D1 is a separate, owner-approved step (docs/superpowers/plans/plan-7-rehearsal.md).
// Usage: node scripts/import-sheet.mjs <tab.csv>... [--out <dir>]   (list archive tabs first, the main tab last)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSheetRecords } from './lib/sheetParse.mjs';
import { planImport } from './lib/sheetImport.mjs';
import { buildImportSql, buildPlanReport } from './lib/sheetSql.mjs';
import { loadPackages } from './lib/localCatalog.mjs';

const REPO = fileURLToPath(new URL('..', import.meta.url));

export function parseArgs(argv) {
  const files = [];
  let out = join(REPO, 'migration-out');
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') {
      if (!argv[i + 1]) throw new Error('--out needs a directory');
      out = resolve(argv[++i]);
    } else files.push(argv[i]);
  }
  if (!files.length) throw new Error('Usage: node scripts/import-sheet.mjs <tab.csv>... [--out <dir>]');
  return { files, out };
}

function main() {
  const { files, out } = parseArgs(process.argv.slice(2));
  const records = [];
  for (const f of files) {
    const { records: r, warnings } = readSheetRecords(readFileSync(f, 'utf8'), basename(f));
    for (const w of warnings) console.warn(`warning: ${w}`);
    records.push(...r);
  }
  const now = new Date();
  const plan = planImport(records, { packages: loadPackages(), now });
  mkdirSync(out, { recursive: true });
  const sqlPath = join(out, 'import.sql');
  const reportPath = join(out, 'plan-report.md');
  writeFileSync(sqlPath, buildImportSql(plan, { now }));
  writeFileSync(reportPath, buildPlanReport(plan));
  writeFileSync(join(out, 'plan.json'), JSON.stringify({ generatedAt: now.toISOString(), plan }, null, 1)); // read by reconcile-sheet.mjs
  console.log(`${plan.rows.length} bookings, ${plan.unparseable.length} unparseable, ${plan.conflicts.length} blocked slots, ${plan.duplicates.length} duplicates`);
  console.log(`wrote ${sqlPath}\nwrote ${reportPath}\nwrote ${join(out, 'plan.json')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) { console.error(e.message); process.exit(1); }
}
