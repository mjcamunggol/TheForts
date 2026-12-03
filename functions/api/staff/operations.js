import { verifyRoleRequest } from '../../lib/auth.js';

/**
 * Caretaker / Staff Daily Operations API.
 * Privacy by design: NEVER returns resort monthly/yearly revenue totals or guest email lists;
 * ONLY returns active operational prep fields, arrival collectible balance, checklists, and stock counts.
 */
export async function onRequestGet({ request, env }) {
  const auth = await verifyRoleRequest(request, env, ['staff', 'admin']);
  if (!auth) return Response.json({ status: 'error', message: 'Unauthorized' }, { status: 401 });

  const phNow = new Date(Date.now() + 8 * 3600 * 1000);
  const minDate = new Date(phNow.getTime() - 24 * 3600 * 1000).toISOString().slice(0, 10);

  const bookingsRes = await env.DB.prepare(
    `SELECT booking_id, status, category, package_name, time_slot,
            room_tier_name, check_in_date, check_out_date, check_in_time, check_out_time,
            guest_name, guest_phone, guest_count,
            (total_rate - down_payment_50 + on_site_addons_total) AS collectible_on_site,
            on_site_addons_total, on_site_addons_json,
            floater_deposit_status, waiver_signed_at, checked_in_at, actual_guest_count,
            turnover_checklist_json, notes
     FROM bookings
     WHERE status IN ('Booked', 'Reserved', 'Inquiry')
       AND check_out_date >= ?
     ORDER BY check_in_date ASC, check_in_time ASC
     LIMIT 60`
  )
    .bind(minDate)
    .all();

  const inventoryRes = await env.DB.prepare(
    `SELECT * FROM inventory_items ORDER BY item_name ASC`
  ).all();

  return Response.json({
    status: 'success',
    bookings: bookingsRes.results || [],
    inventory: inventoryRes.results || []
  });
}

export async function onRequestPatch({ request, env }) {
  const auth = await verifyRoleRequest(request, env, ['staff', 'admin']);
  if (!auth) return Response.json({ status: 'error', message: 'Unauthorized' }, { status: 401 });

  const body = await request.json();

  if (body.action === 'check_in_guest') {
    await env.DB.prepare(
      `UPDATE bookings SET checked_in_at = datetime('now'), actual_guest_count = ? WHERE booking_id = ?`
    )
      .bind(Number(body.actualGuestCount || 0), body.bookingId)
      .run();
    return Response.json({ status: 'success' });
  }

  if (body.action === 'update_checklist') {
    await env.DB.prepare(
      `UPDATE bookings SET turnover_checklist_json = ? WHERE booking_id = ?`
    )
      .bind(JSON.stringify(body.checklist || {}), body.bookingId)
      .run();
    return Response.json({ status: 'success' });
  }

  if (body.action === 'update_floater_deposit') {
    await env.DB.prepare(
      `UPDATE bookings SET floater_deposit_status = ? WHERE booking_id = ?`
    )
      .bind(body.depositStatus || 'none', body.bookingId)
      .run();
    return Response.json({ status: 'success' });
  }

  if (body.action === 'add_onsite_pos_item') {
    const existing = await env.DB.prepare(
      `SELECT on_site_addons_total, on_site_addons_json FROM bookings WHERE booking_id = ?`
    )
      .bind(body.bookingId)
      .first();
    if (!existing) return Response.json({ status: 'error', message: 'Not found' }, { status: 404 });

    let items;
    try {
      items = JSON.parse(existing.on_site_addons_json || '[]');
    } catch {
      items = [];
    }

    const qty = Math.max(1, Number(body.qty || 1));
    const unitPrice = Number(body.unitPrice || 0);
    const lineTotal = qty * unitPrice;

    items.push({
      itemKey: body.itemKey,
      label: body.label,
      qty,
      unitPrice,
      lineTotal,
      addedAt: new Date().toISOString()
    });

    const newAddonsTotal = Number(existing.on_site_addons_total || 0) + lineTotal;

    await env.DB.prepare(
      `UPDATE bookings SET on_site_addons_total = ?, on_site_addons_json = ? WHERE booking_id = ?`
    )
      .bind(newAddonsTotal, JSON.stringify(items), body.bookingId)
      .run();

    if (body.inventoryKey) {
      await env.DB.prepare(
        `UPDATE inventory_items
         SET stock_count = MAX(0, stock_count - ?), updated_at = datetime('now')
         WHERE item_key = ?`
      )
        .bind(qty, body.inventoryKey)
        .run();
    }

    return Response.json({ status: 'success', onSiteAddonsTotal: newAddonsTotal, items });
  }

  if (body.action === 'adjust_inventory') {
    await env.DB.prepare(
      `UPDATE inventory_items SET stock_count = MAX(0, ?), updated_at = datetime('now') WHERE item_key = ?`
    )
      .bind(Number(body.stockCount || 0), body.itemKey)
      .run();
    return Response.json({ status: 'success' });
  }

  return Response.json({ status: 'error', message: 'Unknown staff action' }, { status: 400 });
}
