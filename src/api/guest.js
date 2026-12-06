import { slotKeysFor } from '../../functions/lib/blocks.js';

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

export const isSlotFree = (taken, timeSlot, checkInDate, nights = 1) =>
  !slotKeysFor(timeSlot, checkInDate, nights).some((k) => taken.has(k));

// Whole-day view for the calendar before the guest picks an occasion: which resort schedules are still free.
const RESORT_MODES = ['overnight', 'day', 'night'];
export function dayAvailability(taken, date) {
  const modes = RESORT_MODES.filter((m) => isSlotFree(taken, m, date));
  return { state: modes.length === RESORT_MODES.length ? 'free' : modes.length ? 'partial' : 'full', modes };
}

export function bookingRequest(sel) {
  // Event inquiries carry only their duration: no resort extras, no promo (server prices them).
  const extras = sel.isEvent
    ? { eventDuration: sel.eventDuration }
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

export const eventDurationHours = (label) => parseInt(label, 10);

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
