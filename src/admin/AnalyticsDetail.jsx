// Pop-up for one row of the Analytics breakdowns: a package's figures, or a category's expense entries.
import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { errorText } from './lib/portal.js';
import { formatPHP } from '../utils/dateUtils.js';

const Row = ({ label, children }) => (
  <div className="flex justify-between gap-4 py-2">
    <span className="text-slate-500">{label}</span>
    <span className="font-bold text-[#0B3553] text-right">{children}</span>
  </div>
);

function PackageDetail({ row }) {
  const sys = row.bookings - row.handBookings;
  if (sys === 0) {
    return (
      <>
        <Row label="Confirmed bookings">{row.bookings}</Row>
        <p className="pt-2 text-[#8A6D3B]">This period was entered by hand, so only the booking count is known.</p>
      </>
    );
  }
  return (
    <>
      <Row label="Confirmed bookings">{row.bookings}{row.handBookings > 0 && ` (${row.handBookings} entered by hand)`}</Row>
      <Row label="Revenue">{formatPHP(row.sysRevenue)}</Row>
      <Row label="Average per booking">{formatPHP(Math.round(row.sysRevenue / sys))}</Row>
      <Row label="Booked with a promo">
        {row.promoBookings} of {sys}{row.promoCodes.length > 0 && ` (${row.promoCodes.join(', ')})`}
      </Row>
      <Row label="Promo discounts given">{formatPHP(row.discount)}</Row>
      <Row label="Guests">{row.guests} ({Math.round((row.guests / sys) * 10) / 10} per booking)</Row>
      <Row label="Nights booked">{row.nights}</Row>
      <Row label="Extra rooms sold">{formatPHP(row.extraRooms)}</Row>
      <Row label="Gate add-ons (POS)">{formatPHP(row.pos)}</Row>
      {row.handBookings > 0 && (
        <p className="pt-2 text-[#8A6D3B]">Figures other than the booking count cover system months only.</p>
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
    return () => { gone = true; };
  }, [canList, from, to, row.category, onSignedOut]);

  return (
    <>
      <Row label="Total">{formatPHP(row.total)}</Row>
      <Row label="Entries">{row.count}</Row>
      {!canList && <p className="pt-2 text-slate-500">Your role can see totals but not the single expense entries.</p>}
      {state.loading && <p className="pt-2 text-slate-500">Loading entries…</p>}
      {state.error && <p className="pt-2 font-semibold text-rose-700">{state.error}</p>}
      {state.items.length > 0 && (
        <ul className="mt-2 divide-y divide-slate-100 border-t border-slate-200">
          {state.items.map((e) => (
            <li key={e.id} className="py-2 flex justify-between gap-4">
              <span>
                <span className="block font-bold text-[#0B3553]">{e.description || 'No note'}</span>
                <span className="text-slate-500">{e.expenseDate}</span>
              </span>
              <span className="font-extrabold text-rose-700 shrink-0">{formatPHP(e.amount)}</span>
            </li>
          ))}
        </ul>
      )}
      {state.total > state.items.length && (
        <p className="pt-2 text-slate-500">Showing the latest {state.items.length} of {state.total} entries.</p>
      )}
    </>
  );
}

export default function AnalyticsDetail({ detail, period, from, to, canListExpenses, onSignedOut, onClose }) {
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
      className="fixed inset-0 z-50 bg-[#0B3553]/55 overflow-y-auto p-4 sm:py-10 flex justify-center items-start print:hidden"
    >
      <div className="w-full max-w-md bg-white rounded-3xl overflow-hidden shadow-2xl">
        <div className="bg-[#0B3553] text-white px-6 py-4 flex justify-between items-start gap-3 border-b-2 border-[#C8AD7F]">
          <div>
            <span className="text-[10px] uppercase tracking-widest text-[#C8AD7F] font-bold">
              {detail.kind === 'package' ? 'Package' : 'Expense category'} · {period}
            </span>
            <h2 className="font-brand-serif text-xl font-bold">{title}</h2>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="w-9 h-9 shrink-0 rounded-xl bg-white/10 cursor-pointer">✕</button>
        </div>
        <div className="px-6 py-4 text-xs divide-y divide-slate-100">
          {detail.kind === 'package'
            ? <PackageDetail row={detail.row} />
            : <ExpenseDetail row={detail.row} from={from} to={to} canList={canListExpenses} onSignedOut={onSignedOut} />}
        </div>
      </div>
    </div>
  );
}
