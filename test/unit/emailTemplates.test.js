import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KINDS, escapeHtml, renderEmail } from '../../functions/lib/emailTemplates.js';

const accounts = JSON.stringify({
  gcashNumber: '0917-111-2222', gcashAccountName: 'Juan Forts', bdoNumber: '0098-7654-3210',
  bdoAccountName: 'Forts Resort', contactPhone: '0999-888-7777', facebookUrl: 'https://facebook.com/forts',
});
const row = (over = {}) => ({
  reference: 'FORTS-123456', status: 'PENDING', category: 'resort', package_name: '22-Hour Stay (Up to 8 Guests)',
  check_in_date: '2026-12-10', check_out_date: '2026-12-12', check_in_time: '14:00', check_out_time: '12:00', nights: 2,
  guest_name: '<script>alert(1)</script>', guest_email: 'g@example.com', guest_phone: '0917-000-0000', guest_count: 8,
  customer_remarks: '<a href="x">hi</a>', internal_notes: 'SECRET-NOTE',
  original_price: 20000, discount_amount: 2000, final_price: 17998, required_deposit: 8499,
  expires_at: '2026-12-05T06:00:00.000Z', payment_accounts_json: accounts,
  payment_kind: 'PAYMENT', payment_amount: 1500, payment_method: 'GCASH', payment_paid_on: '2026-12-04', ...over,
});
const opts = { siteUrl: 'https://theforts.pages.dev', gatepassCode: 'FORTS-482910' };
const ALL = Object.values(KINDS);

