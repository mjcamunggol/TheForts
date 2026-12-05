import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readSheetRecords } from '../../scripts/lib/sheetParse.mjs';
import { planImport } from '../../scripts/lib/sheetImport.mjs';
import { buildImportSql } from '../../scripts/lib/sheetSql.mjs';
import { reconcile, D1_QUERIES } from '../../scripts/lib/sheetReconcile.mjs';
import { createTestDb } from '../helpers/d1.js';
import { bookingEnv, fixedClock, seedBooking } from '../helpers/booking.js';
import { FIXTURE, NOW, allPackages } from '../helpers/sheet.js';

let restore = () => {};
afterEach(() => restore());

const planOf = async (db, text = FIXTURE) => planImport(readSheetRecords(text, 'sample.csv').records, { packages: await allPackages(db), now: NOW });
async function readD1(db) {
  const out = {};
  for (const [k, sql] of Object.entries(D1_QUERIES)) out[k] = (await db.prepare(sql).all()).results;
  return out;
}
async function imported(text) {
  const db = createTestDb();
  const plan = await planOf(db, text);
  await db.exec(buildImportSql(plan, { now: NOW }));
  return { db, plan };
}

test('clean import reconciles ok', async () => {
  const { db, plan } = await imported();
  const { ok, report } = reconcile(plan, await readD1(db), { sample: 20, seed: 7 });
  assert.equal(ok, true, report);
  assert.match(report, /9 of 9 rows sampled/);
  assert.match(report, /\| CONFIRMED \| 5 \| 5 \|/);
  assert.match(report, /\| TotalRate vs original_price \| 44,298 \| 44,298 \|/);
  assert.match(report, /FORTS-900008.*2026-12-30:PM.*FORTS-900007/); // the plan's own conflicts are carried into the report
});

test('the sample is a seeded shuffle: same seed same rows, capped at the sample size', async () => {
  const { db, plan } = await imported();
  const d1 = await readD1(db);
  const pick = (seed) => reconcile(plan, d1, { sample: 3, seed }).report.match(/Sampled: (.*)/)[1];
  assert.equal(pick(1), pick(1));
  assert.equal(pick(1).split(', ').length, 3);
});

test('a changed final price is reported field by field', async () => {
  const { db, plan } = await imported();
  await db.prepare("UPDATE bookings SET final_price = 1 WHERE reference = 'FORTS-900003'").run();
  const { ok, report } = reconcile(plan, await readD1(db), { sample: 20, seed: 7 });
  assert.equal(ok, false);
  assert.match(report, /\| FORTS-900003 \| final_price \| 15998 \| 1 \|/);
});

test('a missing reference and a v2-owned reference are both reported', async () => {
  restore = fixedClock('2026-12-04T02:00:00.000Z');
  const db = createTestDb();
  const v2 = await seedBooking(db, bookingEnv(db));
  const plan = await planOf(db, FIXTURE.replace('FORTS-900001', v2.reference));
  await db.exec(buildImportSql(plan, { now: NOW }));
  await db.exec(`DELETE FROM activity_log WHERE entity_id = 'FORTS-900004';
    DELETE FROM payments WHERE idempotency_key = 'migrated:FORTS-900004';
    DELETE FROM bookings WHERE reference = 'FORTS-900004';`);
  const { ok, report } = reconcile(plan, await readD1(db), { sample: 20, seed: 7 });
  assert.equal(ok, false);
  assert.match(report, /## Missing from D1[\s\S]*FORTS-900004/);
  assert.match(report, new RegExp(`## References taken by a v2 booking[\\s\\S]*${v2.reference}`));
});

test('a block held by an existing booking is reported', async () => {
  restore = fixedClock('2026-12-04T02:00:00.000Z');
  const db = createTestDb();
  const v2 = await seedBooking(db, bookingEnv(db), { body: { packageId: 'overnight-family', checkInDate: '2026-12-30', nights: 1 } });
  const plan = await planOf(db);
  await db.exec(buildImportSql(plan, { now: NOW }));
  const { report } = reconcile(plan, await readD1(db), { sample: 20, seed: 7 });
  assert.match(report, new RegExp(`## Time slots not held[\\s\\S]*\\| FORTS-900007 \\| 2026-12-30:PM \\| ${v2.reference} \\|`));
});

test('a migrated booking no longer in the export is reported', async () => {
  const { db } = await imported();
  const smaller = await planOf(db, FIXTURE.split('\n').filter((l) => !l.startsWith('FORTS-900006')).join('\n'));
  const { ok, report } = reconcile(smaller, await readD1(db), { sample: 20, seed: 7 });
  assert.equal(ok, false);
  assert.match(report, /## In D1 but not in this export[\s\S]*FORTS-900006/);
});

test('a planned time slot that nobody holds fails the check', async () => {
  const { db, plan } = await imported();
  await db.exec("DELETE FROM booking_slots WHERE slot_date = '2026-12-20'");
  const { ok, report } = reconcile(plan, await readD1(db), { sample: 20, seed: 7 });
  assert.equal(ok, false);
  assert.match(report, /| FORTS-900001 | 2026-12-20:AM | (free) |/);
});

test('reconcile CLI options need a value, and --seed a whole number', async () => {
  const { parseArgs } = await import('../../scripts/reconcile-sheet.mjs');
  const a = parseArgs(['--db', 'theforts-db-preview', '--seed', '42', '--env', 'preview', '--remote']);
  assert.deepEqual([a.db, a.seed, a.wrangler], ['theforts-db-preview', 42, ['--env', 'preview', '--remote']]);
  assert.throws(() => parseArgs(['--db', 'x', '--seed']), /--seed needs a whole number/);
  assert.throws(() => parseArgs(['--db', 'x', '--seed', 'abc']), /--seed needs a whole number/);
  assert.throws(() => parseArgs(['--db', '--env', 'preview']), /--db needs a value/);
  assert.throws(() => parseArgs(['--db', 'x', '--plan']), /--plan needs a value/);
});
