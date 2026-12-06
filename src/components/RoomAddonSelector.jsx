import { BedDouble, Check, Lock, Sparkles } from 'lucide-react';
import { formatPHP } from '../utils/dateUtils.js';

// Part B: the package's rooms are included; any other room can be added for its own nightly price.
export default function RoomAddonSelector({ rooms = [], includedIds = [], addedIds = [], nightsCount = 1, onToggle }) {
  const prices = rooms.filter((r) => !includedIds.includes(r.id)).map((r) => Number(r.addonPrice)).filter(Number.isFinite);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm sm:text-base font-bold text-[#0B3553] flex items-center gap-2">
            <BedDouble className="w-4 h-4 text-[#1D5B8C]" />
            Your Rooms
          </h4>
          <p className="text-xs text-slate-500 mt-0.5">
            Included rooms come with your package. Tap any other room to add it.
          </p>
        </div>
        {prices.length > 0 && (
          <span className="inline-flex items-center gap-1 text-xs font-bold bg-[#F5EFE6] text-[#8A6D3B] border border-[#E6DBC8] px-3 py-1 rounded-full">
            <Sparkles className="w-3.5 h-3.5 text-[#C8AD7F]" />
            Extra rooms from {formatPHP(Math.min(...prices))} / night
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {rooms.map((room) => {
          const included = includedIds.includes(room.id);
          const added = addedIds.includes(room.id);
          const price = Number(room.addonPrice) || 0;
          return (
            <button
              key={room.id}
              type="button"
              disabled={included}
              aria-pressed={included || added}
              onClick={() => !included && onToggle(room.id)}
              className={`text-left p-3.5 rounded-2xl border transition-all duration-200 flex flex-col justify-between gap-2 ${
                included
                  ? 'bg-[#F5EFE6] border-[#E6DBC8] text-[#0B3553] cursor-default'
                  : added
                  ? 'bg-[#0B3553] text-white border-[#0B3553] shadow-md ring-2 ring-[#C8AD7F] cursor-pointer'
                  : 'bg-white hover:bg-[#FAF8F5] text-slate-800 border-[#E6DBC8] hover:border-[#0B3553] cursor-pointer'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-bold flex items-center gap-1.5">
                    {included ? (
                      <Lock className="w-3.5 h-3.5 shrink-0 text-[#8A6D3B]" />
                    ) : added ? (
                      <Check className="w-4 h-4 shrink-0 text-[#C8AD7F]" />
                    ) : null}
                    <span className="truncate">{room.name}</span>
                  </div>
                  <p className={`text-[11px] mt-1 leading-snug ${added ? 'text-[#E6DBC8]' : 'text-slate-500'}`}>
                    {[room.subtitle, room.capacity].filter(Boolean).join(' • ')}
                  </p>
                </div>
                <span
                  className={`shrink-0 text-[11px] font-extrabold px-2.5 py-1 rounded-lg ${
                    included ? 'bg-white text-[#8A6D3B]' : added ? 'bg-[#C8AD7F] text-[#0B3553]' : 'bg-[#F5EFE6] text-[#8A6D3B]'
                  }`}
                >
                  {included
                    ? 'Included'
                    : added
                    ? `+${formatPHP(price * nightsCount)}`
                    : `+${formatPHP(price)}/night`}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
