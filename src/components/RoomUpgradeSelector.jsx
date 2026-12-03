import { BedDouble, Check, Lock, Sparkles } from 'lucide-react';
import { formatPHP } from '../utils/dateUtils.js';

export default function RoomUpgradeSelector({
  roomTiers = [],
  guestCount = 4,
  nightsCount = 1,
  baseTierLevel = 1,
  selectedTierLevel = 1,
  upgradeRatePerTier = 1000,
  onSelectTier
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm sm:text-base font-bold text-[#0B3553] flex items-center gap-2">
            <BedDouble className="w-4 h-4 text-[#1D5B8C]" />
            Choose or Upgrade Your Room
          </h4>
          <p className="text-xs text-slate-500 mt-0.5">
            Rooms smaller than {guestCount} {guestCount === 1 ? 'guest' : 'guests'} are automatically locked so everyone sleeps comfortably.
          </p>
        </div>
        <span className="inline-flex items-center gap-1 text-xs font-bold bg-[#F5EFE6] text-[#8A6D3B] border border-[#E6DBC8] px-3 py-1 rounded-full">
          <Sparkles className="w-3.5 h-3.5 text-[#C8AD7F]" />
          +{formatPHP(upgradeRatePerTier)} / tier / night
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {roomTiers.map((tier) => {
          const isTooSmallForPax = tier.maxPax < guestCount && tier.tierLevel < 6;
          const isBelowBase = tier.tierLevel < baseTierLevel;
          const isDisabled = isTooSmallForPax || isBelowBase;
          const isSelected = tier.tierLevel === selectedTierLevel;

          const tiersUp = Math.max(0, tier.tierLevel - baseTierLevel);
          const perNightUpgrade = tiersUp * upgradeRatePerTier;
          const totalUpgrade = perNightUpgrade * nightsCount;

          return (
            <button
              key={tier.id}
              type="button"
              disabled={isDisabled}
              onClick={() => !isDisabled && onSelectTier(tier.tierLevel)}
              className={`text-left p-3.5 rounded-2xl border transition-all duration-200 flex flex-col justify-between gap-2 ${
                isDisabled
                  ? 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed opacity-65'
                  : isSelected
                  ? 'bg-[#0B3553] text-white border-[#0B3553] shadow-md ring-2 ring-[#C8AD7F] cursor-pointer'
                  : 'bg-white hover:bg-[#FAF8F5] text-slate-800 border-[#E6DBC8] hover:border-[#0B3553] cursor-pointer'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-bold flex items-center gap-1.5">
                    {isDisabled ? (
                      <Lock className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                    ) : isSelected ? (
                      <Check className="w-4 h-4 shrink-0 text-[#C8AD7F]" />
                    ) : null}
                    <span className="truncate">{tier.shortName || tier.name}</span>
                  </div>
                  <p className={`text-[11px] mt-1 leading-snug ${isSelected ? 'text-[#E6DBC8]' : 'text-slate-500'}`}>
                    {isTooSmallForPax
                      ? `Max ${tier.maxPax} pax — locked for ${guestCount} pax`
                      : isBelowBase
                      ? 'Lower than included package tier'
                      : `${tier.paxLabel} • ${tier.bedsSummary}`}
                  </p>
                </div>

                <span
                  className={`shrink-0 text-[11px] font-extrabold px-2.5 py-1 rounded-lg ${
                    isDisabled
                      ? 'bg-slate-200/70 text-slate-500'
                      : perNightUpgrade === 0
                      ? isSelected
                        ? 'bg-emerald-400/20 text-emerald-200 border border-emerald-300/30'
                        : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : isSelected
                      ? 'bg-[#C8AD7F] text-[#0B3553]'
                      : 'bg-[#F5EFE6] text-[#0B3553]'
                  }`}
                >
                  {isDisabled
                    ? 'Locked'
                    : perNightUpgrade === 0
                    ? 'Included'
                    : `+${formatPHP(perNightUpgrade)}/n`}
                </span>
              </div>

              {!isDisabled && perNightUpgrade > 0 && nightsCount > 1 && (
                <div
                  className={`text-[11px] pt-1.5 border-t ${
                    isSelected ? 'border-white/15 text-[#F5EFE6]' : 'border-slate-100 text-[#8A6D3B]'
                  }`}
                >
                  {nightsCount} nights upgrade total: <strong>+{formatPHP(totalUpgrade)}</strong>
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
