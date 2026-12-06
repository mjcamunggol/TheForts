export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const split = (iso) => { const [y, m, d] = iso.split('-').map(Number); return { y, m, d }; };
const md = (x) => `${MON[x.m - 1]} ${x.d}`;

function range(from, until) {
  if (!from) return `until ${md(split(until))}, ${split(until).y}`;
  const a = split(from);
  if (!until) return `from ${md(a)}, ${a.y}`;
  const b = split(until);
  if (a.y !== b.y) return `${md(a)}, ${a.y} – ${md(b)}, ${b.y}`;
  if (a.m === b.m) return `${md(a)}–${b.d}, ${b.y}`;
  return `${md(a)} – ${md(b)}, ${b.y}`;
}

export function promoSummary({ maxUses, validFrom, validUntil, validDays }) {
  const parts = [];
  if (maxUses) parts.push(`first ${maxUses} bookings`);
  if (validFrom || validUntil) parts.push(`stays checking in ${range(validFrom, validUntil)}`);
  const days = (validDays || []).filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
  if (days.length) parts.push(`check-in on ${days.map((d) => DAY_NAMES[d - 1]).join(', ')}`);
  return parts.length ? `This code works for: ${parts.join(' · ')}.` : 'No limits: this code works any day until you turn it off.';
}

// currentUses includes heldUses (pending bookings holding a use); "Used" shows the kept ones.
export const usedLabel = ({ currentUses, heldUses = 0, maxUses }) => {
  const used = currentUses - heldUses;
  const base = maxUses ? `Used ${used} of ${maxUses}` : `Used ${used}×`;
  return heldUses ? `${base} · ${heldUses} on hold` : base;
};
