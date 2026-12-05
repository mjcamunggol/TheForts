// Every package row (active and retired) from the committed migrations, via an in-memory SQLite. No D1 access.
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const MIGRATIONS = fileURLToPath(new URL('../../db/migrations/', import.meta.url));

export function loadPackages() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(join(MIGRATIONS, f), 'utf8'));
  const rows = db.prepare('SELECT * FROM packages').all().map((r) => ({ ...r }));
  db.close();
  return rows;
}
