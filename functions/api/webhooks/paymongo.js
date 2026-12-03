import { sendPaymentConfirmedEmail } from '../../lib/emailService.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    const payload = await request.json();
    const eventType = payload?.data?.attributes?.type;
    const resource = payload?.data?.attributes?.data?.attributes;

    if (eventType === 'link.payment.paid' && resource?.remarks) {
      const bookingId = String(resource.remarks).trim();
      const existing = await env.DB.prepare(`SELECT * FROM bookings WHERE booking_id = ?`)
        .bind(bookingId)
        .first();

      if (existing && existing.status !== 'Booked') {
        const refNum = resource.reference_number || 'PAYMONGO-AUTO';
        await env.DB.prepare(
          `UPDATE bookings SET status = 'Booked', payment_method = 'PayMongo', payment_ref = ? WHERE booking_id = ?`
        )
          .bind(refNum, bookingId)
          .run();

        context.waitUntil(
          sendPaymentConfirmedEmail(env, { ...existing, status: 'Booked', payment_ref: refNum })
        );
      }
    }

    return Response.json({ received: true });
  } catch (err) {
    return Response.json({ error: err.message }, { status: 400 });
  }
}
