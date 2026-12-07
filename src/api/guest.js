import { slotKeysFor, spanHours } from '../../functions/lib/blocks.js';
import { addDays } from '../../functions/lib/dates.js';

const LABELS = { CONFIRMED: 'Booked', CANCELLED: 'Canceled', EXPIRED: 'Expired' };
export const statusLabel = (status, category) =>
  status === 'PENDING' ? (category === 'events' ? 'Inquiry' : 'Reserved') : (LABELS[status] ?? status);

export function toTrackerBooking(t) {
  return {
    booking_id: t.reference,
    status: statusLabel(t.status, t.category),
    raw_status: t.status,
    category: t.category,
    package_name: t.packageName,
    check_in_date: t.checkInDate,
    check_in_time: t.checkInTime,
    check_out_date: t.checkOutDate,
    check_out_time: t.checkOutTime,
    guest_name: t.guestName,
    guest_count: t.guestCount,
    room_tier_name: t.roomTierName,
    price_lines: t.breakdown.lines || [],
    prep: t.prep || null,
    total_rate: t.breakdown.finalPrice,
    down_payment_50: t.breakdown.requiredDeposit,
    balance: t.balance,
    arrival_balance: Math.max(0, t.balance - Math.max(0, t.breakdown.requiredDeposit - t.amountPaid)),
    amount_paid: t.amountPaid,
    has_receipt: t.receiptsUploaded > 0,
    waiver_signed_at: t.waiverSignedAt,
    waiver_signer_name: t.waiverSignerName,
    gatepass_code: t.gatepassCode
  };
}

export const isSlotFree = (taken, timeSlot, checkInDate, nights = 1, checkOutDate = null, checkOutTime = null) =>
  !slotKeysFor(timeSlot, checkInDate, nights, checkOutDate, checkOutTime).some((k) => taken.has(k));

// Whole-day view for the calendar before the guest picks an occasion: which resort schedules are still free.
const RESORT_MODES = ['overnight', 'day', 'night'];
export function dayAvailability(taken, date) {
  const modes = RESORT_MODES.filter((m) => isSlotFree(taken, m, date));
  return { state: modes.length === RESORT_MODES.length ? 'free' : modes.length ? 'partial' : 'full', modes };
}

export function bookingRequest(sel) {
  // Event inquiries carry only their duration: no resort extras, no promo (server prices them).
  const extras = sel.isEvent
    ? sel.eventExtras
    : { rooms: sel.rooms, addons: sel.addons, extendedHours: sel.extendedHours };
  const body = {
    packageId: sel.packageId,
    checkInDate: sel.checkInDate,
    nights: sel.isEvent ? 1 : sel.nights,
    guestCount: sel.guestCount,
    extras
  };
  const promo = (sel.promoCode || '').trim();
  if (promo && !sel.isEvent) body.promoCode = promo;
  return body;
}

// Event times (the server's EVENT_DURATIONS presets, plus custom start/end up to 22 hours).
export const EVENT_CHOICES = [
  { label: '8 Hours (9:00 AM – 5:00 PM)', hours: 8, start: '09:00', end: '17:00' },
  { label: '12 Hours (9:00 AM – 9:00 PM)', hours: 12, start: '09:00', end: '21:00' },
  { label: '22 Hours (9:00 AM – 7:00 AM next day)', hours: 22, start: '09:00', end: '07:00' },
];
export const CUSTOM_EVENT = 'Custom Hours';
export const MAX_EVENT_HOURS = 22;

const timeText = (t) => {
  const h = Number(t.slice(0, 2));
  return `${h % 12 || 12}:${t.slice(3, 5)} ${h < 12 ? 'AM' : 'PM'}`;
};
export const EVENT_TIME_OPTIONS = Array.from({ length: 48 }, (_, i) => {
  const value = `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`;
  return { value, label: timeText(value) };
});

// The picked event times for the page: what to send, the label to show, and the check-out the calendar checks.
export function eventPlan(choice, customStart, customEnd, checkInDate) {
  const preset = EVENT_CHOICES.find((c) => c.label === choice);
  const start = preset ? preset.start : customStart;
  const end = preset ? preset.end : customEnd;
  const hours = spanHours(start, end);
  const nextDay = end <= start;
  return {
    start, end, hours, nextDay,
    valid: hours >= 1 && hours <= MAX_EVENT_HOURS,
    checkOutDate: checkInDate ? (nextDay ? addDays(checkInDate, 1) : checkInDate) : '',
    label: preset ? preset.label : `Custom ${hours} Hours (${timeText(start)} – ${timeText(end)}${nextDay ? ' next day' : ''})`,
    extras: preset ? { eventDuration: preset.hours } : { eventStart: start, eventEnd: end },
  };
}

export function remarksFor({ paymentRef, eventLabel, notes }) {
  const parts = [
    paymentRef?.trim() && `Payment ref: ${paymentRef.trim()}`,
    eventLabel?.trim() && `Event duration: ${eventLabel.trim()}`,
    notes?.trim()
  ].filter(Boolean);
  return parts.length ? parts.join(' | ') : undefined;
}

export function trackerCodeFromSearch(search) {
  const p = new URLSearchParams(search);
  return (p.get('code') || p.get('ref') || '').trim().toUpperCase();
}

const TRIES = [[1600, 0.8], [1600, 0.6], [1200, 0.6], [1000, 0.5], [800, 0.45]];
export async function compressToLimit(encode, limit = 153600) {
  for (const [side, q] of TRIES) {
    const blob = await encode(side, q);
    if (blob.size <= limit) return blob;
  }
  return null;
}
