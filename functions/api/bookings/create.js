import { sendEventInquiryEmail, sendHoldEmail } from '../../lib/emailService.js';
import { sendTelegramOwnerAlert } from '../../lib/telegramService.js';

function addDaysStr(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    const body = await request.json();

    const category = body.category === 'events' ? 'events' : 'resort';
    const isEvent = category === 'events';
    const guestCount = Number(body.guestCount || 1);
    const occupiedDates = Array.isArray(body.occupiedDates) ? body.occupiedDates : [];

    if (!body.guestName?.trim() || !/^\d{11}$/.test(String(body.guestPhone || '')) || !occupiedDates.length) {
      return Response.json(
        { status: 'error', message: 'Invalid guest details or missing dates.' },
        { status: 400 }
      );
    }

    // Server-side enforcement of No-Downgrade Rule for Room Selection
    if (!isEvent && body.roomTierMaxPax && Number(body.roomTierMaxPax) < guestCount && Number(body.roomTierLevel) < 6) {
      return Response.json(
        {
          status: 'error',
          message: `Selected room accommodates up to ${body.roomTierMaxPax} guests. Downgrading below ${guestCount} guests is not allowed.`
        },
        { status: 400 }
      );
    }

    // 1. Smart Overlap / Double-Booking Check in Cloudflare D1
    const existingRows = await env.DB.prepare(
      `SELECT booking_id, status, category, time_slot, check_in_date, check_out_date, occupied_dates
       FROM bookings
       WHERE status IN ('Reserved', 'Booked', 'Inquiry')`
    ).all();

    const currentSlot = body.timeSlot || 'overnight';

    for (const b of existingRows.results || []) {
      let existingDates = [];
      try {
        existingDates = JSON.parse(b.occupied_dates);
      } catch {
        existingDates = String(b.occupied_dates || '').split(',').map((s) => s.trim());
      }
      const existingSlot = b.time_slot || 'overnight';

      for (const targetDate of occupiedDates) {
        // Rule 1A: Existing overnight checks out at 12:00 NN -> blocks morning Day Tour & Event on check-out day
        if (
          existingSlot === 'overnight' &&
          b.check_out_date === targetDate &&
          b.check_in_date !== targetDate &&
          (currentSlot === 'day' || currentSlot === 'event')
        ) {
          return Response.json(
            { status: 'error', message: `${targetDate} conflicts with a 12:00 NN overnight check-out.` },
            { status: 409 }
          );
        }

        // Rule 1B: Incoming overnight checks out next day at 12:00 NN -> blocked if next morning has Day Tour / Event
        const nextDay = addDaysStr(targetDate, 1);
        if (
          currentSlot === 'overnight' &&
          (existingSlot === 'day' || existingSlot === 'event') &&
          existingDates.includes(nextDay)
        ) {
          return Response.json(
            { status: 'error', message: `${nextDay} already has a morning ${existingSlot} scheduled.` },
            { status: 409 }
          );
        }

        if (!existingDates.includes(targetDate)) continue;

        // Rule 2: Day Tour (8AM-5PM) and Night Tour (8PM-5AM) can share the same calendar date
        if (
          (existingSlot === 'day' && currentSlot === 'night') ||
          (existingSlot === 'night' && currentSlot === 'day')
        ) {
          continue;
        }

        return Response.json(
          { status: 'error', message: `Sorry, ${targetDate} was just reserved by another guest.` },
          { status: 409 }
        );
      }
    }

    // 2. Re-verify Promo Code server-side & increment usage atomically
    const nightsCount = Math.max(1, Number(body.nightsCount || occupiedDates.length));
    const roomUpgradeTiers = isEvent ? 0 : Math.max(0, Number(body.roomUpgradeTiers || 0));
    const roomUpgradeRate = Number(body.roomUpgradeRatePerTier || 1000);
    const roomUpgradeFee = roomUpgradeTiers * roomUpgradeRate * nightsCount; // Per-night upgrade fee!

    const subtotalRate = isEvent ? 0 : Math.max(0, Number(body.subtotalRate || body.totalRate || 0));
    let discountAmount = 0;
    let verifiedPromoCode = null;

    if (!isEvent && body.promoCode) {
      const cleanPromo = String(body.promoCode).trim().toUpperCase();
      const promo = await env.DB.prepare(
        `SELECT * FROM promo_codes WHERE UPPER(code) = ? AND is_active = 1`
      )
        .bind(cleanPromo)
        .first();

      if (promo && (promo.max_uses === null || promo.current_uses < promo.max_uses)) {
        discountAmount =
          promo.discount_type === 'PERCENT'
            ? Math.round(subtotalRate * (Number(promo.discount_value) / 100))
            : Math.min(subtotalRate, Number(promo.discount_value));
        verifiedPromoCode = promo.code;

        await env.DB.prepare(
          `UPDATE promo_codes SET current_uses = current_uses + 1 WHERE code = ?`
        )
          .bind(promo.code)
          .run();
      }
    }

    const totalRate = isEvent ? 0 : Math.max(0, subtotalRate - discountAmount);
    const downPayment50 = isEvent ? 0 : Math.round(totalRate * 0.5);

    const randDigits = Math.floor(100000 + Math.random() * 900000);
    const bookingId = `FORTS-${randDigits}`;
    const initialStatus = isEvent ? 'Inquiry' : 'Reserved';

    const record = {
      booking_id: bookingId,
      status: initialStatus,
      category,
      package_id: String(body.packageId || ''),
      package_name: String(body.packageName || ''),
      time_slot: currentSlot,
      room_tier_id: body.roomTierId || null,
      room_tier_name: body.roomTierName || null,
      room_upgrade_tiers: roomUpgradeTiers,
      room_upgrade_fee: roomUpgradeFee,
      check_in_date: String(body.checkInDate || ''),
      check_out_date: String(body.checkOutDate || ''),
      check_in_time: String(body.checkInTime || '2:00 PM'),
      check_out_time: String(body.checkOutTime || '12:00 NN'),
      occupied_dates: JSON.stringify(occupiedDates),
      guest_name: body.guestName.trim(),
      guest_email: body.guestEmail.trim(),
      guest_phone: String(body.guestPhone).trim(),
      guest_count: guestCount,
      subtotal_rate: subtotalRate,
      promo_code: verifiedPromoCode,
      discount_amount: discountAmount,
      total_rate: totalRate,
      down_payment_50: downPayment50,
      payment_ref: body.paymentRef ? String(body.paymentRef).trim() : null,
      notes: String(body.notes || '')
    };

    await env.DB.prepare(
      `INSERT INTO bookings (
        booking_id, status, category, package_id, package_name, time_slot,
        room_tier_id, room_tier_name, room_upgrade_tiers, room_upgrade_fee,
        check_in_date, check_out_date, check_in_time, check_out_time, occupied_dates,
        guest_name, guest_email, guest_phone, guest_count,
        subtotal_rate, promo_code, discount_amount, total_rate, down_payment_50,
        payment_ref, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        record.booking_id,
        record.status,
        record.category,
        record.package_id,
        record.package_name,
        record.time_slot,
        record.room_tier_id,
        record.room_tier_name,
        record.room_upgrade_tiers,
        record.room_upgrade_fee,
        record.check_in_date,
        record.check_out_date,
        record.check_in_time,
        record.check_out_time,
        record.occupied_dates,
        record.guest_name,
        record.guest_email,
        record.guest_phone,
        record.guest_count,
        record.subtotal_rate,
        record.promo_code,
        record.discount_amount,
        record.total_rate,
        record.down_payment_50,
        record.payment_ref,
        record.notes
      )
      .run();

    // Optional PayMongo Payment Link (ONLY runs if Owner turns PayMongo ON in Admin Builder + sets PAYMONGO_SECRET_KEY)
    let paymongoCheckoutUrl = null;
    if (!isEvent && env.PAYMONGO_SECRET_KEY) {
      const pmRow = await env.DB.prepare(
        `SELECT config_json FROM site_config WHERE config_key = 'paymongo_enabled'`
      ).first();
      if (pmRow && JSON.parse(pmRow.config_json) === true && downPayment50 >= 100) {
        try {
          const pmRes = await fetch('https://api.paymongo.com/v1/links', {
            method: 'POST',
            headers: {
              accept: 'application/json',
              'content-type': 'application/json',
              authorization: `Basic ${btoa(`${env.PAYMONGO_SECRET_KEY}:`)}`
            },
            body: JSON.stringify({
              data: {
                attributes: {
                  amount: downPayment50 * 100,
                  description: `50% Deposit [${bookingId}] — ${record.package_name}`,
                  remarks: bookingId
                }
              }
            })
          });
          if (pmRes.ok) {
            const pmJson = await pmRes.json();
            paymongoCheckoutUrl = pmJson?.data?.attributes?.checkout_url || null;
          }
        } catch {
          // Fallback gracefully to free manual QR / receipt upload
        }
      }
    }

    // Dispatch automated emails & Telegram owner push non-blocking via waitUntil
    context.waitUntil(
      Promise.all([
        isEvent ? sendEventInquiryEmail(env, record) : sendHoldEmail(env, record),
        sendTelegramOwnerAlert(
          env,
          record,
          isEvent ? 'NEW EVENT INQUIRY 🎉' : 'NEW 24-HR RESERVATION HOLD 🌊'
        )
      ])
    );

    return Response.json({
      status: 'success',
      bookingId,
      totalRate,
      downPayment50,
      discountAmount,
      paymongoCheckoutUrl
    });
  } catch (err) {
    return Response.json({ status: 'error', message: err.message }, { status: 500 });
  }
}
