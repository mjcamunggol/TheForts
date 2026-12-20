import { useState, useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import Req from '../components/Req.jsx';
import { api } from '../api/client.js';
import { errorText, newKey } from './lib/portal.js';
import {
  bookingRequest,
  eventPlan,
  EVENT_CHOICES,
  CUSTOM_EVENT,
  EVENT_TIME_OPTIONS
} from '../api/guest.js';
import { ROOM_TIERS, ROOMS_DATA } from '../data/bookingData.js';
import { formatPHP } from '../utils/dateUtils.js';

const SOURCES = [
  ['FACEBOOK', 'Facebook'],
  ['PHONE', 'Phone'],
  ['WALK_IN', 'Walk-in'],
  ['OTHER', 'Other']
];
const METHODS = ['GCASH', 'BDO', 'CASH', 'OTHER'];
const field =
  'mt-1 px-3 py-2 rounded-xl bg-white border border-[#E6DDD0] text-sm font-normal normal-case text-[#102E46] w-full block focus:outline-none focus:border-[#102E46]';
const label = 'text-xs font-semibold text-[#102E46]';
const legend = 'px-1.5 font-mono text-xs font-medium text-[#9E7D4E]';
const box = 'm-0 border border-[#E6DDD0] bg-white/75 rounded-2xl p-4 grid grid-cols-2 gap-3';
const btn = 'px-5 py-2.5 rounded-full text-xs sm:text-sm font-semibold disabled:opacity-40 cursor-pointer';
const num = (s) => (s === '' ? 0 : Number(s));

export default function CreateBookingModal({ session, onClose, onCreated, onSignedOut }) {
  const can = (p) => session.permissions.includes(p);
  const [catalog, setCatalog] = useState(null);
  const [f, setF] = useState({
    packageId: '',
    checkInDate: '',
    nights: 1,
    guestCount: 2,
    rooms: [],
    addons: {},
    extendedHours: '',
    eventChoice: EVENT_CHOICES[0].label,
    eventStart: '09:00',
    eventEnd: '17:00',
    promoCode: '',
    guestName: '',
    guestPhone: '',
    guestEmail: '',
    source: 'FACEBOOK',
    remarks: '',
    internalNotes: '',
    override: false,
    overridePrice: '',
    overrideReason: '',
    pay: false,
    payAmount: '',
    payMethod: 'GCASH',
    payReference: ''
  });
  const [quote, setQuote] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef(newKey());
  const set = (patch) => setF((x) => ({ ...x, ...patch }));
  const bind = (name) => ({ value: f[name], onChange: (e) => set({ [name]: e.target.value }) });
  const pickPackage = (id) => set({ packageId: id });

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  useEffect(() => {
    api('/public/bootstrap').then((res) => {
      if (!res.ok) return setError(res.error.message);
      const packages = res.data.siteConfig.packages || [];
      const cfg = res.data.siteConfig;
      const tiers = cfg.room_tiers?.length ? cfg.room_tiers : ROOM_TIERS;
      const rooms = cfg.rooms?.length ? cfg.rooms : ROOMS_DATA;
      const addons = (Array.isArray(cfg.addons) ? cfg.addons : []).filter(
        (i) => i.enabled && i.online
      );
      setCatalog({ packages, tiers, rooms, addons });
      setF((x) => ({ ...x, packageId: packages[0]?.id || '' }));
    });
  }, []);

  const pkg = catalog?.packages.find((p) => p.id === f.packageId);
  const included =
    (pkg && !pkg.isEvent && catalog.tiers.find((t) => t.tierLevel === pkg.defaultRoomTier)?.roomIds) ||
    [];
  const extraRooms = pkg && !pkg.isEvent ? catalog.rooms.filter((r) => !included.includes(r.id)) : [];
  const addons =
    pkg && !pkg.isEvent
      ? catalog.addons.filter((i) => !i.mattress || pkg.allowExtraMattress)
      : [];
  const selection = pkg && {
    packageId: pkg.id,
    isEvent: Boolean(pkg.isEvent),
    checkInDate: f.checkInDate,
    nights: pkg.isOvernightMultiDay ? Number(f.nights) : 1,
    guestCount: Number(f.guestCount),
    rooms: f.rooms.filter((id) => extraRooms.some((r) => r.id === id)),
    addons: Object.fromEntries(
      addons
        .filter((i) => num(f.addons[i.itemKey] ?? '') > 0)
        .map((i) => [i.itemKey, num(f.addons[i.itemKey])])
    ),
    extendedHours: num(f.extendedHours),
    eventExtras: eventPlan(f.eventChoice, f.eventStart, f.eventEnd, f.checkInDate).extras,
    promoCode: f.promoCode
  };
  const toggleRoom = (id) =>
    set({ rooms: f.rooms.includes(id) ? f.rooms.filter((x) => x !== id) : [...f.rooms, id] });
  const quoteBody = selection && f.checkInDate && f.guestCount ? bookingRequest(selection) : null;
  const quoteKey = JSON.stringify(quoteBody);

  useEffect(() => {
    if (!quoteKey || quoteKey === 'null') return undefined;
    let live = true;
    const t = setTimeout(async () => {
      const res = await api('/public/quote', { method: 'POST', body: JSON.parse(quoteKey) });
      if (live) setQuote(res.ok ? res.data : { error: res.error.message });
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [quoteKey]);

  const q = quote?.quote;
  const priced =
    q &&
    quote.available &&
    !(f.override && (f.overridePrice === '' || f.overrideReason.trim().length < 3));
  const ready =
    priced &&
    f.guestName.trim().length >= 2 &&
    f.guestPhone.trim() &&
    !(f.pay && !Number(f.payAmount));

  async function submit(e) {
    e.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    setError('');
    const body = {
      ...quoteBody,
      guestName: f.guestName.trim(),
      guestPhone: f.guestPhone.trim(),
      guestEmail: f.guestEmail.trim(),
      source: f.source,
      remarks: f.remarks.trim()
    };
    if (can('bookings.view_internal_notes') && f.internalNotes.trim()) {
      body.internalNotes = f.internalNotes.trim();
    }
    if (f.override) {
      body.priceOverride = {
        finalPrice: Number(f.overridePrice),
        reason: f.overrideReason.trim()
      };
    }
    if (f.pay) {
      body.payment = {
        amount: Number(f.payAmount),
        method: f.payMethod,
        reference: f.payReference.trim()
      };
    }
    const res = await api('/bookings', {
      method: 'POST',
      body,
      headers: { 'Idempotency-Key': key.current }
    });
    if (res.ok) return onCreated(res.data.reference);
    setBusy(false);
    if (res.status === 401) onSignedOut(true);
    else setError(errorText(res));
  }

  const roomName = (id) => catalog?.rooms.find((r) => r.id === id)?.name || id;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Create booking"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 bg-[#0C2235]/55 backdrop-blur-sm overflow-y-auto p-4 sm:py-10 flex justify-center items-start"
    >
      <form
        onSubmit={submit}
        aria-label="Create booking"
        className="w-full max-w-3xl forts-glass-panel rounded-3xl overflow-hidden animate-modal-pop text-[#102E46]"
      >
        <div className="forts-glass-dark border-0 border-b border-[#FAF7F2]/15 text-[#FAF7F2] px-6 py-4 flex justify-between items-start">
          <div>
            <span className="font-mono text-xs text-[#C2A06B]">
              Walk-in, phone, or Facebook booking
            </span>
            <h1 className="font-brand-serif text-2xl font-medium mt-0.5">Create Booking</h1>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-4">
          {error && (
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-semibold">
              {error}
            </div>
          )}
          {!catalog ? (
            <p className="text-sm text-[#102E46]/60">Loading packages…</p>
          ) : (
            <>
              <fieldset className={box}>
                <legend className={legend}>Stay</legend>
                <label className={`${label} col-span-2`}>
                  Package
                  <select
                    value={f.packageId}
                    onChange={(e) => pickPackage(e.target.value)}
                    className={field}
                  >
                    {catalog.packages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={label}>
                  Check-in date<Req />
                  <input type="date" {...bind('checkInDate')} required className={field} />
                </label>
                {pkg?.isOvernightMultiDay && (
                  <label className={label}>
                    Nights
                    <select {...bind('nights')} className={field}>
                      {[1, 2].map((n) => (
                        <option key={n} value={n}>
                          {n} night{n > 1 ? 's' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {pkg?.isEvent && (
                  <label className={label}>
                    Event hours
                    <select {...bind('eventChoice')} className={field}>
                      {[...EVENT_CHOICES.map((c) => c.label), CUSTOM_EVENT].map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {pkg?.isEvent &&
                  f.eventChoice === CUSTOM_EVENT &&
                  ['eventStart', 'eventEnd'].map((k) => (
                    <label key={k} className={label}>
                      {k === 'eventStart' ? 'Start time' : 'End time (earlier = next day)'}
                      <select {...bind(k)} className={field}>
                        {EVENT_TIME_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                <label className={label}>
                  Guests<Req />
                  <input type="number" min="1" {...bind('guestCount')} className={field} />
                </label>
                {pkg && !pkg.isEvent && (
                  <>
                    {pkg.maxExtendedHours > 0 && (
                      <label className={label}>
                        Extended hours
                        <input
                          type="number"
                          min="0"
                          max={pkg.maxExtendedHours}
                          {...bind('extendedHours')}
                          className={field}
                        />
                      </label>
                    )}
                    <label className={label}>
                      Promo code
                      <input {...bind('promoCode')} className={`${field} font-mono uppercase`} />
                    </label>
                    <div className="col-span-2 space-y-1.5">
                      <p className={label}>Rooms</p>
                      <p className="text-xs text-[#102E46]/65">
                        Included:{' '}
                        <b className="text-[#102E46]">
                          {included.map(roomName).join(' + ') || 'none'}
                        </b>
                      </p>
                      {extraRooms.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {extraRooms.map((r) => (
                            <label
                              key={r.id}
                              className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DDD0] text-xs font-semibold text-[#102E46] cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={f.rooms.includes(r.id)}
                                onChange={() => toggleRoom(r.id)}
                                className="accent-[#102E46]"
                              />
                              <span>{r.name}</span>
                              <span className="font-mono font-normal text-[#102E46]/60">
                                +{formatPHP(r.addonPrice || 0)}/nt
                              </span>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                    {addons.length > 0 && (
                      <div className="col-span-2 grid grid-cols-2 sm:grid-cols-3 gap-3">
                        {addons.map((i) => (
                          <label key={i.itemKey} className={label}>
                            {i.label}{' '}
                            <span className="font-mono font-normal text-[#102E46]/60">
                              ({formatPHP(i.unitPrice)}
                              {i.per === 'night' ? '/nt' : ''})
                            </span>
                            <input
                              type="number"
                              min="0"
                              max={i.maxQty}
                              value={f.addons[i.itemKey] ?? ''}
                              onChange={(e) =>
                                set({ addons: { ...f.addons, [i.itemKey]: e.target.value } })
                              }
                              className={field}
                            />
                          </label>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </fieldset>

              <fieldset className={box}>
                <legend className={legend}>Guest</legend>
                <label className={label}>
                  Full name<Req />
                  <input {...bind('guestName')} required className={field} />
                </label>
                <label className={label}>
                  Mobile number<Req />
                  <input
                    type="tel"
                    placeholder="09XXXXXXXXX"
                    {...bind('guestPhone')}
                    required
                    className={`${field} font-mono`}
                  />
                </label>
                <label className={label}>
                  Email (optional, for the gate pass)
                  <input type="email" {...bind('guestEmail')} className={field} />
                </label>
                <label className={label}>
                  Booked through
                  <select {...bind('source')} className={field}>
                    {SOURCES.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={`${label} col-span-2`}>
                  Remarks
                  <textarea rows={2} maxLength={1000} {...bind('remarks')} className={field} />
                </label>
              </fieldset>

              <fieldset className="m-0 border border-[#E6DDD0] bg-white/75 rounded-2xl p-4 space-y-3 tabular-nums">
                <legend className={legend}>Price</legend>
                {quote?.error && (
                  <p className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                    {quote.error}
                  </p>
                )}
                {q && (
                  <>
                    <div className="grid grid-cols-3 gap-2.5 text-xs">
                      {[
                        ['Total', q.finalPrice],
                        ['50% deposit', q.requiredDeposit],
                        ['On arrival', q.balance]
                      ].map(([k, n]) => (
                        <div
                          key={k}
                          className="bg-[#FAF7F2] border border-[#E6DDD0] rounded-xl p-3"
                        >
                          <p className="text-[#102E46]/60">{k}</p>
                          <p className="text-base font-mono font-semibold text-[#102E46] mt-0.5">
                            {formatPHP(n)}
                          </p>
                        </div>
                      ))}
                    </div>
                    {(q.roomLines?.length > 0 || q.addonLines?.length > 0) && (
                      <ul className="text-xs text-[#102E46]/75 space-y-0.5">
                        {q.roomLines.map((r) => (
                          <li key={r.id} className="flex justify-between">
                            <span>Extra room: {r.name}</span>
                            <span className="font-mono">{formatPHP(r.amount)}</span>
                          </li>
                        ))}
                        {q.addonLines.map((a) => (
                          <li key={a.key} className="flex justify-between">
                            <span>
                              {a.label} × {a.qty}
                            </span>
                            <span className="font-mono">{formatPHP(a.amount)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {q.discountAmount > 0 && (
                      <p className="text-xs text-emerald-700 font-semibold">
                        Promo {q.promo?.code} saves {formatPHP(q.discountAmount)} on the package.
                      </p>
                    )}
                    <p
                      className={`p-2.5 rounded-xl text-xs font-semibold ${
                        quote.available
                          ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                          : 'bg-rose-50 border border-rose-200 text-rose-800'
                      }`}
                    >
                      {q.checkInDate} {q.checkInTime} → {q.checkOutDate} {q.checkOutTime}{' '}
                      {quote.available ? 'is free.' : 'is already taken.'}
                    </p>
                  </>
                )}
                {!quote && (
                  <p className="text-xs text-[#102E46]/60">Pick a date to see the price.</p>
                )}
                {can('bookings.override_price') && (
                  <>
                    <label className="flex items-center gap-2 text-xs font-semibold text-[#102E46] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={f.override}
                        onChange={(e) => set({ override: e.target.checked })}
                        className="accent-[#102E46]"
                      />
                      <span>Set a different price (needs a reason)</span>
                    </label>
                    {f.override && (
                      <div className="grid grid-cols-2 gap-3">
                        <label className={label}>
                          Final price<Req />
                          <input
                            type="number"
                            min="0"
                            {...bind('overridePrice')}
                            className={`${field} font-mono`}
                          />
                        </label>
                        <label className={label}>
                          Reason<Req />
                          <input maxLength={500} {...bind('overrideReason')} className={field} />
                        </label>
                      </div>
                    )}
                  </>
                )}
              </fieldset>

              {can('payments.record') && (
                <fieldset className="m-0 border border-[#E6DDD0] bg-white/75 rounded-2xl p-4 space-y-3">
                  <legend className={legend}>Payment</legend>
                  <label className="flex items-center gap-2 text-xs font-semibold text-[#102E46] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={f.pay}
                      onChange={(e) => set({ pay: e.target.checked })}
                      className="accent-[#102E46]"
                    />
                    <span>Record a payment now</span>
                  </label>
                  {f.pay && (
                    <div className="grid grid-cols-3 gap-3">
                      <label className={label}>
                        Amount<Req />
                        <input
                          type="number"
                          min="1"
                          {...bind('payAmount')}
                          className={`${field} font-mono`}
                        />
                      </label>
                      <label className={label}>
                        Method
                        <select {...bind('payMethod')} className={field}>
                          {METHODS.map((m) => (
                            <option key={m}>{m}</option>
                          ))}
                        </select>
                      </label>
                      <label className={label}>
                        Reference
                        <input maxLength={100} {...bind('payReference')} className={field} />
                      </label>
                    </div>
                  )}
                </fieldset>
              )}

              {can('bookings.view_internal_notes') && (
                <label className={`${label} block`}>
                  Internal notes (staff only)
                  <textarea
                    rows={2}
                    maxLength={2000}
                    {...bind('internalNotes')}
                    className={field}
                  />
                </label>
              )}
            </>
          )}
        </div>

        <div className="bg-[#F4EFE6]/80 border-t border-[#E6DDD0] px-6 py-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-[#102E46]/65 flex-1 min-w-60">
            Saved as Reserved with a 24-hour hold. Record the deposit in the booking to confirm it.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className={`${btn} border border-[#E6DDD0] bg-white text-[#102E46]`}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !ready}
              className={`${btn} bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2]`}
            >
              {busy ? 'Creating…' : 'Create Booking'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
