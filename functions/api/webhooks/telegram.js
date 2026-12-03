import { sendCancellationEmail, sendPaymentConfirmedEmail } from '../../lib/emailService.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    return Response.json({ ok: true });
  }

  try {
    const update = await request.json();
    const cb = update.callback_query;
    if (!cb || String(cb.message?.chat?.id) !== String(env.TELEGRAM_CHAT_ID)) {
      return Response.json({ ok: true });
    }

    const [action, bookingId] = String(cb.data || '').split(':');
    const existing = await env.DB.prepare(`SELECT * FROM bookings WHERE booking_id = ?`)
      .bind(bookingId)
      .first();

    if (existing && (action === 'approve' || action === 'cancel')) {
      const nextStatus = action === 'approve' ? 'Booked' : 'Canceled';
      await env.DB.prepare(`UPDATE bookings SET status = ? WHERE booking_id = ?`)
        .bind(nextStatus, bookingId)
        .run();

      const updated = { ...existing, status: nextStatus };
      context.waitUntil(
        nextStatus === 'Booked'
          ? sendPaymentConfirmedEmail(env, updated)
          : sendCancellationEmail(env, updated, 'manual')
      );

      await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/answerCallbackQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          callback_query_id: cb.id,
          text: `${bookingId} marked as ${nextStatus}!`
        })
      });
    }

    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: true });
  }
}
