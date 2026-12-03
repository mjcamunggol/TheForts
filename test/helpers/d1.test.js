import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from './d1.js';

test('batch is atomic: a failing statement rolls back earlier ones', async () => {
  const db = createTestDb({ migrations: false });
  await db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT UNIQUE)');
  await assert.rejects(db.batch([
    db.prepare('INSERT INTO t (v) VALUES (?)').bind('a'),
    db.prepare('INSERT INTO t (v) VALUES (?)').bind('a'),
  ]));
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM t').first('n'), 0);
});

test('run() reports changes and last_row_id; all() returns results', async () => {
  const db = createTestDb({ migrations: false });
  await db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)');
  const r = await db.prepare('INSERT INTO t (v) VALUES (?)').bind('x').run();
  assert.equal(r.meta.changes, 1);
  assert.equal(r.meta.last_row_id, 1);
  const { results } = await db.prepare('SELECT v FROM t').all();
  assert.deepEqual(results, [{ v: 'x' }]);
  assert.equal(await db.prepare('SELECT v FROM t WHERE id = ?').bind(99).first(), null);
});
