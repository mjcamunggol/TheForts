import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  BarChart3,
  CalendarCheck2,
  Check,
  Download,
  Eye,
  Lock,
  LogOut,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Sliders,
  Tag,
  Trash2
} from 'lucide-react';
import { formatPHP } from '../utils/dateUtils.js';
import {
  apiFetchWithFallback,
  getLocalDemoState,
  saveLocalDemoState
} from '../utils/localStoreFallback.js';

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

export default function AdminPortal() {
  const [adminToken, setAdminToken] = useState(
    () => sessionStorage.getItem('theforts_admin_token') || ''
  );
  const [passwordInput, setPasswordInput] = useState('');
  const [loginError, setLoginError] = useState('');
  const [activeTab, setActiveTab] = useState('bookings'); // 'bookings' | 'builder' | 'promos' | 'analytics'
  const [saveBannerMsg, setSaveBannerMsg] = useState('');

  // Data States
  const [bookings, setBookings] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState('');

  // Builder States
  const [siteConfig, setSiteConfig] = useState(null);
  const [paymongoEnabled, setPaymongoEnabled] = useState(false);

  // Promo States
  const [promoSystemEnabled, setPromoSystemEnabled] = useState(true);
  const [promoCodes, setPromoCodes] = useState([]);
  const [promosTabCards, setPromosTabCards] = useState([]);
  const [newCodeForm, setNewCodeForm] = useState({
    code: '',
    description: '',
    discountType: 'FIXED',
    discountValue: 500,
    minSpend: 5000,
    validUntil: ''
  });
  const [newCardForm, setNewCardForm] = useState({
    title: '',
    badgeLabel: 'Limited Offer',
    description: '',
    promoCode: '',
    validUntil: ''
  });

  // Analytics States
  const [reportYear, setReportYear] = useState(() => String(new Date().getFullYear()));
  const [reportMonth, setReportMonth] = useState('all');
  const [expenseForm, setExpenseForm] = useState({
    expenseDate: new Date().toISOString().slice(0, 10),
    category: 'Utilities / Meralco',
    description: '',
    amount: ''
  });

  useEffect(() => {
    document.title = 'Admin Portal — The Forts Riverside';
    let meta = document.querySelector('meta[name="robots"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'robots';
      document.head.appendChild(meta);
    }
    meta.content = 'noindex, nofollow';
  }, []);

  const flashSaved = (msg) => {
    setSaveBannerMsg(msg);
    setTimeout(() => setSaveBannerMsg(''), 3500);
  };

  const fetchAdminBundle = useCallback(async (token) => {
    const headers = { Authorization: `Bearer ${token}` };

    const [bRes, cRes, pRes] = await Promise.all([
      apiFetchWithFallback('/admin/bookings', { method: 'GET', headers }, async () => {
        const local = getLocalDemoState();
        return { status: 'success', bookings: local.bookings, expenses: local.expenses };
      }),
      apiFetchWithFallback('/admin/site-config', { method: 'GET', headers }, async () => {
        const local = getLocalDemoState();
        return {
          status: 'success',
          siteConfig: { ...local.siteConfig, paymongo_enabled: local.paymongoEnabled }
        };
      }),
      apiFetchWithFallback('/admin/promos', { method: 'GET', headers }, async () => {
        const local = getLocalDemoState();
        return {
          status: 'success',
          promoSystemEnabled: local.promoSystemEnabled,
          promoCodes: local.promoCodes,
          promosTab: local.promosTab
        };
      })
    ]);
    return { bRes, cRes, pRes };
  }, []);

  const applyAdminBundle = useCallback(({ bRes, cRes, pRes }) => {
    if (bRes.ok) {
      setBookings(bRes.data.bookings || []);
      setExpenses(bRes.data.expenses || []);
    }
    if (cRes.ok && cRes.data.siteConfig) {
      setSiteConfig(cRes.data.siteConfig);
      setPaymongoEnabled(Boolean(cRes.data.siteConfig.paymongo_enabled));
    }
    if (pRes.ok) {
      setPromoSystemEnabled(pRes.data.promoSystemEnabled !== false);
      setPromoCodes(pRes.data.promoCodes || []);
      setPromosTabCards(pRes.data.promosTab || []);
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
    if (!adminToken) return;
    let cancelled = false;
    fetchAdminBundle(adminToken).then((bundle) => {
      if (!cancelled) applyAdminBundle(bundle);
    });
    return () => {
      cancelled = true;
    };
  }, [adminToken, fetchAdminBundle, applyAdminBundle]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError('');
    const { ok, data } = await apiFetchWithFallback(
      '/admin/login',
      { method: 'POST', body: JSON.stringify({ password: passwordInput }) },
      async () => {
        if (passwordInput === 'fortsadmin2026' || passwordInput === 'admin123') {
          return { status: 'success', token: 'local-demo-admin-token' };
        }
        return {
          status: 'error',
          message: 'Incorrect password'
        };
      }
    );

    if (ok && data.token) {
      sessionStorage.setItem('theforts_admin_token', data.token);
      setAdminToken(data.token);
      setPasswordInput('');
    } else {
      setLoginError(data?.message || 'Invalid admin password.');
    }
  };

  // --- BOOKINGS HANDLERS ---
  const handleStatusUpdate = async (bookingId, status, customTotalRate = undefined) => {
    await apiFetchWithFallback(
      '/admin/bookings',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          bookingId,
          status,
          ...(customTotalRate !== undefined ? { totalRate: Number(customTotalRate) } : {})
        })
      },
      async () => {
        const local = getLocalDemoState();
        local.bookings = local.bookings.map((b) => {
          if (b.booking_id !== bookingId) return b;
          const total = customTotalRate !== undefined ? Number(customTotalRate) : b.total_rate;
          return {
            ...b,
            status,
            total_rate: total,
            down_payment_50: total > 0 && !b.down_payment_50 ? Math.round(total * 0.5) : b.down_payment_50
          };
        });
        saveLocalDemoState(local);
        return { status: 'success' };
      }
    );
    flashSaved(`Booking ${bookingId} updated to ${status}!`);
    loadAllAdminData();
  };

  // --- BUILDER SAVE HANDLER ---
  const handleSaveBuilder = async () => {
    if (!siteConfig) return;
    const updates = {
      ...siteConfig,
      paymongo_enabled: paymongoEnabled
    };

    await apiFetchWithFallback(
      '/admin/site-config',
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ updates })
      },
      async () => {
        const local = getLocalDemoState();
        local.siteConfig = siteConfig;
        local.paymongoEnabled = paymongoEnabled;
        saveLocalDemoState(local);
        return { status: 'success' };
      }
    );
    flashSaved('Website Builder changes saved and live on the website!');
  };

  // --- PROMOS HANDLERS ---
  const handleToggleMasterPromo = async (nextVal) => {
    setPromoSystemEnabled(nextVal);
    await apiFetchWithFallback(
      '/admin/promos',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'toggle_master', enabled: nextVal })
      },
      async () => {
        const local = getLocalDemoState();
        local.promoSystemEnabled = nextVal;
        saveLocalDemoState(local);
        return { status: 'success' };
      }
    );
    flashSaved(`Promo Code System turned ${nextVal ? 'ON' : 'OFF'}.`);
  };

  const handleCreatePromoCode = async (e) => {
    e.preventDefault();
    const cleanCode = newCodeForm.code.trim().toUpperCase();
    if (!cleanCode) return;

    await apiFetchWithFallback(
      '/admin/promos',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ type: 'promo_code', ...newCodeForm, code: cleanCode })
      },
      async () => {
        const local = getLocalDemoState();
        const filtered = local.promoCodes.filter((c) => c.code !== cleanCode);
        local.promoCodes = [
          {
            code: cleanCode,
            description: newCodeForm.description,
            discount_type: newCodeForm.discountType,
            discount_value: Number(newCodeForm.discountValue),
            min_spend: Number(newCodeForm.minSpend || 0),
            applicable_category: 'all',
            valid_until: newCodeForm.validUntil || null,
            current_uses: 0,
            is_active: 1
          },
          ...filtered
        ];
        saveLocalDemoState(local);
        return { status: 'success' };
      }
    );
    setNewCodeForm({
      code: '',
      description: '',
      discountType: 'FIXED',
      discountValue: 500,
      minSpend: 5000,
      validUntil: ''
    });
    flashSaved(`Promo code ${cleanCode} saved!`);
    loadAllAdminData();
  };

  const handleToggleCode = async (code, nextActive) => {
    await apiFetchWithFallback(
      '/admin/promos',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'toggle_code', code, isActive: nextActive })
      },
      async () => {
        const local = getLocalDemoState();
        local.promoCodes = local.promoCodes.map((c) =>
          c.code === code ? { ...c, is_active: nextActive ? 1 : 0 } : c
        );
        saveLocalDemoState(local);
        return { status: 'success' };
      }
    );
    loadAllAdminData();
  };

  const handleDeleteCode = async (code) => {
    await apiFetchWithFallback(
      `/admin/promos?code=${encodeURIComponent(code)}`,
      { method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } },
      async () => {
        const local = getLocalDemoState();
        local.promoCodes = local.promoCodes.filter((c) => c.code !== code);
        saveLocalDemoState(local);
        return { status: 'success' };
      }
    );
    loadAllAdminData();
  };

  const handleCreatePromoCard = async (e) => {
    e.preventDefault();
    if (!newCardForm.title.trim()) return;
    await apiFetchWithFallback(
      '/admin/promos',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ type: 'promo_card', ...newCardForm })
      },
      async () => {
        const local = getLocalDemoState();
        local.promosTab = [
          {
            id: Date.now(),
            title: newCardForm.title,
            badge_label: newCardForm.badgeLabel,
            description: newCardForm.description,
            promo_code: newCardForm.promoCode.trim().toUpperCase() || null,
            valid_until: newCardForm.validUntil || null,
            is_active: 1
          },
          ...local.promosTab
        ];
        saveLocalDemoState(local);
        return { status: 'success' };
      }
    );
    setNewCardForm({
      title: '',
      badgeLabel: 'Limited Offer',
      description: '',
      promoCode: '',
      validUntil: ''
    });
    flashSaved('New Promo Card published to Promos tab!');
    loadAllAdminData();
  };

  const handleToggleCard = async (id, nextActive) => {
    await apiFetchWithFallback(
      '/admin/promos',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'toggle_card', id, isActive: nextActive })
      },
      async () => {
        const local = getLocalDemoState();
        local.promosTab = local.promosTab.map((c) =>
          c.id === id ? { ...c, is_active: nextActive ? 1 : 0 } : c
        );
        saveLocalDemoState(local);
        return { status: 'success' };
      }
    );
    loadAllAdminData();
  };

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

  if (!adminToken) {
    return (
      <div className="min-h-screen bg-[#0B3553] flex items-center justify-center p-4">
        <form
          onSubmit={handleLogin}
          className="bg-white rounded-3xl max-w-md w-full p-8 border-2 border-[#C8AD7F] shadow-2xl space-y-5"
        >
          <div className="w-12 h-12 rounded-2xl bg-[#F5EFE6] text-[#0B3553] flex items-center justify-center">
            <Lock className="w-6 h-6" />
          </div>
          <div>
            <span className="text-[11px] uppercase tracking-widest font-extrabold text-[#8A6D3B]">
              Restricted Owner Access
            </span>
            <h1 className="text-2xl sm:text-3xl font-brand-serif font-bold text-[#0B3553] mt-0.5">
              Website Builder &amp; Financial Analytics
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Enter your owner password to manage live rates, promo codes, reservations, and
              monthly/yearly reports.
            </p>
          </div>

          {loginError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
              {loginError}
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-[#0B3553] mb-1">Admin Password</label>
            <input
              type="password"
              required
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              placeholder="Enter owner password"
              className="w-full px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-[#0B3553]"
            />
          </div>

          <button
            type="submit"
            className="w-full py-3.5 rounded-xl bg-[#0B3553] hover:bg-[#16486B] text-white font-bold text-sm cursor-pointer"
          >
            Sign In to Owner Portal
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-slate-800 pb-20">
      <header className="bg-[#0B3553] text-white py-4 px-4 sm:px-8 border-b-2 border-[#C8AD7F] sticky top-0 z-40 print:hidden">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="text-[10px] uppercase tracking-widest text-[#C8AD7F] font-bold">
              The Forts Riverside • Owner Control Center
            </span>
            <h1 className="text-xl sm:text-2xl font-brand-serif font-bold">
              Builder, Promos &amp; Financial Analytics
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <a
              href="/"
              target="_blank"
              rel="noreferrer"
              className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold flex items-center gap-1.5"
            >
              <Eye className="w-3.5 h-3.5" />
              View Live Site
            </a>
            <button
              type="button"
              onClick={() => loadAllAdminData()}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 cursor-pointer"
              title="Refresh Data"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                sessionStorage.removeItem('theforts_admin_token');
                setAdminToken('');
              }}
              className="px-3 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-8 pt-6 space-y-6">
        {saveBannerMsg && (
          <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm font-bold flex items-center gap-2 print:hidden">
            <Check className="w-4 h-4 text-emerald-600" />
            {saveBannerMsg}
          </div>
        )}

        {/* PORTAL TAB BAR */}
        <div className="flex flex-wrap gap-2 bg-white p-2 rounded-2xl border border-[#E6DBC8] shadow-2xs print:hidden">
          {[
            { id: 'bookings', label: `Reservations (${bookings.length})`, icon: CalendarCheck2 },
            { id: 'builder', label: 'Website Builder (Live CMS)', icon: Sliders },
            { id: 'promos', label: 'Promo Codes & Promos Tab', icon: Tag },
            { id: 'analytics', label: 'Financial Analytics & Reports', icon: BarChart3 }
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 transition-all cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-[#0B3553] text-white shadow-xs'
                    : 'text-slate-600 hover:bg-[#FAF8F5]'
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* =========================================================
            TAB 1: RESERVATIONS & RECEIPT VERIFICATION
        ========================================================= */}
        {activeTab === 'bookings' && (
          <div className="bg-white rounded-3xl border border-[#E6DBC8] overflow-hidden shadow-2xs">
            <div className="p-5 sm:p-6 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xl font-brand-serif font-bold text-[#0B3553]">
                  Live Reservations &amp; Event Inquiries
                </h2>
                <p className="text-xs text-slate-500">
                  Changing status to &ldquo;Booked&rdquo; or &ldquo;Canceled&rdquo; automatically
                  dispatches official emails &amp; QR Gate Passes.
                </p>
              </div>
              <a
                href="/staff"
                target="_blank"
                rel="noreferrer"
                className="text-xs font-bold text-[#1D5B8C] underline"
              >
                Open Caretaker Mobile Board (/staff) →
              </a>
            </div>

            {bookings.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No reservations recorded yet. Test a booking on the main site to see it appear here!
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F5EFE6] text-[#0B3553] uppercase font-extrabold">
                      <th className="py-3 px-4">Ref / Status</th>
                      <th className="py-3 px-4">Guest</th>
                      <th className="py-3 px-4">Package &amp; Room</th>
                      <th className="py-3 px-4">Dates</th>
                      <th className="py-3 px-4">Financials</th>
                      <th className="py-3 px-4 text-right">Quick Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {bookings.map((b) => (
                      <tr key={b.booking_id} className="hover:bg-[#FAF8F5]">
                        <td className="py-3.5 px-4">
                          <span className="font-mono font-bold text-[#0B3553] block">
                            {b.booking_id}
                          </span>
                          <span
                            className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                              b.status === 'Booked' || b.status === 'Done'
                                ? 'bg-emerald-100 text-emerald-800'
                                : b.status === 'Canceled'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {b.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-4">
                          <p className="font-bold text-slate-800">
                            {b.guest_name} ({b.guest_count}p)
                          </p>
                          <p className="text-slate-500">{b.guest_phone}</p>
                          <p className="text-slate-400">{b.guest_email}</p>
                        </td>
                        <td className="py-3.5 px-4">
                          <p className="font-bold text-[#0B3553]">{b.package_name}</p>
                          {b.room_tier_name && (
                            <p className="text-[#8A6D3B] font-semibold">{b.room_tier_name}</p>
                          )}
                          {b.promo_code && (
                            <span className="inline-block mt-0.5 bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded font-mono text-[10px]">
                              Promo: {b.promo_code} (-{formatPHP(b.discount_amount)})
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <p className="font-semibold">
                            {b.check_in_date} → {b.check_out_date}
                          </p>
                          <p className="text-slate-500">
                            {b.check_in_time} – {b.check_out_time}
                          </p>
                        </td>
                        <td className="py-3.5 px-4">
                          <p className="font-extrabold text-[#0B3553]">
                            Total: {formatPHP(b.total_rate)}
                          </p>
                          <p className="text-slate-600">50% DP: {formatPHP(b.down_payment_50)}</p>
                          {b.payment_ref && (
                            <p className="font-mono text-[11px] text-emerald-700">
                              Ref: {b.payment_ref}
                            </p>
                          )}
                          {b.receipt_url && String(b.receipt_url).startsWith('data:image') && (
                            <button
                              type="button"
                              onClick={() => setReceiptPreviewUrl(b.receipt_url)}
                              className="underline text-[#1D5B8C] font-bold mt-0.5 cursor-pointer"
                            >
                              View Screenshot
                            </button>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right space-x-1.5 whitespace-nowrap">
                          {b.category === 'events' && b.status === 'Inquiry' && (
                            <button
                              type="button"
                              onClick={() => {
                                const quote = window.prompt(
                                  'Enter agreed Total Event Price (PHP):',
                                  '10000'
                                );
                                if (quote) handleStatusUpdate(b.booking_id, 'Booked', Number(quote));
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-[#8A6D3B] text-white font-bold cursor-pointer"
                            >
                              Set Quote &amp; Book
                            </button>
                          )}
                          {b.status !== 'Booked' && b.status !== 'Done' && (
                            <button
                              type="button"
                              onClick={() => handleStatusUpdate(b.booking_id, 'Booked')}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-bold cursor-pointer"
                            >
                              Mark Booked
                            </button>
                          )}
                          {b.status === 'Booked' && (
                            <button
                              type="button"
                              onClick={() => handleStatusUpdate(b.booking_id, 'Done')}
                              className="px-2.5 py-1.5 rounded-lg bg-[#0B3553] text-white font-bold cursor-pointer"
                            >
                              Complete (Done)
                            </button>
                          )}
                          {b.status !== 'Canceled' && (
                            <button
                              type="button"
                              onClick={() => handleStatusUpdate(b.booking_id, 'Canceled')}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 font-bold cursor-pointer"
                            >
                              Cancel
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* =========================================================
            TAB 2: WEBSITE BUILDER (LIVE CMS EDITOR)
        ========================================================= */}
        {activeTab === 'builder' && siteConfig && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-5 rounded-3xl border border-[#E6DBC8]">
              <div>
                <h2 className="text-xl font-brand-serif font-bold text-[#0B3553]">
                  Live Website Content &amp; Rate Builder
                </h2>
                <p className="text-xs text-slate-500">
                  Edit rates, room tiers, announcement banners, payment accounts, or FAQs below and
                  click Save to update the website immediately without editing GitHub code.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSaveBuilder}
                className="px-5 py-3 rounded-xl bg-[#0B3553] hover:bg-[#16486B] text-white text-xs sm:text-sm font-bold flex items-center gap-2 shadow-sm cursor-pointer"
              >
                <Save className="w-4 h-4" />
                Save &amp; Publish to Website
              </button>
            </div>

            {/* Banner + Payment Accounts + Room Upgrade Fee + Optional PayMongo */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white rounded-3xl border border-[#E6DBC8] p-6 space-y-3">
                <h3 className="text-base font-bold text-[#0B3553]">
                  Top Announcement Bar &amp; Upgrade Rate
                </h3>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Main Highlight Text
                  </label>
                  <input
                    type="text"
                    value={siteConfig.banner?.highlight || ''}
                    onChange={(e) =>
                      setSiteConfig({
                        ...siteConfig,
                        banner: { ...siteConfig.banner, highlight: e.target.value }
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Room Upgrade Fee Per Tier Per Night (PHP)
                  </label>
                  <input
                    type="number"
                    value={siteConfig.room_upgrade_rate ?? 1000}
                    onChange={(e) =>
                      setSiteConfig({
                        ...siteConfig,
                        room_upgrade_rate: Number(e.target.value || 0)
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm font-bold"
                  />
                </div>
              </div>

              <div className="bg-white rounded-3xl border border-[#E6DBC8] p-6 space-y-3">
                <h3 className="text-base font-bold text-[#0B3553]">
                  GCash, BDO &amp; Gateway Settings
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">GCash #</label>
                    <input
                      type="text"
                      value={siteConfig.payment_accounts?.gcashNumber || ''}
                      onChange={(e) =>
                        setSiteConfig({
                          ...siteConfig,
                          payment_accounts: {
                            ...siteConfig.payment_accounts,
                            gcashNumber: e.target.value,
                            gcashCopyValue: e.target.value.replace(/\D/g, '')
                          }
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">BDO #</label>
                    <input
                      type="text"
                      value={siteConfig.payment_accounts?.bdoNumber || ''}
                      onChange={(e) =>
                        setSiteConfig({
                          ...siteConfig,
                          payment_accounts: {
                            ...siteConfig.payment_accounts,
                            bdoNumber: e.target.value,
                            bdoCopyValue: e.target.value.replace(/\D/g, '')
                          }
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                    />
                  </div>
                </div>

                <label className="flex items-start gap-2.5 pt-2 text-xs text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={paymongoEnabled}
                    onChange={(e) => setPaymongoEnabled(e.target.checked)}
                    className="mt-0.5 accent-[#0B3553]"
                  />
                  <span>
                    <strong>Optional PayMongo Auto-Checkout:</strong> Keep <strong>OFF</strong> for{' '}
                    <strong>₱0.00 fee</strong> direct GCash/BDO QR + receipt upload. (PayMongo charges
                    ~1.34% + VAT on QR Ph and ~2.23% + VAT on GCash).
                  </span>
                </label>
              </div>
            </div>

            {/* Packages Editor */}
            <div className="bg-white rounded-3xl border border-[#E6DBC8] p-6 space-y-4">
              <h3 className="text-base font-bold text-[#0B3553]">
                Packages, Rates &amp; Guest Capacities
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(siteConfig.packages || []).map((pkg, idx) => (
                  <div
                    key={pkg.id}
                    className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E6DBC8] space-y-2.5 text-xs"
                  >
                    <input
                      type="text"
                      value={pkg.name}
                      onChange={(e) => {
                        const updated = [...siteConfig.packages];
                        updated[idx] = { ...pkg, name: e.target.value };
                        setSiteConfig({ ...siteConfig, packages: updated });
                      }}
                      className="w-full font-bold text-sm text-[#0B3553] bg-white px-3 py-1.5 rounded-lg border border-slate-200"
                    />
                    {!pkg.isEvent && (
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500">
                            Weekday ₱
                          </label>
                          <input
                            type="number"
                            value={pkg.weekdayRate}
                            onChange={(e) => {
                              const updated = [...siteConfig.packages];
                              updated[idx] = { ...pkg, weekdayRate: Number(e.target.value) };
                              setSiteConfig({ ...siteConfig, packages: updated });
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-bold"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500">
                            Wknd/Hol ₱
                          </label>
                          <input
                            type="number"
                            value={pkg.weekendRate}
                            onChange={(e) => {
                              const updated = [...siteConfig.packages];
                              updated[idx] = { ...pkg, weekendRate: Number(e.target.value) };
                              setSiteConfig({ ...siteConfig, packages: updated });
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-bold"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500">
                            Max Pax
                          </label>
                          <input
                            type="number"
                            value={pkg.maxPax}
                            onChange={(e) => {
                              const updated = [...siteConfig.packages];
                              updated[idx] = { ...pkg, maxPax: Number(e.target.value) };
                              setSiteConfig({ ...siteConfig, packages: updated });
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-bold"
                          />
                        </div>
                      </div>
                    )}
                    <input
                      type="text"
                      value={pkg.includedRooms}
                      onChange={(e) => {
                        const updated = [...siteConfig.packages];
                        updated[idx] = { ...pkg, includedRooms: e.target.value };
                        setSiteConfig({ ...siteConfig, packages: updated });
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-600"
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* =========================================================
            TAB 3: PROMO CODES (ON/OFF) & PROMOS TAB MANAGER
        ========================================================= */}
        {activeTab === 'promos' && (
          <div className="space-y-6">
            {/* Master Promo Toggle */}
            <div className="bg-white rounded-3xl border border-[#E6DBC8] p-6 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-brand-serif font-bold text-[#0B3553]">
                  Master Promo Code System Switch
                </h2>
                <p className="text-xs text-slate-500">
                  Turn the entire Promo Code input box ON or OFF across the booking calculator.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleToggleMasterPromo(!promoSystemEnabled)}
                className={`px-5 py-2.5 rounded-full text-xs font-extrabold uppercase tracking-wider transition-all cursor-pointer ${
                  promoSystemEnabled
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                {promoSystemEnabled ? '● Promo System ON' : '○ Promo System OFF'}
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Create + Toggle Individual Promo Codes */}
              <div className="lg:col-span-7 bg-white rounded-3xl border border-[#E6DBC8] p-6 space-y-4">
                <h3 className="text-base font-bold text-[#0B3553]">
                  Promo Codes (Individual ON/OFF Control)
                </h3>

                <form
                  onSubmit={handleCreatePromoCode}
                  className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 p-4 rounded-2xl bg-[#FAF8F5] border border-[#E6DBC8] text-xs"
                >
                  <input
                    type="text"
                    required
                    placeholder="CODE (e.g. SUMMER500)"
                    value={newCodeForm.code}
                    onChange={(e) => setNewCodeForm({ ...newCodeForm, code: e.target.value })}
                    className="px-3 py-2 rounded-xl bg-white border border-slate-200 font-mono uppercase font-bold"
                  />
                  <select
                    value={newCodeForm.discountType}
                    onChange={(e) =>
                      setNewCodeForm({ ...newCodeForm, discountType: e.target.value })
                    }
                    className="px-3 py-2 rounded-xl bg-white border border-slate-200 font-semibold"
                  >
                    <option value="FIXED">Fixed Peso (₱)</option>
                    <option value="PERCENT">Percentage (%)</option>
                  </select>
                  <input
                    type="number"
                    required
                    placeholder="Amount (500 or 10)"
                    value={newCodeForm.discountValue}
                    onChange={(e) =>
                      setNewCodeForm({ ...newCodeForm, discountValue: e.target.value })
                    }
                    className="px-3 py-2 rounded-xl bg-white border border-slate-200 font-bold"
                  />
                  <input
                    type="number"
                    placeholder="Min Spend ₱"
                    value={newCodeForm.minSpend}
                    onChange={(e) => setNewCodeForm({ ...newCodeForm, minSpend: e.target.value })}
                    className="px-3 py-2 rounded-xl bg-white border border-slate-200"
                  />
                  <input
                    type="date"
                    value={newCodeForm.validUntil}
                    onChange={(e) => setNewCodeForm({ ...newCodeForm, validUntil: e.target.value })}
                    className="px-3 py-2 rounded-xl bg-white border border-slate-200"
                  />
                  <button
                    type="submit"
                    className="px-3 py-2 rounded-xl bg-[#0B3553] text-white font-bold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Save Code
                  </button>
                </form>

                <div className="space-y-2">
                  {promoCodes.map((c) => {
                    const active = Number(c.is_active) === 1 || c.is_active === true;
                    return (
                      <div
                        key={c.code}
                        className="p-3.5 rounded-2xl border border-slate-200 flex items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <span className="font-mono font-extrabold text-sm text-[#0B3553]">
                            {c.code}
                          </span>
                          <span className="ml-2 font-bold text-[#8A6D3B]">
                            {c.discount_type === 'PERCENT'
                              ? `${c.discount_value}% OFF`
                              : `${formatPHP(c.discount_value)} OFF`}
                          </span>
                          <p className="text-slate-500 mt-0.5">
                            Min {formatPHP(c.min_spend || 0)} • Used {c.current_uses || 0}x
                            {c.valid_until ? ` • Until ${c.valid_until}` : ''}
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleToggleCode(c.code, !active)}
                            className={`px-3 py-1.5 rounded-full font-extrabold cursor-pointer ${
                              active
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-200 text-slate-600'
                            }`}
                          >
                            {active ? 'ON' : 'OFF'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCode(c.code)}
                            className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Public Promos Tab Cards */}
              <div className="lg:col-span-5 bg-white rounded-3xl border border-[#E6DBC8] p-6 space-y-4">
                <h3 className="text-base font-bold text-[#0B3553]">
                  Public &ldquo;Promos&rdquo; Tab Cards
                </h3>
                <form
                  onSubmit={handleCreatePromoCard}
                  className="space-y-2.5 p-4 rounded-2xl bg-[#FAF8F5] border border-[#E6DBC8] text-xs"
                >
                  <input
                    type="text"
                    required
                    placeholder="Promo Headline (e.g. Weekday Barkada Saver)"
                    value={newCardForm.title}
                    onChange={(e) => setNewCardForm({ ...newCardForm, title: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 font-bold"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Badge (e.g. ₱500 OFF)"
                      value={newCardForm.badgeLabel}
                      onChange={(e) =>
                        setNewCardForm({ ...newCardForm, badgeLabel: e.target.value })
                      }
                      className="px-3 py-2 rounded-xl bg-white border border-slate-200"
                    />
                    <input
                      type="text"
                      placeholder="Linked Code (Optional)"
                      value={newCardForm.promoCode}
                      onChange={(e) =>
                        setNewCardForm({ ...newCardForm, promoCode: e.target.value })
                      }
                      className="px-3 py-2 rounded-xl bg-white border border-slate-200 font-mono uppercase"
                    />
                  </div>
                  <textarea
                    rows={2}
                    required
                    placeholder="Short promo details shown on website..."
                    value={newCardForm.description}
                    onChange={(e) =>
                      setNewCardForm({ ...newCardForm, description: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200"
                  />
                  <button
                    type="submit"
                    className="w-full py-2.5 rounded-xl bg-[#0B3553] text-white font-bold cursor-pointer"
                  >
                    Add Card to Promos Tab
                  </button>
                </form>

                <div className="space-y-2">
                  {promosTabCards.map((card) => {
                    const active = Number(card.is_active) === 1 || card.is_active === true;
                    return (
                      <div
                        key={card.id}
                        className="p-3 rounded-2xl border border-slate-200 flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-bold text-[#0B3553]">{card.title}</p>
                          <p className="text-slate-500">
                            {card.badge_label} {card.promo_code ? `• ${card.promo_code}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleCard(card.id, !active)}
                          className={`px-3 py-1 rounded-full font-extrabold cursor-pointer ${
                            active
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {active ? 'Shown' : 'Hidden'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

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
      </div>

      {/* Receipt Image Preview Lightbox */}
      {receiptPreviewUrl && (
        <div
          onClick={() => setReceiptPreviewUrl('')}
          className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4"
        >
          <img
            src={receiptPreviewUrl}
            alt="Uploaded Payment Proof"
            className="max-h-[85vh] rounded-2xl border-2 border-white shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
