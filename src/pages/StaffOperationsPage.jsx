import { useState, useEffect, useCallback } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  KeyRound,
  LogOut,
  Package,
  Plus,
  QrCode,
  RefreshCw,
  ShoppingBag,
  Users
} from 'lucide-react';
import { ON_SITE_ADDONS_CATALOG } from '../data/bookingData.js';
import { TURNOVER_CHECKLIST_ITEMS } from '../data/siteContent.js';
import { formatPHP } from '../utils/dateUtils.js';
import {
  apiFetchWithFallback,
  getLocalDemoState,
  saveLocalDemoState
} from '../utils/localStoreFallback.js';

export default function StaffOperationsPage() {
  const [staffToken, setStaffToken] = useState(
    () => sessionStorage.getItem('theforts_staff_token') || ''
  );
  const [pinInput, setPinInput] = useState('');
  const [loginError, setLoginError] = useState('');

  const [bookings, setBookings] = useState([]);
  const [inventory, setInventory] = useState([]);
  const [qrSearch, setQrSearch] = useState('');
  const [activeTab, setActiveTab] = useState('arrivals'); // 'arrivals' | 'inventory'

  useEffect(() => {
    document.title = 'Caretaker Operations — The Forts Riverside';
    let meta = document.querySelector('meta[name="robots"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'robots';
      document.head.appendChild(meta);
    }
    meta.content = 'noindex, nofollow';
  }, []);

  const fetchStaffPayload = useCallback(async (token) => {
    return apiFetchWithFallback(
      '/staff/operations',
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` }
      },
      async () => {
        const local = getLocalDemoState();
        const sanitized = local.bookings
          .filter((b) => ['Booked', 'Reserved', 'Inquiry'].includes(b.status))
          .map((b) => ({
            ...b,
            collectible_on_site:
              Math.max(0, Number(b.total_rate || 0) - Number(b.down_payment_50 || 0)) +
              Number(b.on_site_addons_total || 0)
          }));
        return {
          status: 'success',
          bookings: sanitized,
          inventory: local.inventory || []
        };
      }
    );
  }, []);

  const loadStaffData = useCallback(
    async (token = staffToken) => {
      const { ok, data } = await fetchStaffPayload(token);
      if (ok) {
        setBookings(data.bookings || []);
        setInventory(data.inventory || []);
      }
    },
    [staffToken, fetchStaffPayload]
  );

  useEffect(() => {
    if (!staffToken) return;
    let cancelled = false;
    fetchStaffPayload(staffToken).then(({ ok, data }) => {
      if (cancelled || !ok) return;
      setBookings(data.bookings || []);
      setInventory(data.inventory || []);
    });
    return () => {
      cancelled = true;
    };
  }, [staffToken, fetchStaffPayload]);

  const handleStaffLogin = async (e) => {
    e.preventDefault();
    setLoginError('');
    const { ok, data } = await apiFetchWithFallback(
      '/staff/login',
      { method: 'POST', body: JSON.stringify({ pin: pinInput }) },
      async () => {
        if (pinInput === '246810' || pinInput === '1234') {
          return { status: 'success', token: 'local-demo-staff-token' };
        }
        return {
          status: 'error',
          message: 'Invalid PIN (Local preview demo PIN: 246810)'
        };
      }
    );

    if (ok && data.token) {
      sessionStorage.setItem('theforts_staff_token', data.token);
      setStaffToken(data.token);
      setPinInput('');
    } else {
      setLoginError(data?.message || 'Invalid Caretaker PIN');
    }
  };

  const handleChecklistToggle = async (booking, itemKey) => {
    let current;
    try {
      current =
        typeof booking.turnover_checklist_json === 'string'
          ? JSON.parse(booking.turnover_checklist_json || '{}')
          : booking.turnover_checklist_json || {};
    } catch {
      current = {};
    }
    const updatedChecklist = { ...current, [itemKey]: !current[itemKey] };

    await apiFetchWithFallback(
      '/staff/operations',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({
          action: 'update_checklist',
          bookingId: booking.booking_id,
          checklist: updatedChecklist
        })
      },
      async () => {
        const local = getLocalDemoState();
        local.bookings = local.bookings.map((b) =>
          b.booking_id === booking.booking_id
            ? { ...b, turnover_checklist_json: JSON.stringify(updatedChecklist) }
            : b
        );
        saveLocalDemoState(local);
        return { status: 'success' };
      }
    );
    loadStaffData();
  };

  const handleCheckInGuest = async (booking) => {
    await apiFetchWithFallback(
      '/staff/operations',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({
          action: 'check_in_guest',
          bookingId: booking.booking_id,
          actualGuestCount: booking.guest_count
        })
      },
      async () => {
        const local = getLocalDemoState();
        local.bookings = local.bookings.map((b) =>
          b.booking_id === booking.booking_id
            ? { ...b, checked_in_at: new Date().toISOString() }
            : b
        );
        saveLocalDemoState(local);
        return { status: 'success' };
      }
    );
    loadStaffData();
  };

  const handleAddPosItem = async (booking, catalogItem) => {
    await apiFetchWithFallback(
      '/staff/operations',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({
          action: 'add_onsite_pos_item',
          bookingId: booking.booking_id,
          itemKey: catalogItem.itemKey,
          label: catalogItem.label,
          qty: 1,
          unitPrice: catalogItem.unitPrice,
          inventoryKey: catalogItem.inventoryKey
        })
      },
      async () => {
        const local = getLocalDemoState();
        local.bookings = local.bookings.map((b) => {
          if (b.booking_id !== booking.booking_id) return b;
          const prevAddons = Number(b.on_site_addons_total || 0);
          return { ...b, on_site_addons_total: prevAddons + catalogItem.unitPrice };
        });
        if (catalogItem.inventoryKey) {
          local.inventory = (local.inventory || []).map((inv) =>
            inv.item_key === catalogItem.inventoryKey
              ? { ...inv, stock_count: Math.max(0, inv.stock_count - 1) }
              : inv
          );
        }
        saveLocalDemoState(local);
        return { status: 'success' };
      }
    );
    loadStaffData();
  };

  const handleFloaterDeposit = async (booking, nextStatus) => {
    await apiFetchWithFallback(
      '/staff/operations',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({
          action: 'update_floater_deposit',
          bookingId: booking.booking_id,
          depositStatus: nextStatus
        })
      },
      async () => {
        const local = getLocalDemoState();
        local.bookings = local.bookings.map((b) =>
          b.booking_id === booking.booking_id ? { ...b, floater_deposit_status: nextStatus } : b
        );
        saveLocalDemoState(local);
        return { status: 'success' };
      }
    );
    loadStaffData();
  };

  const handleAdjustStock = async (item, delta) => {
    const nextCount = Math.max(0, Number(item.stock_count || 0) + delta);
    await apiFetchWithFallback(
      '/staff/operations',
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${staffToken}` },
        body: JSON.stringify({
          action: 'adjust_inventory',
          itemKey: item.item_key,
          stockCount: nextCount
        })
      },
      async () => {
        const local = getLocalDemoState();
        local.inventory = (local.inventory || []).map((i) =>
          i.item_key === item.item_key ? { ...i, stock_count: nextCount } : i
        );
        saveLocalDemoState(local);
        return { status: 'success' };
      }
    );
    loadStaffData();
  };

  if (!staffToken) {
    return (
      <div className="min-h-screen bg-[#0B3553] flex items-center justify-center p-4">
        <form
          onSubmit={handleStaffLogin}
          className="bg-white rounded-3xl max-w-sm w-full p-7 border-2 border-[#C8AD7F] shadow-2xl space-y-4"
        >
          <div className="w-12 h-12 rounded-2xl bg-[#F5EFE6] text-[#0B3553] flex items-center justify-center">
            <KeyRound className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl font-brand-serif font-bold text-[#0B3553]">
              Caretaker &amp; Staff Board
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Enter your Staff PIN to view arrivals, room prep checklists, and stock counts.
            </p>
          </div>
          {loginError && (
            <p className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
              {loginError}
            </p>
          )}
          <input
            type="password"
            inputMode="numeric"
            required
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            placeholder="Enter Staff PIN"
            className="w-full px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-center tracking-widest font-mono text-lg"
          />
          <button
            type="submit"
            className="w-full py-3 rounded-xl bg-[#0B3553] hover:bg-[#16486B] text-white font-bold text-sm cursor-pointer"
          >
            Unlock Operations Board
          </button>
        </form>
      </div>
    );
  }

  const filteredBookings = bookings.filter((b) =>
    !qrSearch.trim()
      ? true
      : b.booking_id.toLowerCase().includes(qrSearch.toLowerCase()) ||
        b.guest_name.toLowerCase().includes(qrSearch.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-slate-800 pb-16">
      <header className="bg-[#0B3553] text-white py-4 px-4 sm:px-6 border-b-2 border-[#C8AD7F] sticky top-0 z-30">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div>
            <span className="text-[10px] uppercase tracking-widest text-[#C8AD7F] font-bold">
              Personnel Operations View (Zero Financial Totals Shown)
            </span>
            <h1 className="text-xl font-brand-serif font-bold">
              The Forts Caretaker Checklist &amp; Gate Pass
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => loadStaffData()}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 cursor-pointer"
              title="Refresh"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                sessionStorage.removeItem('theforts_staff_token');
                setStaffToken('');
              }}
              className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Lock
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex bg-white p-1.5 rounded-2xl border border-[#E6DBC8]">
            <button
              type="button"
              onClick={() => setActiveTab('arrivals')}
              className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'arrivals' ? 'bg-[#0B3553] text-white' : 'text-slate-600'
              }`}
            >
              <ClipboardCheck className="w-4 h-4" />
              Arrivals, Prep &amp; Add-On POS ({bookings.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('inventory')}
              className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'inventory' ? 'bg-[#0B3553] text-white' : 'text-slate-600'
              }`}
            >
              <Package className="w-4 h-4" />
              Consumables Stock ({inventory.length})
            </button>
          </div>

          {activeTab === 'arrivals' && (
            <div className="relative flex-1 min-w-[220px] max-w-xs">
              <QrCode className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                value={qrSearch}
                onChange={(e) => setQrSearch(e.target.value)}
                placeholder="Verify Gate Pass ID or Guest..."
                className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-white border border-[#E6DBC8] text-xs font-semibold"
              />
            </div>
          )}
        </div>

        {activeTab === 'arrivals' ? (
          filteredBookings.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#E6DBC8] p-8 text-center text-sm text-slate-500">
              No active upcoming arrivals found.
            </div>
          ) : (
            <div className="space-y-5">
              {filteredBookings.map((b) => {
                let checklist = {};
                try {
                  checklist =
                    typeof b.turnover_checklist_json === 'string'
                      ? JSON.parse(b.turnover_checklist_json || '{}')
                      : b.turnover_checklist_json || {};
                } catch {
                  checklist = {};
                }

                return (
                  <div
                    key={b.booking_id}
                    className="bg-white rounded-3xl border border-[#E6DBC8] p-5 sm:p-6 shadow-2xs space-y-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-extrabold bg-[#F5EFE6] text-[#0B3553] px-2.5 py-1 rounded-lg border border-[#E6DBC8]">
                            {b.booking_id}
                          </span>
                          <span
                            className={`text-[11px] font-extrabold uppercase px-2.5 py-0.5 rounded-full ${
                              b.status === 'Booked'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {b.status}
                          </span>
                          {b.waiver_signed_at && (
                            <span className="text-[11px] font-bold bg-sky-50 text-sky-700 px-2.5 py-0.5 rounded-full">
                              Waiver Signed ✓
                            </span>
                          )}
                        </div>
                        <h3 className="text-lg font-bold text-[#0B3553] mt-1.5">
                          {b.package_name} {b.room_tier_name ? `• ${b.room_tier_name}` : ''}
                        </h3>
                        <p className="text-xs text-slate-600 mt-0.5">
                          <strong>In:</strong> {b.check_in_date} ({b.check_in_time}) →{' '}
                          <strong>Out:</strong> {b.check_out_date} ({b.check_out_time})
                        </p>
                      </div>

                      <div className="text-right">
                        <p className="text-xs font-bold text-[#0B3553] flex items-center justify-end gap-1">
                          <Users className="w-3.5 h-3.5" />
                          {b.guest_name} • {b.guest_count} Pax
                        </p>
                        <p className="text-xs text-slate-500">{b.guest_phone}</p>
                        {b.checked_in_at ? (
                          <span className="inline-flex items-center gap-1 mt-1.5 text-xs font-bold text-emerald-700">
                            <CheckCircle2 className="w-4 h-4" />
                            Checked In
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleCheckInGuest(b)}
                            className="mt-1.5 px-3 py-1.5 rounded-xl bg-[#0B3553] text-white text-xs font-bold cursor-pointer"
                          >
                            Mark Arrived at Gate
                          </button>
                        )}
                      </div>
                    </div>

                    {/* GATE COLLECTION & PREP INSTRUCTIONS */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E6DBC8] space-y-2 text-xs">
                        <p className="font-extrabold uppercase tracking-wider text-[#8A6D3B]">
                          Gate Collection &amp; Prep Notes
                        </p>
                        <p className="text-sm font-bold text-[#0B3553]">
                          Collect Upon Arrival:{' '}
                          <span className="text-lg">{formatPHP(b.collectible_on_site || 0)}</span>
                        </p>
                        {b.notes && (
                          <p className="text-slate-600 bg-white p-2.5 rounded-xl border border-slate-200">
                            <strong>Prep / Add-Ons:</strong> {b.notes}
                          </p>
                        )}
                        <div className="flex items-center justify-between pt-1">
                          <span className="font-semibold text-slate-600">
                            ₱100 Floater Deposit:
                          </span>
                          <div className="flex gap-1">
                            {['none', 'held', 'refunded'].map((st) => (
                              <button
                                key={st}
                                type="button"
                                onClick={() => handleFloaterDeposit(b, st)}
                                className={`px-2 py-1 rounded-lg text-[11px] font-bold capitalize cursor-pointer ${
                                  (b.floater_deposit_status || 'none') === st
                                    ? 'bg-[#0B3553] text-white'
                                    : 'bg-white border border-slate-200 text-slate-600'
                                }`}
                              >
                                {st}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* TURNOVER CHECKLIST */}
                      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                        <p className="font-extrabold uppercase tracking-wider text-[#0B3553] mb-1">
                          Room &amp; Grounds Turnover Checklist
                        </p>
                        {TURNOVER_CHECKLIST_ITEMS.map((item) => (
                          <label
                            key={item.key}
                            className="flex items-center gap-2 cursor-pointer py-0.5"
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(checklist[item.key])}
                              onChange={() => handleChecklistToggle(b, item.key)}
                              className="accent-[#0B3553]"
                            />
                            <span
                              className={
                                checklist[item.key] ? 'line-through text-slate-400' : 'text-slate-700'
                              }
                            >
                              {item.label}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>

                    {/* ON-SITE WALK-IN ADD-ONS MINI-POS */}
                    <div className="pt-2 border-t border-slate-100">
                      <p className="text-xs font-bold text-[#0B3553] flex items-center gap-1.5 mb-2">
                        <ShoppingBag className="w-3.5 h-3.5 text-[#8A6D3B]" />
                        Quick Log On-Site Walk-In Add-On (Auto-syncs to Analytics &amp; Deducts Stock):
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {ON_SITE_ADDONS_CATALOG.map((item) => (
                          <button
                            key={item.itemKey}
                            type="button"
                            onClick={() => handleAddPosItem(b, item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#FAF8F5] hover:bg-[#F5EFE6] border border-[#E6DBC8] text-[11px] font-bold text-[#0B3553] cursor-pointer"
                          >
                            <Plus className="w-3 h-3 text-[#8A6D3B]" />
                            {item.label} (+₱{item.unitPrice})
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : (
          /* CONSUMABLES INVENTORY TRACKER */
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {inventory.map((item) => {
              const isLow = item.stock_count <= item.low_stock_threshold;
              return (
                <div
                  key={item.item_key}
                  className="bg-white rounded-2xl border border-[#E6DBC8] p-5 flex items-center justify-between gap-3"
                >
                  <div>
                    <h4 className="text-sm font-bold text-[#0B3553]">{item.item_name}</h4>
                    <p className="text-xs text-slate-500">
                      Unit Price: {formatPHP(item.unit_price)} • Alert at ≤{item.low_stock_threshold}{' '}
                      {item.unit_label}
                    </p>
                    {isLow && (
                      <span className="inline-block mt-1 text-[11px] font-extrabold text-rose-700 bg-rose-50 px-2 py-0.5 rounded">
                        Low Stock — Restock Soon
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleAdjustStock(item, -1)}
                      className="w-8 h-8 rounded-xl bg-slate-100 font-bold text-[#0B3553] cursor-pointer"
                    >
                      -
                    </button>
                    <span className="w-12 text-center font-extrabold text-base text-[#0B3553]">
                      {item.stock_count}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleAdjustStock(item, 1)}
                      className="w-8 h-8 rounded-xl bg-[#0B3553] text-white font-bold cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
