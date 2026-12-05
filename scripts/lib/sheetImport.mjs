// Sheet records -> import plan (Plan 7a; spec §15 mapping, §18 migrated payments). Pure; no I/O.
import { addDays, manilaToday } from '../../functions/lib/dates.js';
import { normalizeGatepassCode } from '../../functions/lib/gatepass.js';
import { normalizePhone } from '../../functions/lib/phone.js';
import { slotKeysFor } from '../../functions/lib/blocks.js';
import { paymentStatusFor } from '../../functions/lib/money.js';
import { v } from '../../functions/lib/validate.js';
import { parseSheetDate, parseSheetTimestamp, parseMoney, extractPaymentRef } from './sheetParse.mjs';

const STATUSES = { reserved: 'Reserved', booked: 'Booked', done: 'Done', inquiry: 'Inquiry', canceled: 'Canceled', cancelled: 'Canceled' };
const HOLD_MS = 24 * 3600 * 1000;
const manilaIso = (dateKey, hhmm) => new Date(Date.parse(`${dateKey}T${hhmm}:00+08:00`)).toISOString();
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

function money(raw, column, warnings) {
  const n = parseMoney(raw);
  if (n !== null) return n;
  warnings.push(raw === '' ? `${column} is blank; used 0` : `${column} "${raw}" is not an amount; used 0`);
  return 0;
}

// One record -> ImportRow, or { reason } when a key field is unusable.
function mapRecord({ file, line, cells: c }, pkgById, now) {
  const reference = normalizeGatepassCode(c.BookingID);
  if (!reference) return { reason: `BookingID "${c.BookingID}" is not a FORTS-###### reference` };
  const sheetStatus = STATUSES[c.Status.toLowerCase()];
  if (!sheetStatus) return { reason: `unknown Status "${c.Status}"` };
  const pkg = pkgById.get(c.PackageID);
  if (!pkg) return { reason: `unknown PackageID "${c.PackageID}"` };
  const checkInDate = parseSheetDate(c.CheckInDate);
  if (!checkInDate) return { reason: `CheckInDate "${c.CheckInDate}" is not a date` };

  const warnings = [];
  let nights = 1;
  let checkOutDate;
  if (pkg.time_slot === 'overnight') {
    const out = parseSheetDate(c.CheckOutDate);
    const occupied = c.OccupiedDates.split(',').map(parseSheetDate).filter(Boolean).length;
    if (out && daysBetween(checkInDate, out) >= 1) nights = daysBetween(checkInDate, out);
    else if (occupied >= 1) nights = occupied;
    else warnings.push('could not tell the number of nights; used 1');
    checkOutDate = addDays(checkInDate, nights);
  } else {
    checkOutDate = pkg.time_slot === 'night' ? addDays(checkInDate, 1) : checkInDate;
  }

  let createdAt = parseSheetTimestamp(c.Timestamp);
  const timeKnown = !!createdAt;
  if (!createdAt) {
    createdAt = manilaIso(checkInDate, '00:00');
    warnings.push(`Timestamp "${c.Timestamp}" is not a date and time; used the check-in date`);
  }

  let guestCount = 1;
  if (/^\d+$/.test(c.GuestCount) && Number(c.GuestCount) >= 1) guestCount = Number(c.GuestCount);
  else warnings.push(`GuestCount "${c.GuestCount}" is not a number; used 1`);
  let guestPhone = normalizePhone(c.GuestPhone);
  if (!guestPhone) {
    guestPhone = c.GuestPhone;
    warnings.push(c.GuestPhone ? `GuestPhone "${c.GuestPhone}" is not a PH mobile number; kept as typed` : 'GuestPhone is blank');
  }
  // Same rule as the v2 booking form, so the mailer never gets an address it will refuse.
  let guestEmail = null;
  try { if (c.GuestEmail.trim()) guestEmail = v.email(c.GuestEmail, 'GuestEmail'); } catch {
    warnings.push(`GuestEmail "${c.GuestEmail}" is not an email; left empty`);
  }

  const totalRate = money(c.TotalRate, 'TotalRate', warnings);
  const deposit = money(c.DownPayment50, 'DownPayment50', warnings);
  const amountPaid = sheetStatus === 'Booked' ? Math.min(deposit, totalRate) : sheetStatus === 'Done' ? totalRate : 0;

  const row = {
    reference, sheetStatus, status: null, packageId: pkg.id, category: pkg.category, timeSlot: pkg.time_slot,
    checkInDate, checkOutDate, checkInTime: pkg.check_in_time, checkOutTime: pkg.check_out_time, nights,
    guestName: c.GuestName.replace(/\s+/g, ' ').trim(), guestEmail, guestPhone, guestCount, customerRemarks: c.Notes || null,
    totalRate, deposit, amountPaid, paymentStatus: paymentStatusFor(amountPaid, totalRate), paymentRef: extractPaymentRef(c.Notes),
    createdAt, expiresAt: null, confirmedAt: null, cancelledAt: null, cancelReason: null, completedAt: null,
    slotKeys: [], warnings, file, line,
  };
  if (sheetStatus === 'Reserved') {
    // Unknown start: hold from the import, else a check-in-midnight start would block the dates until the stay.
    const expires = new Date((timeKnown ? Date.parse(createdAt) : now.getTime()) + HOLD_MS);
    if (!timeKnown) warnings.push('hold runs 24 h from the import because the Timestamp could not be read');
    if (expires > now) Object.assign(row, { status: 'PENDING', expiresAt: expires.toISOString() });
    else row.status = 'EXPIRED';
  } else if (sheetStatus === 'Inquiry') row.status = 'PENDING';
  else if (sheetStatus === 'Canceled') Object.assign(row, { status: 'CANCELLED', cancelledAt: createdAt, cancelReason: 'migrated, original status Canceled' });
  else {
    Object.assign(row, { status: 'CONFIRMED', confirmedAt: createdAt });
    // Done means the stay finished: show it as Completed in the dashboard, not as overdue.
    if (sheetStatus === 'Done') row.completedAt = manilaIso(checkOutDate, pkg.check_out_time);
  }
  return row;
}

