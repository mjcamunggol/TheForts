import { verifyRoleRequest } from '../../lib/auth.js';

export async function onRequestGet({ request, env }) {
  const auth = await verifyRoleRequest(request, env, ['admin']);
  if (!auth) return Response.json({ status: 'error', message: 'Unauthorized' }, { status: 401 });

  const codes = await env.DB.prepare(`SELECT * FROM promo_codes ORDER BY created_at DESC`).all();
  const cards = await env.DB.prepare(`SELECT * FROM promos_tab ORDER BY sort_order ASC, id DESC`).all();
  const masterRow = await env.DB.prepare(
    `SELECT config_json FROM site_config WHERE config_key = 'promo_system_enabled'`
  ).first();

  return Response.json({
    status: 'success',
    promoSystemEnabled: masterRow ? JSON.parse(masterRow.config_json) !== false : true,
    promoCodes: codes.results || [],
    promosTab: cards.results || []
  });
}

export async function onRequestPost({ request, env }) {
  const auth = await verifyRoleRequest(request, env, ['admin']);
  if (!auth) return Response.json({ status: 'error', message: 'Unauthorized' }, { status: 401 });

  const body = await request.json();

  if (body.type === 'promo_code') {
    const cleanCode = String(body.code || '').trim().toUpperCase();
    if (!cleanCode) {
      return Response.json({ status: 'error', message: 'Code is required.' }, { status: 400 });
    }
    await env.DB.prepare(
      `INSERT INTO promo_codes (code, description, discount_type, discount_value, min_spend, applicable_category, valid_from, valid_until, max_uses, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(code) DO UPDATE SET
         description = excluded.description,
         discount_type = excluded.discount_type,
         discount_value = excluded.discount_value,
         min_spend = excluded.min_spend,
         applicable_category = excluded.applicable_category,
         valid_from = excluded.valid_from,
         valid_until = excluded.valid_until,
         max_uses = excluded.max_uses,
         is_active = excluded.is_active`
    )
      .bind(
        cleanCode,
        body.description || '',
        body.discountType === 'PERCENT' ? 'PERCENT' : 'FIXED',
        Number(body.discountValue || 0),
        Number(body.minSpend || 0),
        body.applicableCategory || 'all',
        body.validFrom || null,
        body.validUntil || null,
        body.maxUses ? Number(body.maxUses) : null,
        body.isActive === false ? 0 : 1
      )
      .run();
    return Response.json({ status: 'success' });
  }

  if (body.type === 'promo_card') {
    await env.DB.prepare(
      `INSERT INTO promos_tab (title, badge_label, description, promo_code, target_package_id, valid_until, is_active, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        body.title || 'Seasonal Offer',
        body.badgeLabel || 'Limited Promo',
        body.description || '',
        body.promoCode ? String(body.promoCode).trim().toUpperCase() : null,
        body.targetPackageId || null,
        body.validUntil || null,
        body.isActive === false ? 0 : 1,
        Number(body.sortOrder || 0)
      )
      .run();
    return Response.json({ status: 'success' });
  }

  return Response.json({ status: 'error', message: 'Unknown promo payload type.' }, { status: 400 });
}

export async function onRequestPatch({ request, env }) {
  const auth = await verifyRoleRequest(request, env, ['admin']);
  if (!auth) return Response.json({ status: 'error', message: 'Unauthorized' }, { status: 401 });

  const body = await request.json();

  if (body.action === 'toggle_master') {
    await env.DB.prepare(
      `INSERT INTO site_config (config_key, config_json, updated_at)
       VALUES ('promo_system_enabled', ?, datetime('now'))
       ON CONFLICT(config_key) DO UPDATE SET config_json = excluded.config_json, updated_at = datetime('now')`
    )
      .bind(JSON.stringify(Boolean(body.enabled)))
      .run();
    return Response.json({ status: 'success' });
  }

  if (body.action === 'toggle_code') {
    await env.DB.prepare(`UPDATE promo_codes SET is_active = ? WHERE code = ?`)
      .bind(body.isActive ? 1 : 0, String(body.code).toUpperCase())
      .run();
    return Response.json({ status: 'success' });
  }

  if (body.action === 'toggle_card') {
    await env.DB.prepare(`UPDATE promos_tab SET is_active = ? WHERE id = ?`)
      .bind(body.isActive ? 1 : 0, Number(body.id))
      .run();
    return Response.json({ status: 'success' });
  }

  return Response.json({ status: 'error', message: 'Unknown patch action' }, { status: 400 });
}

export async function onRequestDelete({ request, env }) {
  const auth = await verifyRoleRequest(request, env, ['admin']);
  if (!auth) return Response.json({ status: 'error', message: 'Unauthorized' }, { status: 401 });

  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const cardId = url.searchParams.get('cardId');

  if (code) {
    await env.DB.prepare(`DELETE FROM promo_codes WHERE code = ?`).bind(code.toUpperCase()).run();
  }
  if (cardId) {
    await env.DB.prepare(`DELETE FROM promos_tab WHERE id = ?`).bind(Number(cardId)).run();
  }
  return Response.json({ status: 'success' });
}
