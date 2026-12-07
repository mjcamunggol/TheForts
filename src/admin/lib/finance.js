// Pure helpers for the Analytics page. Months are 'YYYY-MM' strings, which sort lexicographically.
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const allTimeRange = (months) => (months.length ? { from: months[0].month, to: months[months.length - 1].month } : null);

export const yearRange = (year, nowMonth) => {
  const to = `${year}-12`;
  return { from: `${year}-01`, to: nowMonth < to ? nowMonth : to };
};

// Whole months, never past nowMonth (the report has no future months).
export function roundToMonths(fromDate, toDate, nowMonth = '9999-12') {
  const [a, b] = [fromDate.slice(0, 7), toDate.slice(0, 7)].sort().map((m) => (m > nowMonth ? nowMonth : m));
  return { from: a, to: b };
}

export const monthsIn = (months, { from, to }) => months.filter((m) => m.month >= from && m.month <= to);

export function summarize(months) {
  const sum = (key) => months.reduce((t, m) => t + (m[key] ?? 0), 0);
  const allHand = months.length > 0 && months.every((m) => m.source === 'hand');
  const revenue = sum('revenue');
  const expenses = sum('expenses');
  const merged = new Map();
  for (const m of months) {
    for (const p of m.packages) {
      const cur = merged.get(p.packageId) || {
        packageId: p.packageId, name: p.name, bookings: 0, revenue: 0, handBookings: 0, sysRevenue: 0,
        promoBookings: 0, discount: 0, promoCodes: [], guests: 0, nights: 0, extraRooms: 0, pos: 0,
      };
      cur.bookings += p.bookings;
      cur.revenue = cur.revenue === null || p.revenue === null ? null : cur.revenue + p.revenue;
      // Pop-up details: hand-entered months only have a booking count.
      if (m.source === 'hand') cur.handBookings += p.bookings;
      else {
        cur.sysRevenue += p.revenue ?? 0;
        for (const k of ['promoBookings', 'discount', 'guests', 'nights', 'extraRooms', 'pos']) cur[k] += p[k] ?? 0;
        cur.promoCodes = [...new Set([...cur.promoCodes, ...(p.promoCodes ?? [])])].sort();
      }
      merged.set(p.packageId, cur);
    }
  }
  const cats = new Map();
  for (const m of months) {
    for (const c of m.expenseCategories ?? []) {
      const cur = cats.get(c.category) || { category: c.category, count: 0, total: 0 };
      cur.count += c.count;
      cur.total += c.total;
      cats.set(c.category, cur);
    }
  }
  return {
    revenue,
    expenseCategories: [...cats.values()].sort((x, y) => y.total - x.total),
    handExpenses: months.filter((m) => m.source === 'hand').reduce((t, m) => t + (m.expenses ?? 0), 0),
    upgradesAndPos: allHand ? null : sum('upgrades') + sum('pos'),
    expenses,
    net: revenue + sum('pos') - expenses, // upgrades are already inside revenue
    bookings: sum('bookings'),
    ignoredBookings: sum('ignoredBookings'),
    allHand,
    packages: [...merged.values()].sort((x, y) => y.bookings - x.bookings),
  };
}

export const bars = (months) => months.map((m) => ({
  month: m.month,
  label: SHORT[Number(m.month.slice(5, 7)) - 1],
  yearLabel: m.month.slice(0, 4),
  revenue: m.revenue,
  addons: m.upgrades === null || m.upgrades === undefined ? null : m.upgrades + (m.pos ?? 0), // same as the add-ons card
  expenses: m.expenses ?? 0,
  net: m.revenue + (m.pos ?? 0) - (m.expenses ?? 0), // same as the net profit card: extra rooms are already in revenue
  hand: m.source === 'hand',
}));

const FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const short = (ym) => `${SHORT[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

// Board 9 wording. Safe before the report has loaded (view null -> ''). A custom range reads from the requested view, not the clipped bars.
// What the breakdown cards and chart are showing: the clicked month, else the picked year or range (never the data's first month).
export function periodName(view, selectedMonth) {
  if (selectedMonth) return `${FULL[Number(selectedMonth.slice(5, 7)) - 1]} ${selectedMonth.slice(0, 4)}`;
  if (!view) return '';
  if (view.kind === 'year') return String(view.year);
  if (view.kind === 'all') return 'All time';
  return view.from === view.to ? short(view.from) : `${short(view.from)} – ${short(view.to)}`;
}

export function reportHeading(view, selectedMonth, barMonths) {
  if (selectedMonth) return `${FULL[Number(selectedMonth.slice(5, 7)) - 1]} ${selectedMonth.slice(0, 4)} Financial Report`;
  if (!view) return '';
  if (view.kind === 'year') return `Annual Financial Report — ${view.year}`;
  if (view.kind === 'all') {
    const n = barMonths.length;
    const range = !n ? '' : n === 1 ? short(barMonths[0]) : `${short(barMonths[0])} – ${short(barMonths[n - 1])}`;
    return `All-Time Financial Report${range && ` (${range})`}`;
  }
  return `${view.from === view.to ? short(view.from) : `${short(view.from)} – ${short(view.to)}`} Financial Report`;
}
