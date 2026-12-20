import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { api } from '../api/client.js';
import { errorText } from './lib/portal.js';
import { formatPHP } from '../utils/dateUtils.js';

const Row = ({ label, children }) => (
  <div className="flex justify-between gap-4 py-2.5 tabular-nums">
    <span className="text-[#102E46]/65">{label}</span>
    <span className="font-mono font-semibold text-[#102E46] text-right">{children}</span>
  </div>
);

function PackageDetail({ row }) {
  const sys = row.bookings - row.handBookings;
  if (sys === 0) {
    return (
      <>
        <Row label="Confirmed bookings">{row.bookings}</Row>
        <p className="pt-2 text-[#9E7D4E]">
          This period was entered by hand, so only the booking count is known.
        </p>
      </>
    );
  }
  return (
    <>
      <Row label="Confirmed bookings">
        {row.bookings}
        {row.handBookings > 0 && ` (${row.handBookings} entered by hand)`}
      </Row>
      <Row label="Revenue">{formatPHP(row.sysRevenue)}</Row>
      <Row label="Average per booking">{formatPHP(Math.round(row.sysRevenue / sys))}</Row>
      <Row label="Booked with a promo">
        {row.promoBookings} of {sys}
        {row.promoCodes.length > 0 && ` (${row.promoCodes.join(', ')})`}
      </Row>
      <Row label="Promo discounts given">{formatPHP(row.discount)}</Row>
      <Row label="Guests">
        {row.guests} ({Math.round((row.guests / sys) * 10) / 10} per booking)
      </Row>
      <Row label="Nights booked">{row.nights}</Row>
      <Row label="Extra rooms sold">{formatPHP(row.extraRooms)}</Row>
      <Row label="Gate add-ons (POS)">{formatPHP(row.pos)}</Row>
      {row.handBookings > 0 && (
        <p className="pt-2 text-[#9E7D4E]">
          Figures other than the booking count cover system months only.
        </p>
      )}
    </>
  );
}

function ExpenseDetail({ row, from, to, canList, onSignedOut }) {
  const [state, setState] = useState({ loading: canList, items: [], total: 0, error: '' });
  useEffect(() => {
    if (!canList) return;
    let gone = false;
    (async () => {
      const q = new URLSearchParams({ from, to, category: row.category, pageSize: '200' });
      const res = await api(`/expenses?${q}`);
      if (gone) return;
      if (res.status === 401) onSignedOut(true);
      else if (!res.ok) setState({ loading: false, items: [], total: 0, error: errorText(res) });
      else setState({ loading: false, items: res.data.items, total: res.data.total, error: '' });
    })();
    return () => {
      gone = true;
    };
  }, [canList, from, to, row.category, onSignedOut]);

  return (
    <>
      <Row label="Total">{formatPHP(row.total)}</Row>
      <Row label="Entries">{row.count}</Row>
      {!canList && (
        <p className="pt-2 text-[#102E46]/60">
          Your role can see totals but not the single expense entries.
        </p>
      )}
      {state.loading && <p className="pt-2 text-[#102E46]/60">Loading entries…</p>}
      {state.error && <p className="pt-2 font-semibold text-rose-700">{state.error}</p>}
      {state.items.length > 0 && (
        <ul className="mt-2 divide-y divide-[#E6DDD0]/70 border-t border-[#E6DDD0] tabular-nums">
          {state.items.map((e) => (
            <li key={e.id} className="py-2 flex justify-between gap-4">
              <span>
                <span className="block font-semibold text-[#102E46]">
                  {e.description || 'No note'}
                </span>
                <span className="font-mono text-[11px] text-[#102E46]/55">{e.expenseDate}</span>
              </span>
              <span className="font-mono font-semibold text-rose-700 shrink-0">
                {formatPHP(e.amount)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {state.total > state.items.length && (
        <p className="pt-2 text-[#102E46]/60">
          Showing the latest {state.items.length} of {state.total} entries.
        </p>
      )}
    </>
  );
}

export default function AnalyticsDetail({
  detail,
  period,
  from,
  to,
  canListExpenses,
  onSignedOut,
  onClose
}) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const title = detail.kind === 'package' ? detail.row.name : detail.row.category;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${title} details`}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="fixed inset-0 z-50 bg-[#0C2235]/55 backdrop-blur-sm overflow-y-auto p-4 sm:py-10 flex justify-center items-start print:hidden"
    >
      <div className="w-full max-w-md forts-glass-panel rounded-3xl overflow-hidden animate-modal-pop text-[#102E46]">
        <div className="forts-glass-dark border-0 border-b border-[#FAF7F2]/15 text-[#FAF7F2] px-6 py-4 flex justify-between items-start gap-3">
          <div>
            <span className="font-mono text-xs text-[#C2A06B]">
              {detail.kind === 'package' ? 'Package' : 'Expense category'} · {period}
            </span>
            <h2 className="font-brand-serif text-2xl font-medium mt-0.5">{title}</h2>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="w-9 h-9 shrink-0 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-6 py-4 text-xs divide-y divide-[#E6DDD0]/70 bg-white/80">
          {detail.kind === 'package' ? (
            <PackageDetail row={detail.row} />
          ) : (
            <ExpenseDetail
              row={detail.row}
              from={from}
              to={to}
              canList={canListExpenses}
              onSignedOut={onSignedOut}
            />
          )}
        </div>
      </div>
    </div>
  );
}
