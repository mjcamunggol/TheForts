import { useState, useEffect, useRef } from 'react';
import { api } from '../../api/client.js';
import { errorText, manilaDate, manilaMonth } from '../lib/portal.js';
import { formatPHP } from '../../utils/dateUtils.js';
import { listQuery, paidLine, kindOf, KIND, todoOf } from '../lib/bookings.js';
import MonthCalendar from '../MonthCalendar.jsx';
import BookingDrawer from '../BookingDrawer.jsx';
import CreateBookingModal from '../CreateBookingModal.jsx';

const PAGE_SIZE = 25;
const STATUSES = [
  ['', 'All statuses'],
  ['PENDING', 'Reserved & inquiries'],
  ['CONFIRMED', 'Booked'],
  ['COMPLETED', 'Completed'],
  ['CANCELLED', 'Cancelled'],
  ['EXPIRED', 'Expired']
];
const field =
  'mt-1 px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DDD0] text-sm font-normal normal-case text-[#102E46] focus:outline-none focus:border-[#102E46]';
const panel = 'bg-[#FAF7F2] border border-[#E6DDD0] rounded-2xl flex flex-col';
const eyebrow = 'font-mono text-xs font-medium text-[#9E7D4E]';

const shortDate = (key) =>
  new Date(`${key}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC'
  });
const longDate = (key) =>
  new Date(`${key}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC'
  });
const time12 = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  if (h === 12 && m === 0) return '12:00 NN';
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
const ago = (iso) => {
  const min = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
  if (min < 60) return `${min}m ago`;
  return min < 1440 ? `${Math.floor(min / 60)}h ago` : `${Math.floor(min / 1440)}d ago`;
};

