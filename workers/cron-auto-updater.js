import {
  sendCancellationEmail,
  sendPreArrivalReminderEmail,
  sendReviewRequestEmail
} from '../functions/lib/emailService.js';

export default {
  async scheduled(event, env, ctx) {
    // 1. Auto-expire unpaid 'Reserved' holds older than 24 hours
    const expiredHolds = await env.DB.prepare(
      `SELECT * FROM bookings
       WHERE status = 'Reserved'
         AND datetime(created_at, '+24 hours') <= datetime('now')`
    ).all();

    for (const row of expiredHolds.results || []) {
      await env.DB.prepare(`UPDATE bookings SET status = 'Canceled' WHERE booking_id = ?`)
        .bind(row.booking_id)
        .run();
      ctx.waitUntil(sendCancellationEmail(env, row, 'expired_24h'));
    }

    // Current Philippine Time (UTC+8)
    const phNow = new Date(Date.now() + 8 * 3600 * 1000);
    const phTodayKey = phNow.toISOString().slice(0, 10);
    const phTomorrow = new Date(phNow.getTime() + 24 * 3600 * 1000);
    const phTomorrowKey = phTomorrow.toISOString().slice(0, 10);
    const phHour = phNow.getUTCHours();

    // 2. Send 24-Hour Pre-Arrival Reminder at/after 9:00 AM PH Time the day before check-in
    if (phHour >= 9) {
      const upcoming = await env.DB.prepare(
        `SELECT * FROM bookings
         WHERE status = 'Booked'
           AND check_in_date = ?
           AND reminder_email_sent = 0`
      )
        .bind(phTomorrowKey)
        .all();

      for (const row of upcoming.results || []) {
        await env.DB.prepare(
          `UPDATE bookings SET reminder_email_sent = 1 WHERE booking_id = ?`
        )
          .bind(row.booking_id)
          .run();
        ctx.waitUntil(sendPreArrivalReminderEmail(env, row));
      }
    }

    // 3. Mark 'Booked' stays as 'Done' at/after 8:00 PM PH Time on check-out date & send Review link
    if (phHour >= 20) {
      const finishedStays = await env.DB.prepare(
        `SELECT * FROM bookings
         WHERE status = 'Booked'
           AND check_out_date <= ?
           AND review_email_sent = 0`
      )
        .bind(phTodayKey)
        .all();

      for (const row of finishedStays.results || []) {
        await env.DB.prepare(
          `UPDATE bookings SET status = 'Done', review_email_sent = 1 WHERE booking_id = ?`
        )
          .bind(row.booking_id)
          .run();
        ctx.waitUntil(sendReviewRequestEmail(env, row));
      }
    }
  }
};
