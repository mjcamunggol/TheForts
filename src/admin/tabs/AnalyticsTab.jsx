import { useState, useEffect, useMemo, useCallback } from 'react';
import { Download, Printer, RefreshCw } from 'lucide-react';
import { api } from '../../api/client.js';
import { errorText, manilaMonth } from '../lib/portal.js';
import { formatPHP } from '../../utils/dateUtils.js';
import {
  allTimeRange,
  yearRange,
  roundToMonths,
  monthsIn,
  summarize,
  bars,
  reportHeading,
  periodName
} from '../lib/finance.js';
import AnalyticsDetail from '../AnalyticsDetail.jsx';

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
];
const fullMonth = (ym) => `${FULL[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const monthName = (ym) => `${SHORT[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const spanName = (ms) => {
  const [a, z] = [ms[0], ms[ms.length - 1]];
  if (a === z) return monthName(a);
  return a.slice(0, 4) === z.slice(0, 4)
    ? `${SHORT[Number(a.slice(5, 7)) - 1]}–${monthName(z)}`
    : `${monthName(a)}–${monthName(z)}`;
};
const monthEnd = (ym) =>
  `${ym}-${String(new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate()).padStart(
    2,
    '0'
  )}`;
const manilaToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
const pill = (on) =>
  `px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5 border ${
    on
      ? 'bg-[#102E46] border-[#102E46] text-[#FAF7F2]'
      : 'bg-[#FAF7F2] hover:border-[#102E46] border-[#E6DDD0] text-[#102E46]'
  }`;
const btn =
  'px-4 py-2 rounded-full bg-[#FAF7F2] hover:bg-[#F4EFE6] text-[#102E46] border border-[#E6DDD0] text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50';

function save(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function csvPage(cursor) {
  try {
    const res = await fetch(`/api/exports/bookings.csv?cursor=${encodeURIComponent(cursor)}`, {
      credentials: 'same-origin',
      headers: { 'X-Forts-Request': '1' }
    });
    if (res.status !== 200) {
      const e = (await res.json().catch(() => null))?.error;
      return {
        ok: false,
        status: res.status,
        error: {
          code: e?.code,
          message: e?.message || 'Could not prepare the export. Please try again.'
        }
      };
    }
    return { ok: true, text: await res.text(), next: res.headers.get('X-Next-Cursor') };
  } catch {
    return {
      ok: false,
      status: 0,
      error: { message: 'Could not prepare the export. Please try again.' }
    };
  }
}

const SERIES = [
  { key: 'revenue', name: 'Revenue', color: '#102E46' },
  { key: 'addons', name: 'Extra rooms & POS add-ons', color: '#3C6E91' },
  { key: 'expenses', name: 'Expenses', color: '#BE123C' },
  { key: 'net', name: 'Net profit', color: '#C2A06B' }
];
const Key = ({ color }) => (
  <span
    aria-hidden="true"
    className="inline-block w-2.5 h-2.5 rounded-[3px] mr-1.5 align-[-1px]"
    style={{ background: color }}
  />
);

export default function AnalyticsTab({ session, onSignedOut, flash }) {
  const can = (p) => session.permissions.includes(p);
  const canExpense = can('expenses.manage') && can('expenses.view');
  const thisYear = Number(manilaMonth().slice(0, 4));
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState(null);
  const [lastYear, setLastYear] = useState(thisYear);
  const [dates, setDates] = useState({ from: '', to: '' });
  const [selMonth, setSelMonth] = useState(null);
  const [detail, setDetail] = useState(null);
  const [busy, setBusy] = useState('');
  const [categories, setCategories] = useState([]);
  const [expError, setExpError] = useState('');
  const [expenseForm, setExpenseForm] = useState({
    expenseDate: manilaToday(),
    category: '',
    description: '',
    amount: ''
  });

  const fail = useCallback(
    (res, set = setError) => {
      if (res.status === 401) onSignedOut(true);
      else set(errorText(res));
    },
    [onSignedOut]
  );

  const load = useCallback(async () => {
    const res = await api('/analytics/finance');
    if (!res.ok) {
      fail(res);
      return false;
    }
    setError('');
    setReport(res.data);
    setView(
      (v) =>
        v ||
        (res.data.years.includes(thisYear) ? { kind: 'year', year: thisYear } : { kind: 'all' })
    );
    return true;
  }, [fail, thisYear]);

  useEffect(() => {
    (async () => {
      await load();
    })();
  }, [load]);

  useEffect(() => {
    if (!canExpense) return;
    (async () => {
      const res = await api('/expenses?pageSize=1');
      if (!res.ok) {
        fail(res);
        return;
      }
      setCategories(res.data.categories);
      setExpenseForm((f) => ({ ...f, category: f.category || res.data.categories[0] || '' }));
    })();
  }, [canExpense, fail]);

  const months = report?.months;
  const inView = useMemo(() => {
    if (!months || !view) return [];
    const range =
      view.kind === 'all'
        ? allTimeRange(months)
        : view.kind === 'year'
        ? yearRange(view.year, manilaMonth())
        : view;
    return range ? monthsIn(months, range) : [];
  }, [months, view]);
  const barList = useMemo(() => bars(inView), [inView]);
  const selected = inView.find((m) => m.month === selMonth) || null;
  const sum = useMemo(() => summarize(selected ? [selected] : inView), [selected, inView]);
  const shown = selected ? [selected] : inView;
  const upgrades = shown.reduce((t, m) => t + (m.upgrades ?? 0), 0);
  const pos = shown.reduce((t, m) => t + (m.pos ?? 0), 0);
  const expenseCount = shown.reduce((t, m) => t + (m.expenseCount ?? 0), 0);
  const handList = shown.filter((m) => m.source === 'hand').map((m) => m.month);
  const mixed = handList.length > 0 && !sum.allHand;
  const handName = handList.length ? spanName(handList) : '';
  const sysName = mixed ? spanName(shown.filter((m) => m.source !== 'hand').map((m) => m.month)) : '';
  const top = Math.max(1, ...barList.flatMap((b) => SERIES.map((x) => b[x.key] ?? 0)));
  const low = Math.min(0, ...barList.map((b) => b.net));
  const span = top - low;
  const zero = (-low / span) * 100;
  const long = barList.length > 12;
  const heading = reportHeading(
    view,
    selected?.month,
    barList.map((b) => b.month)
  );
  const period = periodName(view, selected?.month);
  const viewName = periodName(view, null);
  const periodFrom = shown.length ? `${shown[0].month}-01` : '';
  const periodTo = shown.length ? monthEnd(shown[shown.length - 1].month) : '';
  const closeDetail = useCallback(() => setDetail(null), []);

  const pick = (v) => {
    setView(v);
    setSelMonth(null);
  };
  const years = (report?.years || []).filter((y) => y <= thisYear);

  const exportCsv = async () => {
    if (busy || loading) return;
    setBusy('csv');
    try {
      const pages = ['\ufeff'];
      let cursor = '';
      for (;;) {
        const res = await csvPage(cursor);
        if (!res.ok) {
          fail(res);
          return;
        }
        pages.push(res.text);
        if (!res.next) break;
        cursor = res.next;
      }
      save(new Blob(pages, { type: 'text/csv' }), `forts-bookings-${manilaToday()}.csv`);
    } finally {
      setBusy('');
    }
  };

  const downloadBackup = async () => {
    if (busy || loading) return;
    setBusy('backup');
    try {
      const list = await api('/exports/backup.json');
      if (!list.ok) {
        fail(list);
        return;
      }
      const tables = {};
      for (const t of list.data.tables) {
        tables[t] = [];
        let cursor = '';
        while (cursor !== null) {
          const res = await api(
            `/exports/backup.json?table=${encodeURIComponent(t)}&cursor=${encodeURIComponent(cursor)}`
          );
          if (!res.ok) {
            fail(res);
            return;
          }
          tables[t].push(...res.data.rows);
          cursor = res.data.nextCursor ?? null;
        }
      }
      save(
        new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), tables })], {
          type: 'application/json'
        }),
        `forts-backup-${manilaToday()}.json`
      );
    } finally {
      setBusy('');
    }
  };

  const recordExpense = async (e) => {
    e.preventDefault();
    if (busy || loading) return;
    setBusy('expense');
    setExpError('');
    try {
      const res = await api('/expenses', {
        method: 'POST',
        body: { ...expenseForm, amount: Number(expenseForm.amount) }
      });
      if (!res.ok) {
        fail(res, setExpError);
        return;
      }
      flash('Expense recorded');
      setExpenseForm((f) => ({ ...f, amount: '', description: '' }));
      await load();
    } finally {
      setBusy('');
    }
  };

  const refresh = async () => {
    if (busy || loading) return;
    setLoading(true);
    try {
      await load();
    } finally {
      setLoading(false);
    }
  };

  const refreshButton = (
    <button type="button" onClick={refresh} disabled={!!busy || loading} className={btn}>
      <RefreshCw className="w-3.5 h-3.5 text-[#9E7D4E]" />
      <span>{loading ? 'Refreshing…' : 'Refresh'}</span>
    </button>
  );

  return (
    <div className="space-y-6">
      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-semibold rounded-2xl px-4 py-3">
          {error}
        </div>
      )}
      {!report && !error && <p className="text-sm text-[#102E46]/60">Loading analytics…</p>}
      {!report && <div>{refreshButton}</div>}
      {report && view && (
        <>
          <div className="forts-surface rounded-3xl p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4 print:border-0 print:p-0">
            <div>
              <span className="font-mono text-xs text-[#9E7D4E]">
                Official Financial Statement
              </span>
              <h2 className="text-2xl font-brand-serif font-medium text-[#102E46] mt-0.5">
                {heading}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2 print:hidden">
              {refreshButton}

              {can('exports.download') && (
                <button
                  type="button"
                  onClick={exportCsv}
                  disabled={!!busy || loading}
                  className={btn}
                >
                  <Download className="w-3.5 h-3.5 text-[#9E7D4E]" />
                  <span>{busy === 'csv' ? 'Preparing…' : 'Export CSV'}</span>
                </button>
              )}

              {session.role.isSystem && (
                <button
                  type="button"
                  onClick={downloadBackup}
                  disabled={!!busy || loading}
                  className={btn}
                >
                  <Download className="w-3.5 h-3.5 text-[#9E7D4E]" />
                  <span>{busy === 'backup' ? 'Preparing…' : 'Download backup'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => window.print()}
                className="px-4 py-2 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5 text-[#C2A06B]" />
                <span>Print / Save PDF</span>
              </button>
            </div>

            <fieldset className="basis-full flex flex-wrap items-center gap-1.5 print:hidden">
              <legend className="pb-1.5 text-xs font-semibold text-[#102E46]">Period</legend>
              <button
                type="button"
                aria-pressed={view.kind === 'all'}
                onClick={() => pick({ kind: 'all' })}
                className={pill(view.kind === 'all')}
              >
                All time
              </button>
              <label className={pill(view.kind === 'year')}>
                <span>Year</span>
                <select
                  aria-label="Year"
                  value={view.kind === 'year' ? view.year : lastYear}
                  onChange={(e) => {
                    setLastYear(Number(e.target.value));
                    pick({ kind: 'year', year: Number(e.target.value) });
                  }}
                  onClick={() => view.kind !== 'year' && pick({ kind: 'year', year: lastYear })}
                  className="border-0 bg-transparent text-inherit font-mono font-semibold cursor-pointer outline-none"
                >
                  {!years.includes(lastYear) && <option value={lastYear}>{lastYear}</option>}
                  {years.map((y) => (
                    <option key={y} value={y} className="text-[#102E46]">
                      {y}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                aria-pressed={view.kind === 'custom'}
                onClick={() =>
                  pick(
                    view.kind === 'custom'
                      ? view
                      : {
                          kind: 'custom',
                          ...roundToMonths(
                            `${manilaMonth()}-01`,
                            `${manilaMonth()}-01`,
                            manilaMonth()
                          )
                        }
                  )
                }
                className={pill(view.kind === 'custom')}
              >
                Custom dates
              </button>
            </fieldset>

            {view.kind === 'custom' && (
              <div className="basis-full flex flex-wrap items-center gap-2.5 text-xs font-semibold text-[#102E46] print:hidden animate-step-enter">
                <label className="flex items-center gap-1.5">
                  From
                  <input
                    type="date"
                    value={dates.from}
                    onChange={(e) => setDates({ ...dates, from: e.target.value })}
                    className="px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DDD0]"
                  />
                </label>
                <label className="flex items-center gap-1.5">
                  To
                  <input
                    type="date"
                    value={dates.to}
                    onChange={(e) => setDates({ ...dates, to: e.target.value })}
                    className="px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DDD0]"
                  />
                </label>
                <button
                  type="button"
                  disabled={!dates.from || !dates.to}
                  onClick={() =>
                    pick({
                      kind: 'custom',
                      ...roundToMonths(dates.from, dates.to, manilaMonth())
                    })
                  }
                  className="px-4 py-2 rounded-full bg-[#102E46] text-[#FAF7F2] font-semibold cursor-pointer disabled:opacity-50"
                >
                  Show
                </button>
              </div>
            )}
          </div>

          {sum.ignoredBookings > 0 && (
            <div className="bg-amber-50 border border-amber-200 text-amber-800 text-xs sm:text-sm font-medium rounded-2xl px-4 py-3">
              {selected
                ? `${sum.ignoredBookings} ${
                    sum.ignoredBookings === 1
                      ? "booking in this month isn't"
                      : "bookings in this month aren't"
                  } counted because it was entered by hand`
                : `${sum.ignoredBookings} ${
                    sum.ignoredBookings === 1
                      ? "booking in a hand-entered month isn't"
                      : "bookings in hand-entered months aren't"
                  } counted`}
            </div>
          )}

          {/* KPI Summary Grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
            <div className="forts-surface rounded-2xl p-5">
              <span className="text-xs font-medium text-[#102E46]/70">
                <Key color={SERIES[0].color} />
                Gross Confirmed Revenue
              </span>
              <p className="text-2xl font-mono font-semibold text-[#102E46] mt-1.5">
                {formatPHP(sum.revenue)}
              </p>
              <span className="text-[11px] text-[#102E46]/55">
                {sum.bookings} confirmed stays
              </span>
            </div>

            <div className="forts-surface rounded-2xl p-5">
              <span className="text-xs font-medium text-[#102E46]/70">
                <Key color={SERIES[1].color} />
                Extra Rooms &amp; POS Add-Ons
              </span>
              <p className="text-2xl font-mono font-semibold text-[#3C6E91] mt-1.5">
                {sum.upgradesAndPos === null ? '—' : formatPHP(sum.upgradesAndPos)}
              </p>
              <span className="text-[11px] text-[#102E46]/55">
                {sum.allHand
                  ? 'Not recorded for hand-entered months'
                  : `Rooms: ${formatPHP(upgrades)} · POS: ${formatPHP(pos)}${
                      mixed ? ` · none in ${handName}` : ''
                    }`}
              </span>
            </div>

            <div className="forts-surface rounded-2xl p-5">
              <span className="text-xs font-medium text-[#102E46]/70">
                <Key color={SERIES[2].color} />
                Logged Resort Expenses
              </span>
              <p className="text-2xl font-mono font-semibold text-rose-700 mt-1.5">
                {formatPHP(sum.expenses)}
              </p>
              <span className="text-[11px] text-[#102E46]/55">
                {sum.allHand
                  ? 'Entered as one total per month'
                  : `${expenseCount} expenses logged${
                      mixed ? ` + ${handName} monthly totals` : ''
                    }`}
              </span>
            </div>

            <div className="forts-glass-dark text-[#FAF7F2] rounded-2xl p-5">
              <span className="text-xs font-medium text-[#FAF7F2]/80">
                <Key color={SERIES[3].color} />
                True Net Profit
              </span>
              <p className="text-2xl font-mono font-semibold text-[#FAF7F2] mt-1.5">
                {formatPHP(sum.net)}
              </p>
              <span className="text-[11px] text-[#C2A06B]">
                Revenue + add-ons − expenses
              </span>
            </div>
          </div>

          {/* Monthly Visual Revenue Bar Chart */}
          <div className="forts-surface rounded-3xl p-6">
            <h3 className="text-lg font-brand-serif font-medium text-[#102E46] mb-4">
              Monthly Revenue Performance{viewName && ` (${viewName})`}
            </h3>
            <div
              style={{
                gridTemplateColumns: `repeat(${Math.max(1, barList.length)}, minmax(0, 1fr))`
              }}
              className="grid gap-0.5 sm:gap-2 h-56 pt-2 border-b border-[#E6DDD0] pb-2"
            >
              {barList.map((bar) => {
                const on = bar.month === selMonth;
                const figures = SERIES.map(
                  (x) =>
                    `${x.name} ${bar[x.key] === null ? 'not recorded' : formatPHP(bar[x.key])}`
                ).join(' · ');
                const tip = `${fullMonth(bar.month)}${
                  bar.hand ? ' (entered by hand)' : ''
                }: ${figures} · click to see this month`;
                return (
                  <button
                    type="button"
                    key={bar.month}
                    aria-pressed={on}
                    aria-label={tip}
                    title={tip}
                    onClick={() => setSelMonth(on ? null : bar.month)}
                    className={`flex flex-col items-stretch gap-1.5 h-full min-w-0 p-0 border-0 rounded-lg cursor-pointer ${
                      on ? 'bg-[#F4EFE6]' : 'bg-transparent hover:bg-[#FAF7F2]'
                    } ${selMonth && !on ? 'opacity-35' : ''}`}
                  >
                    <div className="relative flex-1 flex justify-center gap-px sm:gap-[2px] sm:px-0.5">
                      {low < 0 && (
                        <div
                          aria-hidden="true"
                          className="absolute inset-x-0 border-t border-[#E6DDD0]"
                          style={{ bottom: `${zero}%` }}
                        />
                      )}
                      {SERIES.map((x) => {
                        const val = bar[x.key] ?? 0;
                        const h = (Math.abs(val) / span) * 100;
                        return (
                          <div key={x.key} className="relative h-full flex-1 max-w-[14px]">
                            {val !== 0 && (
                              <div
                                className={`absolute inset-x-0 ${
                                  val > 0 ? 'rounded-t-[4px]' : 'rounded-b-[4px]'
                                }`}
                                style={{
                                  background: x.color,
                                  height: `max(2px, ${h}%)`,
                                  ...(val > 0
                                    ? { bottom: `${zero}%` }
                                    : { top: `${100 - zero}%` })
                                }}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <span className="font-mono text-[10px] sm:text-[11px] font-medium text-[#102E46]/65 text-center">
                      {bar.label}
                      {long && ` '${bar.yearLabel.slice(2)}`}
                    </span>
                  </button>
                );
              })}
            </div>
            {selected && (
              <div className="mt-3 flex items-center gap-2.5 text-xs text-[#102E46]/65">
                <span>Showing {fullMonth(selected.month)} only. Click it again to go back.</span>
                <button
                  type="button"
                  onClick={() => setSelMonth(null)}
                  className="px-3 py-1 rounded-full border border-[#E6DDD0] bg-[#FAF7F2] text-[#102E46] font-semibold cursor-pointer"
                >
                  Show{' '}
                  {view.kind === 'all'
                    ? 'all time'
                    : view.kind === 'year'
                    ? `all of ${view.year}`
                    : 'the whole range'}
                </button>
              </div>
            )}
            {!selected && barList.length > 0 && (
              <p className="mt-3 text-xs text-[#102E46]/55">
                Bar colors match the summary cards above. Click any month to filter its breakdown.
              </p>
            )}
          </div>

          {/* Breakdowns + Expense Logger */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 tabular-nums">
            <div className="forts-surface rounded-3xl p-6">
              <h3 className="text-lg font-brand-serif font-medium text-[#102E46] mb-3">
                Revenue by Package{period && ` (${period})`}
              </h3>
              {sum.packages.length === 0 ? (
                <p className="text-xs text-[#102E46]/55">No confirmed bookings in this period.</p>
              ) : (
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-[#E6DDD0] text-[#102E46]/60">
                      <th className="py-2 font-medium">Package</th>
                      <th className="py-2 text-right font-medium">Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6DDD0]/60">
                    {sum.packages.map((row) => (
                      <tr
                        key={row.name}
                        onClick={() => setDetail({ kind: 'package', row })}
                        className="cursor-pointer hover:bg-[#FAF7F2]"
                      >
                        <td className="py-2.5">
                          <button
                            type="button"
                            className="font-semibold text-[#102E46] text-left hover:underline cursor-pointer"
                          >
                            {row.name}
                          </button>
                        </td>
                        <td className="py-2.5 text-right font-mono font-semibold">
                          {row.revenue === null ? '—' : formatPHP(row.revenue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {sum.packages.length > 0 && (
                <p className="mt-2.5 text-[11px] text-[#102E46]/55 print:hidden">
                  Select a package for its full figures.
                </p>
              )}
              {handList.length > 0 && (
                <p className="mt-2.5 text-[11px] text-[#9E7D4E]">
                  {mixed
                    ? `Revenue per package covers ${sysName} only; ${handName} ${
                        handList.length === 1 ? 'was' : 'were'
                      } entered by hand with booking counts only.`
                    : 'Hand-entered months have booking counts only, no revenue per package.'}
                </p>
              )}
            </div>

            <div className="forts-surface rounded-3xl p-6">
              <h3 className="text-lg font-brand-serif font-medium text-[#102E46] mb-3">
                Expenses by Category{period && ` (${period})`}
              </h3>
              {sum.expenseCategories.length === 0 && !sum.handExpenses ? (
                <p className="text-xs text-[#102E46]/55">No expenses logged in this period.</p>
              ) : (
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-[#E6DDD0] text-[#102E46]/60">
                      <th className="py-2 font-medium">Category</th>
                      <th className="py-2 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6DDD0]/60">
                    {sum.expenseCategories.map((row) => (
                      <tr
                        key={row.category}
                        onClick={() => setDetail({ kind: 'expense', row })}
                        className="cursor-pointer hover:bg-[#FAF7F2]"
                      >
                        <td className="py-2.5">
                          <button
                            type="button"
                            className="font-semibold text-[#102E46] text-left hover:underline cursor-pointer"
                          >
                            {row.category}
                          </button>
                        </td>
                        <td className="py-2.5 text-right font-mono font-semibold text-rose-700">
                          {formatPHP(row.total)}
                        </td>
                      </tr>
                    ))}
                    {sum.handExpenses > 0 && (
                      <tr>
                        <td className="py-2.5 font-semibold text-[#102E46]">
                          Monthly totals entered by hand
                        </td>
                        <td className="py-2.5 text-right font-mono font-semibold text-rose-700">
                          {formatPHP(sum.handExpenses)}
                        </td>
                      </tr>
                    )}
                    <tr className="border-t border-[#E6DDD0]">
                      <td className="py-2.5 font-semibold text-[#102E46]/65">Total expenses</td>
                      <td className="py-2.5 text-right font-mono font-semibold text-rose-700">
                        {formatPHP(sum.expenses)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              )}
              {sum.expenseCategories.length > 0 && (
                <p className="mt-2.5 text-[11px] text-[#102E46]/55 print:hidden">
                  Select a category for its individual entries.
                </p>
              )}
            </div>

            {canExpense && (
              <div className="forts-surface rounded-3xl p-6 space-y-3 print:hidden">
                <h3 className="text-lg font-brand-serif font-medium text-[#102E46]">
                  Log Resort Expense
                </h3>
                {expError && <p className="text-xs font-semibold text-rose-700">{expError}</p>}
                <form onSubmit={recordExpense} className="text-xs">
                  <fieldset
                    disabled={!!busy || loading}
                    className="space-y-2.5 disabled:opacity-60"
                  >
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        aria-label="Expense date"
                        type="date"
                        value={expenseForm.expenseDate}
                        onChange={(e) =>
                          setExpenseForm({ ...expenseForm, expenseDate: e.target.value })
                        }
                        className="px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DDD0]"
                      />
                      <select
                        aria-label="Expense category"
                        value={expenseForm.category}
                        onChange={(e) =>
                          setExpenseForm({ ...expenseForm, category: e.target.value })
                        }
                        className="px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DDD0] font-semibold"
                      >
                        {categories.map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        aria-label="Expense note"
                        type="text"
                        placeholder="Note (e.g. Chlorine)"
                        value={expenseForm.description}
                        onChange={(e) =>
                          setExpenseForm({ ...expenseForm, description: e.target.value })
                        }
                        className="px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DDD0]"
                      />
                      <input
                        aria-label="Expense amount in pesos"
                        type="number"
                        step="0.01"
                        min="0.01"
                        inputMode="decimal"
                        required
                        placeholder="Amount ₱ *"
                        value={expenseForm.amount}
                        onChange={(e) =>
                          setExpenseForm({ ...expenseForm, amount: e.target.value })
                        }
                        className="px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DDD0] font-mono font-semibold"
                      />
                    </div>
                    <button
                      type="submit"
                      className="w-full py-2.5 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] font-semibold cursor-pointer"
                    >
                      Record Expense
                    </button>
                  </fieldset>
                </form>
              </div>
            )}
          </div>
          {detail && (
            <AnalyticsDetail
              detail={detail}
              period={period}
              from={periodFrom}
              to={periodTo}
              canListExpenses={can('expenses.view')}
              onSignedOut={onSignedOut}
              onClose={closeDetail}
            />
          )}
        </>
      )}
    </div>
  );
}
