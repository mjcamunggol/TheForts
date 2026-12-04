import { ArrowRight, Calendar as CalendarIcon, Sparkles, Tag } from 'lucide-react';

export default function PromosSection({ promos = [], promoSystemEnabled = true, onClaimPromo }) {
  // /api/public/bootstrap returns only active cards and omits is_active.
  const activePromos = (promos || []).filter((p) => p.is_active === undefined || Number(p.is_active) === 1 || p.is_active === true);

  return (
    <section id="promos" className="py-14 sm:py-20 bg-[#FAF8F5] border-b border-[#E6DBC8]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
          <div>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.18em] text-[#8A6D3B]">
              <Sparkles className="w-3.5 h-3.5 text-[#C8AD7F]" />
              Seasonal Offers &amp; Exclusive Deals
            </span>
            <h2 className="text-3xl sm:text-5xl font-brand-serif font-bold text-[#0B3553] mt-1">
              Resort Promos
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 max-w-md">
            Tap any offer below to automatically apply its promo code to your booking calculator.
          </p>
        </div>

        {activePromos.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#E6DBC8] p-8 text-center max-w-2xl mx-auto">
            <p className="text-sm font-bold text-[#0B3553]">
              No active seasonal promos at the moment.
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Follow{' '}
              <a
                href="https://www.facebook.com/theforts.ph/"
                target="_blank"
                rel="noreferrer"
                className="underline font-semibold text-[#1D5B8C]"
              >
                facebook.com/theforts.ph
              </a>{' '}
              for upcoming weekday and barkada discounts!
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {activePromos.map((promo) => (
              <div
                key={promo.id || promo.title}
                className="bg-white rounded-2xl border border-[#E6DBC8] hover:border-[#0B3553]/40 p-6 shadow-2xs hover:shadow-md transition-all duration-300 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
                    <span className="text-xs font-extrabold uppercase tracking-wider bg-[#0B3553] text-[#F5EFE6] px-3 py-1 rounded-lg">
                      {promo.badge_label || 'Special Offer'}
                    </span>

                    {promoSystemEnabled && promo.promo_code && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-mono font-bold bg-[#F5EFE6] text-[#0B3553] px-3 py-1 rounded-lg border border-[#E6DBC8]">
                        <Tag className="w-3.5 h-3.5 text-[#8A6D3B]" />
                        {promo.promo_code}
                      </span>
                    )}
                  </div>

                  <h3 className="text-2xl font-brand-serif font-bold text-[#0B3553]">
                    {promo.title}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 mt-2 leading-relaxed">
                    {promo.description}
                  </p>

                  {promo.valid_until && (
                    <p className="text-xs font-semibold text-[#8A6D3B] mt-3 flex items-center gap-1.5">
                      <CalendarIcon className="w-3.5 h-3.5" />
                      Valid until {promo.valid_until}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onClaimPromo(promo)}
                  className="mt-5 w-full sm:w-auto self-start inline-flex items-center justify-center gap-2 py-2.5 px-5 rounded-xl bg-[#0B3553] hover:bg-[#16486B] active:scale-98 text-white text-xs font-bold transition-all cursor-pointer"
                >
                  <span>
                    {promoSystemEnabled && promo.promo_code
                      ? `Apply "${promo.promo_code}" & Book`
                      : 'Select Offer in Calculator'}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
