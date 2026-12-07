import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  statusLabel, toTrackerBooking, isSlotFree, bookingRequest, eventPlan, EVENT_CHOICES, CUSTOM_EVENT, EVENT_TIME_OPTIONS,
  remarksFor, trackerCodeFromSearch, compressToLimit, dayAvailability
} from '../../src/api/guest.js';

test('statusLabel', () => {
  assert.equal(statusLabel('PENDING', 'resort'), 'Reserved');
  assert.equal(statusLabel('PENDING', 'events'), 'Inquiry');
  assert.equal(statusLabel('CONFIRMED', 'resort'), 'Booked');
  assert.equal(statusLabel('CANCELLED', 'resort'), 'Canceled');
  assert.equal(statusLabel('EXPIRED', 'resort'), 'Expired');
});

const track = {
  reference: 'FORTS-482910', status: 'CONFIRMED', packageName: 'Overnight', category: 'resort',
  timeSlot: 'overnight', checkInDate: '2026-12-05', checkOutDate: '2026-12-06',
  checkInTime: '2:00 PM', checkOutTime: '12:00 PM', nights: 1, guestName: 'Ana', guestCount: 4,
  roomTierName: 'Deluxe',
  breakdown: { baseAmount: 1, upgradeAmount: 0, extrasAmount: 0, originalPrice: 5000, discountAmount: 0, finalPrice: 5000, requiredDeposit: 2500, lines: [{ kind: 'package', label: 'Package', amount: 5000 }] },
  prep: { rooms: ['THE VISTA'], extraRooms: [], addons: [] },
  promoCode: null, amountPaid: 2500, balance: 2500, paymentStatus: 'PARTIAL', expiresAt: null,
  gatepassCode: 'GP1', waiverSignedAt: '2026-12-05T01:00:00Z', waiverSignerName: 'Ana', receiptsUploaded: 0
};
test('toTrackerBooking', () => {
  const b = toTrackerBooking(track);
  assert.deepEqual(b, {
    booking_id: 'FORTS-482910', status: 'Booked', raw_status: 'CONFIRMED', category: 'resort',
    package_name: 'Overnight', check_in_date: '2026-12-05', check_in_time: '2:00 PM',
    check_out_date: '2026-12-06', check_out_time: '12:00 PM', guest_name: 'Ana', guest_count: 4,
    room_tier_name: 'Deluxe', price_lines: [{ kind: 'package', label: 'Package', amount: 5000 }], prep: { rooms: ['THE VISTA'], extraRooms: [], addons: [] }, total_rate: 5000, down_payment_50: 2500, balance: 2500, amount_paid: 2500,
    arrival_balance: 2500, has_receipt: false, waiver_signed_at: '2026-12-05T01:00:00Z', waiver_signer_name: 'Ana', gatepass_code: 'GP1'
  });
  assert.equal(toTrackerBooking({ ...track, receiptsUploaded: 2 }).has_receipt, true);
});

test('toTrackerBooking arrival_balance excludes the unpaid deposit', () => {
  const t = (amountPaid, balance) => toTrackerBooking({ ...track, amountPaid, balance }).arrival_balance;
  assert.equal(t(0, 5000), 2500);
  assert.equal(t(2500, 2500), 2500);
  assert.equal(t(5000, 0), 0);
});

test('isSlotFree', () => {
  assert.equal(isSlotFree(new Set(['2026-12-06:AM']), 'overnight', '2026-12-05', 1), false);
  assert.equal(isSlotFree(new Set(['2026-12-05:NT']), 'day', '2026-12-05'), true);
  assert.equal(isSlotFree(new Set(['2026-12-05:AM']), 'night', '2026-12-05'), true);
  assert.equal(isSlotFree(new Set(['2026-12-05:NT']), 'event', '2026-12-05'), false);
});

const sel = { packageId: 'p1', isEvent: false, checkInDate: '2026-12-05', nights: 2, guestCount: 4,
  rooms: ['room-vista'], addons: { charcoal: 2 }, extendedHours: 1,
  eventExtras: { eventDuration: 8 }, promoCode: '  ' };
test('bookingRequest', () => {
  const ev = bookingRequest({ ...sel, isEvent: true, promoCode: ' X1 ' });
  assert.equal('roomTierLevel' in ev, false);
  assert.deepEqual(ev.extras, { eventDuration: 8 });
  assert.equal('promoCode' in ev, false);
  assert.equal(ev.nights, 1);
  const r = bookingRequest(sel);
  assert.equal('eventDuration' in r.extras, false);
  assert.deepEqual(bookingRequest({ ...sel, isEvent: true, eventExtras: { eventStart: '15:00', eventEnd: '09:00' } }).extras, { eventStart: '15:00', eventEnd: '09:00' });
  assert.equal('roomTierLevel' in r, false);
  assert.equal('promoCode' in r, false);
  assert.deepEqual(r.extras, { rooms: ['room-vista'], addons: { charcoal: 2 }, extendedHours: 1 });
});

