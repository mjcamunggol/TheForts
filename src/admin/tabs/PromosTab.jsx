import { useState, useEffect, useCallback } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api } from '../../api/client.js';
import { errorText } from '../lib/portal.js';
import { formatPHP } from '../../utils/dateUtils.js';
import { DAY_NAMES, promoSummary, usedLabel } from '../lib/promos.js';

const EMPTY_CODE = {
  code: '',
  discountType: 'FIXED',
  discountValue: 500,
  minSpend: 5000,
  useUses: false,
  maxUses: 50,
  useRange: false,
  validFrom: '',
  validUntil: '',
  useDays: false,
  days: []
};
const EMPTY_CARD = { title: '', badgeLabel: 'Limited Offer', description: '', promoCode: '' };
const box = 'bg-white border border-[#E6DDD0] rounded-2xl p-3';
const limitInput = 'px-2.5 py-1.5 rounded-lg bg-[#FAF7F2] border border-[#E6DDD0]';

const limits = (f) => ({
  maxUses: f.useUses ? Number(f.maxUses) || null : null,
  validFrom: f.useRange && f.validFrom ? f.validFrom : null,
  validUntil: f.useRange && f.validUntil ? f.validUntil : null,
  validDays: f.useDays && f.days.length ? [...f.days].sort((a, b) => a - b) : null
});

const missing = (f) =>
  [
    f.useUses && !(Number(f.maxUses) >= 1) && 'no number of uses yet',
    f.useRange && !f.validFrom && !f.validUntil && 'no dates picked yet',
    f.useDays && !f.days.length && 'no day picked yet'
  ].filter(Boolean);

