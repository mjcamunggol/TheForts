import { verifyRoleRequest } from '../../lib/auth.js';
import {
  sendCancellationEmail,
  sendPaymentConfirmedEmail,
  sendReviewRequestEmail
} from '../../lib/emailService.js';

export async function onRequestGet({ request, env }) {
  const auth = await verifyRoleRequest(request, env, ['admin']);
  if (!auth) return Response.json({ status: 'error', message: 'Unauthorized' }, { status: 401 });

  const bookingsRes = await env.DB.prepare(
    `SELECT * FROM bookings ORDER BY created_at DESC LIMIT 500`
  ).all();

  const expensesRes = await env.DB.prepare(
    `SELECT * FROM expenses ORDER BY expense_date DESC, id DESC LIMIT 300`
  ).all();

  return Response.json({
    status: 'success',
    bookings: bookingsRes.results || [],
    expenses: expensesRes.results || []
  });
}

export async function onRequestPatch(context) {
  const { request, env } = context;
  const auth = await verifyRoleRequest(request, env, ['admin']);
  if (!auth) return Response.json({ status: 'error', message: 'Unauthorized' }, { status: 401 });

  const body = await request.json();
  const bookingId = String(body.bookingId || '').trim();
  const existing = await env.DB.prepare(`SELECT * FROM bookings WHERE booking_id = ?`)
    .bind(bookingId)
    .first();

  if (!existing) {
    return Response.json({ status: 'error', message: 'Booking not found' }, { status: 404 });
  }

  const nextStatus = body.status || existing.status;
  const nextTotal =
    body.totalRate !== undefined ? Number(body.totalRate) : Number(existing.total_rate || 0);
  const nextDp =
    body.downPayment50 !== undefined
      ? Number(body.downPayment50)
      : nextTotal > 0 && Number(existing.down_payment_50) === 0
      ? Math.round(nextTotal * 0.5)
      : Number(existing.down_payment_50 || 0);

  await env.DB.prepare(
    `UPDATE bookings
     SET status = ?, total_rate = ?, down_payment_50 = ?, payment_ref = COALESCE(?, payment_ref)
     WHERE booking_id = ?`
  )
    .bind(nextStatus, nextTotal, nextDp, body.paymentRef || null, bookingId)
    .run();

  const updated = {
    ...existing,
    status: nextStatus,
    total_rate: nextTotal,
    down_payment_50: nextDp
  };

  // Replaces Google Sheets `onStatusChange` trigger automatically!
  if (nextStatus !== existing.status) {
    if (nextStatus === 'Booked') {
      context.waitUntil(sendPaymentConfirmedEmail(env, updated));
    } else if (nextStatus === 'Canceled') {
      context.waitUntil(sendCancellationEmail(env, updated, 'manual'));
    } else if (nextStatus === 'Done') {
      context.waitUntil(sendReviewRequestEmail(env, updated));
    }
  }

  return Response.json({ status: 'success', booking: updated });
}

export async function onRequestPost({ request, env }) {
  const auth = await verifyRoleRequest(request, env, ['admin']);
  if (!auth) return Response.json({ status: 'error', message: 'Unauthorized' }, { status: 401 });

  const body = await request.json();
  if (body.type === 'expense') {
    await env.DB.prepare(
      `INSERT INTO expenses (expense_date, category, description, amount) VALUES (?, ?, ?, ?)`
    )
      .bind(
        body.expenseDate || new Date().toISOString().slice(0, 10),
        body.category || 'Operations',
        body.description || '',
        Number(body.amount || 0)
      )
      .run();
    return Response.json({ status: 'success' });
  }

  if (body.type === 'delete_expense') {
    await env.DB.prepare(`DELETE FROM expenses WHERE id = ?`).bind(Number(body.id)).run();
    return Response.json({ status: 'success' });
  }

  return Response.json({ status: 'error', message: 'Invalid action' }, { status: 400 });
}