function Pill({ b }) {
  const k = KIND[kindOf(b)];
  return (
    <span className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${k.pill}`}>
      {k.label}
    </span>
  );
}

function TodoPanel({ items, onPick, height, sameRow, ref }) {
  return (
    <aside
      ref={ref}
      aria-label="Pending bookings to do"
      style={height ? { [sameRow ? 'height' : 'maxHeight']: height } : undefined}
      className={`${panel} flex-[1_1_280px] min-w-64 sm:max-w-80 p-3.5 gap-2.5`}
    >
      <span className="flex justify-between items-center">
        <span className={eyebrow}>To do · Pending</span>
        <span className="font-mono text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#102E46] text-[#FAF7F2] tabular-nums">
          {items.length} open
        </span>
      </span>
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-2">
        {items.map((b) => (
          <button
            key={b.reference}
            type="button"
            onClick={() => onPick(b)}
            className={`block w-full text-left p-3 rounded-xl bg-white hover:border-[#102E46] cursor-pointer ${
              b.urgent ? 'border-2 border-[#C2A06B]' : 'border border-[#E6DDD0]'
            }`}
          >
            <span className="flex justify-between gap-1.5 items-center">
              <span className="font-mono text-xs font-semibold text-[#102E46]">{b.reference}</span>
              <span className="font-mono text-[11px] text-[#102E46]/50">{ago(b.createdAt)}</span>
            </span>
            <span className="block mt-0.5 text-xs font-semibold text-[#102E46]">
              {b.guestName} ({b.guestCount}p)
            </span>
            <span className="flex items-center gap-1.5 mt-0.5 text-[11px] text-[#102E46]/65">
              <span
                className="w-2 h-2 rounded-full flex-none"
                style={{ background: KIND[kindOf(b)].bar }}
              />
              {b.packageName} · {shortDate(b.checkInDate)}
            </span>
            <span className="block mt-1.5 text-[11px] font-semibold text-amber-800">
              {b.action}
            </span>
          </button>
        ))}
        {items.length === 0 && (
          <p className="text-xs text-[#102E46]/55 py-2">Nothing pending right now.</p>
        )}
      </div>
      <p className="text-[11px] text-[#102E46]/55 leading-relaxed">
        Holds awaiting deposit, event inquiries awaiting a quote, and stays past check-out to mark
        completed.
      </p>
    </aside>
  );
}

function money(b) {
  const m = b.money;
  if (kindOf(b) === 'inquiry' && !m.priceOverridden) {
    return { total: 'Price not set', paid: 'Quote pending', owes: true };
  }
  const paid =
    m.outstanding <= 0
      ? 'Paid in full'
      : m.amountPaid > 0
      ? `Paid ${formatPHP(m.amountPaid)} · balance ${formatPHP(m.outstanding)}`
      : `Nothing paid · ${formatPHP(m.outstanding)} due`;
  return { total: formatPHP(m.finalPrice), paid, owes: m.outstanding > 0 };
}

function DayPanel({ day, refs, bookings, onOpen }) {
  return (
    <aside
      aria-label="Bookings on the selected day"
      className={`${panel} flex-1 min-h-0 p-4 gap-2.5`}
    >
      <p className={eyebrow}>{day ? longDate(day) : 'Pick a day'}</p>
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-2.5">
        {day && refs.length === 0 && (
          <p className="text-xs text-[#102E46]/55">No bookings on this day.</p>
        )}
        {refs.map((r) => {
          const b = bookings[r];
          const k = kindOf(b);
          const m = b.money && money(b);
          const stay =
            b.checkInDate === b.checkOutDate
              ? `${shortDate(b.checkInDate)}, ${time12(b.checkInTime)} – ${time12(b.checkOutTime)}`
              : `${shortDate(b.checkInDate)} ${time12(b.checkInTime)} → ${shortDate(
                  b.checkOutDate
                )} ${time12(b.checkOutTime)}`;
          return (
            <div
              key={r}
              className="bg-white border border-[#E6DDD0] rounded-2xl p-3 text-[#102E46]"
            >
              <span className="flex justify-between gap-2 items-center">
                <span className="font-mono text-xs font-semibold text-[#102E46]">{r}</span>
                <Pill b={b} />
              </span>
              {KIND[k].bar && (
                <span
                  className="block mt-2 h-1.5 rounded-sm"
                  style={{ background: KIND[k].bar }}
                />
              )}
              <span className="block mt-2 text-sm font-semibold">
                {b.guestName} ({b.guestCount}p)
              </span>
              {b.guestPhone && (
                <span className="block font-mono text-xs text-[#102E46]/55">{b.guestPhone}</span>
              )}
              <span className="grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-0.5 mt-2.5 text-xs tabular-nums">
                <span className="text-[#9E7D4E] font-medium">Package</span>
                <span>{b.packageName}</span>
                {b.roomTierName && (
                  <>
                    <span className="text-[#9E7D4E] font-medium">Room</span>
                    <span>
                      {[b.roomTierName, ...(b.prep?.extraRooms || [])].join(' + ')}
                    </span>
                  </>
                )}
                <span className="text-[#9E7D4E] font-medium">Stay</span>
                <span>{stay}</span>
                {m && (
                  <>
                    <span className="text-[#9E7D4E] font-medium">Total</span>
                    <span className="font-mono font-semibold text-[#102E46]">{m.total}</span>
                    <span className="text-[#9E7D4E] font-medium">Paid</span>
                    <span
                      className={
                        m.owes ? 'text-amber-800 font-semibold' : 'text-[#102E46]/70'
                      }
                    >
                      {m.paid}
                    </span>
                  </>
                )}
              </span>
              <button
                type="button"
                onClick={() => onOpen(r)}
                className="block w-full mt-3 py-2 rounded-full bg-[#F4EFE6] hover:bg-[#102E46] hover:text-[#FAF7F2] text-[#102E46] text-xs font-semibold cursor-pointer"
              >
                Open full booking
              </button>
            </div>
          );
        })}
      </div>
    </aside>
  );
}

function Row({ b, onOpen }) {
  const line = paidLine(b);
  return (
    <tr className="hover:bg-[#FAF7F2]/80 transition-colors">
      <td className="py-3.5 px-4">
        <span className="font-mono font-semibold text-[#102E46] block">{b.reference}</span>
        <span className="inline-block mt-1">
          <Pill b={b} />
        </span>
      </td>
      <td className="py-3.5 px-4">
        <p className="font-semibold text-[#102E46]">
          {b.guestName} ({b.guestCount}p)
        </p>
        {b.guestPhone && <p className="font-mono text-[#102E46]/60">{b.guestPhone}</p>}
        {b.guestEmail && <p className="text-[#102E46]/50">{b.guestEmail}</p>}
      </td>
      <td className="py-3.5 px-4">
        <p className="font-semibold text-[#102E46]">{b.packageName}</p>
        {b.roomTierName && (
          <p className="text-[#9E7D4E] font-medium">
            {[b.roomTierName, ...(b.prep?.extraRooms || [])].join(' + ')}
          </p>
        )}
      </td>
      <td className="py-3.5 px-4 tabular-nums">
        <p className="font-medium text-[#102E46]">
          {b.checkInDate} → {b.checkOutDate}
        </p>
        <p className="text-[#102E46]/55">
          {b.checkInTime} – {b.checkOutTime}
        </p>
      </td>
      <td className="py-3.5 px-4 tabular-nums">
        {b.money &&
          (line ? (
            <p className="text-amber-700 font-semibold">{line}</p>
          ) : (
            <>
              <p className="font-mono font-semibold text-[#102E46]">
                Total: {formatPHP(b.money.finalPrice)}
              </p>
              <p className="font-mono text-[#102E46]/65">
                Paid: {formatPHP(b.money.amountPaid)}
              </p>
            </>
          ))}
      </td>
      <td className="py-3.5 px-4 text-right whitespace-nowrap">
        <button
          type="button"
          onClick={() => onOpen(b.reference)}
          className="px-3.5 py-1.5 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] font-semibold cursor-pointer"
        >
          Open
        </button>
      </td>
    </tr>
  );
}

export default function ReservationsTab({ session, onSignedOut, flash, onTotal }) {
  const can = (p) => session.permissions.includes(p);
  const [filters, setFilters] = useState({ status: '', q: '', from: '', to: '', page: 1 });
  const [qDraft, setQDraft] = useState('');
  const [list, setList] = useState(null);
  const [month, setMonth] = useState(() => manilaMonth());
  const [cal, setCal] = useState({ days: [], bookings: {} });
  const [day, setDay] = useState(() => manilaDate());
  const [pending, setPending] = useState([]);
  const [error, setError] = useState('');
  const [openRef, setOpenRef] = useState('');
  const [reload, setReload] = useState(0);
  const [creating, setCreating] = useState(false);
  const calRef = useRef(null);
  const todoRef = useRef(null);
  const sideRef = useRef(null);
  const [todoFit, setTodoFit] = useState({ height: null, sameRow: false, sideSameRow: false });

  const fail = (res) => {
    if (res.status === 401) onSignedOut(true);
    else setError(errorText(res));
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
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, reload]);

  useEffect(() => {
    let live = true;
    Promise.all([
      api('/bookings?status=PENDING&pageSize=100'),
      api('/bookings?ended=1&pageSize=100')
    ]).then(([held, ended]) => {
      if (live) {
        setPending([
          ...(held.ok ? held.data.items : []),
          ...(ended.ok ? ended.data.items : [])
        ]);
      }
    });
    return () => {
      live = false;
    };
  }, [reload]);

  const calendarOn = can('calendar.view');
  useEffect(() => {
    if (!calendarOn) return undefined;
    let live = true;
    api(`/calendar?month=${month}`).then((res) => {
      if (!live) return;
      if (!res.ok) return fail(res);
      setCal(res.data);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, calendarOn, reload]);

  useEffect(() => {
    const calNode = calRef.current;
    if (!calNode) return undefined;
    const fit = () =>
      setTodoFit({
        height: calNode.offsetHeight,
        sameRow: todoRef.current?.offsetTop === calNode.offsetTop,
        sideSameRow: sideRef.current?.offsetTop === calNode.offsetTop
      });
    const ro = new ResizeObserver(fit);
    ro.observe(calNode);
    window.addEventListener('resize', fit);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, [calendarOn]);

  const set = (patch) => setFilters((f) => ({ ...f, ...patch, page: 1 }));
  const items = list ? list.items : [];
  const dayRefs = (cal.days.find((d) => d.date === day) || { refs: [] }).refs;
  const pages = list ? Math.max(1, Math.ceil(list.total / PAGE_SIZE)) : 1;

  const pick = (b) => {
    if (b.ended) return setOpenRef(b.reference);
    setMonth(b.checkInDate.slice(0, 7));
    setDay(b.checkInDate);
    return undefined;
  };

  return (
    <div className="space-y-5">
      <section
        aria-label="Month calendar"
        className="forts-surface rounded-3xl p-5 flex flex-wrap gap-5 items-start"
      >
        <TodoPanel
          ref={todoRef}
          items={todoOf(pending)}
          onPick={pick}
          height={calendarOn ? todoFit.height : null}
          sameRow={todoFit.sameRow}
        />
        {calendarOn && (
          <>
            <MonthCalendar
              ref={calRef}
              month={month}
              onMonth={(m) => {
                setMonth(m);
                setDay('');
              }}
              days={cal.days}
              bookings={cal.bookings}
              selected={day}
              onSelect={setDay}
              today={manilaDate()}
            />
            <div
              ref={sideRef}
              style={todoFit.sideSameRow && todoFit.height ? { height: todoFit.height } : undefined}
              className="flex-[1_1_280px] min-w-64 sm:max-w-80 flex flex-col gap-3"
            >
              {can('bookings.create') && (
                <button
                  type="button"
                  onClick={() => setCreating(true)}
                  className="w-full px-4 py-3 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] text-xs sm:text-sm font-semibold cursor-pointer shadow-sm"
                >
                  + New Booking
                </button>
              )}
              <DayPanel day={day} refs={dayRefs} bookings={cal.bookings} onOpen={setOpenRef} />
            </div>
          </>
        )}
      </section>

      <div className="forts-surface rounded-3xl overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-[#E6DDD0]/80 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-2xl font-brand-serif font-medium text-[#102E46]">
              Live Reservations &amp; Event Inquiries
            </h2>
            <p className="text-xs text-[#102E46]/65">
              Open a booking to confirm, cancel, or record payments.
            </p>
          </div>
          {can('bookings.create') && !calendarOn && (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="px-4 py-2.5 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] text-xs font-semibold cursor-pointer"
            >
              + New Booking
            </button>
          )}
        </div>

        {error && (
          <div className="m-5 p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-semibold">
            {error}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            set({ q: qDraft.trim() });
          }}
          className="p-5 sm:p-6 flex flex-wrap items-end gap-3 text-xs font-semibold text-[#102E46]"
        >
          <label className="flex-1 min-w-48">
            Search
            <input
              value={qDraft}
              onChange={(e) => setQDraft(e.target.value)}
              placeholder="Reference, name, phone, email"
              className={`${field} w-full block`}
            />
          </label>
          <label>
            Status
            <select
              value={filters.status}
              onChange={(e) => set({ status: e.target.value })}
              className={`${field} block`}
            >
              {STATUSES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            From
            <input
              type="date"
              value={filters.from}
              onChange={(e) => set({ from: e.target.value })}
              className={`${field} block`}
            />
          </label>
          <label>
            To
            <input
              type="date"
              value={filters.to}
              onChange={(e) => set({ to: e.target.value })}
              className={`${field} block`}
            />
          </label>
          <button
            type="submit"
            className="px-5 py-2.5 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] text-xs font-semibold cursor-pointer"
          >
            Search
          </button>
        </form>

        {list && items.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#102E46]/60">No reservations match.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F4EFE6] text-[#102E46] border-y border-[#E6DDD0] font-semibold">
                  <th className="py-3 px-4">Ref / Status</th>
                  <th className="py-3 px-4">Guest</th>
                  <th className="py-3 px-4">Package &amp; Room</th>
                  <th className="py-3 px-4">Dates</th>
                  <th className="py-3 px-4">Financials</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]/60">
                {items.map((b) => (
                  <Row key={b.reference} b={b} onOpen={setOpenRef} />
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="p-4 flex items-center justify-between text-xs font-semibold text-[#102E46]/70 border-t border-[#E6DDD0]/80 tabular-nums">
          <button
            type="button"
            disabled={filters.page <= 1}
            onClick={() => setFilters((f) => ({ ...f, page: f.page - 1 }))}
            className="px-4 py-2 rounded-full border border-[#E6DDD0] bg-[#FAF7F2] hover:border-[#102E46] disabled:opacity-40 cursor-pointer"
          >
            Previous
          </button>
          <span className="font-mono">
            Page {filters.page} of {pages}
          </span>
          <button
            type="button"
            disabled={filters.page >= pages}
            onClick={() => setFilters((f) => ({ ...f, page: f.page + 1 }))}
            className="px-4 py-2 rounded-full border border-[#E6DDD0] bg-[#FAF7F2] hover:border-[#102E46] disabled:opacity-40 cursor-pointer"
          >
            Next
          </button>
        </div>

        {creating && (
          <CreateBookingModal
            session={session}
            onSignedOut={onSignedOut}
            onClose={() => setCreating(false)}
            onCreated={(ref) => {
              setCreating(false);
              flash(`Booking ${ref} created`);
              setOpenRef(ref);
              setReload((n) => n + 1);
            }}
          />
        )}
        {openRef && (
          <BookingDrawer
            reference={openRef}
            session={session}
            onSignedOut={onSignedOut}
            onClose={() => setOpenRef('')}
            onChanged={() => setReload((n) => n + 1)}
          />
        )}
      </div>
    </div>
  );
}
