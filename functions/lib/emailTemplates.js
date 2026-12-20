// Email rendering for the outbox. Pure functions: rows in, { subject, html } out.
// Guest-entered text is always escaped; internal_notes is never read.
import { formatDateLabel, formatTimeLabel, formatManilaDateTime } from './dates.js';
import { priceLines } from './priceLines.js';

export const KINDS = Object.freeze({
  GUEST_RECEIVED: 'GUEST_RECEIVED',
  GUEST_INQUIRY: 'GUEST_INQUIRY',
  GUEST_EXPIRED: 'GUEST_EXPIRED',
  GUEST_TRACKER_LINK: 'GUEST_TRACKER_LINK',
  OWNER_NEW_BOOKING: 'OWNER_NEW_BOOKING',
  OWNER_EXPIRED: 'OWNER_EXPIRED',
  GUEST_CONFIRMED: 'GUEST_CONFIRMED',
  OWNER_CONFIRMED: 'OWNER_CONFIRMED',
  GUEST_CANCELLED: 'GUEST_CANCELLED',
  OWNER_CANCELLED: 'OWNER_CANCELLED',
  GUEST_PAYMENT: 'GUEST_PAYMENT',
  OWNER_PAYMENT: 'OWNER_PAYMENT',
  GUEST_REMINDER: 'GUEST_REMINDER',
  GUEST_REVIEW: 'GUEST_REVIEW',
});

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const e = escapeHtml;
const money = (n) => `₱${Number(n || 0).toLocaleString('en-US')}`;
const line = (label, value) => `<p style="margin:3px 0;"><strong>${e(label)}:</strong> ${value}</p>`;
// The shared breakdown (priceLines), so emails read the same as the portal and the tracker.
const priceBlock = (row) => priceLines(row).map((l) => line(l.label, e(l.amount < 0 ? `−${money(-l.amount)}` : money(l.amount)))).join('');

function parseAccounts(json) {
  try { return JSON.parse(json || '{}') || {}; } catch { return {}; }
}

function summary(row) {
  return `
    <div style="background:#FAF8F5;border:1px solid #E6DBC8;border-radius:14px;padding:18px;margin:18px 0;font-size:14px;line-height:1.6;color:#1e293b;">
      <p style="margin:0 0 8px 0;font-weight:700;color:#0B3553;text-transform:uppercase;font-size:12px;letter-spacing:0.08em;">Booking Summary</p>
      ${line('Reference', e(row.reference))}
      ${line('Package', e(row.package_name))}
      ${line('Check-In', `${e(formatDateLabel(row.check_in_date))} (${e(formatTimeLabel(row.check_in_time))})`)}
      ${line('Check-Out', `${e(formatDateLabel(row.check_out_date))} (${e(formatTimeLabel(row.check_out_time))})`)}
      ${line('Guest', `${e(row.guest_name)} (${e(row.guest_count)} guests)`)}
      ${row.customer_remarks ? line('Remarks', e(row.customer_remarks)) : ''}
    </div>`;
}

