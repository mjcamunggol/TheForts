// Gate validation helpers (P4-D6). Pure verdict logic plus the one-statement pass lookup.
import { isOverdue } from './expiry.js';
import { ApiError } from './http.js';
import { hit } from './rateLimit.js';

const MANILA = (date, time) => Date.parse(`${date}T${time}:00+08:00`);

// Both ends are included; opens 2 h before check-in.
export function admissionWindow(row) {
  return {
    opensAt: new Date(MANILA(row.check_in_date, row.check_in_time) - 2 * 3600 * 1000).toISOString(),
    closesAt: new Date(MANILA(row.check_out_date, row.check_out_time)).toISOString(),
  };
}

export async function findPass(db, code) {
  return (await db.prepare(
    `SELECT b.*, p.name AS package_name, a.id AS admission_id, a.created_at AS admitted_at, a.guests_admitted, u.username AS admitted_by
     FROM bookings b JOIN packages p ON p.id = b.package_id
     LEFT JOIN gatepass_admissions a ON a.booking_id = b.id AND a.action = 'ACCEPTED' AND a.reversed_at IS NULL
     LEFT JOIN users u ON u.id = a.staff_user_id
     WHERE b.gatepass_code = ?`,
  ).bind(code).first()) ?? null;
}

export function verdictFor(row, nowIso) {
  if (!row) return 'NOT_FOUND';
  if (row.status === 'CANCELLED') return 'CANCELLED';
  if (row.status === 'EXPIRED' || isOverdue(row, nowIso)) return 'EXPIRED';
  if (row.status === 'PENDING') return 'NOT_CONFIRMED';
  if (row.admission_id) return 'ALREADY_ADMITTED';
  const { opensAt, closesAt } = admissionWindow(row);
  return nowIso < opensAt || nowIso > closesAt ? 'OUTSIDE_WINDOW' : 'OK';
}

// Shared by validate and accept: 60 gate actions per user per minute (1 statement).
export async function gateRateLimit(db, userId) {
  if (!(await hit(db, `gate:${userId}`, 60, 60)).allowed) throw new ApiError(429, 'RATE_LIMITED', 'Too many scans. Please wait a moment.');
}

export const admissionOut = (row) => ({ id: row.admission_id, staffUsername: row.admitted_by, at: row.admitted_at, guestsAdmitted: row.guests_admitted });
