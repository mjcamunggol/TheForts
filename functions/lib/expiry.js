// Idempotent, set-based expiry of unpaid holds. Returns unexecuted statements; callers batch them
// with their own work (public create, cron). Re-running is a no-op once rows are EXPIRED.
import { enqueueStmt } from './outbox.js';
import { KINDS } from './emailTemplates.js';

// The one definition of an overdue hold (owner decision 2026-12-04, P16): money recorded and covering the deposit (paid > 0 and paid >= required) stops expiry.
// The SQL takes one bind: now.
export const overdueSql = (a) => `${a}.status = 'PENDING' AND ${a}.expires_at IS NOT NULL AND ${a}.expires_at <= ? AND (${a}.amount_paid <= 0 OR ${a}.amount_paid < ${a}.required_deposit)`;
export const isOverdue = (r, nowIso) => {
  const paid = Number(r.amount_paid ?? 0); // missing counts as nothing paid, like NULL in SQL
  return r.status === 'PENDING' && !!r.expires_at && r.expires_at <= nowIso && (paid <= 0 || paid < Number(r.required_deposit ?? 0));
};

// slotKeys / promoCode narrow the sweep to holds on those blocks or holding that promo (either matches).
export function expireStmts(db, { now, ownerEmail, slotKeys = null, promoCode = null }) {
  let due = overdueSql('b');
  const dueParams = [now];
  const only = [];
  if (slotKeys) {
    only.push('b.id IN (SELECT booking_id FROM booking_slots WHERE (slot_date, block) IN (SELECT substr(value, 1, 10), substr(value, 12) FROM json_each(?)))');
    dueParams.push(JSON.stringify(slotKeys));
  }
  if (promoCode) {
    only.push('b.promo_code = ?');
    dueParams.push(promoCode);
  }
  if (only.length) due += ` AND (${only.join(' OR ')})`;

  const stmts = [
    db.prepare(`INSERT INTO activity_log (booking_id, entity_type, entity_id, action, actor_user_id, actor_label, details_json, ip, created_at)
      SELECT b.id, 'booking', CAST(b.id AS TEXT), 'BOOKING_EXPIRED', NULL, 'system', json_object('expiresAt', b.expires_at), NULL, ?
      FROM bookings b WHERE ${due}`).bind(now, ...dueParams),
    enqueueStmt(db, { kind: KINDS.GUEST_EXPIRED, recipient: 'guest', whereSql: due, params: dueParams, now }),
  ];
  const owner = enqueueStmt(db, { kind: KINDS.OWNER_EXPIRED, recipient: 'owner', ownerEmail, whereSql: due, params: dueParams, now });
  if (owner) stmts.push(owner);
  const held = `FROM promo_redemptions r JOIN bookings b ON b.id = r.booking_id WHERE r.released_at IS NULL AND ${due}`;
  stmts.push(
    // Give back the promo uses these holds took (same rule as their dates), before the status flips.
    db.prepare(`UPDATE promo_codes SET current_uses = current_uses - (SELECT COUNT(*) ${held} AND r.promo_code_id = promo_codes.id)
      WHERE id IN (SELECT r.promo_code_id ${held})`).bind(...dueParams, ...dueParams),
    db.prepare(`UPDATE promo_redemptions SET released_at = ? WHERE released_at IS NULL AND booking_id IN (SELECT b.id FROM bookings b WHERE ${due})`)
      .bind(now, ...dueParams),
    db.prepare(`UPDATE bookings AS b SET status = 'EXPIRED', updated_at = ?, gatepass_code = NULL WHERE ${due}`)
      .bind(now, ...dueParams),
    db.prepare(`DELETE FROM booking_slots WHERE booking_id IN (SELECT id FROM bookings WHERE status IN ('EXPIRED','CANCELLED'))`),
  );
  stmts.updateIndex = stmts.length - 2; // the booking UPDATE; the slot DELETE follows it
  return stmts;
}