test('KINDS and escapeHtml', () => {
  assert.deepEqual(Object.keys(KINDS).sort(), ['GUEST_CANCELLED', 'GUEST_CONFIRMED', 'GUEST_EXPIRED', 'GUEST_INQUIRY', 'GUEST_PAYMENT', 'GUEST_RECEIVED', 'GUEST_REMINDER', 'GUEST_REVIEW', 'GUEST_TRACKER_LINK', 'OWNER_CANCELLED', 'OWNER_CONFIRMED', 'OWNER_EXPIRED', 'OWNER_NEW_BOOKING', 'OWNER_PAYMENT']);
  assert.equal(escapeHtml(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;');
  assert.equal(escapeHtml(null), '');
});

test('guest text escaped and internal notes never appear in any kind', () => {
  for (const kind of ALL) {
    const { html } = renderEmail(kind, row(), opts);
    assert.ok(!html.includes('<script>alert(1)'), kind);
    assert.ok(!html.includes('<a href="x">'), kind);
    assert.ok(!html.includes('SECRET-NOTE'), kind);
    assert.ok(html.includes('FORTS-123456') && html.includes('22-Hour Stay') && html.includes('Dec 10, 2026')
      && html.includes('2:00 PM') && html.includes('12:00 NN'), kind);
    assert.match(html, /\b8\b/, kind);
  }
  assert.ok(renderEmail(KINDS.GUEST_RECEIVED, row(), opts).html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(renderEmail(KINDS.OWNER_NEW_BOOKING, row(), opts).html.includes('&lt;a href=&quot;x&quot;&gt;'));
});

test('GUEST_RECEIVED content', () => {
  const { html } = renderEmail(KINDS.GUEST_RECEIVED, row(), opts);
  assert.ok(html.includes('FORTS-482910'));
  assert.ok(html.includes('https://theforts.pages.dev/track?code=FORTS-482910'));
  assert.ok(html.includes('₱8,499'));
  assert.ok(/not yet confirmed/i.test(html));
  assert.ok(html.includes('Dec 5, 2026 2:00 PM'));
  assert.ok(html.includes('0917-111-2222') && html.includes('0098-7654-3210'));
});

test('GUEST_RECEIVED hides the seeded placeholder BDO number', () => {
  const placeholder = JSON.stringify({ ...JSON.parse(accounts), bdoNumber: '0012-3456-7890' });
  const { html } = renderEmail(KINDS.GUEST_RECEIVED, row({ payment_accounts_json: placeholder }), opts);
  assert.ok(!html.includes('0012-3456-7890'));
});

test('no code means no track link', () => {
  const { html } = renderEmail(KINDS.GUEST_RECEIVED, row(), { ...opts, gatepassCode: null });
  assert.ok(!html.includes('/track'));
  assert.ok(!html.includes('FORTS-482910'));
});

test('owner emails carry contact, prices and portal link', () => {
  const { html } = renderEmail(KINDS.OWNER_NEW_BOOKING, row(), opts);
  assert.ok(html.includes('0917-000-0000') && html.includes('g@example.com'));
  assert.ok(html.includes('₱17,998') && html.includes('₱2,000'));
  assert.ok(html.includes('https://theforts.pages.dev/portal'));
});

test('subjects are exact', () => {
  const s = (k, r = row()) => renderEmail(k, r, opts).subject;
  assert.equal(s(KINDS.GUEST_RECEIVED), 'Booking received – not yet confirmed [FORTS-123456]');
  assert.equal(s(KINDS.GUEST_INQUIRY), 'Event inquiry received [FORTS-123456]');
  assert.equal(s(KINDS.GUEST_EXPIRED), 'Your booking hold has expired [FORTS-123456]');
  assert.equal(s(KINDS.GUEST_TRACKER_LINK), 'Your booking link [FORTS-123456]');
  assert.equal(s(KINDS.OWNER_NEW_BOOKING), 'New booking FORTS-123456 – 22-Hour Stay (Up to 8 Guests)');
  assert.equal(s(KINDS.OWNER_NEW_BOOKING, row({ category: 'events', package_name: 'Events' })), 'New event inquiry FORTS-123456 – Events');
  assert.equal(s(KINDS.OWNER_EXPIRED), 'Expired: FORTS-123456');
});

const money3 = { amount_paid: 1500, onsite_addons_total: 500, final_price: 17998, cancel_reason: '<a href=x>',
  payment_kind: 'PAYMENT', payment_amount: 1500, payment_method: 'GCASH', payment_paid_on: '2026-12-04' };

test('new kinds: exact subjects and money lines', () => {
  const r = row(money3);
  const sub = (k, o = r) => renderEmail(k, o, opts).subject;
  assert.equal(sub(KINDS.GUEST_CONFIRMED), 'Booking confirmed [FORTS-123456]');
  assert.equal(sub(KINDS.OWNER_CONFIRMED), 'Confirmed: FORTS-123456');
  assert.equal(sub(KINDS.GUEST_CANCELLED), 'Booking cancelled [FORTS-123456]');
  assert.equal(sub(KINDS.OWNER_CANCELLED), 'Cancelled: FORTS-123456');
  assert.equal(sub(KINDS.GUEST_PAYMENT), 'Payment received [FORTS-123456]');
  assert.equal(sub(KINDS.GUEST_PAYMENT, { ...r, payment_kind: 'REFUND' }), 'Refund recorded [FORTS-123456]');
  assert.equal(sub(KINDS.OWNER_PAYMENT), 'Payment ₱1,500: FORTS-123456');
  assert.equal(sub(KINDS.OWNER_PAYMENT, { ...r, payment_kind: 'REFUND' }), 'Refund ₱1,500: FORTS-123456');
  assert.equal(sub(KINDS.GUEST_REMINDER), 'See you tomorrow [FORTS-123456]');
  assert.equal(sub(KINDS.GUEST_REVIEW), 'Thank you for staying with us [FORTS-123456]');
  // balance = 17998 + 500 - 1500
  for (const k of [KINDS.GUEST_CONFIRMED, KINDS.GUEST_PAYMENT, KINDS.GUEST_REMINDER]) {
    const { html } = renderEmail(k, r, opts);
    assert.ok(html.includes('FORTS-123456') && html.includes('₱16,998'), k);
  }
  const pay = renderEmail(KINDS.GUEST_PAYMENT, r, opts).html;
  assert.ok(pay.includes('₱1,500') && pay.includes('GCASH') && pay.includes('Dec 4, 2026') && pay.includes('₱18,498'));
  const conf = renderEmail(KINDS.GUEST_CONFIRMED, r, opts).html;
  assert.ok(conf.includes('show this at the gate'));
  // Part B: the same price lines as the portal and tracker, then final, paid, balance
  const lined = { ...r, base_amount: 19998, promo_code: 'FORTSEARLY10', nights: 2,
    extras_json: JSON.stringify({ includedRooms: [], addonLines: [{ label: 'Charcoal', qty: 3, per: 'stay', nights: 1, amount: 60 }] }) };
  const c2 = renderEmail(KINDS.GUEST_CONFIRMED, lined, opts).html;
  for (const s of ['Package (2 nights):</strong> ₱19,998', 'Promo FORTSEARLY10 (package only):</strong> −₱2,000', 'Charcoal × 3:</strong> ₱60',
    'Final price:</strong> ₱17,998', 'Paid:</strong> ₱1,500']) assert.ok(c2.includes(s), s);
  assert.ok(renderEmail(KINDS.GUEST_RECEIVED, lined, opts).html.includes('Charcoal × 3:</strong> ₱60'));
  const owner = renderEmail(KINDS.OWNER_PAYMENT, r, opts).html;
  assert.ok(owner.includes('Payment recorded'));
  for (const s of ['Amount:</strong> ₱1,500', 'Method:</strong> GCASH', 'Date:</strong> Dec 4, 2026']) assert.ok(owner.includes(s), s);
  const review = renderEmail(KINDS.GUEST_REVIEW, r, opts).html;
  assert.ok(review.includes('https://www.google.com/maps/search/?api=1&amp;query=The+Forts+Riverside+Private+Resort+Bustos+Bulacan'));
  assert.ok(review.includes('https://www.facebook.com/theforts.ph/reviews'));
});

test('guest text is escaped in new kinds', () => {
  for (const k of [KINDS.GUEST_CANCELLED, KINDS.OWNER_CANCELLED]) {
    const { html } = renderEmail(k, row({ ...money3, guest_name: '<script>x</script>' }), opts);
    assert.ok(!html.includes('<script>x') && !html.includes('<a href=x>'), k);
    assert.ok(html.includes('&lt;a href=x&gt;') && html.includes('&lt;script&gt;x&lt;/script&gt;'), k);
  }
  assert.ok(renderEmail(KINDS.GUEST_CANCELLED, row(money3), opts).html.includes('0999-888-7777'));
});

test('confirmed and reminder show the gatepass', () => {
  for (const k of [KINDS.GUEST_CONFIRMED, KINDS.GUEST_REMINDER]) {
    const { html } = renderEmail(k, row(money3), opts);
    assert.ok(html.includes('FORTS-482910') && html.includes('/track?code=FORTS-482910'), k);
  }
});

test('gatepass emails embed the hosted QR image; others have no image', () => {
  const { html } = renderEmail(KINDS.GUEST_CONFIRMED, row(), opts);
  assert.ok(html.includes('<img src="https://theforts.pages.dev/api/public/qr.png?code=FORTS-482910"'));
  assert.ok(html.includes('alt="Gatepass QR code for FORTS-482910"') && html.includes('Your gatepass<'));
  assert.ok(!renderEmail(KINDS.GUEST_EXPIRED, row(), opts).html.includes('<img'));
});
