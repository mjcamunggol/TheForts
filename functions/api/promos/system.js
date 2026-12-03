// PUT /api/promos/system { enabled } -> global promo switch. D1: read 1 + batch 2 (none when unchanged) + middleware auth.
import { json, readJson } from '../../lib/http.js';
import { v } from '../../lib/validate.js';
import { clientIp, requirePermission } from '../../lib/guard.js';
import { logStmt } from '../../lib/activity.js';
import { clock } from '../../lib/clock.js';

export async function onRequestPut(context) {
  const auth = requirePermission(context, 'promos.manage');
  const { request, env } = context;
  const db = env.DB;
  const enabled = v.bool((await readJson(request, { maxBytes: 1024 })).enabled, 'enabled');
  const prev = await db.prepare("SELECT config_json FROM site_config WHERE config_key = 'promo_system_enabled'").first();
  const before = prev ? JSON.parse(prev.config_json) !== false : true;
  if (prev && before === enabled) return json({ enabled });
  await db.batch([
    db.prepare(
      `INSERT INTO site_config (config_key, config_json, updated_at, is_public) VALUES ('promo_system_enabled', ?, ?, 1)
       ON CONFLICT(config_key) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at, is_public = 1`
    ).bind(JSON.stringify(enabled), clock.now().toISOString()),
    logStmt(db, {
      entityType: 'promo', entityId: 'system', action: 'PROMO_SYSTEM_TOGGLED', actor: auth.user, details: { before, after: enabled }, ip: clientIp(request),
    }),
  ]);
  return json({ enabled });
}
