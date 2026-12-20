import { formatPHP } from '../../utils/dateUtils.js';

export const REJECT_REASONS = ['Wrong date', 'More guests than booked', 'Balance not paid', 'Code not found', 'Other'];

export function outstandingOf(item) {
  if (item.money && typeof item.money.outstanding === 'number') return item.money.outstanding;
  return typeof item.collectible === 'number' ? item.collectible : null;
}

export function stayBadge(item) {
  if (item.completedAt) return { label: 'Completed', tone: 'done' };
  if (item.admission) return { label: `Arrived · ${item.admission.guestsAdmitted} guests`, tone: 'in' };
  return null;
}

export function payBadge(item) {
  const o = outstandingOf(item);
  if (o === null) return null;
  if (o <= 0) return { label: 'Paid', tone: 'ok' };
  const partial = item.money && item.money.amountPaid > 0;
  return { label: `${partial ? 'Partially paid · ' : ''}${formatPHP(o)} due`, tone: 'due' };
}

export function paidLine(item) {
  const o = outstandingOf(item);
  return item.completedAt && o > 0 && item.money && typeof item.money.amountPaid === 'number' ? `Paid ${formatPHP(item.money.amountPaid)} · ${formatPHP(o)} unpaid` : null;
}

// What staff call a booking: a confirmed stay is "Booked", a pending one "Reserved" (or "Event inquiry").
export function kindOf(b) {
  if (b.status === 'CANCELLED') return 'cancelled';
  if (b.status === 'EXPIRED') return 'expired';
  if (b.completedAt) return 'completed';
  if (b.status === 'CONFIRMED') return 'booked';
  return b.category === 'events' ? 'inquiry' : 'reserved';
}

export const KIND = {
  booked: { label: 'Booked', bar: '#047857', pill: 'bg-emerald-100 text-emerald-800' },
  reserved: { label: 'Reserved', bar: '#F59E0B', pill: 'bg-amber-100 text-amber-800' },
  inquiry: { label: 'Event inquiry', bar: '#3C6E91', pill: 'bg-sky-50 border border-sky-200 text-sky-900' },
  completed: { label: 'Completed', bar: '#94A3B8', pill: 'bg-sky-100 text-sky-800' },
  cancelled: { label: 'Cancelled', pill: 'bg-rose-100 text-rose-800' },
  expired: { label: 'Expired', pill: 'bg-slate-200 text-slate-700' },
};

// Pending bookings as a to-do: overdue holds, then holds by time left, then event inquiries (no expiry).
const checkedOut = (b, now) => b.status === 'CONFIRMED' && !b.completedAt
  && Date.parse(`${b.checkOutDate}T${b.checkOutTime}:00+08:00`) <= now;

// Pending bookings that need money or a price, plus stays past check-out still to be marked completed.
export function todoOf(items, now = Date.now()) {
  const left = (b) => (b.overdue ? -1 : b.expiresAt ? (Date.parse(b.expiresAt) - now) / 36e5 : Infinity);
  return items.filter((b) => b.status === 'PENDING' || checkedOut(b, now)).map((b) => {
    if (b.status === 'CONFIRMED') return { ...b, hoursLeft: Infinity, action: 'Stay ended · mark it completed', urgent: false, ended: true };
    const h = left(b);
    let action = 'Deposit due';
    if (b.overdue) action = 'Hold ended · confirm or cancel';
    else if (b.category === 'events' && b.money && !b.money.priceOverridden) action = 'Set the event price';
    else if (Number.isFinite(h)) action = `Deposit due · hold ends in ${h < 1 ? 'under 1h' : `${Math.floor(h)}h`}`;
    return { ...b, hoursLeft: h, action, urgent: h <= 18, ended: false };
  }).sort((a, b) => (a.hoursLeft - b.hoursLeft) || a.checkInDate.localeCompare(b.checkInDate));
}

export function completeWarning(item) {
  const o = outstandingOf(item);
  return o > 0 ? `${formatPHP(o)} is still unpaid. Complete anyway?` : null;
}

export function gateAmountError(text, due) {
  if (!/^\d+$/.test(text) || Number(text) < 1) return 'Enter an amount in whole pesos.';
  return Number(text) > due ? `The most you can record is ${formatPHP(due)}.` : null;
}

export const rejectReason = (chip, details) => {
  const d = (details || '').trim();
  return (d ? `${chip}: ${d}` : chip).slice(0, 500);
};

export function listQuery({ status, q, from, to, page } = {}) {
  const p = new URLSearchParams();
  if (status === 'COMPLETED') p.set('completed', '1');
  else if (status) p.set('status', status);
  if (q) p.set('q', q);
  if (from) p.set('from', from);
  if (to) p.set('to', to);
  if (page) p.set('page', String(page));
  const s = p.toString();
  return s ? `?${s}` : '';
}

// Walk-in add-ons waiting to be saved, per booking: { [ref]: { [itemKey]: qty } }. qty 0 removes the line; at most 50 (the API cap).
export function cartSet(cart, ref, itemKey, qty) {
  const lines = { ...cart[ref] };
  if (qty <= 0) delete lines[itemKey];
  else lines[itemKey] = Math.min(50, qty);
  const next = { ...cart, [ref]: lines };
  if (Object.keys(lines).length === 0) delete next[ref];
  return next;
}
