import { ChevronLeft, ChevronRight } from 'lucide-react';
import { monthBars, monthLabel, shiftMonth } from './lib/calendar.js';
import { KIND } from './lib/bookings.js';

const HEAD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const LEGEND = ['booked', 'reserved', 'inquiry', 'completed'];
const CELL = 66; // px; two bar lanes fit under the day number
const LANE = 14;
const col = '((100% - 36px) / 7)'; // 7 columns, 6px gaps
// Grid position x (in columns) as a CSS length. A bar ending exactly at midnight ends at the right edge of the day before.
const at = (x, isEnd) => {
  const c = isEnd && x % 1 === 0 ? x - 1 : Math.floor(x);
  return `${c} * (${col} + 6px) + ${x - c} * ${col}`;
};

// days: [{date, refs}], bookings: {ref: item} straight from GET /api/calendar. ref: the root box (its height sizes the To-do list).
export default function MonthCalendar({ month, onMonth, days, bookings, selected, onSelect, today, ref }) {
  const count = Object.fromEntries(days.map((d) => [d.date, d.refs.length]));
  return (
    <div ref={ref} className="flex-[999_1_460px] min-w-0 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Previous month" onClick={() => onMonth(shiftMonth(month, -1))} className="w-9 h-9 rounded-[10px] border border-[#E6DBC8] bg-[#FAF8F5] text-[#0B3553] flex items-center justify-center cursor-pointer">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <h3 className="min-w-44 text-center font-brand-serif text-2xl font-bold text-[#0B3553]">{monthLabel(month)}</h3>
          <button type="button" aria-label="Next month" onClick={() => onMonth(shiftMonth(month, 1))} className="w-9 h-9 rounded-[10px] border border-[#E6DBC8] bg-[#FAF8F5] text-[#0B3553] flex items-center justify-center cursor-pointer">
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
        <div className="flex flex-wrap gap-3.5 text-[11px] font-bold text-slate-600">
          {LEGEND.map((k) => (
            <span key={k} className="flex items-center gap-1.5">
              <span className="w-4 h-2 rounded" style={{ background: KIND[k].bar }} />
              {k === 'reserved' ? 'Reserved (awaiting deposit)' : KIND[k].label}
            </span>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] uppercase font-extrabold text-[#8A6D3B]">
        {HEAD.map((h) => <span key={h}>{h}</span>)}
      </div>
      <div className="flex flex-col gap-1.5">
        {monthBars(month, Object.values(bookings)).map((week, r) => {
          const height = CELL + LANE * Math.max(0, week.lanes - 2);
          return (
            <div key={r} className="relative">
              <div className="grid grid-cols-7 gap-1.5">
                {week.dates.map((date, i) => {
                  if (!date) return <span key={i} style={{ height }} />;
                  const on = selected === date;
                  const n = count[date] || 0;
                  return (
                    <button
                      key={date}
                      type="button"
                      onClick={() => onSelect(date)}
                      aria-label={`${date}, ${n} booking${n === 1 ? '' : 's'}`}
                      style={{ height }}
                      className={`w-full rounded-xl px-2 py-1.5 flex flex-col items-start text-[13px] font-bold cursor-pointer ${
                        on ? 'bg-[#0B3553] text-white border border-[#0B3553]'
                          : `bg-[#FAF8F5] text-slate-800 hover:bg-white ${date === today ? 'border-2 border-[#C8AD7F]' : 'border border-[#E6DBC8]'}`
                      }`}
                    >
                      {Number(date.slice(8))}
                    </button>
                  );
                })}
              </div>
              <div aria-hidden="true" className="absolute inset-0 pointer-events-none">
                {week.bars.map((b) => {
                  const L = at(b.from, false);
                  const R = at(b.to, true);
                  const rl = b.roundL ? '5px' : '0';
                  const rr = b.roundR ? '5px' : '0';
                  return (
                    <span
                      key={b.ref}
                      className="absolute h-2.5"
                      style={{
                        top: 33 + b.lane * LANE,
                        left: `calc(${L})`,
                        width: `calc((${R}) - (${L}))`,
                        background: KIND[b.kind].bar,
                        borderRadius: `${rl} ${rr} ${rr} ${rl}`,
                        boxShadow: '0 0 0 1.5px #fff',
                      }}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-slate-500">Each bar runs from check-in to check-out time. Bookings on the same day stack, one above the other.</p>
    </div>
  );
}
