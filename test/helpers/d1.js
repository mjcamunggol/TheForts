import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../db/migrations/', import.meta.url));

const plain = (row) => (row ? { ...row } : null);

class Stmt {
  constructor(sqlite, sql, values = []) {
    this.sqlite = sqlite;
    this.sql = sql;
    this.values = values;
  }

  bind(...values) {
    return new Stmt(this.sqlite, this.sql, values);
  }

  _run() {
    const r = this.sqlite.prepare(this.sql).run(...this.values);
    return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }

  _all() {
    const rows = this.sqlite.prepare(this.sql).all(...this.values).map(plain);
    return { results: rows, meta: { changes: 0 } };
  }

  async first(column) {
    const row = plain(this.sqlite.prepare(this.sql).get(...this.values));
    if (!row) return null;
    return column === undefined ? row : row[column];
  }

  async all() {
    return this._all();
  }

  async run() {
    return this._run();
  }
}

export function createTestDb({ migrations = true, upTo = null } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');

  const db = {
    prepare: (sql) => new Stmt(sqlite, sql),
    async exec(sql) {
      sqlite.exec(sql);
    },
    async batch(stmts) {
      sqlite.exec('BEGIN');
      try {
        const out = stmts.map((s) => (/^\s*(select|with|pragma)\b/i.test(s.sql) ? s._all() : s._run()));
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };

  if (migrations && existsSync(MIGRATIONS_DIR)) {
    const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql') && (!upTo || f <= upTo)).sort();
    for (const f of files) sqlite.exec(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'));
  }
  return db;
}
