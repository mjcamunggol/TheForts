// Sheet import plan vs what D1 holds (Plan 7a; spec §15 step 3 reconcile report). Pure; the CLI runs the queries.
import { MIGRATED_NOTE_PREFIX } from './sheetSql.mjs';

export const D1_QUERIES = {
  bookings: `SELECT id, reference, status, package_id, check_in_date, check_out_date, nights, guest_name, guest_phone, guest_count,
    original_price, final_price, required_deposit, amount_paid, internal_notes FROM bookings`,
  payments: "SELECT booking_id, idempotency_key, amount FROM payments WHERE idempotency_key LIKE 'migrated:%' AND voided_at IS NULL",
  slots: 'SELECT slot_date, block, booking_id FROM booking_slots',
};

// ImportRow field -> bookings column, for the sampled field-by-field comparison.
const FIELDS = [['status', 'status'], ['packageId', 'package_id'], ['checkInDate', 'check_in_date'], ['checkOutDate', 'check_out_date'],
  ['nights', 'nights'], ['guestName', 'guest_name'], ['guestPhone', 'guest_phone'], ['guestCount', 'guest_count'],
  ['totalRate', 'final_price'], ['deposit', 'required_deposit'], ['amountPaid', 'amount_paid']];

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const peso = (n) => n.toLocaleString('en-US');
const table = (head, rows) => (rows.length
  ? [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n')
  : '_None._');
const sum = (rows, f) => rows.reduce((n, r) => n + (Number(f(r)) || 0), 0);

export function reconcile(plan, d1, { sample = 20, seed = Date.now() } = {}) {
  const isMigrated = (b) => String(b.internal_notes ?? '').startsWith(MIGRATED_NOTE_PREFIX);
  const planRefs = new Set(plan.rows.map((r) => r.reference));
  const migrated = new Map(d1.bookings.filter(isMigrated).map((b) => [b.reference, b]));
  const byId = new Map(d1.bookings.map((b) => [b.id, b]));
  const v2Owned = d1.bookings.filter((b) => !isMigrated(b) && planRefs.has(b.reference)).map((b) => b.reference);
  const missing = plan.rows.filter((r) => !migrated.has(r.reference) && !v2Owned.includes(r.reference)).map((r) => r.reference);
  const extra = [...migrated.keys()].filter((ref) => !planRefs.has(ref));
  const present = plan.rows.filter((r) => migrated.has(r.reference));
  const d1Rows = [...migrated.values()];

  const statuses = [...new Set([...plan.rows.map((r) => r.status), ...d1Rows.map((b) => b.status)])];
  const countRows = statuses.map((s) => [s, plan.rows.filter((r) => r.status === s).length, d1Rows.filter((b) => b.status === s).length]);
  const migratedPayments = d1.payments.filter((p) => byId.has(p.booking_id) && isMigrated(byId.get(p.booking_id)));
  const sums = [
    ['TotalRate vs original_price', sum(plan.rows, (r) => r.totalRate), sum(d1Rows, (b) => b.original_price)],
    ['DownPayment50 vs required_deposit', sum(plan.rows, (r) => r.deposit), sum(d1Rows, (b) => b.required_deposit)],
    ['Migrated payments', sum(plan.rows, (r) => r.amountPaid), sum(migratedPayments, (p) => p.amount)],
  ];

  // Seeded Fisher–Yates over the rows that made it into D1, so a rerun with the same seed checks the same rows.
  const rand = mulberry32(seed);
  const pool = [...present];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const picked = pool.slice(0, sample);
  const diffs = picked.flatMap((r) => {
    const b = migrated.get(r.reference);
    return FIELDS.filter(([f, col]) => String(r[f] ?? '') !== String(b[col] ?? '')).map(([f, col]) => [r.reference, col, r[f], b[col]]);
  });

  const holder = new Map(d1.slots.map((s) => [`${s.slot_date}:${s.block}`, s.booking_id]));
  const slotIssues = present.flatMap((r) => {
    const id = migrated.get(r.reference).id;
    return r.slotKeys.filter((k) => holder.get(k) !== id).map((k) => [r.reference, k, holder.has(k) ? byId.get(holder.get(k))?.reference ?? '?' : '(free)']);
  });

  const ok = countRows.every(([, a, b]) => a === b) && sums.every(([, a, b]) => a === b)
    && !missing.length && !v2Owned.length && !extra.length && !diffs.length
    // A planned block nobody holds is an import defect; one held by another booking is a conflict for the owner to resolve.
    && !slotIssues.some(([, , heldBy]) => heldBy === '(free)');
  const report = [
    '# Sheet vs D1 reconcile',
    ok ? '**Result: matches.**' : '**Result: differences found — see below.**',
    '## Rows per status', table(['Status', 'Sheet', 'D1'], countRows),
    '## Totals', table(['Check', 'Sheet (₱)', 'D1 (₱)'], sums.map(([k, a, b]) => [k, peso(a), peso(b)])),
    '## Missing from D1', missing.length ? missing.join(', ') : '_None._',
    '## References taken by a v2 booking', v2Owned.length ? v2Owned.join(', ') : '_None._',
    '## In D1 but not in this export', extra.length ? extra.join(', ') : '_None._',
    '## Field-by-field sample', `${picked.length} of ${present.length} rows sampled (seed ${seed}).`,
    `Sampled: ${picked.map((r) => r.reference).join(', ') || '(none)'}`,
    table(['Reference', 'Field', 'Sheet', 'D1'], diffs),
    '## Time slots not held by their booking', table(['Reference', 'Time slot', 'Held by'], slotIssues),
    '## Conflicts found while planning (imported without time slots)', table(['Reference', 'Time slot', 'Held by'], plan.conflicts.map((c) => [c.reference, c.slotKey, c.heldBy])),
    '## Unparseable rows (not imported)', table(['File', 'Line', 'Reason'], plan.unparseable.map((u) => [u.file, u.line, u.reason])),
    '',
  ].join('\n\n');
  return { ok, report };
}