export default function PromosTab({ session, onSignedOut, flash }) {
  const canManage = session.permissions.includes('promos.manage');
  const [systemEnabled, setSystemEnabled] = useState(true);
  const [codes, setCodes] = useState([]);
  const [cards, setCards] = useState([]);
  const [codeForm, setCodeForm] = useState(EMPTY_CODE);
  const [cardForm, setCardForm] = useState(EMPTY_CARD);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  const fail = useCallback(
    (res) => {
      if (res.status === 401) onSignedOut(true);
      else setError(errorText(res));
    },
    [onSignedOut]
  );

  useEffect(() => {
    let live = true;
    (async () => {
      const [p, c] = await Promise.all([api('/promos'), api('/promo-cards')]);
      if (!live) return;
      const bad = [p, c].find((x) => !x.ok);
      if (bad) return fail(bad);
      setSystemEnabled(p.data.systemEnabled);
      setCodes(p.data.items);
      setCards(c.data.items);
    })();
    return () => {
      live = false;
    };
  }, [reload, fail]);

  const act = async (path, method, body, done) => {
    if (busy) return false;
    setBusy(true);
    setError('');
    const res = await api(path, { method, body });
    setBusy(false);
    if (!res.ok) {
      fail(res);
      return false;
    }
    if (done) flash(done);
    setReload((n) => n + 1);
    return true;
  };

  const createCode = async (e) => {
    e.preventDefault();
    const code = codeForm.code.trim().toUpperCase();
    if (!code || missing(codeForm).length) return;
    const body = {
      code,
      discountType: codeForm.discountType,
      discountValue: Number(codeForm.discountValue),
      minSpend: Number(codeForm.minSpend || 0),
      ...limits(codeForm)
    };
    if (await act('/promos', 'POST', body, `Promo code ${code} saved.`)) setCodeForm(EMPTY_CODE);
  };

  const createCard = async (e) => {
    e.preventDefault();
    if (!cardForm.title.trim()) return;
    const body = { ...cardForm, promoCode: cardForm.promoCode.trim() || null };
    if (await act('/promo-cards', 'POST', body, 'Promo card published to website.')) {
      setCardForm(EMPTY_CARD);
    }
  };

  const toggleDay = (n) =>
    setCodeForm((f) => ({
      ...f,
      days: f.days.includes(n) ? f.days.filter((d) => d !== n) : [...f.days, n]
    }));

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-semibold">
          {error}
        </div>
      )}

      <div className="forts-surface rounded-3xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="font-mono text-xs text-[#9E7D4E]">Checkout Promo Control</span>
          <h2 className="text-2xl font-brand-serif font-medium text-[#102E46] mt-0.5">
            Master Promo Code System Switch
          </h2>
          <p className="text-xs text-[#102E46]/65 mt-0.5">
            Enable or hide promo code redemption across the booking calculator and promo cards.
          </p>
        </div>
        <button
          type="button"
          disabled={busy || !canManage}
          onClick={() =>
            act(
              '/promos/system',
              'PUT',
              { enabled: !systemEnabled },
              `Promo Code System turned ${systemEnabled ? 'OFF' : 'ON'}.`
            )
          }
          aria-pressed={systemEnabled}
          className={`px-5 py-2.5 rounded-full text-xs font-semibold cursor-pointer disabled:opacity-50 ${
            systemEnabled
              ? 'bg-emerald-700 text-white shadow-sm'
              : 'bg-[#E6DDD0] text-[#102E46]/70'
          }`}
        >
          {systemEnabled ? '● Promo System ON' : '○ Promo System OFF'}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 forts-surface rounded-3xl p-6 space-y-4">
          <h3 className="text-lg font-brand-serif font-medium text-[#102E46]">
            Promo Codes (Individual On/Off Control)
          </h3>

          {canManage && (
            <form
              onSubmit={createCode}
              aria-label="New promo code"
              className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 p-4 rounded-2xl bg-[#FAF7F2] border border-[#E6DDD0] text-xs"
            >
              <input
                aria-label="Promo code"
                type="text"
                required
                placeholder="CODE (e.g. SUMMER500) *"
                value={codeForm.code}
                onChange={(e) => setCodeForm({ ...codeForm, code: e.target.value })}
                className="px-3 py-2 rounded-xl bg-white border border-[#E6DDD0] font-mono uppercase font-semibold"
              />
              <select
                aria-label="Discount type"
                value={codeForm.discountType}
                onChange={(e) => setCodeForm({ ...codeForm, discountType: e.target.value })}
                className="px-3 py-2 rounded-xl bg-white border border-[#E6DDD0] font-semibold"
              >
                <option value="FIXED">Fixed Peso (₱)</option>
                <option value="PERCENT">Percentage (%)</option>
              </select>
              <input
                aria-label="Discount amount"
                type="number"
                required
                placeholder="Amount (500 or 10) *"
                value={codeForm.discountValue}
                onChange={(e) => setCodeForm({ ...codeForm, discountValue: e.target.value })}
                className="px-3 py-2 rounded-xl bg-white border border-[#E6DDD0] font-mono font-semibold"
              />
              <input
                aria-label="Minimum spend in pesos"
                type="number"
                placeholder="Min Spend ₱"
                value={codeForm.minSpend}
                onChange={(e) => setCodeForm({ ...codeForm, minSpend: e.target.value })}
                className="px-3 py-2 rounded-xl bg-white border border-[#E6DDD0] font-mono"
              />

              <div className="col-span-2 sm:col-span-3 space-y-2.5 pt-1">
                <p className="font-mono text-xs text-[#9E7D4E]">
                  Limits (tick any — all ticked rules must pass)
                </p>

                <div className={box}>
                  <label className="flex items-center gap-2 font-semibold text-[#102E46] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={codeForm.useUses}
                      onChange={(e) => setCodeForm({ ...codeForm, useUses: e.target.checked })}
                      className="w-4 h-4 accent-[#102E46]"
                    />
                    <span>Number of uses</span>
                  </label>
                  {codeForm.useUses && (
                    <label className="flex items-center gap-2 mt-2.5 ml-6 text-[#102E46]/70">
                      <span>Stop after</span>
                      <input
                        type="number"
                        min="1"
                        aria-label="Maximum uses"
                        value={codeForm.maxUses}
                        onChange={(e) => setCodeForm({ ...codeForm, maxUses: e.target.value })}
                        className={`w-24 font-mono font-semibold ${limitInput}`}
                      />
                      <span>bookings</span>
                    </label>
                  )}
                </div>

                <div className={box}>
                  <label className="flex items-center gap-2 font-semibold text-[#102E46] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={codeForm.useRange}
                      onChange={(e) => setCodeForm({ ...codeForm, useRange: e.target.checked })}
                      className="w-4 h-4 accent-[#102E46]"
                    />
                    <span>Date range</span>
                  </label>
                  {codeForm.useRange && (
                    <div className="flex flex-wrap items-center gap-2.5 mt-2.5 ml-6 text-[#102E46]/70">
                      <label className="flex items-center gap-1.5">
                        <span>From</span>
                        <input
                          type="date"
                          value={codeForm.validFrom}
                          onChange={(e) =>
                            setCodeForm({ ...codeForm, validFrom: e.target.value })
                          }
                          className={limitInput}
                        />
                      </label>
                      <label className="flex items-center gap-1.5">
                        <span>To</span>
                        <input
                          type="date"
                          value={codeForm.validUntil}
                          onChange={(e) =>
                            setCodeForm({ ...codeForm, validUntil: e.target.value })
                          }
                          className={limitInput}
                        />
                      </label>
                    </div>
                  )}
                </div>

                <div className={box}>
                  <label className="flex items-center gap-2 font-semibold text-[#102E46] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={codeForm.useDays}
                      onChange={(e) => setCodeForm({ ...codeForm, useDays: e.target.checked })}
                      className="w-4 h-4 accent-[#102E46]"
                    />
                    <span>Days</span>
                  </label>
                  {codeForm.useDays && (
                    <fieldset className="flex flex-wrap items-center gap-1.5 mt-2.5 ml-6">
                      <legend className="float-left mr-1.5 p-0 font-semibold text-[#102E46]/70">
                        Every
                      </legend>
                      {DAY_NAMES.map((name, i) => (
                        <button
                          key={name}
                          type="button"
                          aria-pressed={codeForm.days.includes(i + 1)}
                          onClick={() => toggleDay(i + 1)}
                          className={`px-2.5 py-1 rounded-full font-semibold border cursor-pointer ${
                            codeForm.days.includes(i + 1)
                              ? 'bg-[#102E46] text-[#FAF7F2] border-[#102E46]'
                              : 'bg-white text-[#102E46]/70 border-[#E6DDD0]'
                          }`}
                        >
                          {name}
                        </button>
                      ))}
                    </fieldset>
                  )}
                </div>

                <p className="text-[11px] text-[#102E46]/60">
                  {missing(codeForm).length
                    ? `Fill in or untick: ${missing(codeForm).join(' · ')}.`
                    : promoSummary(limits(codeForm))}
                </p>
              </div>

              <button
                type="submit"
                disabled={busy || missing(codeForm).length > 0}
                className="px-4 py-2 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5 text-[#C2A06B]" />
                <span>Save Code</span>
              </button>
            </form>
          )}

          <div className="space-y-2 tabular-nums">
            {codes.map((c) => (
              <div
                key={c.id}
                className="p-3.5 rounded-2xl border border-[#E6DDD0] bg-[#FAF7F2]/60 flex items-center justify-between gap-3 text-xs"
              >
                <div>
                  <span className="font-mono font-semibold text-sm text-[#102E46]">{c.code}</span>
                  <span className="ml-2 font-mono font-semibold text-[#9E7D4E]">
                    {c.discountType === 'PERCENT'
                      ? `${c.discountValue}% OFF`
                      : `${formatPHP(c.discountValue)} OFF`}
                  </span>
                  <p className="text-[#102E46]/60 mt-0.5">
                    {c.minSpend > 0 ? `Min ${formatPHP(c.minSpend)} · ` : ''}
                    {`${usedLabel(c)} · ${promoSummary(c)}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy || !canManage}
                    onClick={() => act(`/promos/${c.id}`, 'PATCH', { isActive: !c.isActive })}
                    aria-label={`${c.code} active`}
                    aria-pressed={c.isActive}
                    className={`px-3 py-1 rounded-full font-semibold cursor-pointer disabled:opacity-50 ${
                      c.isActive
                        ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                        : 'bg-[#E6DDD0] text-[#102E46]/65'
                    }`}
                  >
                    {c.isActive ? 'ON' : 'OFF'}
                  </button>
                  {canManage && (
                    <button
                      type="button"
                      aria-label={`Delete ${c.code}`}
                      disabled={busy}
                      onClick={() => act(`/promos/${c.id}`, 'DELETE')}
                      className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-full cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 forts-surface rounded-3xl p-6 space-y-4">
          <h3 className="text-lg font-brand-serif font-medium text-[#102E46]">
            Public &ldquo;Promos&rdquo; Section Cards
          </h3>
          {canManage && (
            <form
              onSubmit={createCard}
              className="space-y-2.5 p-4 rounded-2xl bg-[#FAF7F2] border border-[#E6DDD0] text-xs"
            >
              <input
                aria-label="Promo headline"
                type="text"
                required
                placeholder="Promo Headline (e.g. Weekday Barkada Saver) *"
                value={cardForm.title}
                onChange={(e) => setCardForm({ ...cardForm, title: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl bg-white border border-[#E6DDD0] font-semibold"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  aria-label="Badge"
                  type="text"
                  placeholder="Badge (e.g. ₱500 OFF)"
                  value={cardForm.badgeLabel}
                  onChange={(e) => setCardForm({ ...cardForm, badgeLabel: e.target.value })}
                  className="px-3 py-2 rounded-xl bg-white border border-[#E6DDD0]"
                />
                <input
                  aria-label="Linked promo code (optional)"
                  type="text"
                  placeholder="Linked Code (Optional)"
                  value={cardForm.promoCode}
                  onChange={(e) => setCardForm({ ...cardForm, promoCode: e.target.value })}
                  className="px-3 py-2 rounded-xl bg-white border border-[#E6DDD0] font-mono uppercase"
                />
              </div>
              <textarea
                aria-label="Promo details shown on the website"
                rows={2}
                required
                placeholder="Short promo details shown on website… *"
                value={cardForm.description}
                onChange={(e) => setCardForm({ ...cardForm, description: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl bg-white border border-[#E6DDD0]"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] font-semibold cursor-pointer disabled:opacity-50"
              >
                Publish Promo Card
              </button>
            </form>
          )}

          <div className="space-y-2">
            {cards.map((card) => (
              <div
                key={card.id}
                className="p-3.5 rounded-2xl border border-[#E6DDD0] bg-[#FAF7F2]/60 flex items-center justify-between gap-2 text-xs"
              >
                <div>
                  <p className="font-semibold text-[#102E46]">{card.title}</p>
                  <p className="font-mono text-[11px] text-[#102E46]/60 mt-0.5">
                    {card.badgeLabel} {card.promoCode ? `· ${card.promoCode}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy || !canManage}
                    onClick={() =>
                      act(`/promo-cards/${card.id}`, 'PATCH', { isActive: !card.isActive })
                    }
                    aria-label={`Show "${card.title}" on the website`}
                    aria-pressed={card.isActive}
                    className={`px-3 py-1 rounded-full font-semibold cursor-pointer disabled:opacity-50 ${
                      card.isActive
                        ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                        : 'bg-[#E6DDD0] text-[#102E46]/65'
                    }`}
                  >
                    {card.isActive ? 'Shown' : 'Hidden'}
                  </button>
                  {canManage && (
                    <button
                      type="button"
                      aria-label={`Delete "${card.title}"`}
                      disabled={busy}
                      onClick={() =>
                        act(`/promo-cards/${card.id}`, 'DELETE', undefined, 'Promo card deleted')
                      }
                      className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-full cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
