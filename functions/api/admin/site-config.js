import { verifyRoleRequest } from '../../lib/auth.js';

export async function onRequestGet({ request, env }) {
  const auth = await verifyRoleRequest(request, env, ['admin']);
  if (!auth) return Response.json({ status: 'error', message: 'Unauthorized' }, { status: 401 });

  const rows = await env.DB.prepare(`SELECT config_key, config_json, updated_at FROM site_config`).all();
  const siteConfig = {};
  for (const r of rows.results || []) {
    try {
      siteConfig[r.config_key] = JSON.parse(r.config_json);
    } catch {
      siteConfig[r.config_key] = r.config_json;
    }
  }
  return Response.json({ status: 'success', siteConfig });
}

export async function onRequestPut({ request, env }) {
  const auth = await verifyRoleRequest(request, env, ['admin']);
  if (!auth) return Response.json({ status: 'error', message: 'Unauthorized' }, { status: 401 });

  try {
    const { updates = {} } = await request.json();
    const stmt = env.DB.prepare(
      `INSERT INTO site_config (config_key, config_json, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(config_key) DO UPDATE SET config_json = excluded.config_json, updated_at = datetime('now')`
    );

    const batch = Object.entries(updates).map(([key, val]) =>
      stmt.bind(key, JSON.stringify(val))
    );

    if (batch.length > 0) {
      await env.DB.batch(batch);
    }

    return Response.json({ status: 'success', message: 'Website content saved and published live!' });
  } catch (err) {
    return Response.json({ status: 'error', message: err.message }, { status: 500 });
  }
}
