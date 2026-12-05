import { kindOf } from './bookings.js';

const parse = (ym) => ym.split('-').map(Number);

export function monthGrid(ym) {
  const [y, m] = parse(ym);
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // Monday-first
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = Array(lead).fill(null);
  for (let d = 1; d <= days; d++) cells.push(`${ym}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

export function shiftMonth(ym, n) {
  const [y, m] = parse(ym);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export const monthLabel = (ym) => {
  const [y, m] = parse(ym);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};

const dayMs = 864e5;
const frac = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return (h + m / 60) / 24; };

// Bars for the month grid. Positions are in day columns: 2.5 = noon of the week's third column.
// A booking takes the top lane unless another holds it on one of its days, so same-day bookings stack.
export function monthBars(ym, bookings) {
  const [y, m] = parse(ym);
  const first = Date.UTC(y, m - 1, 1);
  const lead = (new Date(first).getUTCDay() + 6) % 7;
  const lo = lead;
  const hi = lead + new Date(Date.UTC(y, m, 0)).getUTCDate();
  const col = (date) => lead + (Date.UTC(...parse(date).map((n, i) => (i === 1 ? n - 1 : n))) - first) / dayMs;
  const used = new Set();
  const all = [];
  for (const b of bookings) {
    const kind = kindOf(b);
    if (kind === 'cancelled' || kind === 'expired') continue;
    const s = col(b.checkInDate);
    const e = col(b.checkOutDate);
    const t0 = s + frac(b.checkInTime);
    const t1 = e + frac(b.checkOutTime);
    if (Math.min(t1, hi) <= Math.max(t0, lo)) continue;
    const days = [];
    for (let d = Math.max(s, lo); d <= Math.min(e, hi - 1); d++) days.push(d);
    let lane = 0;
    while (days.some((d) => used.has(`${d}:${lane}`))) lane++;
    days.forEach((d) => used.add(`${d}:${lane}`));
    all.push({ ref: b.reference, kind, lane, t0, t1, from: Math.max(t0, lo), to: Math.min(t1, hi) });
  }
  return monthGrid(ym).map((dates, r) => {
    const a = r * 7;
    const bars = all.filter((x) => x.to > a && x.from < a + 7).map((x) => ({
      ref: x.ref, kind: x.kind, lane: x.lane,
      from: Math.max(x.from, a) - a, to: Math.min(x.to, a + 7) - a,
      roundL: x.from === x.t0 && x.from >= a, roundR: x.to === x.t1 && x.to <= a + 7,
    }));
    return { dates, bars, lanes: Math.max(0, ...bars.map((x) => x.lane + 1)) };
  });
}
