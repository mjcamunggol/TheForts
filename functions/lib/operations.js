// Arrivals, checklist and add-on/admission serializers (P4-D11, P4-D16).
import { can } from './permissions.js';
import { invalid } from './validate.js';

export const CHECKLIST_KEYS = ['pool_skimmed', 'rooms_ac_linens', 'cr_sanitized', 'karaoke_wifi', 'lpg_kitchen', 'checkout_inspection'];
export const FLOATER_STATUSES = ['none', 'held', 'refunded'];

export function parseChecklist(x) {
  if (x === null || typeof x !== 'object' || Array.isArray(x)) throw invalid('checklist', 'must be an object');
  for (const [k, val] of Object.entries(x)) {
    if (!CHECKLIST_KEYS.includes(k)) throw invalid('checklist', `unknown item ${k}`);
    if (typeof val !== 'boolean') throw invalid('checklist', `${k} must be true or false`);
  }
  return { ...x };
}

// Stored JSON -> every known key, boolean.
export function checklistOut(s) {
  let o = {};
  try { o = JSON.parse(s) ?? {}; } catch { /* corrupt stored value reads as empty */ }
  return Object.fromEntries(CHECKLIST_KEYS.map((k) => [k, o[k] === true]));
}

// Needs `added_by` (username) selected alongside the booking_addons columns.
export function addonOut(r, auth) {
  const out = { id: r.id, itemKey: r.item_key, label: r.label, qty: r.qty, addedBy: r.added_by, createdAt: r.created_at };
  if (can(auth, 'payments.view')) Object.assign(out, { unitPrice: r.unit_price, lineTotal: r.line_total });
  return out;
}

// Full admission row (gate.js admissionOut is the pass-lookup shape).
export const admissionRecordOut = (r) => ({
  id: r.id, action: r.action, guestsAdmitted: r.guests_admitted, staffUsername: r.staff_username, reason: r.reason,
  createdAt: r.created_at, reversedAt: r.reversed_at, reversedBy: r.reversed_by, reverseReason: r.reverse_reason,
});

export const ADDONS_SQL = `SELECT a.*, u.username AS added_by FROM booking_addons a LEFT JOIN users u ON u.id = a.added_by_user_id`;
export const ADMISSIONS_SQL = `SELECT a.*, s.username AS staff_username, r.username AS reversed_by
  FROM gatepass_admissions a LEFT JOIN users s ON s.id = a.staff_user_id LEFT JOIN users r ON r.id = a.reversed_by_user_id`;
