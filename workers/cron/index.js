// Hourly Worker (Pages Functions have no cron triggers): expire holds, retry emails, purge old rows.
import { clock } from '../../functions/lib/clock.js';
import { expireStmts } from '../../functions/lib/expiry.js';
import { addDays, manilaHour, manilaToday } from '../../functions/lib/dates.js';
import { deliverDue, enqueueStmt } from '../../functions/lib/outbox.js';

const DAY_MS = 86400000;

export async function runCron(env) {
  const db = env.DB;
  const now = clock.now();
  const nowIso = now.toISOString();

  const stmts = expireStmts(db, { now: nowIso, ownerEmail: env.OWNER_EMAIL });
  const results = await db.batch(stmts);
  const expired = results[stmts.updateIndex].meta.changes;

  const today = manilaToday(now);
  const tomorrow = addDays(today, 1);
  const hour = manilaHour(now);
  const guest = (kind, whereSql, day) => enqueueStmt(db, { kind, recipient: 'guest', whereSql, params: [day], now: nowIso, dedupeSuffix: ':' + day });
  const mail = [];
  if (hour >= 9) mail.push(['reminders', guest('GUEST_REMINDER', "b.status = 'CONFIRMED' AND b.check_in_date = ? AND b.completed_at IS NULL", tomorrow)]);
  if (hour >= 20) mail.push(['reviews', guest('GUEST_REVIEW', "b.status = 'CONFIRMED' AND b.check_out_date = ?", today)]);
  // Passes of stays nobody completed are deleted 7 days after checkout (P4-D13); log first, while the rows are still due.
  const dueSql = "status IN ('PENDING','CONFIRMED') AND completed_at IS NULL AND gatepass_code IS NOT NULL AND check_out_date <= ?";
  const cutoff = addDays(today, -7);
  const mailStmts = [...mail.map(([, s]) => s),
    db.prepare(`INSERT INTO activity_log (booking_id, entity_type, entity_id, action, actor_user_id, actor_label, details_json, ip, created_at)
      SELECT b.id, 'booking', CAST(b.id AS TEXT), 'GATEPASS_PURGED', NULL, 'system', '{}', NULL, ? FROM bookings b WHERE ${dueSql}`).bind(nowIso, cutoff),
    db.prepare(`UPDATE bookings SET gatepass_code = NULL, updated_at = ? WHERE ${dueSql}`).bind(nowIso, cutoff),
    db.prepare(
    `UPDATE booking_receipts SET data = NULL, purged_at = ? WHERE purged_at IS NULL
       AND booking_id IN (SELECT id FROM bookings WHERE check_out_date < ?)`).bind(nowIso, addDays(today, -60))];
  const mailRes = await db.batch(mailStmts);
  const changes = Object.fromEntries(mail.map(([k], i) => [k, mailRes[i].meta.changes]));
  const receiptsPurged = mailRes[mailRes.length - 1].meta.changes;
  const gatepassesPurged = mailRes[mailRes.length - 2].meta.changes;

  const { sent, failed } = await deliverDue(env, { limit: 15 });

  const ago = (days) => new Date(now.getTime() - days * DAY_MS).toISOString();
  await db.batch([
    db.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(Math.floor(now.getTime() / 1000) - 7200),
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(ago(7)),
    db.prepare('DELETE FROM auth_challenges WHERE expires_at < ?').bind(ago(1)),
    db.prepare('DELETE FROM auth_events WHERE created_at < ?').bind(ago(180)),
  ]);

  return { expired, sent, failed, reminders: changes.reminders ?? 0, reviews: changes.reviews ?? 0, receiptsPurged, gatepassesPurged };
}

export default {
  scheduled(event, env, ctx) {
    ctx.waitUntil(runCron(env));
  },
};
