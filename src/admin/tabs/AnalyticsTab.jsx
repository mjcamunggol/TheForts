// Financial Analytics tab. Plan 6 replaces it (past months, expenses, exports).
import { useState, useEffect, useMemo } from 'react';
import { Download, Printer } from 'lucide-react';
import { api } from '../../api/client.js';
import { formatPHP } from '../../utils/dateUtils.js';

const MONTH_OPTIONS = [
  { value: 'all', label: 'Full Yearly Report (Jan–Dec)' },
  { value: '01', label: 'January' },
  { value: '02', label: 'February' },
  { value: '03', label: 'March' },
  { value: '04', label: 'April' },
  { value: '05', label: 'May' },
  { value: '06', label: 'June' },
  { value: '07', label: 'July' },
  { value: '08', label: 'August' },
  { value: '09', label: 'September' },
  { value: '10', label: 'October' },
  { value: '11', label: 'November' },
  { value: '12', label: 'December' }
];

const SOON = 'Coming in the next update';

// Maps the /admin/analytics response into the shape the markup below reads.
function toReport(data, year) {
  const k = data?.kpis || {};
  const n = (v) => Number(v || 0);
  const byYm = Object.fromEntries((data?.monthlySeries || []).map((r) => [r.ym, n(r.gross_revenue)]));
  const monthlyBars = Array.from({ length: 12 }, (_, idx) => {
    const m = String(idx + 1).padStart(2, '0');
    return { monthNum: m, label: MONTH_OPTIONS[idx + 1].label.slice(0, 3), revenue: byYm[`${year}-${m}`] || 0 };
  });
  return {
    confirmedCount: n(k.confirmed_count),
    totalGuests: n(k.total_guests_hosted),
    grossRevenue: n(k.gross_revenue),
    upgradeRevenue: n(k.room_upgrade_revenue),
    addonsRev: n(k.addons_pos_revenue),
    totalExpenses: n(k.total_expenses),
    promoDiscounts: n(k.promo_discounts_given),
    netProfit: n(k.net_profit),
    depositsCollected: n(k.deposits_collected),
    byPackage: (data?.byPackage || []).map((r) => ({ name: r.package_name, count: n(r.bookings_count), revenue: n(r.revenue) })),
    monthlyBars,
    maxBar: Math.max(1, ...monthlyBars.map((b) => b.revenue))
  };
}

