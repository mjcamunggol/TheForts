import { ChevronLeft, ChevronRight } from 'lucide-react';
import { monthGrid, monthLabel, shiftMonth } from './lib/calendar.js';

const DOT = { CONFIRMED: 'bg-emerald-500', PENDING: 'bg-amber-500', CANCELLED: 'bg-rose-500', EXPIRED: 'bg-rose-500' };
const HEAD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// days: [{date, refs}], bookings: {ref: item} straight from GET /api/calendar.
export default function MonthCalendar({ month, onMonth, days, bookings, selected, onSelect }) {
  const refsOf = Object.fromEntries(days.map((d) => [d.date, d.refs]));
  return (
    <div className="p-5 sm:p-6 border-b border-slate-100">
      <div className="flex items-center justify-between mb-3">
        <button type="button" aria-label="Previous month" onClick={() => onMonth(shiftMonth(month, -1))} className="p-2 rounded-xl hover:bg-[#FAF8F5] cursor-pointer">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <h3 className="font-brand-serif font-bold text-[#0B3553]">{monthLabel(month)}</h3>
        <button type="button" aria-label="Next month" onClick={() => onMonth(shiftMonth(month, 1))} className="p-2 rounded-xl hover:bg-[#FAF8F5] cursor-pointer">
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[10px] uppercase font-extrabold text-[#0B3553] mb-1">
        {HEAD.map((h) => <div key={h}>{h}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {monthGrid(month).flat().map((date, i) => {
          if (!date) return <div key={i} />;
          const refs = refsOf[date] || [];
          return (
            <button
              key={date}
              type="button"
              onClick={() => onSelect(date)}
              className={`min-h-14 p-1.5 rounded-xl border text-xs font-bold flex flex-col items-center gap-1 cursor-pointer ${
                selected === date ? 'bg-[#0B3553] text-white border-[#0B3553]' : 'bg-white border-[#E6DBC8] hover:bg-[#FAF8F5]'
              }`}
            >
              {Number(date.slice(8))}
              <span className="flex flex-wrap justify-center gap-0.5">
                {refs.map((r) => <span key={r} className={`w-2 h-2 rounded-full ${DOT[bookings[r]?.status] || 'bg-slate-400'}`} />)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