export function planImport(records, { packages, now }) {
  const pkgById = new Map(packages.map((p) => [p.id, p]));
  const unparseable = [];
  const duplicates = [];
  const kept = new Map(); // reference -> row; Map keeps first-insertion order, so re-set after delete for "last wins" order
  for (const rec of records) {
    const r = mapRecord(rec, pkgById, now);
    if (r.reason) { unparseable.push({ file: rec.file, line: rec.line, reason: r.reason }); continue; }
    const prev = kept.get(r.reference);
    if (prev) {
      duplicates.push({ reference: r.reference, kept: { file: r.file, line: r.line }, dropped: { file: prev.file, line: prev.line } });
      kept.delete(r.reference);
    }
    kept.set(r.reference, r);
  }
  const rows = [...kept.values()];

  // Future active bookings claim blocks; the earlier booking keeps a contested block, the later claims none.
  const today = manilaToday(now);
  const conflicts = [];
  const held = new Map();
  const claimants = rows
    .filter((r) => (r.status === 'PENDING' || r.status === 'CONFIRMED') && r.checkOutDate >= today)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.reference < b.reference ? -1 : 1));
  for (const r of claimants) {
    const keys = slotKeysFor(r.timeSlot, r.checkInDate, r.nights);
    const taken = keys.filter((k) => held.has(k));
    if (taken.length) {
      for (const slotKey of taken) conflicts.push({ reference: r.reference, slotKey, heldBy: held.get(slotKey) });
      continue;
    }
    for (const k of keys) held.set(k, r.reference);
    r.slotKeys = keys;
  }
  return { rows, conflicts, unparseable, duplicates };
}
