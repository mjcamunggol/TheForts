import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from '../helpers/d1.js';
import { expireStmts } from '../../functions/lib/expiry.js';

const NOW = '2026-12-04T03:00:00.000Z';
const PAST = '2026-12-04T02:00:00.000Z';
const FUTURE = '2026-12-05T02:00:00.000Z';

async function seed(db, { ref, status = 'PENDING', expiresAt, date }) {
  const r = await db.prepare(`INSERT INTO bookings (reference, status, category, package_id, time_slot, check_in_date, check_out_date,
      check_in_time, check_out_time, nights, guest_name, guest_email, guest_phone, guest_count, gatepass_hash, gatepass_enc,
      required_deposit, final_price, expires_at, created_at, updated_at)
    VALUES (?, ?, 'resort', 'overnight-family', 'overnight', ?, ?, '14:00', '12:00', 1, 'Ana', 'g@example.com', '0917', 8, ?, 'enc', 100, 200, ?, ?, ?)`)
    .bind(ref, status, date, date, `hash-${ref}`, expiresAt, NOW, NOW).run();
  const id = r.meta.last_row_id;
  await db.batch(['AM', 'PM'].map((b) => db.prepare('INSERT INTO booking_slots (slot_date, block, booking_id) VALUES (?, ?, ?)').bind(date, b, id)));
  return id;
}
const count = async (db, sql, ...b) => (await db.prepare(sql).bind(...b).first()).c;

test('expires an overdue hold once', async () => {
  const db = await createTestDb();
  const id = await seed(db, { ref: 'F-1', expiresAt: PAST, date: '2026-12-10' });
  for (let i = 0; i < 2; i++) await db.batch(expireStmts(db, { now: NOW, ownerEmail: 'owner@example.com' }));
  const b = await db.prepare('SELECT status, gatepass_hash, gatepass_enc, updated_at FROM bookings WHERE id = ?').bind(id).first();
  assert.equal(b.status, 'EXPIRED');
  assert.equal(b.gatepass_hash, null);
  assert.equal(b.gatepass_enc, null);
  assert.equal(b.updated_at, NOW);
  assert.equal(await count(db, 'SELECT COUNT(*) c FROM booking_slots WHERE booking_id = ?', id), 0);
  assert.equal(await count(db, `SELECT COUNT(*) c FROM activity_log WHERE booking_id = ? AND action = 'BOOKING_EXPIRED'`, id), 1);
  const log = await db.prepare(`SELECT entity_type, entity_id, actor_label, details_json FROM activity_log WHERE booking_id = ?`).bind(id).first();
  assert.deepEqual([log.entity_type, log.entity_id, log.actor_label], ['booking', String(id), 'system']);
  assert.equal(JSON.parse(log.details_json).expiresAt, PAST);
  const kinds = (await db.prepare('SELECT kind FROM email_outbox WHERE booking_id = ? ORDER BY kind').bind(id).all()).results.map((r) => r.kind);
  assert.deepEqual(kinds, ['GUEST_EXPIRED', 'OWNER_EXPIRED']);
});

test('leaves others alone', async () => {
  const db = await createTestDb();
  const a = await seed(db, { ref: 'F-A', expiresAt: FUTURE, date: '2026-12-10' });
  const c = await seed(db, { ref: 'F-C', status: 'CONFIRMED', expiresAt: PAST, date: '2026-12-11' });
  const e = await seed(db, { ref: 'F-E', expiresAt: null, date: '2026-12-12' });
  await db.batch(expireStmts(db, { now: NOW, ownerEmail: 'owner@example.com' }));
  for (const [id, st] of [[a, 'PENDING'], [c, 'CONFIRMED'], [e, 'PENDING']]) {
    const b = await db.prepare('SELECT status, gatepass_hash FROM bookings WHERE id = ?').bind(id).first();
    assert.equal(b.status, st);
    assert.ok(b.gatepass_hash);
    assert.equal(await count(db, 'SELECT COUNT(*) c FROM booking_slots WHERE booking_id = ?', id), 2);
  }
  assert.equal(await count(db, 'SELECT COUNT(*) c FROM activity_log'), 0);
  assert.equal(await count(db, 'SELECT COUNT(*) c FROM email_outbox'), 0);
});

test('slot filter', async () => {
  const db = await createTestDb();
  const x = await seed(db, { ref: 'F-X', expiresAt: PAST, date: '2026-12-10' });
  const y = await seed(db, { ref: 'F-Y', expiresAt: PAST, date: '2026-12-11' });
  await db.batch(expireStmts(db, { now: NOW, ownerEmail: 'owner@example.com', slotKeys: ['2026-12-10:PM'] }));
  const st = async (id) => (await db.prepare('SELECT status FROM bookings WHERE id = ?').bind(id).first()).status;
  assert.equal(await st(x), 'EXPIRED');
  assert.equal(await st(y), 'PENDING');
  assert.equal(await count(db, 'SELECT COUNT(*) c FROM booking_slots WHERE booking_id = ?', y), 2);
});

test('statement count', async () => {
  const db = await createTestDb();
  assert.equal(expireStmts(db, { now: NOW, ownerEmail: 'o@example.com' }).length, 5);
  assert.equal(expireStmts(db, { now: NOW }).length, 4);
});
