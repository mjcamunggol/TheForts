// GET /api/bookings?q=&status=&paymentStatus=&source=&category=&from=&to=&page=&pageSize=
// D1 statements: rows + COUNT 2 + middleware loadAuth 1-3 = max 5.
import { ApiError, json } from '../../lib/http.js';
import { requirePermission } from '../../lib/guard.js';
import { can } from '../../lib/permissions.js';
import { isDateKey } from '../../lib/dates.js';
import { normalizePhone } from '../../lib/phone.js';
import { BOOKING_SELECT, bookingOut } from '../../lib/bookingView.js';

const ENUMS = {
  status: ['PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED'],
  paymentStatus: ['UNPAID', 'PARTIALLY_PAID', 'PAID'],
  source: ['WEBSITE', 'FACEBOOK', 'PHONE', 'WALK_IN', 'ADMIN', 'OTHER'],
  category: ['resort', 'events'],
};
const COLUMN = { status: 'b.status', paymentStatus: 'b.payment_status', source: 'b.source', category: 'b.category' };
const bad = (field) => new ApiError(422, 'VALIDATION', `${field} is invalid`, { field });
const forbidden = () => new ApiError(403, 'FORBIDDEN', 'You do not have permission');

export async function onRequestGet(context) {
  const auth = requirePermission(context, 'bookings.view');
  const q = new URL(context.request.url).searchParams;
  const where = [];
  const params = [];
  for (const [name, allowed] of Object.entries(ENUMS)) {
    const val = q.get(name);
    if (val === null || val === '') continue;
    if (!allowed.includes(val)) throw bad(name);
    where.push(`${COLUMN[name]} = ?`);
    params.push(val);
  }
  for (const [name, op] of [['from', '>='], ['to', '<=']]) {
    const val = q.get(name);
    if (val === null || val === '') continue;
    if (!isDateKey(val)) throw bad(name);
    where.push(`b.check_in_date ${op} ?`);
    params.push(val);
  }
  const text = (q.get('q') ?? '').trim();
  if (text.length > 100) throw bad('q');
  if (text) {
    const contact = can(auth, 'bookings.view_contact');
    if (/^FORTS-\d{6}$/i.test(text)) {
      where.push('b.reference = ?');
      params.push(text.toUpperCase());
    } else if (text.includes('@')) {
      if (!contact) throw forbidden();
      where.push('b.guest_email = ?');
      params.push(text.toLowerCase());
    } else if (normalizePhone(text)) {
      if (!contact) throw forbidden();
      where.push('b.guest_phone = ?');
      params.push(normalizePhone(text));
    } else {
      where.push("b.guest_name LIKE ? ESCAPE '\\'");
      params.push(`%${text.replace(/[\\%_]/g, '\\$&')}%`);
    }
  }
  const int = (name, def, max) => {
    const raw = q.get(name);
    if (raw === null) return def;
    if (!/^[1-9]\d{0,8}$/.test(raw) || Number(raw) > max) throw bad(name);
    return Number(raw);
  };
  const page = int('page', 1, 1e9);
  const pageSize = int('pageSize', 25, 100);

  const clause = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const db = context.env.DB;
  const [rows, total] = await Promise.all([
    db.prepare(`${BOOKING_SELECT}${clause} ORDER BY b.check_in_date DESC, b.id DESC LIMIT ? OFFSET ?`)
      .bind(...params, pageSize, (page - 1) * pageSize).all(),
    db.prepare(`SELECT COUNT(*) AS n FROM bookings b${clause}`).bind(...params).first('n'),
  ]);
  return json({ items: rows.results.map((r) => bookingOut(r, auth, { full: false })), page, pageSize, total });
}
