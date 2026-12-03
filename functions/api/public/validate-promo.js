export async function onRequestGet({ env }) {
  try {
    const activeBookingsRes = await env.DB.prepare(
      `SELECT booking_id AS bookingId, status, category, package_id AS packageId,
              package_name AS packageName, time_slot AS timeSlot,
              check_in_date AS checkInDate, check_out_date AS checkOutDate,
              occupied_dates AS occupiedDates
       FROM bookings
       WHERE status IN ('Reserved', 'Booked', 'Inquiry')`
    ).all();

    const bookings = (activeBookingsRes.results || []).map((b) => ({
      ...b,
      occupiedDates: (() => {
        try {
          const parsed = JSON.parse(b.occupiedDates);
          return Array.isArray(parsed) ? parsed : String(b.occupiedDates).split(',').filter(Boolean);
        } catch {
          return String(b.occupiedDates || '').split(',').map((s) => s.trim()).filter(Boolean);
        }
      })()
    }));

    const configRows = await env.DB.prepare(`SELECT config_key, config_json FROM site_config`).all();
    const siteConfig = {};
    for (const row of configRows.results || []) {
      try {
        siteConfig[row.config_key] = JSON.parse(row.config_json);
      } catch {
        siteConfig[row.config_key] = row.config_json;
      }
    }

    const promosTabRes = await env.DB.prepare(
      `SELECT * FROM promos_tab WHERE is_active = 1 ORDER BY sort_order ASC, id DESC`
    ).all();

    return Response.json({
      status: 'success',
      bookings,
      siteConfig,
      promosTab: promosTabRes.results || [],
      promoSystemEnabled: siteConfig.promo_system_enabled !== false,
      paymongoEnabled: Boolean(siteConfig.paymongo_enabled && env.PAYMONGO_SECRET_KEY)
    });
  } catch (err) {
    return Response.json(
      { status: 'error', message: err.message || 'Failed to load site data' },
      { status: 500 }
    );
  }
}
