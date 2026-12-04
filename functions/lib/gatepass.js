// The booking reference (FORTS-######) is the gatepass (P4-D1). Accepts 'FORTS-482910', 'forts 482910', 'FORTS482910' or '482910'.
export function normalizeGatepassCode(input) {
  if (typeof input !== 'string') return null;
  const m = /^(?:FORTS)?(\d{6})$/.exec(input.toUpperCase().replace(/[\s-]/g, ''));
  return m ? `FORTS-${m[1]}` : null;
}
