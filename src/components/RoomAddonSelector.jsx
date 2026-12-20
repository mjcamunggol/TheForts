import { BedDouble, Check, Lock } from 'lucide-react';
import { formatPHP } from '../utils/dateUtils.js';

const formatRoomTitle = (name = '') =>
  /^[A-Z0-9\s•&-]+$/.test(name)
    ? name.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase())
    : name;

export default function RoomAddonSelector({
  rooms = [],
  includedIds = [],
  addedIds = [],
  nightsCount = 1,
  onToggle
}) {
  const prices = rooms
    .filter((r) => !includedIds.includes(r.id))
    .map((r) => Number(r.addonPrice))
    .filter(Number.isFinite);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-[#102E46] flex items-center gap-2">
            <BedDouble className="w-4 h-4 text-[#7A5E36]" />
            <span>Your Rooms</span>
          </h3>
          <p className="text-xs text-[#102E46]/80 mt-0.5">
            Included rooms come with your package. Tap any other room to add it.
          </p>
        </div>
        {prices.length > 0 && (
          <span className="text-xs font-medium bg-[#F6F5F2] text-[#102E46] border border-[#E3DFD7] px-3 py-1 rounded-full tabular-nums">
            {Math.min(...prices) === Math.max(...prices)
              ? `Extra room ${formatPHP(Math.min(...prices))}/night`
              : `Extra rooms ${formatPHP(Math.min(...prices))}–${formatPHP(Math.max(...prices))}/night`}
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
              className={`text-left p-3.5 rounded-2xl border flex flex-col justify-between gap-2 ${
                included
                  ? 'bg-[#F1EFEA]/80 border-[#E3DFD7] text-[#102E46] cursor-default'
                  : added
                  ? 'bg-[#102E46] text-[#FAF7F2] border-[#102E46] shadow-sm ring-2 ring-[#C2A06B] cursor-pointer'
                  : 'bg-white hover:bg-[#F6F5F2] text-[#102E46] border-[#E3DFD7] hover:border-[#102E46] cursor-pointer'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-semibold flex items-center gap-1.5">
                    {included ? (
                      <Lock className="w-3.5 h-3.5 shrink-0 text-[#7A5E36]" />
                    ) : added ? (
                      <Check className="w-4 h-4 shrink-0 text-[#C2A06B]" />
                    ) : null}
                    <span className="truncate">{formatRoomTitle(room.name)}</span>
                  </div>
                  <p
                    className={`text-xs mt-1 leading-snug ${
                      added ? 'text-[#FAF7F2]/75' : 'text-[#102E46]/80'
                    }`}
                  >
                    {[room.subtitle, room.capacity].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <span
                  className={`shrink-0 tabular-nums text-xs font-semibold px-2.5 py-1 rounded-lg  ${
                    included
                      ? 'bg-white text-[#7A5E36] border border-[#E3DFD7]'
                      : added
                      ? 'bg-[#C2A06B] text-[#102E46]'
                      : 'bg-[#F1EFEA] text-[#7A5E36]'
                  }`}
                >
                  {included
                    ? 'Included'
                    : added
                    ? `+${formatPHP(price * nightsCount)}`
                    : `+${formatPHP(price)}/nt`}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
