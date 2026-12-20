import { ChevronLeft, ChevronRight } from 'lucide-react';
import { monthBars, monthLabel, shiftMonth } from './lib/calendar.js';
import { KIND } from './lib/bookings.js';

const HEAD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const LEGEND = ['booked', 'reserved', 'inquiry', 'completed'];
const CELL = 66;
const LANE = 14;
const col = '((100% - 36px) / 7)';
const at = (x, isEnd) => {
  const c = isEnd && x % 1 === 0 ? x - 1 : Math.floor(x);
  return `${c} * (${col} + 6px) + ${x - c} * ${col}`;
};

export default function MonthCalendar({
  month,
  onMonth,
  days,
  bookings,
  selected,
  onSelect,
  today,
  ref
}) {
  const count = Object.fromEntries(days.map((d) => [d.date, d.refs.length]));
  return (
    <div ref={ref} className="flex-[999_1_460px] min-w-0 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Previous month"
            onClick={() => onMonth(shiftMonth(month, -1))}
            className="w-9 h-9 rounded-full border border-[#E6DDD0] bg-[#FAF7F2] hover:bg-[#F4EFE6] text-[#102E46] flex items-center justify-center cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <h3 className="min-w-44 text-center font-brand-serif text-2xl font-medium text-[#102E46]">
            {monthLabel(month)}
          </h3>
          <button
            type="button"
            aria-label="Next month"
            onClick={() => onMonth(shiftMonth(month, 1))}
            className="w-9 h-9 rounded-full border border-[#E6DDD0] bg-[#FAF7F2] hover:bg-[#F4EFE6] text-[#102E46] flex items-center justify-center cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
        <div className="flex flex-wrap gap-3.5 text-[11px] font-medium text-[#102E46]/70">
          {LEGEND.map((k) => (
            <span key={k} className="flex items-center gap-1.5">
              <span className="w-3.5 h-2 rounded-sm" style={{ background: KIND[k].bar }} />
              <span>{k === 'reserved' ? 'Reserved (awaiting deposit)' : KIND[k].label}</span>
            </span>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-mono font-medium text-[#9E7D4E]">
        {HEAD.map((h) => (
          <span key={h}>{h}</span>
        ))}
      </div>
      <div className="flex flex-col gap-1.5 tabular-nums">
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
                      className={`w-full rounded-xl px-2 py-1.5 flex flex-col items-start text-xs font-mono font-semibold cursor-pointer ${
                        on
                          ? 'bg-[#102E46] text-[#FAF7F2] border border-[#102E46] ring-2 ring-[#C2A06B]'
                          : `bg-[#FAF7F2] text-[#102E46] hover:bg-[#F4EFE6] ${
                              date === today
                                ? 'border-2 border-[#C2A06B]'
                                : 'border border-[#E6DDD0]'
                            }`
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
                        boxShadow: '0 0 0 1.5px #fff'
                      }}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-[#102E46]/60">
        Each bar runs from check-in to check-out time. Bookings on the same day stack in separate lanes.
      </p>
    </div>
  );
}
