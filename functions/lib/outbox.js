// Email outbox: enqueue is an unexecuted statement (callers batch it with the state change),
// deliverDue claims due rows, renders at send time and records the result.
import { clock } from './clock.js';
import { sendNow } from './mailer.js';
import { decryptGatepass } from './gatepass.js';
import { renderEmail } from './emailTemplates.js';

const LEASE_MS = 10 * 60 * 1000;
const HOUR_MS = 3600 * 1000;
const MAX_ATTEMPTS = 6;
// Only these kinds render the gatepass, so only they decrypt it.
const GATEPASS_KINDS = new Set(['GUEST_RECEIVED', 'GUEST_TRACKER_LINK', 'GUEST_CONFIRMED', 'GUEST_REMINDER']);
// SQL fragment (String.raw keeps the backslashes): owner kinds, with an explicit escape for '_'.
const OWNER_LIKE = String.raw`'OWNER\_%' ESCAPE '\'`;

export function enqueueStmt(db, { kind, recipient, ownerEmail, whereSql, params = [], now, dedupeSuffix = '', latestPayment = false }) {
  const guest = recipient === 'guest';
  if (!guest && !ownerEmail) return null;
  const toEmail = guest ? 'b.guest_email' : '?';
  const toName = guest ? 'b.guest_name' : `'The Forts Riverside'`;
  const payId = '(SELECT MAX(id) FROM payments WHERE booking_id = b.id)';
  const sql = `INSERT INTO email_outbox (dedupe_key, kind, booking_id, payment_id, to_email, to_name, created_at, next_attempt_at)
    SELECT 'booking:' || b.id || ':' || ?${latestPayment ? ` || ':' || ${payId}` : ' || ?'}, ?, b.id, ${latestPayment ? payId : 'NULL'}, ${toEmail}, ${toName}, ?, ?
    FROM bookings b WHERE (${whereSql})${guest ? " AND b.guest_email IS NOT NULL AND b.guest_email <> ''" : ''}
    ON CONFLICT(dedupe_key) DO NOTHING`;
  const binds = latestPayment ? [kind, kind] : [kind, dedupeSuffix, kind];
  if (!guest) binds.push(ownerEmail);
  binds.push(now, now, ...params);
  return db.prepare(sql).bind(...binds);
}

export async function deliverDue(env, { bookingId = null, limit = 15 } = {}) {
  const db = env.DB;
  const now = clock.now();
  const nowIso = now.toISOString();
  const lease = new Date(now.getTime() + LEASE_MS).toISOString();
  const dayStart = `${nowIso.slice(0, 10)}T00:00:00.000Z`;

  const claim = await db.prepare(`UPDATE email_outbox SET attempts = attempts + 1, next_attempt_at = ?
    WHERE id IN (SELECT id FROM email_outbox
      WHERE status IN ('PENDING','FAILED') AND attempts < ${MAX_ATTEMPTS} AND next_attempt_at <= ?${bookingId == null ? '' : ' AND booking_id = ?'}
        AND (SELECT COUNT(*) FROM email_outbox WHERE status = 'SENT' AND sent_at >= ?)
            < CASE WHEN kind LIKE ${OWNER_LIKE} THEN 240 ELSE 270 END
      ORDER BY (kind LIKE ${OWNER_LIKE}), id LIMIT ?)
    RETURNING id, attempts`)
    .bind(lease, nowIso, ...(bookingId == null ? [] : [bookingId]), dayStart, limit)
    .all();
  const claimed = claim.results || [];
  if (claimed.length === 0) return { sent: 0, failed: 0 };

  const attemptsById = new Map(claimed.map((c) => [c.id, c.attempts]));
  const details = await db.prepare(`SELECT o.id AS outbox_id, o.kind AS outbox_kind, o.to_email AS outbox_to_email, o.to_name AS outbox_to_name,
      b.*, p.name AS package_name,
      pay.kind AS payment_kind, pay.amount AS payment_amount, pay.method AS payment_method,
      pay.paid_on AS payment_paid_on, pay.reference AS payment_reference,
      (SELECT config_json FROM site_config WHERE config_key = 'payment_accounts') AS payment_accounts_json
    FROM email_outbox o
    LEFT JOIN bookings b ON b.id = o.booking_id
    LEFT JOIN packages p ON p.id = b.package_id
    LEFT JOIN payments pay ON pay.id = o.payment_id
    WHERE o.id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify([...attemptsById.keys()]))
    .all();
  const byId = new Map((details.results || []).map((r) => [r.outbox_id, r]));
  const siteUrl = String(env.PUBLIC_SITE_URL || '').replace(/\/+$/, '');

  const updates = [];
  let sent = 0;
  let failed = 0;
  const fail = (id, attempts, code, subject) => {
    failed++;
    const next = new Date(now.getTime() + 2 ** (attempts - 1) * HOUR_MS).toISOString();
    updates.push(db.prepare(`UPDATE email_outbox SET status = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN 'DEAD' ELSE 'FAILED' END,
      next_attempt_at = ?, last_error = ?, subject = COALESCE(?, subject) WHERE id = ?`)
      .bind(next, code, subject ?? null, id));
  };

  for (const [id, attempts] of attemptsById) {
    const row = byId.get(id);
    let msg;
    try {
      if (!row || row.reference == null) throw new Error('missing booking');
      const gatepassCode = row.gatepass_enc && GATEPASS_KINDS.has(row.outbox_kind) ? await decryptGatepass(env, row.gatepass_enc) : null;
      msg = renderEmail(row.outbox_kind, row, { siteUrl, gatepassCode });
    } catch (err) {
      console.error('[outbox] render failed', id, row?.outbox_kind, err?.message);
      fail(id, attempts, 'RENDER_FAILED', null);
      continue;
    }
    try {
      await sendNow(env, { to: row.outbox_to_email, toName: row.outbox_to_name, subject: msg.subject, html: msg.html });
      sent++;
      updates.push(db.prepare(`UPDATE email_outbox SET status = 'SENT', sent_at = ?, subject = ?, last_error = NULL WHERE id = ?`)
        .bind(nowIso, msg.subject, id));
    } catch (err) {
      fail(id, attempts, err?.code || 'SEND_FAILED', msg.subject);
    }
  }
  await db.batch(updates);
  return { sent, failed };
}
