// Hourly Worker (Pages Functions have no cron triggers): expire holds, retry emails, purge old rows.
import { clock } from '../../functions/lib/clock.js';
import { expireStmts } from '../../functions/lib/expiry.js';
import { deliverDue } from '../../functions/lib/outbox.js';

const DAY_MS = 86400000;

export async function runCron(env) {
  const db = env.DB;
  const now = clock.now();
  const nowIso = now.toISOString();

  const stmts = expireStmts(db, { now: nowIso, ownerEmail: env.OWNER_EMAIL });
  const results = await db.batch(stmts);
  const expired = results[stmts.updateIndex].meta.changes;

  const { sent, failed } = await deliverDue(env, { limit: 15 });

  const ago = (days) => new Date(now.getTime() - days * DAY_MS).toISOString();
  await db.batch([
    db.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(Math.floor(now.getTime() / 1000) - 7200),
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(ago(7)),
    db.prepare('DELETE FROM auth_challenges WHERE expires_at < ?').bind(ago(1)),
    db.prepare('DELETE FROM auth_events WHERE created_at < ?').bind(ago(180)),
  ]);

  return { expired, sent, failed };
}

export default {
  scheduled(event, env, ctx) {
    ctx.waitUntil(runCron(env));
  },
};