function wrap(title, body) {
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f4efe6;font-family:Arial,Helvetica,sans-serif;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #E6DBC8;">
    <div style="background:#0B3553;color:#E6DBC8;padding:20px 24px;font-size:18px;font-weight:700;">The Forts Riverside</div>
    <div style="padding:24px;color:#1e293b;font-size:15px;line-height:1.6;">
      <h2 style="margin:0 0 12px 0;color:#0B3553;font-size:20px;">${e(title)}</h2>
      ${body}
    </div>
  </div></body></html>`;
}

function contactBlock(accounts) {
  const bits = [];
  if (accounts.contactPhone) bits.push(`Call or text ${e(accounts.contactPhone)}`);
  if (accounts.facebookUrl) bits.push(`Facebook: ${e(accounts.facebookUrl)}`);
  return bits.length ? `<p style="font-size:13px;color:#475569;">${bits.join(' &bull; ')}</p>` : '';
}

function gatepassBlock(gatepassCode, siteUrl, linkText = 'Track your booking') {
  return gatepassCode
    ? `<div style="text-align:center;margin:18px 0;">
         <img src="${e(`${siteUrl}/api/public/qr.png?code=${gatepassCode}`)}" width="200" height="200" alt="Gatepass QR code for ${e(gatepassCode)}" style="display:block;margin:0 auto;">
         <p style="margin:0;font-size:12px;color:#475569;">Your gatepass</p>
         <p style="margin:4px 0;font-size:30px;font-weight:700;letter-spacing:0.12em;color:#0B3553;">${e(gatepassCode)}</p>
         <p style="margin:0;font-size:13px;"><a href="${e(`${siteUrl}/track?code=${gatepassCode}`)}">${e(linkText)}</a></p>
       </div>`
    : '';
}

const totalDue = (row) => Number(row.final_price || 0) + Number(row.onsite_addons_total || 0);
const balanceOf = (row) => totalDue(row) - Number(row.amount_paid || 0);
const contact = (row) => contactBlock(parseAccounts(row.payment_accounts_json));
// The payment this email is about (email_outbox.payment_id), P3-D2.
const paymentLines = (row) => `${line('Amount', e(money(row.payment_amount)))}${line('Method', e(row.payment_method))}${line('Date', e(formatDateLabel(row.payment_paid_on)))}`;

function guestConfirmed(row, { siteUrl, gatepassCode }) {
  return {
    subject: `Booking confirmed [${row.reference}]`,
    html: wrap('Booking confirmed', `
      <p>Hi ${e(row.guest_name)}, your booking is <strong>confirmed</strong>. Confirmed: show this at the gate.</p>
      ${gatepassBlock(gatepassCode, siteUrl, 'Open your gatepass')}
      ${summary(row)}
      ${priceBlock(row)}
      ${line('Final price', e(money(row.final_price)))}
      ${line('Paid', e(money(row.amount_paid)))}
      ${line('Balance', e(money(balanceOf(row))))}
      ${contact(row)}`),
  };
}

function guestCancelled(row) {
  return {
    subject: `Booking cancelled [${row.reference}]`,
    html: wrap('Booking cancelled', `
      <p>Hi ${e(row.guest_name)}, your booking has been cancelled.</p>
      ${summary(row)}
      ${row.cancel_reason ? line('Reason', e(row.cancel_reason)) : ''}
      <p>If you would like to rebook, please get in touch.</p>
      ${contact(row)}`),
  };
}

function guestPayment(row) {
  const refund = row.payment_kind === 'REFUND';
  return {
    subject: `${refund ? 'Refund recorded' : 'Payment received'} [${row.reference}]`,
    html: wrap(refund ? 'Refund recorded' : 'Payment received', `
      <p>Hi ${e(row.guest_name)}, we recorded a ${refund ? 'refund' : 'payment'} on your booking.</p>
      ${summary(row)}
      ${paymentLines(row)}
      ${line('Total due', e(money(totalDue(row))))}
      ${line('Paid so far', e(money(row.amount_paid)))}
      ${line('Balance', e(money(balanceOf(row))))}
      ${contact(row)}`),
  };
}

function guestReminder(row, { siteUrl, gatepassCode }) {
  return {
    subject: `See you tomorrow [${row.reference}]`,
    html: wrap('See you tomorrow', `
      <p>Hi ${e(row.guest_name)}, we look forward to welcoming you tomorrow, ${e(formatDateLabel(row.check_in_date))} at ${e(formatTimeLabel(row.check_in_time))}.</p>
      ${gatepassBlock(gatepassCode, siteUrl, 'Open your gatepass')}
      ${summary(row)}
      ${line('Balance to bring', e(money(balanceOf(row))))}
      ${contact(row)}`),
  };
}

const MAPS_REVIEW = 'https://www.google.com/maps/search/?api=1&query=The+Forts+Riverside+Private+Resort+Bustos+Bulacan';
const FB_REVIEW = 'https://www.facebook.com/theforts.ph/reviews';

function guestReview(row) {
  return {
    subject: `Thank you for staying with us [${row.reference}]`,
    html: wrap('Thank you for staying with us', `
      <p>Hi ${e(row.guest_name)}, thank you for staying with us. If you enjoyed your stay, a short review helps other guests find us.</p>
      <p><a href="${e(MAPS_REVIEW)}">Review us on Google</a></p>
      <p><a href="${e(FB_REVIEW)}">Review us on Facebook</a></p>
      ${summary(row)}`),
  };
}

function guestReceived(row, { siteUrl, gatepassCode }) {
  const acc = parseAccounts(row.payment_accounts_json);
  const pay = [];
  if (acc.gcashNumber) pay.push(line('GCash', `${e(acc.gcashNumber)} (${e(acc.gcashAccountName)})`));
  // Skip the seed's sequential placeholder BDO number until a real one is saved.
  if (acc.bdoNumber && String(acc.bdoNumber).replace(/\D/g, '') !== '001234567890') pay.push(line('BDO', `${e(acc.bdoNumber)} (${e(acc.bdoAccountName)})`));
  const pass = gatepassBlock(gatepassCode, siteUrl);
  return {
    subject: `Booking received – not yet confirmed [${row.reference}]`,
    html: wrap('Booking received', `
      <p>Hi ${e(row.guest_name)}, thank you for booking. Your booking is <strong>not yet confirmed</strong>. The dates are held for you until payment is verified.</p>
      ${summary(row)}
      ${priceBlock(row)}
      ${line('Total', e(money(row.final_price)))}
      ${line('Required deposit', e(money(row.required_deposit)))}
      ${row.expires_at ? line('Hold expires', e(formatManilaDateTime(row.expires_at))) : ''}
      <p>Send the deposit to:</p>${pay.join('')}
      ${pass}${contactBlock(acc)}`),
  };
}

function guestInquiry(row) {
  const acc = parseAccounts(row.payment_accounts_json);
  return {
    subject: `Event inquiry received [${row.reference}]`,
    html: wrap('Event inquiry received', `
      <p>Hi ${e(row.guest_name)}, we received your event inquiry. The owner will contact you to finalise the quotation.</p>
      ${summary(row)}${contactBlock(acc)}`),
  };
}

function guestExpired(row) {
  const acc = parseAccounts(row.payment_accounts_json);
  return {
    subject: `Your booking hold has expired [${row.reference}]`,
    html: wrap('Booking hold expired', `
      <p>Hi ${e(row.guest_name)}, the hold on your booking expired because we did not receive the deposit in time. The dates are open again.</p>
      ${summary(row)}${contactBlock(acc)}`),
  };
}

function guestTracker(row, { siteUrl, gatepassCode }) {
  const link = gatepassCode ? `${siteUrl}/track?code=${gatepassCode}` : null;
  return {
    subject: `Your booking link [${row.reference}]`,
    html: wrap('Your booking link', `
      <p>Hi ${e(row.guest_name)}, here is the link to your booking.</p>
      ${summary(row)}
      ${link ? `<p><a href="${e(link)}">Open your booking</a></p>` : ''}`),
  };
}

function ownerBody(row, siteUrl, headline, extra = '') {
  return wrap(headline, `
    ${summary(row)}
    ${extra}
    ${line('Status', e(row.status))}
    ${line('Phone', e(row.guest_phone))}
    ${line('Email', e(row.guest_email))}
    ${line('Original price', e(money(row.original_price)))}
    ${line('Discount', e(money(row.discount_amount)))}
    ${line('Final price', e(money(row.final_price)))}
    ${line('Required deposit', e(money(row.required_deposit)))}
    <p><a href="${e(`${siteUrl}/portal`)}">Open the portal</a></p>`);
}

export function renderEmail(kind, row, { siteUrl = '', gatepassCode = null } = {}) {
  switch (kind) {
    case KINDS.GUEST_RECEIVED: return guestReceived(row, { siteUrl, gatepassCode });
    case KINDS.GUEST_INQUIRY: return guestInquiry(row);
    case KINDS.GUEST_EXPIRED: return guestExpired(row);
    case KINDS.GUEST_TRACKER_LINK: return guestTracker(row, { siteUrl, gatepassCode });
    case KINDS.OWNER_NEW_BOOKING: {
      const isEvent = row.category === 'events';
      return {
        subject: `${isEvent ? 'New event inquiry' : 'New booking'} ${row.reference} – ${row.package_name}`,
        html: ownerBody(row, siteUrl, isEvent ? 'New event inquiry' : 'New booking'),
      };
    }
    case KINDS.OWNER_EXPIRED:
      return { subject: `Expired: ${row.reference}`, html: ownerBody(row, siteUrl, 'Booking expired') };
    case KINDS.GUEST_CONFIRMED: return guestConfirmed(row, { siteUrl, gatepassCode });
    case KINDS.OWNER_CONFIRMED:
      return { subject: `Confirmed: ${row.reference}`, html: ownerBody(row, siteUrl, 'Booking confirmed') };
    case KINDS.GUEST_CANCELLED: return guestCancelled(row);
    case KINDS.OWNER_CANCELLED:
      return { subject: `Cancelled: ${row.reference}`, html: ownerBody(row, siteUrl, 'Booking cancelled', row.cancel_reason ? line('Reason', e(row.cancel_reason)) : '') };
    case KINDS.GUEST_PAYMENT: return guestPayment(row);
    case KINDS.OWNER_PAYMENT: {
      const refund = row.payment_kind === 'REFUND';
      return {
        subject: `${refund ? 'Refund' : 'Payment'} ${money(row.payment_amount)}: ${row.reference}`,
        html: ownerBody(row, siteUrl, refund ? 'Refund recorded' : 'Payment recorded', paymentLines(row)),
      };
    }
    case KINDS.GUEST_REMINDER: return guestReminder(row, { siteUrl, gatepassCode });
    case KINDS.GUEST_REVIEW: return guestReview(row);
    default:
      throw new Error(`Unknown email kind: ${kind}`);
  }
}
