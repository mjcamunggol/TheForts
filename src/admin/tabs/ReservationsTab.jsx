import { useState, useEffect } from 'react';
import { api } from '../../api/client.js';
import { formatPHP } from '../../utils/dateUtils.js';
import { listQuery, paidLine } from '../lib/bookings.js';
import MonthCalendar from '../MonthCalendar.jsx';
import BookingDrawer from '../BookingDrawer.jsx';
import CreateBookingModal from '../CreateBookingModal.jsx';

const PAGE_SIZE = 25;
const PILL = {
  CONFIRMED: 'bg-emerald-100 text-emerald-800',
  PENDING: 'bg-amber-100 text-amber-800',
  CANCELLED: 'bg-rose-100 text-rose-800',
  EXPIRED: 'bg-rose-100 text-rose-800'
};
const STATUSES = [['', 'All'], ['PENDING', 'Pending'], ['CONFIRMED', 'Confirmed'], ['CANCELLED', 'Cancelled'], ['EXPIRED', 'Expired'], ['COMPLETED', 'Completed']];
const field = 'mt-1 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-normal normal-case';

function Row({ b, onOpen }) {
  const line = paidLine(b);
  return (
    <tr className="hover:bg-[#FAF8F5]">
      <td className="py-3.5 px-4">
        <span className="font-mono font-bold text-[#0B3553] block">{b.reference}</span>
        <span className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${PILL[b.status] || PILL.PENDING}`}>{b.status}</span>
      </td>
      <td className="py-3.5 px-4">
        <p className="font-bold text-slate-800">{b.guestName} ({b.guestCount}p)</p>
        {b.guestPhone && <p className="text-slate-500">{b.guestPhone}</p>}
        {b.guestEmail && <p className="text-slate-400">{b.guestEmail}</p>}
      </td>
      <td className="py-3.5 px-4">
        <p className="font-bold text-[#0B3553]">{b.packageName}</p>
        {b.roomTierName && <p className="text-[#8A6D3B] font-semibold">{b.roomTierName}</p>}
      </td>
      <td className="py-3.5 px-4">
        <p className="font-semibold">{b.checkInDate} → {b.checkOutDate}</p>
        <p className="text-slate-500">{b.checkInTime} – {b.checkOutTime}</p>
      </td>
      <td className="py-3.5 px-4">
        {b.money && (line ? (
          <p className="text-orange-600 font-bold">{line}</p>
        ) : (
          <>
            <p className="font-extrabold text-[#0B3553]">Total: {formatPHP(b.money.finalPrice)}</p>
            <p className="text-slate-600">Paid: {formatPHP(b.money.amountPaid)}</p>
          </>
        ))}
      </td>
      <td className="py-3.5 px-4 text-right whitespace-nowrap">
        <button type="button" onClick={() => onOpen(b.reference)} className="px-2.5 py-1.5 rounded-lg bg-[#0B3553] text-white font-bold cursor-pointer">Open</button>
      </td>
    </tr>
  );
}

export default function ReservationsTab({ session, onSignedOut, flash, onTotal }) {
  const can = (p) => session.permissions.includes(p);
  const [filters, setFilters] = useState({ status: '', q: '', from: '', to: '', page: 1 });
  const [qDraft, setQDraft] = useState('');
  const [list, setList] = useState(null);
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [cal, setCal] = useState({ days: [], bookings: {} });
  const [day, setDay] = useState('');
  const [error, setError] = useState('');
  const [openRef, setOpenRef] = useState('');
  const [reload, setReload] = useState(0);
  const [creating, setCreating] = useState(false);

  const fail = (res) => {
    if (res.status === 401) onSignedOut(true);
    else setError(res.status === 403 ? "You don't have permission to do that." : res.error.message);
  };

  useEffect(() => {
    let live = true;
    api(`/bookings${listQuery(filters)}`).then((res) => {
      if (!live) return;
      if (!res.ok) return fail(res);
      setError('');
      setList(res.data);
      onTotal(res.data.total);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, reload]);

  const calendarOn = can('calendar.view');
  useEffect(() => {
    if (!calendarOn) return undefined;
    let live = true;
    api(`/calendar?month=${month}`).then((res) => {
      if (!live) return;
      if (!res.ok) return fail(res);
      setCal(res.data);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, calendarOn, reload]);

  const set = (patch) => setFilters((f) => ({ ...f, ...patch, page: 1 }));
  const items = list ? list.items : [];
  const dayRefs = (cal.days.find((d) => d.date === day) || { refs: [] }).refs;
  const pages = list ? Math.max(1, Math.ceil(list.total / PAGE_SIZE)) : 1;

  return (
    <div className="bg-white rounded-3xl border border-[#E6DBC8] overflow-hidden shadow-2xs">
      <div className="p-5 sm:p-6 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-brand-serif font-bold text-[#0B3553]">Live Reservations &amp; Event Inquiries</h2>
          <p className="text-xs text-slate-500">Open a booking to confirm, cancel or record payments.</p>
        </div>
        {can('bookings.create') && (
          <button type="button" onClick={() => setCreating(true)} className="px-4 py-2.5 rounded-xl bg-[#0B3553] text-white text-xs sm:text-sm font-bold cursor-pointer">+ New booking</button>
        )}
      </div>

      {error && <div className="m-5 p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-bold">{error}</div>}

      {calendarOn && (
        <>
          <MonthCalendar month={month} onMonth={(m) => { setMonth(m); setDay(''); }} days={cal.days} bookings={cal.bookings} selected={day} onSelect={setDay} />
          {day && (
            <div className="px-5 sm:px-6 py-4 border-b border-slate-100 text-xs space-y-2">
              <p className="font-extrabold text-[#0B3553] uppercase">{day}</p>
              {dayRefs.length === 0 && <p className="text-slate-500">No bookings on this day.</p>}
              {dayRefs.map((r) => {
                const b = cal.bookings[r];
                return (
                  <button key={r} type="button" onClick={() => setOpenRef(r)} className="w-full flex flex-wrap items-center gap-3 p-2.5 rounded-xl hover:bg-[#FAF8F5] border border-[#E6DBC8] text-left cursor-pointer">
                    <span className="font-mono font-bold text-[#0B3553]">{r}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${PILL[b.status] || PILL.PENDING}`}>{b.status}</span>
                    <span className="font-bold">{b.guestName} ({b.guestCount}p)</span>
                    <span className="text-slate-500">{b.packageName} · {b.checkInTime} – {b.checkOutTime}</span>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}

      <form onSubmit={(e) => { e.preventDefault(); set({ q: qDraft.trim() }); }} className="p-5 sm:p-6 flex flex-wrap items-end gap-3 text-[10px] uppercase font-extrabold text-[#0B3553]">
        <label className="flex-1 min-w-48">Search
          <input value={qDraft} onChange={(e) => setQDraft(e.target.value)} placeholder="Reference, name, phone, email" className={`${field} w-full block`} />
        </label>
        <label>Status
          <select value={filters.status} onChange={(e) => set({ status: e.target.value })} className={`${field} block`}>
            {STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            {can('payments.view') && <option value="UNPAID">Has unpaid balance</option>}
          </select>
        </label>
        <label>From<input type="date" value={filters.from} onChange={(e) => set({ from: e.target.value })} className={`${field} block`} /></label>
        <label>To<input type="date" value={filters.to} onChange={(e) => set({ to: e.target.value })} className={`${field} block`} /></label>
        <button type="submit" className="px-4 py-2.5 rounded-xl bg-[#0B3553] text-white text-xs font-bold cursor-pointer">Search</button>
      </form>

      {list && items.length === 0 ? (
        <div className="p-10 text-center text-sm text-slate-500">No reservations match.</div>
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
              {items.map((b) => <Row key={b.reference} b={b} onOpen={setOpenRef} />)}
            </tbody>
          </table>
        </div>
      )}

      <div className="p-4 flex items-center justify-between text-xs font-bold text-slate-600 border-t border-slate-100">
        <button type="button" disabled={filters.page <= 1} onClick={() => setFilters((f) => ({ ...f, page: f.page - 1 }))} className="px-3 py-2 rounded-xl border border-[#E6DBC8] disabled:opacity-40 cursor-pointer">Previous</button>
        <span>Page {filters.page} of {pages}</span>
        <button type="button" disabled={filters.page >= pages} onClick={() => setFilters((f) => ({ ...f, page: f.page + 1 }))} className="px-3 py-2 rounded-xl border border-[#E6DBC8] disabled:opacity-40 cursor-pointer">Next</button>
      </div>
      {creating && (
        <CreateBookingModal session={session} onSignedOut={onSignedOut} onClose={() => setCreating(false)}
          onCreated={(ref) => { setCreating(false); flash(`Booking ${ref} created`); setOpenRef(ref); setReload((n) => n + 1); }} />
      )}
      {openRef && (
        <BookingDrawer reference={openRef} session={session} onSignedOut={onSignedOut}
          onClose={() => setOpenRef('')} onChanged={() => setReload((n) => n + 1)} />
      )}
    </div>
  );
}
