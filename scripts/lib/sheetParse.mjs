// Reading the v1 Bookings Sheet's CSV exports (Plan 7a). Pure functions; no I/O.
import { isDateKey } from '../../functions/lib/dates.js';
import { normalizeGatepassCode } from '../../functions/lib/gatepass.js';

// Columns A–P (repository audit §7).
export const SHEET_COLUMNS = ['BookingID', 'Timestamp', 'Status', 'Category', 'PackageID', 'PackageName', 'CheckInDate',
  'CheckOutDate', 'OccupiedDates', 'GuestName', 'GuestEmail', 'GuestPhone', 'GuestCount', 'TotalRate', 'DownPayment50', 'Notes'];

// RFC 4180 rows. Each row carries the 1-based line it starts on as `row.line`.
function csvRows(text, file = 'CSV') {
  const s = text.replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let quoteLine = 0;
  let line = 1;
  let rowLine = 1;
  const endRow = () => { row.push(field); row.line = rowLine; rows.push(row); row = []; field = ''; rowLine = line; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else { if (c === '\n') line++; field += c; }
    } else if (c === '"') { quoted = true; quoteLine = line; }
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\r' || c === '\n') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      line++;
      endRow();
    } else field += c;
  }
  // Otherwise every row after a stray quote would land in one cell, silently.
  if (quoted) throw new Error(`${file}: unclosed quote that starts on line ${quoteLine}`);
  if (field !== '' || row.length) endRow();
  return rows.filter((r) => r.some((x) => x !== ''));
}

export const parseCsv = (text) => csvRows(text).map((r) => [...r]);

const headerKey = (s) => String(s).toLowerCase().replace(/\s+/g, '');

export function readSheetRecords(text, file) {
  const rows = csvRows(text, file);
  const warnings = [];
  if (!rows.length) return { records: [], warnings };
  let index = SHEET_COLUMNS.map((_, i) => i);
  let data = rows;
  if (normalizeGatepassCode(rows[0][0].trim())) {
    warnings.push(`${file}: no header row, assumed columns A–P`);
  } else {
    const keys = rows[0].map(headerKey);
    index = SHEET_COLUMNS.map((c) => keys.indexOf(headerKey(c)));
    const missing = SHEET_COLUMNS.filter((_, i) => index[i] < 0);
    // A renamed column would otherwise import every row with that field blank, silently.
    if (missing.length) throw new Error(`${file}: header row lacks ${missing.join(', ')} (rename the column in the export, or update SHEET_COLUMNS)`);
    data = rows.slice(1);
  }
  const records = data.map((r) => ({
    file,
    line: r.line,
    cells: Object.fromEntries(SHEET_COLUMNS.map((c, i) => [c, index[i] >= 0 ? String(r[index[i]] ?? '').replace(/\r\n?/g, '\n').trim() : ''])),
  }));
  return { records, warnings };
}

const pad = (n) => String(n).padStart(2, '0');

// Leading date part -> { key, rest }. Accepts YYYY-MM-DD and M/D/YYYY.
function datePart(s) {
  const str = String(s ?? '').trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(.*)$/.exec(str);
  let key;
  if (m) key = `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(.*)$/.exec(str))) key = `${m[3]}-${pad(m[1])}-${pad(m[2])}`;
  else return null;
  return isDateKey(key) ? { key, rest: m[4] } : null;
}

export function parseSheetDate(s) {
  const d = datePart(s);
  return d && (d.rest === '' || /^[ T]/.test(d.rest)) ? d.key : null;
}

// Non-ISO timestamps are Manila wall time (UTC+8, no DST).
export function parseSheetTimestamp(s) {
  const str = String(s ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(str)) {
    const t = Date.parse(str);
    return Number.isNaN(t) ? null : new Date(t).toISOString();
  }
  const d = datePart(str);
  const m = d && /^[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(d.rest);
  if (!m || Number(m[1]) > 23) return null;
  return new Date(Date.parse(`${d.key}T${pad(m[1])}:${m[2]}:${m[3] ?? '00'}+08:00`)).toISOString();
}

export function parseMoney(s) {
  const str = String(s ?? '').replace(/₱|php/gi, '').replace(/[,\s]/g, '');
  if (!/^\d+(\.\d+)?$/.test(str)) return null;
  return Math.round(Number(str));
}

export function extractPaymentRef(notes) {
  const m = /(?:gcash\s*\/\s*bank|gcash|bank)\s*ref\b[.#:\s]*([A-Za-z0-9-]{4,40})/i.exec(String(notes ?? ''));
  return m ? m[1] : null;
}
