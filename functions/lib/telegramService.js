// Notify-only Telegram alerts for the owner. No buttons, no webhook.
export async function sendTelegramOwnerAlert(env, booking, title) {
  try {
    if (!env?.TELEGRAM_BOT_TOKEN || !env?.TELEGRAM_CHAT_ID) return;
    const b = booking || {};
    const text = [
      title,
      `Booking: ${b.reference ?? b.booking_id ?? ''}`,
      `Guest: ${b.guest_name ?? ''}`,
      `Package: ${b.package_name ?? ''}`,
      `Check-in: ${b.check_in_date ?? ''}`
    ].join('\n');
    const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, disable_web_page_preview: true })
    });
    if (res && res.ok === false) console.error('Telegram alert failed:', res.status);
  } catch (err) {
    console.error('Telegram alert error:', err?.message || err);
  }
}