export default function AnalyticsTab() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [reportYear, setReportYear] = useState(() => String(new Date().getFullYear()));
  const [reportMonth, setReportMonth] = useState('all');
  const [expenseForm, setExpenseForm] = useState({
    expenseDate: new Date().toISOString().slice(0, 10),
    category: 'Utilities / Meralco',
    description: '',
    amount: ''
  });

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await api(`/admin/analytics?year=${reportYear}&month=${reportMonth}`);
      if (!live) return;
      if (res.ok) { setData(res.data); setError(''); return; }
      setData(null);
      // shortcut: the endpoint still wants the old bearer token, so it answers 401 to cookies and signing out would loop. Plan 6 moves it to cookie auth.
      if (res.status === 401) setError("Analytics isn't connected to the new sign-in yet. It arrives in the next update.");
      else setError(res.status === 403 && res.error.code === 'FORBIDDEN' ? "You don't have permission to do that." : res.error.message);
    })();
    return () => { live = false; };
  }, [reportYear, reportMonth]);

  const financialReport = useMemo(() => toReport(data, reportYear), [data, reportYear]);

  return (
    <>
        {/* =========================================================
            TAB 4: MONTHLY & YEARLY FINANCIAL ANALYTICS REPORTS
        ========================================================= */}
        {(
          <div className="space-y-6">
            {error && (
              <div className="bg-rose-50 border border-rose-200 text-rose-800 text-sm font-semibold rounded-2xl px-4 py-3">
                {error}
              </div>
            )}
            {/* Report Filter & Export Controls */}
            <div className="bg-white rounded-3xl border border-[#E6DBC8] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4 print:border-0 print:p-0">
              <div>
                <span className="text-[11px] font-extrabold uppercase tracking-widest text-[#8A6D3B]">
                  Official Financial Statement
                </span>
                <h2 className="text-2xl font-brand-serif font-bold text-[#0B3553]">
                  {reportMonth === 'all'
                    ? `Annual Financial Report — ${reportYear}`
                    : `${
                        MONTH_OPTIONS.find((m) => m.value === reportMonth)?.label
                      } ${reportYear} Financial Report`}
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2 print:hidden">
                <select
                  value={reportYear}
                  onChange={(e) => setReportYear(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-[#0B3553]"
                >
                  {['2025', '2026', '2027', '2028'].map((yr) => (
                    <option key={yr} value={yr}>
                      Year {yr}
                    </option>
                  ))}
                </select>

                <select
                  value={reportMonth}
                  onChange={(e) => setReportMonth(e.target.value)}
                  className="px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-[#0B3553]"
                >
                  {MONTH_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled
                  title={SOON}
                  className="px-3.5 py-2 rounded-xl bg-[#F5EFE6] hover:bg-[#ebe1d1] text-[#0B3553] border border-[#E6DBC8] text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </button>

                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-4 py-2 rounded-xl bg-[#0B3553] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print / Save PDF
                </button>
              </div>
            </div>

            {/* KPI Summary Grid */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white rounded-2xl border border-[#E6DBC8] p-5">
                <span className="text-xs font-semibold text-slate-500">Gross Confirmed Revenue</span>
                <p className="text-2xl font-brand-serif font-extrabold text-[#0B3553] mt-1">
                  {formatPHP(financialReport.grossRevenue)}
                </p>
                <span className="text-[11px] text-slate-500">
                  {financialReport.confirmedCount} confirmed stays • {financialReport.totalGuests}{' '}
                  guests
                </span>
              </div>

              <div className="bg-white rounded-2xl border border-[#E6DBC8] p-5">
                <span className="text-xs font-semibold text-slate-500">
                  Room Upgrades &amp; POS Add-Ons
                </span>
                <p className="text-2xl font-brand-serif font-extrabold text-[#1D5B8C] mt-1">
                  {formatPHP(financialReport.upgradeRevenue + financialReport.addonsRev)}
                </p>
                <span className="text-[11px] text-slate-500">
                  Upgrades: {formatPHP(financialReport.upgradeRevenue)} • POS:{' '}
                  {formatPHP(financialReport.addonsRev)}
                </span>
              </div>

              <div className="bg-white rounded-2xl border border-[#E6DBC8] p-5">
                <span className="text-xs font-semibold text-slate-500">
                  Logged Resort Expenses
                </span>
                <p className="text-2xl font-brand-serif font-extrabold text-rose-700 mt-1">
                  {formatPHP(financialReport.totalExpenses)}
                </p>
                <span className="text-[11px] text-slate-500">
                  Promo Discounts Given: {formatPHP(financialReport.promoDiscounts)}
                </span>
              </div>

              <div className="bg-[#0B3553] text-white rounded-2xl border-2 border-[#C8AD7F] p-5">
                <span className="text-xs font-semibold text-[#E6DBC8]">True Net Profit</span>
                <p className="text-2xl font-brand-serif font-extrabold text-white mt-1">
                  {formatPHP(financialReport.netProfit)}
                </p>
                <span className="text-[11px] text-[#C8AD7F]">
                  50% DP Collected: {formatPHP(financialReport.depositsCollected)}
                </span>
              </div>
            </div>

            {/* 12-Month Visual Revenue Bar Chart */}
            <div className="bg-white rounded-3xl border border-[#E6DBC8] p-6">
              <h3 className="text-base font-bold text-[#0B3553] mb-4">
                {reportYear} Monthly Revenue Performance (Jan–Dec)
              </h3>
              <div className="grid grid-cols-12 gap-2 items-end h-44 pt-6 border-b border-slate-100 pb-2">
                {financialReport.monthlyBars.map((bar) => {
                  const pct = Math.max(4, Math.round((bar.revenue / financialReport.maxBar) * 100));
                  return (
                    <div key={bar.monthNum} className="flex flex-col items-center gap-1.5 h-full justify-end">
                      <span className="text-[10px] font-bold text-slate-500 hidden sm:block">
                        {bar.revenue > 0 ? `₱${Math.round(bar.revenue / 1000)}k` : ''}
                      </span>
                      <div
                        style={{ height: `${pct}%` }}
                        className={`w-full max-w-[34px] rounded-t-lg transition-all ${
                          bar.revenue > 0 ? 'bg-[#0B3553]' : 'bg-slate-100'
                        }`}
                        title={`${bar.label}: ${formatPHP(bar.revenue)}`}
                      />
                      <span className="text-[11px] font-bold text-slate-600">{bar.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Package Revenue Table + Expense Logger */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 bg-white rounded-3xl border border-[#E6DBC8] p-6">
                <h3 className="text-base font-bold text-[#0B3553] mb-3">
                  Revenue Breakdown by Resort Package
                </h3>
                {financialReport.byPackage.length === 0 ? (
                  <p className="text-xs text-slate-500">No confirmed bookings in this period.</p>
                ) : (
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2">Package</th>
                        <th className="py-2">Bookings</th>
                        <th className="py-2 text-right">Revenue</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {financialReport.byPackage.map((row) => (
                        <tr key={row.name}>
                          <td className="py-2.5 font-bold text-[#0B3553]">{row.name}</td>
                          <td className="py-2.5">{row.count}</td>
                          <td className="py-2.5 text-right font-extrabold">
                            {formatPHP(row.revenue)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="lg:col-span-5 bg-white rounded-3xl border border-[#E6DBC8] p-6 space-y-3 print:hidden">
                <h3 className="text-base font-bold text-[#0B3553]">
                  Log Resort Expense (For Net Profit)
                </h3>
                <p className="text-xs text-slate-500">{SOON}</p>
                <form onSubmit={(e) => e.preventDefault()} className="text-xs">
                  <fieldset disabled className="space-y-2.5 disabled:opacity-60">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="date"
                      value={expenseForm.expenseDate}
                      onChange={(e) =>
                        setExpenseForm({ ...expenseForm, expenseDate: e.target.value })
                      }
                      className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200"
                    />
                    <select
                      value={expenseForm.category}
                      onChange={(e) =>
                        setExpenseForm({ ...expenseForm, category: e.target.value })
                      }
                      className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-semibold"
                    >
                      <option>Utilities / Meralco</option>
                      <option>Pool Chemicals &amp; Water</option>
                      <option>Staff &amp; Caretaker</option>
                      <option>LPG / Ice / Charcoal Restock</option>
                      <option>Maintenance &amp; Repairs</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Note (e.g. Chlorine)"
                      value={expenseForm.description}
                      onChange={(e) =>
                        setExpenseForm({ ...expenseForm, description: e.target.value })
                      }
                      className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200"
                    />
                    <input
                      type="number"
                      required
                      placeholder="Amount ₱"
                      value={expenseForm.amount}
                      onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })}
                      className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-bold"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full py-2.5 rounded-xl bg-[#0B3553] text-white font-bold cursor-pointer"
                  >
                    Record Expense
                  </button>
                  </fieldset>
                </form>
              </div>
            </div>
          </div>
        )}
    </>
  );
}
