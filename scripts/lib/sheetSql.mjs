// Import plan -> idempotent D1 SQL and a pre-apply report (Plan 7a; spec §15 step 4: upsert keyed by reference).
// Every statement is guarded by the migrated-note prefix, so a v2 booking that happens to share a reference is never touched.
// No BEGIN/COMMIT: `wrangler d1 execute --file` rejects explicit transactions.
import { manilaToday } from '../../functions/lib/dates.js';
import { q } from './cli.mjs';

export const MIGRATED_NOTE_PREFIX = 'Imported from Google Sheet';
const MIGRATED = `internal_notes LIKE '${MIGRATED_NOTE_PREFIX}%'`;
const lit = (v) => (typeof v === 'number' ? String(v) : q(v));
const isLive = (status) => status === 'PENDING' || status === 'CONFIRMED';

function bookingColumns(r, now) {
  return {
    reference: r.reference, status: r.status, category: r.category, package_id: r.packageId, time_slot: r.timeSlot,
    check_in_date: r.checkInDate, check_out_date: r.checkOutDate, check_in_time: r.checkInTime, check_out_time: r.checkOutTime,
    nights: r.nights, guest_name: r.guestName, guest_email: r.guestEmail, guest_phone: r.guestPhone, guest_count: r.guestCount,
    customer_remarks: r.customerRemarks,
    internal_notes: `${MIGRATED_NOTE_PREFIX} (original status ${r.sheetStatus}, ${r.file} line ${r.line})`,
    extras_json: '{}', base_amount: r.totalRate, original_price: r.totalRate, discount_amount: 0, final_price: r.totalRate,
    required_deposit: r.deposit, amount_paid: r.amountPaid, payment_status: r.paymentStatus, source: 'WEBSITE',
    expires_at: r.expiresAt, confirmed_at: r.confirmedAt, cancelled_at: r.cancelledAt, cancel_reason: r.cancelReason,
    completed_at: r.completedAt, created_at: r.createdAt, updated_at: now,
  };
}

function rowSql(r, now) {
  const cols = bookingColumns(r, now);
  const names = Object.keys(cols);
  const ref = q(r.reference);
  const mine = `FROM bookings WHERE reference = ${ref} AND ${MIGRATED}`;
  const out = [
    `INSERT INTO bookings (${names.join(', ')}) VALUES (${names.map((n) => lit(cols[n])).join(', ')})
  ON CONFLICT(reference) DO UPDATE SET ${names.filter((n) => n !== 'reference' && n !== 'created_at').map((n) => `${n} = excluded.${n}`).join(', ')}
  WHERE bookings.${MIGRATED};`,
    // The gatepass code is the reference (P4-D1); cancelled/expired bookings hold none. Set apart from the INSERT so a
    // reference owned by a v2 booking hits the reference conflict, not the gatepass_code UNIQUE index.
    isLive(r.status)
      ? `UPDATE bookings SET gatepass_code = reference, gatepass_issued_at = COALESCE(gatepass_issued_at, created_at) WHERE reference = ${ref} AND ${MIGRATED};`
      : `UPDATE bookings SET gatepass_code = NULL WHERE reference = ${ref} AND ${MIGRATED};`,
    `DELETE FROM booking_slots WHERE booking_id = (SELECT id ${mine});`,
    ...r.slotKeys.map((k) => `INSERT OR IGNORE INTO booking_slots (slot_date, block, booking_id) SELECT ${q(k.slice(0, 10))}, ${q(k.slice(11))}, id ${mine};`),
  ];
  const key = q(`migrated:${r.reference}`);
  out.push(r.amountPaid > 0
    ? `INSERT INTO payments (booking_id, idempotency_key, kind, amount, method, reference, paid_on, notes, created_at)
  SELECT id, ${key}, 'PAYMENT', ${r.amountPaid}, 'MIGRATED', ${q(r.paymentRef)}, ${q(manilaToday(new Date(r.createdAt)))}, 'assumed from Sheet status', ${q(now)} ${mine}
  ON CONFLICT(idempotency_key) DO UPDATE SET amount = excluded.amount, reference = excluded.reference;`
    : `DELETE FROM payments WHERE idempotency_key = ${key};`);
  const details = q(JSON.stringify({ sheetStatus: r.sheetStatus, file: r.file, line: r.line }));
  out.push(`INSERT INTO activity_log (booking_id, entity_type, entity_id, action, actor_label, details_json, created_at)
  SELECT id, 'booking', reference, 'MIGRATED', 'import-sheet script', ${details}, ${q(now)} ${mine}
  AND NOT EXISTS (SELECT 1 FROM activity_log a WHERE a.action = 'MIGRATED' AND a.booking_id = bookings.id);`);
  return out.join('\n');
}

export function buildImportSql(plan, { now }) {
  const at = now.toISOString();
  return [
    `-- The Forts: Google Sheet import (Plan 7a), generated ${at}. ${plan.rows.length} bookings.`,
    '-- Safe to apply more than once: upserts keyed by reference; rows not created by this import are never changed.',
    ...plan.rows.map((r) => rowSql(r, at)),
    '',
  ].join('\n');
}

const peso = (n) => n.toLocaleString('en-US');
const table = (head, rows) => (rows.length
  ? [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n')
  : '_None._');
const tally = (rows, key) => [...rows.reduce((m, r) => m.set(r[key], (m.get(r[key]) ?? 0) + 1), new Map())];

// References only: the report may be shared, so it carries no guest names or contact details.
export function buildPlanReport(plan) {
  const { rows } = plan;
  const warned = rows.filter((r) => r.warnings.length);
  return [
    '# Sheet import plan',
    `${rows.length} bookings to import, ${plan.unparseable.length} unparseable rows, ${plan.conflicts.length} blocked time slots, ${plan.duplicates.length} duplicates.`,
    '## Rows per Sheet status', table(['Sheet status', 'Rows'], tally(rows, 'sheetStatus')),
    '## Rows per new status', table(['Status', 'Rows'], tally(rows, 'status')),
    '## Totals',
    table(['Column', 'Sum (₱)'], [
      ['TotalRate', peso(rows.reduce((n, r) => n + r.totalRate, 0))],
      ['DownPayment50', peso(rows.reduce((n, r) => n + r.deposit, 0))],
      ['Migrated payments', peso(rows.reduce((n, r) => n + r.amountPaid, 0))],
    ]),
    '## Conflicts (imported, but holding no time slots)', table(['Reference', 'Time slot', 'Held by'], plan.conflicts.map((c) => [c.reference, c.slotKey, c.heldBy])),
    '## Unparseable rows (not imported)', table(['File', 'Line', 'Reason'], plan.unparseable.map((u) => [u.file, u.line, u.reason])),
    '## Duplicates', table(['Reference', 'Kept', 'Dropped'], plan.duplicates.map((d) => [d.reference, `${d.kept.file}:${d.kept.line}`, `${d.dropped.file}:${d.dropped.line}`])),
    '## Rows with warnings', table(['Reference', 'Warning'], warned.flatMap((r) => r.warnings.map((w) => [r.reference, w.replace(/"[^"]*"/g, '(value)')]))),
    '',
  ].join('\n\n');
}
