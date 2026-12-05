// Spreadsheet-safe CSV. Formula-leading cells get a ' prefix so Excel/Sheets never run them.
export function csvCell(value) {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const csvRow = (values) => `${values.map(csvCell).join(',')}\r\n`;
