// Pure helpers for the Analytics page. Months are 'YYYY-MM' strings, which sort lexicographically.
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const allTimeRange = (months) => (months.length ? { from: months[0].month, to: months[months.length - 1].month } : null);

export const yearRange = (year, nowMonth) => {
  const to = `${year}-12`;
  return { from: `${year}-01`, to: nowMonth < to ? nowMonth : to };
};

export function roundToMonths(fromDate, toDate) {
  const [a, b] = [fromDate.slice(0, 7), toDate.slice(0, 7)].sort();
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
      const cur = merged.get(p.packageId) || { name: p.name, bookings: 0, revenue: 0 };
      cur.bookings += p.bookings;
      cur.revenue = cur.revenue === null || p.revenue === null ? null : cur.revenue + p.revenue;
      merged.set(p.packageId, cur);
    }
  }
  return {
    revenue,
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
  hand: m.source === 'hand',
}));
