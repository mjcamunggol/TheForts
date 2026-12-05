// GET /api/exports/bookings.csv[?cursor=<last id>]: 500 bookings per page, id ascending. D1: 1 + middleware loadAuth 1-3.
import { requirePermission } from '../../lib/guard.js';
import { can } from '../../lib/permissions.js';
import { csvRow } from '../../lib/csv.js';
import { totals } from '../../lib/money.js';

const PAGE = 500;
const BASE = ['reference', 'guest_name', 'status', 'source', 'created_at', 'check_in_date', 'check_out_date', 'package', 'room_tier', 'guest_count', 'completed_at'];
const CONTACT = ['guest_phone', 'guest_email'];
const MONEY = ['final_price', 'amount_paid', 'outstanding', 'payment_status', 'promo_code', 'discount_amount'];

export async function onRequestGet(context) {
  const auth = requirePermission(context, 'exports.download');
  const cursor = Number(new URL(context.request.url).searchParams.get('cursor')) || 0;
  const cols = [...BASE, ...(can(auth, 'bookings.view_contact') ? CONTACT : []), ...(can(auth, 'payments.view') ? MONEY : [])];
  const { results } = await context.env.DB.prepare(
    `SELECT b.*, p.name AS package FROM bookings b JOIN packages p ON p.id = b.package_id WHERE b.id > ? ORDER BY b.id LIMIT ${PAGE + 1}`,
  ).bind(cursor).all();
  const rows = results.slice(0, PAGE);
  const headers = { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (results.length > PAGE) headers['X-Next-Cursor'] = String(rows[PAGE - 1].id);
  const body = rows.map((r) => csvRow(cols.map((c) => (c === 'room_tier' ? r.room_tier_name : c === 'outstanding' ? totals(r).outstanding : r[c]))));
  return new Response((cursor ? '' : csvRow(cols)) + body.join(''), { headers });
}