test('dayAvailability: free, partly booked (with what is left) or fully booked', () => {
  assert.deepEqual(dayAvailability(new Set(), '2026-12-05'), { state: 'free', modes: ['overnight', 'day', 'night'] });
  // A day tour that morning leaves the night free (overnight starts 2 PM so it stays free too).
  assert.deepEqual(dayAvailability(new Set(['2026-12-05:AM']), '2026-12-05'), { state: 'partial', modes: ['overnight', 'night'] });
  // Last night's overnight runs into this morning: only the night tour is left.
  assert.deepEqual(dayAvailability(new Set(['2026-12-05:AM', '2026-12-05:PM']), '2026-12-05'), { state: 'partial', modes: ['night'] });
  assert.deepEqual(dayAvailability(new Set(['2026-12-05:AM', '2026-12-05:PM', '2026-12-05:NT']), '2026-12-05'), { state: 'full', modes: [] });
});

test('event choices are 8, 12 and 22 hours from 9 AM, plus custom', () => {
  assert.deepEqual(EVENT_CHOICES.map((c) => [c.hours, c.start, c.end]), [[8, '09:00', '17:00'], [12, '09:00', '21:00'], [22, '09:00', '07:00']]);
  assert.equal(EVENT_TIME_OPTIONS.length, 48);
  assert.deepEqual(EVENT_TIME_OPTIONS[0], { value: '00:00', label: '12:00 AM' });
  assert.deepEqual(EVENT_TIME_OPTIONS[31], { value: '15:30', label: '3:30 PM' });
});

test('eventPlan: preset and custom times, next day, length limits', () => {
  const p22 = eventPlan(EVENT_CHOICES[2].label, '', '', '2026-12-08');
  assert.deepEqual([p22.hours, p22.nextDay, p22.checkOutDate, p22.valid], [22, true, '2026-12-09', true]);
  assert.deepEqual(p22.extras, { eventDuration: 22 });
  assert.equal(p22.label, '22 Hours (9:00 AM – 7:00 AM next day)');
  const c = eventPlan(CUSTOM_EVENT, '15:30', '09:00', '2026-12-08');
  assert.deepEqual([c.hours, c.nextDay, c.checkOutDate, c.end, c.valid], [17.5, true, '2026-12-09', '09:00', true]);
  assert.deepEqual(c.extras, { eventStart: '15:30', eventEnd: '09:00' });
  assert.equal(c.label, 'Custom 17.5 Hours (3:30 PM – 9:00 AM next day)');
  const sameDay = eventPlan(CUSTOM_EVENT, '10:00', '16:00', '2026-12-08');
  assert.deepEqual([sameDay.nextDay, sameDay.checkOutDate, sameDay.label], [false, '2026-12-08', 'Custom 6 Hours (10:00 AM – 4:00 PM)']);
  assert.equal(eventPlan(CUSTOM_EVENT, '09:00', '07:30', '2026-12-08').valid, false, 'over 22 hours');
  assert.equal(eventPlan(CUSTOM_EVENT, '09:00', '09:30', '2026-12-08').valid, false, 'under 1 hour');
  assert.equal(eventPlan(CUSTOM_EVENT, '09:00', '09:00', '2026-12-08').valid, false);
  assert.equal(eventPlan(EVENT_CHOICES[0].label, '', '', '').checkOutDate, '', 'no date picked yet');
});

test('isSlotFree for an event that runs into the next morning', () => {
  const taken = new Set(['2026-12-09:AM']);
  assert.equal(isSlotFree(taken, 'event', '2026-12-08', 1, '2026-12-09', '07:00'), false);
  assert.equal(isSlotFree(taken, 'event', '2026-12-08', 1, '2026-12-09', '04:30'), true);
});

test('remarksFor', () => {
  assert.equal(remarksFor({ paymentRef: 'GC123', notes: 'hello' }), 'Payment ref: GC123 | hello');
  assert.equal(
    remarksFor({ paymentRef: 'GC1', eventLabel: '8 Hours', notes: 'hi' }),
    'Payment ref: GC1 | Event duration: 8 Hours | hi'
  );
  assert.equal(remarksFor({ eventLabel: '8 Hours' }), 'Event duration: 8 Hours');
  assert.equal(remarksFor({ paymentRef: '', eventLabel: '', notes: ' ' }), undefined);
});

test('trackerCodeFromSearch', () => {
  assert.equal(trackerCodeFromSearch('?code=forts-482910'), 'FORTS-482910');
  assert.equal(trackerCodeFromSearch('?ref=FORTS-1'), 'FORTS-1');
  assert.equal(trackerCodeFromSearch('?ref=FORTS-1&code=forts-2'), 'FORTS-2');
  assert.equal(trackerCodeFromSearch(''), '');
});

test('compressToLimit', async () => {
  const calls = [];
  const ok = await compressToLimit(async (s, q) => { calls.push([s, q]); return { size: calls.length === 2 ? 100 : 999 }; }, 150);
  assert.equal(ok.size, 100);
  assert.deepEqual(calls, [[1600, 0.8], [1600, 0.6]]);
  let n = 0;
  assert.equal(await compressToLimit(async () => { n++; return { size: 999 }; }, 150), null);
  assert.equal(n, 5);
  assert.equal(await compressToLimit(async () => ({ size: 153600 })) !== null, true);
  assert.equal(await compressToLimit(async () => ({ size: 153601 })), null);
});
