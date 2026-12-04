// Temporary holder: the analytics tab, moved out of AdminPortal verbatim.
// Task 12 replaces it; the old token/localStorage data layer goes with them.
import { useState, useEffect, useMemo, useCallback } from 'react';
import { Download, Printer } from 'lucide-react';
import { formatPHP } from '../../utils/dateUtils.js';
import {
  apiFetchWithFallback,
  getLocalDemoState,
  saveLocalDemoState
} from '../../utils/localStoreFallback.js';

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

export default function LegacyTabs({ activeTab, flash }) {
  const flashSaved = flash;
  const adminToken = ''; // legacy: cookies replace the bearer token; rewired in later tasks
  const [bookings, setBookings] = useState([]);
  const [expenses, setExpenses] = useState([]);

  // Analytics States
  const [reportYear, setReportYear] = useState(() => String(new Date().getFullYear()));
  const [reportMonth, setReportMonth] = useState('all');
  const [expenseForm, setExpenseForm] = useState({
    expenseDate: new Date().toISOString().slice(0, 10),
    category: 'Utilities / Meralco',
    description: '',
    amount: ''
  });

  const fetchAdminBundle = useCallback(async (token) => {
    const headers = { Authorization: `Bearer ${token}` };

    const bRes = await apiFetchWithFallback('/admin/bookings', { method: 'GET', headers }, async () => {
      const local = getLocalDemoState();
      return { status: 'success', bookings: local.bookings, expenses: local.expenses };
    });
    return { bRes };
  }, []);

  const applyAdminBundle = useCallback(({ bRes }) => {
    if (bRes.ok) {
      setBookings(bRes.data.bookings || []);
      setExpenses(bRes.data.expenses || []);
    }
  }, []);

  const loadAllAdminData = useCallback(
    async (token = adminToken) => {
      const bundle = await fetchAdminBundle(token);
      applyAdminBundle(bundle);
    },
    [adminToken, fetchAdminBundle, applyAdminBundle]
  );

  useEffect(() => {
    let cancelled = false;
    fetchAdminBundle(adminToken).then((bundle) => {
      if (!cancelled) applyAdminBundle(bundle);
    });
    return () => {
      cancelled = true;
    };
  }, [adminToken, fetchAdminBundle, applyAdminBundle]);

  // --- EXPENSE HANDLER ---
  const handleAddExpense = async (e) => {
    e.preventDefault();
    if (!expenseForm.amount) return;
    await apiFetchWithFallback(
      '/admin/bookings',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ type: 'expense', ...expenseForm })
      },
      async () => {
        const local = getLocalDemoState();
        local.expenses = [
          {
            id: Date.now(),
            expense_date: expenseForm.expenseDate,
            category: expenseForm.category,
            description: expenseForm.description,
            amount: Number(expenseForm.amount)
          },
          ...(local.expenses || [])
        ];
        saveLocalDemoState(local);
        return { status: 'success' };
      }
    );
    setExpenseForm((prev) => ({ ...prev, description: '', amount: '' }));
    flashSaved('Expense recorded in Financial Report!');
    loadAllAdminData();
  };

  // --- COMPUTED FINANCIAL ANALYTICS (MONTHLY / YEARLY) ---
  const financialReport = useMemo(() => {
    const prefix = reportMonth === 'all' ? `${reportYear}-` : `${reportYear}-${reportMonth}`;
    const periodBookings = bookings.filter((b) => String(b.check_in_date || '').startsWith(prefix));
    const confirmed = periodBookings.filter((b) => b.status === 'Booked' || b.status === 'Done');
    const canceledCount = periodBookings.filter((b) => b.status === 'Canceled').length;

    const packageRev = confirmed.reduce((s, b) => s + Number(b.total_rate || 0), 0);
    const addonsRev = confirmed.reduce((s, b) => s + Number(b.on_site_addons_total || 0), 0);
    const grossRevenue = packageRev + addonsRev;
    const depositsCollected = confirmed.reduce((s, b) => s + Number(b.down_payment_50 || 0), 0);
    const upgradeRevenue = confirmed.reduce((s, b) => s + Number(b.room_upgrade_fee || 0), 0);
    const promoDiscounts = confirmed.reduce((s, b) => s + Number(b.discount_amount || 0), 0);
    const totalGuests = confirmed.reduce((s, b) => s + Number(b.guest_count || 0), 0);

    const periodExpenses = expenses.filter((ex) => String(ex.expense_date || '').startsWith(prefix));
    const totalExpenses = periodExpenses.reduce((s, ex) => s + Number(ex.amount || 0), 0);

    // Package Breakdown
    const pkgMap = {};
    for (const b of confirmed) {
      const key = b.package_name || b.package_id;
      if (!pkgMap[key]) pkgMap[key] = { name: key, count: 0, revenue: 0 };
      pkgMap[key].count += 1;
      pkgMap[key].revenue += Number(b.total_rate || 0) + Number(b.on_site_addons_total || 0);
    }

    // 12-Month Bar Series for Selected Year
    const monthlyBars = Array.from({ length: 12 }, (_, idx) => {
      const m = String(idx + 1).padStart(2, '0');
      const ym = `${reportYear}-${m}`;
      const rev = bookings
        .filter(
          (b) =>
            (b.status === 'Booked' || b.status === 'Done') &&
            String(b.check_in_date || '').startsWith(ym)
        )
        .reduce(
          (sum, b) => sum + Number(b.total_rate || 0) + Number(b.on_site_addons_total || 0),
          0
        );
      return { monthNum: m, label: MONTH_OPTIONS[idx + 1].label.slice(0, 3), revenue: rev };
    });

    const maxBar = Math.max(1, ...monthlyBars.map((m) => m.revenue));

    return {
      confirmedBookings: confirmed,
      confirmedCount: confirmed.length,
      canceledCount,
      grossRevenue,
      depositsCollected,
      arrivalBalance: Math.max(0, grossRevenue - depositsCollected),
      upgradeRevenue,
      addonsRev,
      promoDiscounts,
      totalGuests,
      totalExpenses,
      netProfit: grossRevenue - totalExpenses,
      byPackage: Object.values(pkgMap).sort((a, b) => b.revenue - a.revenue),
      monthlyBars,
      maxBar,
      periodExpenses
    };
  }, [bookings, expenses, reportYear, reportMonth]);

  const handleExportCsv = () => {
    const headers = [
      'BookingID',
      'CheckInDate',
      'CheckOutDate',
      'Status',
      'Category',
      'Package',
      'RoomTier',
      'Guests',
      'RoomUpgradeFee',
      'PromoCode',
      'PromoDiscount',
      'PackageTotal',
      'OnSiteAddOns',
      'GrossTotal',
      'DownPayment50'
    ];
    const rows = financialReport.confirmedBookings.map((b) => [
      b.booking_id,
      b.check_in_date,
      b.check_out_date,
      b.status,
      b.category,
      `"${(b.package_name || '').replace(/"/g, '""')}"`,
      `"${(b.room_tier_name || '').replace(/"/g, '""')}"`,
      b.guest_count,
      b.room_upgrade_fee || 0,
      b.promo_code || '',
      b.discount_amount || 0,
      b.total_rate || 0,
      b.on_site_addons_total || 0,
      Number(b.total_rate || 0) + Number(b.on_site_addons_total || 0),
      b.down_payment_50 || 0
    ]);

    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `TheForts-Financial-Report-${reportYear}-${reportMonth}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
        {/* =========================================================
            TAB 4: MONTHLY & YEARLY FINANCIAL ANALYTICS REPORTS
        ========================================================= */}
        {activeTab === 'analytics' && (
          <div className="space-y-6">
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
                  onClick={handleExportCsv}
                  className="px-3.5 py-2 rounded-xl bg-[#F5EFE6] hover:bg-[#ebe1d1] text-[#0B3553] border border-[#E6DBC8] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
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
                <form onSubmit={handleAddExpense} className="space-y-2.5 text-xs">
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
                </form>
              </div>
            </div>
          </div>
        )}
    </>
  );
}
