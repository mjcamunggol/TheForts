const formatMoney = (n) => `₱${Number(n || 0).toLocaleString('en-PH')}`;

function getSiteOrigin(env) {
  return (env.PUBLIC_SITE_URL || 'https://theforts.pages.dev').replace(/\/+$/, '');
}

function renderBookingSummaryHtml(booking) {
  const occupied = Array.isArray(booking.occupied_dates)
    ? booking.occupied_dates.join(', ')
    : String(booking.occupied_dates || '')
        .replace(/[[\]"]/g, '')
        .split(',')
        .filter(Boolean)
        .join(', ');

  const balance = Math.max(0, Number(booking.total_rate || 0) - Number(booking.down_payment_50 || 0));

  return `
    <div style="background:#FAF8F5;border:1px solid #E6DBC8;border-radius:14px;padding:18px;margin:18px 0;font-size:14px;line-height:1.6;color:#1e293b;">
      <p style="margin:0 0 8px 0;font-weight:700;color:#0B3553;text-transform:uppercase;font-size:12px;letter-spacing:0.08em;">
        Booking &amp; Guest Summary
      </p>
      <p style="margin:3px 0;"><strong>Reference ID:</strong> ${booking.booking_id}</p>
      <p style="margin:3px 0;"><strong>Status:</strong> ${booking.status}</p>
      <p style="margin:3px 0;"><strong>Package:</strong> ${booking.package_name}</p>
      ${booking.room_tier_name ? `<p style="margin:3px 0;"><strong>Selected Room Tier:</strong> ${booking.room_tier_name}</p>` : ''}
      <p style="margin:3px 0;"><strong>Check-In:</strong> ${booking.check_in_date} (${booking.check_in_time})</p>
      <p style="margin:3px 0;"><strong>Check-Out:</strong> ${booking.check_out_date} (${booking.check_out_time})</p>
      <p style="margin:3px 0;"><strong>Occupied Date(s):</strong> ${occupied}</p>
      <hr style="border:none;border-top:1px solid #E6DBC8;margin:12px 0;" />
      <p style="margin:3px 0;"><strong>Guest:</strong> ${booking.guest_name} (${booking.guest_count} Pax)</p>
      <p style="margin:3px 0;"><strong>Contact:</strong> ${booking.guest_phone} • ${booking.guest_email}</p>
      ${
        booking.category === 'events' && Number(booking.total_rate) === 0
          ? `<p style="margin:6px 0 0 0;color:#8A6D3B;font-weight:700;">Rate Status: Custom Event Quotation (To be finalized with Owner)</p>`
          : `
            ${Number(booking.room_upgrade_fee) > 0 ? `<p style="margin:3px 0;"><strong>Room Tier Upgrade:</strong> +${formatMoney(booking.room_upgrade_fee)}</p>` : ''}
            ${booking.promo_code ? `<p style="margin:3px 0;color:#047857;"><strong>Promo Applied (${booking.promo_code}):</strong> -${formatMoney(booking.discount_amount)}</p>` : ''}
            <p style="margin:6px 0 2px 0;font-size:16px;color:#0B3553;"><strong>Total Rate:</strong> ${formatMoney(booking.total_rate)}</p>
            <p style="margin:2px 0;"><strong>50% Down Payment:</strong> ${formatMoney(booking.down_payment_50)}</p>
            <p style="margin:2px 0;"><strong>Remaining Balance on Arrival:</strong> ${formatMoney(balance)}</p>
          `
      }
      ${booking.notes ? `<p style="margin:8px 0 0 0;font-size:13px;color:#475569;"><strong>Notes / Add-Ons:</strong> ${booking.notes}</p>` : ''}
    </div>
  `;
}

/**
 * Free Transactional Email Sender via Brevo REST API (300 emails/day FREE = ~9,000/month).
 * Works immediately with a verified Gmail sender (ptmjfortin@gmail.com) BEFORE buying a domain,
 * and seamlessly upgrades to bookings@theforts.ph once a custom domain is added.
 */
export async function sendBrevoEmail(env, { toEmail, toName, subject, htmlContent, ccAdmin = true }) {
  if (!env.BREVO_API_KEY) {
    console.warn('[emailService] BREVO_API_KEY not set — skipping email send:', subject);
    return { skipped: true };
  }

  const senderEmail = env.SENDER_EMAIL || env.ADMIN_EMAIL || 'ptmjfortin@gmail.com';
  const adminEmail = env.ADMIN_EMAIL || 'ptmjfortin@gmail.com';
  const bcc =
    ccAdmin && adminEmail && adminEmail.toLowerCase() !== toEmail.toLowerCase()
      ? [{ email: adminEmail, name: 'The Forts Riverside Admin' }]
      : undefined;

  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'api-key': env.BREVO_API_KEY
    },
    body: JSON.stringify({
      sender: { name: 'The Forts Riverside Private Resort', email: senderEmail },
      replyTo: { name: 'The Forts Riverside', email: adminEmail },
      to: [{ email: toEmail, name: toName || 'Valued Guest' }],
      bcc,
      subject,
      htmlContent
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    console.error('[emailService] Brevo error:', errText);
    return { ok: false, error: errText };
  }
  return { ok: true };
}

export async function sendHoldEmail(env, booking) {
  const origin = getSiteOrigin(env);
  const trackUrl = `${origin}/track?ref=${encodeURIComponent(booking.booking_id)}`;

  return sendBrevoEmail(env, {
    toEmail: booking.guest_email,
    toName: booking.guest_name,
    subject: `Your 24-Hour Reservation Hold [${booking.booking_id}] — The Forts Riverside`,
    htmlContent: `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#1e293b;">
        <h2 style="color:#0B3553;margin-bottom:6px;">Dates Reserved for 24 Hours!</h2>
        <p>Hi <strong>${booking.guest_name}</strong>, thank you for choosing <strong>The Forts Riverside Private Resort</strong> in Bustos, Bulacan.</p>
        ${renderBookingSummaryHtml(booking)}
        <div style="background:#0B3553;color:#ffffff;border-radius:14px;padding:18px;margin:18px 0;">
          <p style="margin:0 0 8px 0;font-weight:700;color:#C8AD7F;">CONFIRM WITHIN 24 HOURS (50% DEPOSIT: ${formatMoney(booking.down_payment_50)})</p>
          <p style="margin:4px 0;">• <strong>GCash:</strong> 0960 503 8082 (Therese Fortin)</p>
          <p style="margin:4px 0;">• <strong>Upload Proof Online (Fastest):</strong> <a href="${trackUrl}" style="color:#F5EFE6;font-weight:700;">Open Your Booking Tracker &amp; Upload Receipt →</a></p>
          <p style="margin:8px 0 0 0;font-size:12px;color:#cbd5e1;">Unpaid 24-hour reservation holds automatically expire so dates reopen for other guests.</p>
        </div>
        <p style="font-size:13px;color:#64748b;">Questions? Message <a href="https://www.facebook.com/theforts.ph/">facebook.com/theforts.ph</a> or call/text +63 960 503 8082.</p>
      </div>
    `
  });
}

export async function sendEventInquiryEmail(env, booking) {
  const origin = getSiteOrigin(env);
  const trackUrl = `${origin}/track?ref=${encodeURIComponent(booking.booking_id)}`;

  return sendBrevoEmail(env, {
    toEmail: booking.guest_email,
    toName: booking.guest_name,
    subject: `Event Quotation Inquiry [${booking.booking_id}] — The Forts Riverside`,
    htmlContent: `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#1e293b;">
        <h2 style="color:#0B3553;margin-bottom:6px;">Event Inquiry Logged!</h2>
        <p>Hi <strong>${booking.guest_name}</strong>, we have recorded your event inquiry and temporarily held your target date on our calendar.</p>
        ${renderBookingSummaryHtml(booking)}
        <p>Please message us at <a href="https://www.facebook.com/theforts.ph/">facebook.com/theforts.ph</a> or call/text <strong>+63 960 503 8082</strong> with Reference ID <strong>${booking.booking_id}</strong> to finalize your custom event quotation.</p>
        <p><a href="${trackUrl}" style="color:#0B3553;font-weight:700;">Track Inquiry Status Online →</a></p>
      </div>
    `
  });
}

export async function sendPaymentConfirmedEmail(env, booking) {
  const origin = getSiteOrigin(env);
  const trackUrl = `${origin}/track?ref=${encodeURIComponent(booking.booking_id)}`;
  const qrImg = `https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(booking.booking_id)}`;

  return sendBrevoEmail(env, {
    toEmail: booking.guest_email,
    toName: booking.guest_name,
    subject: `Payment Confirmed! Official Gate Pass [${booking.booking_id}] — The Forts Riverside`,
    htmlContent: `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#1e293b;">
        <h2 style="color:#0B3553;margin-bottom:6px;">Your Booking is Officially Confirmed! 🎉</h2>
        <p>Hi <strong>${booking.guest_name}</strong>, we have verified your down payment. Below is your official summary and <strong>Digital QR Gate Pass</strong>.</p>
        <div style="text-align:center;margin:18px 0;padding:16px;border:2px dashed #C8AD7F;border-radius:14px;background:#ffffff;">
          <img src="${qrImg}" alt="Gate Pass QR ${booking.booking_id}" width="150" height="150" style="display:block;margin:0 auto 8px auto;" />
          <p style="margin:0;font-weight:700;color:#0B3553;">GATE PASS: ${booking.booking_id}</p>
          <p style="margin:4px 0 10px 0;font-size:12px;color:#64748b;">Present this QR code to our caretaker upon arrival &amp; sign your pre-arrival waiver online:</p>
          <a href="${trackUrl}" style="display:inline-block;background:#0B3553;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:10px;font-size:13px;font-weight:700;">Open Gate Pass &amp; Digital Waiver</a>
        </div>
        ${renderBookingSummaryHtml(booking)}
        <p style="font-size:13px;color:#475569;">📍 <strong>Directions:</strong> Search <em>"The Forts Riverside Private Resort"</em> on Google Maps or Waze (near Beltran Street, Bustos, Bulacan).</p>
      </div>
    `
  });
}

export async function sendCancellationEmail(env, booking, reason = 'manual') {
  const isExpired = reason === 'expired_24h';
  return sendBrevoEmail(env, {
    toEmail: booking.guest_email,
    toName: booking.guest_name,
    subject: `Reservation Canceled [${booking.booking_id}] — The Forts Riverside`,
    htmlContent: `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#1e293b;">
        <h2 style="color:#9f1239;margin-bottom:6px;">Reservation Canceled [${booking.booking_id}]</h2>
        <p>Hi <strong>${booking.guest_name}</strong>,</p>
        <p>${
          isExpired
            ? 'Your temporary 24-hour reservation hold has automatically expired because we did not receive a confirmed 50% down payment within 24 hours.'
            : 'This email confirms that your reservation has been marked as canceled and the dates have been reopened.'
        }</p>
        ${renderBookingSummaryHtml(booking)}
        <p style="font-size:13px;color:#64748b;">If you have already sent payment or wish to book new dates, please message us immediately at <a href="https://www.facebook.com/theforts.ph/">facebook.com/theforts.ph</a> or +63 960 503 8082.</p>
      </div>
    `
  });
}

export async function sendPreArrivalReminderEmail(env, booking) {
  const origin = getSiteOrigin(env);
  const trackUrl = `${origin}/track?ref=${encodeURIComponent(booking.booking_id)}`;
  const balance = Math.max(0, Number(booking.total_rate || 0) - Number(booking.down_payment_50 || 0));

  return sendBrevoEmail(env, {
    toEmail: booking.guest_email,
    toName: booking.guest_name,
    ccAdmin: false,
    subject: `See You Tomorrow! Pre-Arrival Reminder [${booking.booking_id}] — The Forts Riverside`,
    htmlContent: `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#1e293b;">
        <h2 style="color:#0B3553;margin-bottom:6px;">We’re Excited to Host You Tomorrow! 🌊</h2>
        <p>Hi <strong>${booking.guest_name}</strong>, here is a quick reminder for your upcoming stay at <strong>The Forts Riverside Private Resort</strong>:</p>
        <ul>
          <li><strong>Check-In:</strong> ${booking.check_in_date} at ${booking.check_in_time}</li>
          <li><strong>Remaining Balance Upon Arrival:</strong> ${formatMoney(balance)}</li>
          <li><strong>Fast Entry Tip:</strong> Complete your 30-second Digital House Rules &amp; Pool Safety Waiver ahead of time at <a href="${trackUrl}">${trackUrl}</a>.</li>
        </ul>
        <p style="font-size:13px;color:#475569;">📍 Pin <strong>The Forts Riverside Private Resort</strong> (Beltran St., Bustos, Bulacan) on Waze or Google Maps. Safe travels!</p>
      </div>
    `
  });
}

export async function sendReviewRequestEmail(env, booking) {
  return sendBrevoEmail(env, {
    toEmail: booking.guest_email,
    toName: booking.guest_name,
    ccAdmin: false,
    subject: `How was your stay at The Forts Riverside? ⭐`,
    htmlContent: `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#1e293b;">
        <h2 style="color:#0B3553;margin-bottom:6px;">Thank You for Staying With Us!</h2>
        <p>Hi <strong>${booking.guest_name}</strong>, thank you for celebrating and unwinding at <strong>The Forts Riverside Private Resort</strong>!</p>
        <p>If you and your group enjoyed your stay by the Angat River, a quick review helps our family-run resort tremendously:</p>
        <p>⭐ <a href="https://www.google.com/maps/search/?api=1&query=The+Forts+Riverside+Private+Resort+Bustos+Bulacan" style="color:#0B3553;font-weight:700;">Leave a Google Maps Review</a></p>
        <p>⭐ <a href="https://www.facebook.com/theforts.ph/reviews" style="color:#0B3553;font-weight:700;">Leave a Facebook Review</a></p>
        <p style="font-size:13px;color:#64748b;">We hope to welcome you back soon!</p>
      </div>
    `
  });
}
