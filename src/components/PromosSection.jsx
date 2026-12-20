import { ArrowRight, Calendar as CalendarIcon, Tag } from 'lucide-react';

export default function PromosSection({ promos = [], promoSystemEnabled = true, onClaimPromo }) {
  const activePromos = (promos || []).filter(
    (p) => p.is_active === undefined || Number(p.is_active) === 1 || p.is_active === true
  );

  if (activePromos.length === 0) return null;

  return (
    <section
      id="promos"
      className="forts-section-wash py-16 sm:py-24 bg-[#F1EFEA] text-[#102E46] px-5 sm:px-8 border-t border-[#E3DFD7]"
    >
      <div className="max-w-6xl mx-auto">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10 reveal">
          <div>
            <h2 className="mt-2 font-brand-serif text-4xl sm:text-5xl font-medium tracking-[-0.015em] text-[#102E46]">
              Resort Promos
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-[#102E46]/80 max-w-md">
            Select an offer to apply its code directly to your rate breakdown.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {activePromos.map((promo, idx) => (
            <div
              key={promo.id || promo.title}
              style={{ '--reveal-delay': `${Math.min(idx, 5) * 60}ms` }}
              className="reveal forts-surface forts-surface-interactive rounded-3xl p-6 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
                  <span className="tabular-nums text-xs font-semibold bg-[#102E46] text-[#FAF7F2] px-3 py-1 rounded-full">
                    {promo.badge_label || promo.badgeLabel || 'Special Offer'}
                  </span>

                  {promoSystemEnabled && (promo.promo_code || promo.promoCode) && (
                    <span className="inline-flex items-center gap-1.5 text-xs tabular-nums font-semibold bg-[#F6F5F2] text-[#102E46] px-3 py-1 rounded-full border border-[#E3DFD7]">
                      <Tag className="w-3.5 h-3.5 text-[#7A5E36]" />
                      {promo.promo_code || promo.promoCode}
                    </span>
                  )}
                </div>

                <h3 className="text-2xl font-brand-serif font-medium text-[#102E46]">
                  {promo.title}
                </h3>
                <p className="text-xs sm:text-sm text-[#102E46]/75 mt-2 leading-relaxed">
                  {promo.description}
                </p>

                {promo.valid_until && (
                  <p className="text-xs tabular-nums text-[#7A5E36] mt-3 flex items-center gap-1.5">
                    <CalendarIcon className="w-3.5 h-3.5" />
                    <span>Valid until {promo.valid_until}</span>
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => onClaimPromo({ ...promo, promo_code: promo.promo_code || promo.promoCode })}
                className="mt-6 w-full sm:w-auto self-start inline-flex items-center justify-center gap-2 py-2.5 px-5 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] text-xs font-semibold cursor-pointer"
              >
                <span>
                  {promoSystemEnabled && (promo.promo_code || promo.promoCode)
                    ? `Apply ${promo.promo_code || promo.promoCode} & Book`
                    : 'Select Offer in Calculator'}
                </span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
