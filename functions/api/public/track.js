import { sendTelegramOwnerAlert } from '../../lib/telegramService.js';

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const ref = (url.searchParams.get('ref') || '').trim().toUpperCase();
  if (!ref) {
    return Response.json({ status: 'error', message: 'Reference ID required.' }, { status: 400 });
  }

  const booking = await env.DB.prepare(
    `SELECT booking_id, created_at, status, category, package_name, time_slot,
            room_tier_name, room_upgrade_fee, check_in_date, check_out_date,
            check_in_time, check_out_time, guest_name, guest_count,
            promo_code, discount_amount, total_rate, down_payment_50,
            on_site_addons_total, payment_ref, Boolean(receipt_url IS NOT NULL) AS has_receipt,
            waiver_signed_at, waiver_signer_name, checked_in_at
     FROM bookings WHERE UPPER(booking_id) = ?`
  )
    .bind(ref)
    .first();

  if (!booking) {
    return Response.json({ status: 'error', message: 'Booking reference not found.' }, { status: 404 });
  }

  return Response.json({ status: 'success', booking });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    const body = await request.json();
    const ref = String(body.bookingId || '').trim().toUpperCase();
    const action = body.action;

    const existing = await env.DB.prepare(`SELECT * FROM bookings WHERE UPPER(booking_id) = ?`)
      .bind(ref)
      .first();
    if (!existing) {
      return Response.json({ status: 'error', message: 'Booking not found.' }, { status: 404 });
    }

    if (action === 'upload_receipt') {
      const paymentRef = String(body.paymentRef || '').trim().slice(0, 80);
      const receiptDataUrl = String(body.receiptDataUrl || '');
      let storedUrl = receiptDataUrl;

      // Store in free Cloudflare R2 bucket if configured; otherwise keep compressed DataURL in D1
      if (env.RECEIPTS_BUCKET && receiptDataUrl.startsWith('data:image/')) {
        const [meta, base64] = receiptDataUrl.split(',');
        const mime = (meta.match(/data:(.*?);/) || [])[1] || 'image/jpeg';
        const bin = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        const key = `receipts/${ref}-${Date.now()}.jpg`;
        await env.RECEIPTS_BUCKET.put(key, bin, { httpMetadata: { contentType: mime } });
        storedUrl = `r2://${key}`;
      }

      await env.DB.prepare(
        `UPDATE bookings SET payment_ref = ?, receipt_url = ?, payment_method = ? WHERE booking_id = ?`
      )
        .bind(paymentRef || existing.payment_ref, storedUrl, body.paymentMethod || 'GCash', existing.booking_id)
        .run();

      const updated = { ...existing, payment_ref: paymentRef || existing.payment_ref };
      context.waitUntil(sendTelegramOwnerAlert(env, updated, 'PAYMENT RECEIPT UPLOADED 📸'));

      return Response.json({
        status: 'success',
        message: 'Payment proof uploaded! Our team has been notified to verify your booking.'
      });
    }

    if (action === 'sign_waiver') {
      const signerName = String(body.signerName || '').trim();
      if (!signerName) {
        return Response.json({ status: 'error', message: 'Signer full name is required.' }, { status: 400 });
      }
      const signedAt = new Date().toISOString();
      await env.DB.prepare(
        `UPDATE bookings SET waiver_signed_at = ?, waiver_signer_name = ? WHERE booking_id = ?`
      )
        .bind(signedAt, signerName, existing.booking_id)
        .run();

      return Response.json({
        status: 'success',
        waiverSignedAt: signedAt,
        message: 'Digital House Rules & Pool Safety Waiver signed!'
      });
    }

    return Response.json({ status: 'error', message: 'Unknown action.' }, { status: 400 });
  } catch (err) {
    return Response.json({ status: 'error', message: err.message }, { status: 500 });
  }
}
