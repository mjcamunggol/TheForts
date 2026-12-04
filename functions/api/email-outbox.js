// GET /api/email-outbox?page= : emails that gave up (DEAD) or are out of attempts. 2 statements + loadAuth.
import { ApiError, json } from '../lib/http.js';
import { requirePermission } from '../lib/guard.js';
import { can } from '../lib/permissions.js';

const PAGE_SIZE = 25;
const WHERE = `o.status = 'DEAD' OR (o.status IN ('PENDING','FAILED') AND o.attempts >= 6)`;

export async function onRequestGet(context) {
  const auth = requirePermission(context, 'settings.manage');
  const contact = can(auth, 'bookings.view_contact');
  const rawPage = new URL(context.request.url).searchParams.get('page');
  if (rawPage !== null && !/^[1-9]\d{0,8}$/.test(rawPage)) throw new ApiError(422, 'VALIDATION', 'page is invalid', { field: 'page' });
  const page = rawPage === null ? 1 : Number(rawPage);
  const db = context.env.DB;
  const [rows, total] = await Promise.all([
    db.prepare(`SELECT o.id, o.kind, b.reference, o.to_email, o.attempts, o.last_error, o.created_at
        FROM email_outbox o LEFT JOIN bookings b ON b.id = o.booking_id
        WHERE ${WHERE}
        ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?`).bind(PAGE_SIZE, (page - 1) * PAGE_SIZE).all(),
    db.prepare(`SELECT COUNT(*) AS n FROM email_outbox o WHERE ${WHERE}`).first('n'),
  ]);
  return json({
    items: rows.results.map((r) => ({ id: r.id, kind: r.kind, reference: r.reference, toEmail: contact ? r.to_email : null, attempts: r.attempts,
      lastError: r.last_error, createdAt: r.created_at, status: 'DEAD' })),
    page,
    pageSize: PAGE_SIZE,
    total,
  });
}
