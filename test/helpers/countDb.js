// Wraps a test D1 (createTestDb) and counts executed statements the way the 10-query budget is
// counted: each prepare().run()/first()/all() is 1, and each statement inside db.batch() is 1.
export function countStatements(db) {
  const counter = { n: 0, sql: [] };
  const wrap = (stmt) => ({
    inner: stmt,
    bind: (...values) => wrap(stmt.bind(...values)),
    first: (...a) => { counter.n++; counter.sql.push(stmt.sql); return stmt.first(...a); },
    all: () => { counter.n++; counter.sql.push(stmt.sql); return stmt.all(); },
    run: () => { counter.n++; counter.sql.push(stmt.sql); return stmt.run(); },
  });
  const counted = {
    prepare: (sql) => wrap(db.prepare(sql)),
    exec: (sql) => db.exec(sql),
    batch: (stmts) => {
      counter.n += stmts.length;
      for (const s of stmts) counter.sql.push(s.inner.sql);
      return db.batch(stmts.map((s) => s.inner));
    },
  };
  return { db: counted, counter };
}
