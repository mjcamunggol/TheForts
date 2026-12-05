import { useState, useEffect, useRef } from 'react';
import { api } from '../api/client.js';
import { errorText } from './lib/portal.js';
import { bookingRequest } from '../api/guest.js';
import { ROOM_TIERS } from '../data/bookingData.js';
import { formatPHP } from '../utils/dateUtils.js';

const SOURCES = [['FACEBOOK', 'Facebook'], ['PHONE', 'Phone'], ['WALK_IN', 'Walk-in'], ['OTHER', 'Other']];
const METHODS = ['GCASH', 'BDO', 'CASH', 'OTHER'];
const field = 'mt-1 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-normal normal-case w-full block';
const label = 'text-[10px] uppercase font-extrabold text-[#0B3553]';
const legend = 'px-1.5 text-[11px] font-extrabold uppercase tracking-widest text-[#8A6D3B]';
const box = 'm-0 border border-[#E6DBC8] rounded-2xl p-4 grid grid-cols-2 gap-3';
const btn = 'px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold disabled:opacity-40 cursor-pointer';
const num = (s) => (s === '' ? 0 : Number(s));

export default function CreateBookingModal({ session, onClose, onCreated, onSignedOut }) {
  const can = (p) => session.permissions.includes(p);
  const [catalog, setCatalog] = useState(null);
  const [f, setF] = useState({
    packageId: '', checkInDate: '', nights: 1, guestCount: 2, roomTierLevel: '', singleMattresses: '', doubleMattresses: '',
    includeGas: false, extendedHours: '', eventDuration: 8, promoCode: '',
    guestName: '', guestPhone: '', guestEmail: '', source: 'FACEBOOK', remarks: '', internalNotes: '',
    override: false, overridePrice: '', overrideReason: '', pay: false, payAmount: '', payMethod: 'GCASH', payReference: ''
  });
  const [quote, setQuote] = useState(null); // { quote, available } | { error }
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef(crypto.randomUUID()); // a double tap replays one booking instead of creating two
  const set = (patch) => setF((x) => ({ ...x, ...patch }));
  const bind = (name) => ({ value: f[name], onChange: (e) => set({ [name]: e.target.value }) });
  // A new package starts on its own room tier; the previous package's tier may not be allowed.
  const tierFor = (p, tiers) => p?.defaultRoomTier ?? tiers[0]?.tierLevel ?? '';
  const pickPackage = (id) => set({ packageId: id, roomTierLevel: tierFor(catalog.packages.find((p) => p.id === id), catalog.tiers) });

  useEffect(() => {
    api('/public/bootstrap').then((res) => {
      if (!res.ok) return setError(res.error.message);
      const packages = res.data.siteConfig.packages || [];
      const tiers = res.data.siteConfig.room_tiers?.length ? res.data.siteConfig.room_tiers : ROOM_TIERS;
      setCatalog({ packages, tiers });
      setF((x) => ({ ...x, packageId: packages[0]?.id || '', roomTierLevel: tierFor(packages[0], tiers) }));
    });
  }, []);

  const pkg = catalog?.packages.find((p) => p.id === f.packageId);
  const selection = pkg && {
    packageId: pkg.id, isEvent: Boolean(pkg.isEvent), checkInDate: f.checkInDate,
    nights: pkg.isOvernightMultiDay ? Number(f.nights) : 1, guestCount: Number(f.guestCount),
    roomTierLevel: f.roomTierLevel === '' ? undefined : Number(f.roomTierLevel),
    singleMattresses: num(f.singleMattresses), doubleMattresses: num(f.doubleMattresses),
    extendedHours: num(f.extendedHours), includeGas: f.includeGas, eventDuration: Number(f.eventDuration), promoCode: f.promoCode
  };
  const quoteBody = selection && f.checkInDate && f.guestCount ? bookingRequest(selection) : null;
  const quoteKey = JSON.stringify(quoteBody);

  useEffect(() => {
    if (!quoteKey || quoteKey === 'null') return undefined;
    let live = true;
    const t = setTimeout(async () => {
      const res = await api('/public/quote', { method: 'POST', body: JSON.parse(quoteKey) });
      if (live) setQuote(res.ok ? res.data : { error: res.error.message });
    }, 400);
    return () => { live = false; clearTimeout(t); };
  }, [quoteKey]);

  const q = quote?.quote;
  const priced = q && quote.available && !(f.override && (f.overridePrice === '' || f.overrideReason.trim().length < 3));
  const ready = priced && f.guestName.trim().length >= 2 && f.guestPhone.trim() && !(f.pay && !Number(f.payAmount));

  async function submit(e) {
    e.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    setError('');
    const body = {
      ...quoteBody, guestName: f.guestName.trim(), guestPhone: f.guestPhone.trim(), guestEmail: f.guestEmail.trim(),
      source: f.source, remarks: f.remarks.trim()
    };
    if (can('bookings.view_internal_notes') && f.internalNotes.trim()) body.internalNotes = f.internalNotes.trim();
    // The server re-checks the override; this price is staff input, not a computed one.
    if (f.override) body.priceOverride = { finalPrice: Number(f.overridePrice), reason: f.overrideReason.trim() };
    if (f.pay) body.payment = { amount: Number(f.payAmount), method: f.payMethod, reference: f.payReference.trim() };
    const res = await api('/bookings', { method: 'POST', body, headers: { 'Idempotency-Key': key.current } });
    if (res.ok) return onCreated(res.data.reference);
    setBusy(false);
    if (res.status === 401) onSignedOut(true);
    else setError(errorText(res));
  }

  const tier = catalog?.tiers.find((t) => t.tierLevel === Number(f.roomTierLevel));
  return (
    <div role="dialog" aria-modal="true" aria-label="Create booking" className="fixed inset-0 z-50 bg-[#0B3553]/55 overflow-y-auto p-4 sm:py-10 flex justify-center items-start">
      <form onSubmit={submit} aria-label="Create booking" className="w-full max-w-3xl bg-white rounded-3xl overflow-hidden shadow-2xl">
        <div className="bg-[#0B3553] text-white px-6 py-4 flex justify-between items-start border-b-2 border-[#C8AD7F]">
          <div>
            <span className="text-[10px] uppercase tracking-widest text-[#C8AD7F] font-bold">Walk-in, phone or Facebook booking</span>
            <h1 className="font-brand-serif text-2xl font-bold">Create Booking</h1>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="w-9 h-9 rounded-xl bg-white/10 cursor-pointer">✕</button>
        </div>

        <div className="p-5 sm:p-6 space-y-4">
          {error && <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-bold">{error}</div>}
          {!catalog ? <p className="text-sm text-slate-500">Loading packages…</p> : (
            <>
              <fieldset className={box}>
                <legend className={legend}>Stay</legend>
                <label className={`${label} col-span-2`}>Package
                  <select value={f.packageId} onChange={(e) => pickPackage(e.target.value)} className={field}>{catalog.packages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
                </label>
                <label className={label}>Check-in date<input type="date" {...bind('checkInDate')} required className={field} /></label>
                {pkg?.isOvernightMultiDay && (
                  <label className={label}>Nights
                    <select {...bind('nights')} className={field}>{[1, 2].map((n) => <option key={n} value={n}>{n} night{n > 1 ? 's' : ''}</option>)}</select>
                  </label>
                )}
                {pkg?.isEvent && (
                  <label className={label}>Event hours
                    <select {...bind('eventDuration')} className={field}>{[6, 8, 12].map((n) => <option key={n} value={n}>{n} hours</option>)}</select>
                  </label>
                )}
                <label className={label}>Guests<input type="number" min="1" {...bind('guestCount')} className={field} /></label>
                {pkg && !pkg.isEvent && (
                  <label className={label}>Room tier
                    <select {...bind('roomTierLevel')} className={field}>{catalog.tiers.map((t) => <option key={t.tierLevel} value={t.tierLevel}>{t.name}</option>)}</select>
                  </label>
                )}
                {pkg && !pkg.isEvent && (
                  <>
                    {pkg.allowExtraMattress && <label className={label}>Single mattresses<input type="number" min="0" {...bind('singleMattresses')} className={field} /></label>}
                    {pkg.allowExtraMattress && <label className={label}>Double mattresses<input type="number" min="0" {...bind('doubleMattresses')} className={field} /></label>}
                    {pkg.maxExtendedHours > 0 && <label className={label}>Extended hours<input type="number" min="0" max={pkg.maxExtendedHours} {...bind('extendedHours')} className={field} /></label>}
                    {pkg.gasFeeOption > 0 && (
                      <label className={`${label} flex items-center gap-2`}><input type="checkbox" checked={f.includeGas} onChange={(e) => set({ includeGas: e.target.checked })} />Include gas</label>
                    )}
                    <label className={label}>Promo code<input {...bind('promoCode')} className={`${field} uppercase`} /></label>
                  </>
                )}
                {tier && <p className="col-span-2 text-[11px] text-slate-500">{tier.paxLabel}</p>}
              </fieldset>

              <fieldset className={box}>
                <legend className={legend}>Guest</legend>
                <label className={label}>Full name<input {...bind('guestName')} required className={field} /></label>
                <label className={label}>Mobile number<input type="tel" placeholder="09XXXXXXXXX" {...bind('guestPhone')} required className={field} /></label>
                <label className={label}>Email (optional, for the gate pass)<input type="email" {...bind('guestEmail')} className={field} /></label>
                <label className={label}>Booked through
                  <select {...bind('source')} className={field}>{SOURCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                </label>
                <label className={`${label} col-span-2`}>Remarks<textarea rows={2} maxLength={1000} {...bind('remarks')} className={field} /></label>
              </fieldset>

              <fieldset className="m-0 border border-[#E6DBC8] rounded-2xl p-4 space-y-3">
                <legend className={legend}>Price</legend>
                {quote?.error && <p className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">{quote.error}</p>}
                {q && (
                  <>
                    <div className="grid grid-cols-3 gap-2 text-[11px]">
                      {[['Total', q.finalPrice], ['50% deposit', q.requiredDeposit], ['On arrival', q.balance]].map(([k, n]) => (
                        <div key={k} className="bg-[#FAF8F5] rounded-xl p-2.5"><p className="text-slate-500">{k}</p><p className="text-base font-extrabold text-[#0B3553]">{formatPHP(n)}</p></div>
                      ))}
                    </div>
                    {q.discountAmount > 0 && <p className="text-[11px] text-emerald-700 font-bold">Promo {q.promo?.code} saves {formatPHP(q.discountAmount)}.</p>}
                    <p className={`p-2.5 rounded-xl text-xs font-bold ${quote.available ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                      {q.checkInDate} {q.checkInTime} → {q.checkOutDate} {q.checkOutTime} {quote.available ? 'is free.' : 'is already taken.'}
                    </p>
                  </>
                )}
                {!quote && <p className="text-xs text-slate-500">Pick a date to see the price.</p>}
                {can('bookings.override_price') && (
                  <>
                    <label className="flex items-center gap-2 text-xs font-bold text-[#0B3553]"><input type="checkbox" checked={f.override} onChange={(e) => set({ override: e.target.checked })} />Set a different price (needs a reason)</label>
                    {f.override && (
                      <div className="grid grid-cols-2 gap-3">
                        <label className={label}>Final price<input type="number" min="0" {...bind('overridePrice')} className={field} /></label>
                        <label className={label}>Reason<input maxLength={500} {...bind('overrideReason')} className={field} /></label>
                      </div>
                    )}
                  </>
                )}
              </fieldset>

              {can('payments.record') && (
                <fieldset className="m-0 border border-[#E6DBC8] rounded-2xl p-4 space-y-3">
                  <legend className={legend}>Payment</legend>
                  <label className="flex items-center gap-2 text-xs font-bold text-[#0B3553]"><input type="checkbox" checked={f.pay} onChange={(e) => set({ pay: e.target.checked })} />Record a payment now</label>
                  {f.pay && (
                    <div className="grid grid-cols-3 gap-3">
                      <label className={label}>Amount<input type="number" min="1" {...bind('payAmount')} className={field} /></label>
                      <label className={label}>Method
                        <select {...bind('payMethod')} className={field}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select>
                      </label>
                      <label className={label}>Reference<input maxLength={100} {...bind('payReference')} className={field} /></label>
                    </div>
                  )}
                </fieldset>
              )}

              {can('bookings.view_internal_notes') && (
                <label className={`${label} block`}>Internal notes (staff only)<textarea rows={2} maxLength={2000} {...bind('internalNotes')} className={field} /></label>
              )}
            </>
          )}
        </div>

        <div className="bg-[#FAF8F5] border-t border-[#E6DBC8] px-6 py-3.5 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-slate-500 flex-1 min-w-60">Saved as Reserved with a 24-hour hold. Record the deposit in the booking to confirm it.</p>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} disabled={busy} className={`${btn} border border-[#E6DBC8] bg-white text-[#0B3553]`}>Cancel</button>
            <button type="submit" disabled={busy || !ready} className={`${btn} bg-[#0B3553] text-white`}>{busy ? 'Creating…' : 'Create Booking'}</button>
          </div>
        </div>
      </form>
    </div>
  );
}
