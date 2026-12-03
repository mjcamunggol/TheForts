// Philippine mobile numbers -> '09XXXXXXXXX'. Accepts spaces, dashes, brackets and the +63 / 63 prefix.
export function normalizePhone(s) {
  if (typeof s !== 'string') return null;
  let d = s.replace(/\D/g, '');
  if (/^63\d{10}$/.test(d)) d = `0${d.slice(2)}`;
  return /^09\d{9}$/.test(d) ? d : null;
}
