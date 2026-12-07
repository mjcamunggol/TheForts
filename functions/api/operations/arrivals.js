// GET /api/operations/arrivals?from=YYYY-MM-DD (operations.view): the week's live bookings (P4-D14).
// D1 statements: bookings 1 + add-ons 1 + add-on list 1 (pos.add only) + middleware loadAuth 1-3 = max 6.
import { ApiError, json } from '../../lib/http.js';
import { requirePermission } from '../../lib/guard.js';
import { can } from '../../lib/permissions.js';
import { clock } from '../../lib/clock.js';
import { addDays, isDateKey, manilaToday } from '../../lib/dates.js';
import { overdueSql } from '../../lib/expiry.js';
import { bookingOut } from '../../lib/bookingView.js';
import { admissionOut } from '../../lib/gate.js';
import { ADDONS_SQL, addonOut, checklistOut } from '../../lib/operations.js';
import { lpgBooked, parseAddons, parseCategories, walkInItems } from '../../lib/addons.js';

export async function onRequestGet(context) {
  const auth = requirePermission(context, 'operations.view');
  const db = context.env.DB;
  const nowDate = clock.now();
  const now = nowDate.toISOString();
  const param = new URL(context.request.url).searchParams.get('from');
  if (param !== null && !isDateKey(param)) throw new ApiError(422, 'VALIDATION', 'from is invalid', { field: 'from' });
  const from = param ?? manilaToday(nowDate);

  const { results } = await db.prepare(
    `SELECT b.*, p.name AS package_name, a.id AS admission_id, a.created_at AS admitted_at, a.guests_admitted, u.username AS admitted_by
     FROM bookings b JOIN packages p ON p.id = b.package_id
     LEFT JOIN gatepass_admissions a ON a.booking_id = b.id AND a.action = 'ACCEPTED' AND a.reversed_at IS NULL
     LEFT JOIN users u ON u.id = a.staff_user_id
     WHERE b.status IN ('PENDING','CONFIRMED') AND NOT (${overdueSql('b')}) AND b.check_out_date >= ? AND b.check_in_date <= ?
     ORDER BY b.check_in_date, b.check_in_time LIMIT 100`,
  ).bind(now, from, addDays(from, 6)).all();

  const byBooking = new Map();
  if (results.length) {
    const ids = JSON.stringify(results.map((r) => r.id));
    const { results: addons } = await db.prepare(`${ADDONS_SQL} WHERE a.booking_id IN (SELECT value FROM json_each(?)) ORDER BY a.id`).bind(ids).all();
    for (const a of addons) (byBooking.get(a.booking_id) ?? byBooking.set(a.booking_id, []).get(a.booking_id)).push(addonOut(a, auth));
  }
  let posCatalog, posCategories;
  if (can(auth, 'pos.add')) {
    const { results: cfg } = await db.prepare("SELECT config_key, config_json FROM site_config WHERE config_key IN ('addons', 'addon_categories')").all();
    const raw = (key) => cfg.find((r) => r.config_key === key)?.config_json;
    posCatalog = walkInItems(parseAddons(raw('addons'))).map(({ itemKey, label, unitPrice, category = '' }) => ({ itemKey, label, unitPrice, category }));
    posCategories = parseCategories(raw('addon_categories'));
  }
  return json({
    from,
    ...(posCatalog && { posCatalog, posCategories }),
    items: results.map((r) => ({
      ...bookingOut(r, auth, { now, full: true }),
      checklist: checklistOut(r.turnover_checklist_json),
      admission: r.admission_id ? admissionOut(r) : null,
      addons: byBooking.get(r.id) ?? [],
      lpgBooked: lpgBooked(r.extras_json),
    })),
  });
}
