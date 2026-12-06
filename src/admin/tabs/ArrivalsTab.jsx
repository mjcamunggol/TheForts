import { useState, useEffect, useCallback, useRef } from 'react';
import { CheckCircle2, Minus, Plus, QrCode, RefreshCw, ShoppingBag, Users, X } from 'lucide-react';
import { api } from '../../api/client.js';
import { errorText, newKey } from '../lib/portal.js';
import { TURNOVER_CHECKLIST_ITEMS } from '../../data/siteContent.js';
import { formatPHP } from '../../utils/dateUtils.js';
import CompleteStay from '../CompleteStay.jsx';
import PrepNotes from '../PrepNotes.jsx';
import { cartSet, gateAmountError, outstandingOf, payBadge, stayBadge } from '../lib/bookings.js';

const STAY_TONE = { done: 'bg-slate-200 text-slate-700', in: 'bg-sky-100 text-sky-800' };
const PAY_TONE = { ok: 'bg-emerald-100 text-emerald-800', due: 'bg-amber-100 text-amber-800' };
const FLOATER = [['none', 'Not collected'], ['held', 'Holding'], ['refunded', 'Returned']]; // stored value, button label
const EMPTY_PAY = { amount: '', method: 'CASH', reference: '' };
const field = 'px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-base font-normal w-full';
const noticeCls = 'p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold';
const dayTime = (d, t) => `${d}${t ? ` (${t})` : ''}`;

export default function ArrivalsTab({ session, onSignedOut, onCheckIn }) {
  const can = (p) => session.permissions.includes(p);
  const canGate = can('payments.record_gate') || can('payments.record');
  const [items, setItems] = useState([]);
  const [posCatalog, setPosCatalog] = useState([]);
  const [error, setError] = useState(''); // load errors only
  const [cardError, setCardError] = useState(null); // {ref, where: 'pay'|'card', text}: shown on the booking it belongs to
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState('');
  const [payFor, setPayFor] = useState(null); // reference whose gate payment form is open
  const [pay, setPay] = useState(EMPTY_PAY);
  const [completing, setCompleting] = useState(null); // reference
  const payKeys = useRef({}); // one idempotency key per booking, so a lost response on one card cannot block another
  const posKeys = useRef({}); // per booking+item+qty until it succeeds: a retry after a lost response replays instead of charging twice
  const [cart, setCart] = useState({}); // walk-in add-ons picked but not saved yet: { [ref]: { [itemKey]: qty } }

  const fail = useCallback((res) => {
    if (res.status === 401) onSignedOut(true);
    else setError(errorText(res));
  }, [onSignedOut]);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await api('/operations/arrivals');
      if (!live) return;
      if (!res.ok) return fail(res);
      setError('');
      setItems(res.data.items);
      setPosCatalog(res.data.posCatalog || []);
    })();
    return () => { live = false; };
  }, [reload, fail]);

  // One data-changing request at a time; reloads the list on success and returns true.
  const act = async (path, method, body, headers) => {
    if (busy) return false;
    setBusy(true);
    setCardError(null);
    const res = await api(`/bookings/${encodeURIComponent(path.ref)}/${path.to}`, { method, body, headers });
    setBusy(false);
    if (!res.ok) {
      if (res.status === 401) onSignedOut(true);
      else setCardError({ ref: path.ref, where: path.to === 'payments' ? 'pay' : 'card', text: errorText(res) });
      return false;
    }
    setReload((n) => n + 1);
    return true;
  };

  const savePayment = async (e, b, due) => {
    e.preventDefault();
    const bad = gateAmountError(pay.amount, due);
    if (bad) return setCardError({ ref: b.reference, where: 'pay', text: bad });
    const body = { kind: 'PAYMENT', amount: Number(pay.amount), method: pay.method };
    if (pay.method === 'GCASH' && pay.reference.trim()) body.reference = pay.reference.trim();
    // paidOn is left out: the server fills in today's date in Manila.
    if (await act({ ref: b.reference, to: 'payments' }, 'POST', body, { 'Idempotency-Key': (payKeys.current[b.reference] ??= newKey()) })) {
      setPayFor(null);
      setPay(EMPTY_PAY);
      delete payKeys.current[b.reference];
    }
  };

  const setLine = (ref, itemKey, qty) => setCart((c) => cartSet(c, ref, itemKey, qty));

  // Records the picked add-ons one line at a time; a line that fails stays in the list with the error shown.
  const saveCart = async (ref) => {
    if (busy) return;
    setBusy(true);
    setCardError(null);
    for (const [itemKey, qty] of Object.entries(cart[ref] || {})) {
      const k = `${ref}:${itemKey}:${qty}`; // a different quantity is a new sale, not a retry
      const res = await api(`/bookings/${encodeURIComponent(ref)}/addons`, {
        method: 'POST', body: { itemKey, qty }, headers: { 'Idempotency-Key': (posKeys.current[k] ??= newKey()) },
      });
      if (!res.ok) {
        if (res.status === 401) { setBusy(false); return onSignedOut(true); }
        const label = posCatalog.find((i) => i.itemKey === itemKey)?.label ?? itemKey;
        setCardError({ ref, where: 'card', text: `${label}: ${errorText(res)}` });
        break;
      }
      delete posKeys.current[k];
      setCart((c) => cartSet(c, ref, itemKey, 0));
    }
    setBusy(false);
    setReload((n) => n + 1);
  };

  const q = search.trim().toLowerCase();
  const shown = items.filter((b) => !q || b.reference.toLowerCase().includes(q) || b.guestName.toLowerCase().includes(q));

  return (
    <div className="space-y-6">
      {error && <div className={noticeCls}>{error}</div>}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 max-w-xs">
          <QrCode className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find reference or guest..." aria-label="Find reference or guest"
            className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-white border border-[#E6DBC8] text-base sm:text-xs font-semibold" />
        </div>
        <button type="button" onClick={() => setReload((n) => n + 1)} title="Refresh" aria-label="Refresh" className="p-2 rounded-xl bg-white border border-[#E6DBC8] cursor-pointer">
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>

      {shown.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E6DBC8] p-8 text-center text-sm text-slate-500">No active upcoming arrivals found.</div>
      ) : (
        <div className="space-y-5">
          {shown.map((b) => {
            const stay = stayBadge(b);
            const paid = payBadge(b);
            const due = outstandingOf(b);
            const live = !b.completedAt;
            return (
              <div key={b.reference} className="bg-white rounded-3xl border border-[#E6DBC8] p-4 sm:p-6 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-extrabold bg-[#F5EFE6] text-[#0B3553] px-2.5 py-1 rounded-lg border border-[#E6DBC8]">{b.reference}</span>
                      <span className={`text-[11px] font-extrabold uppercase px-2.5 py-0.5 rounded-full ${b.status === 'CONFIRMED' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                        {b.status === 'CONFIRMED' ? 'Booked' : 'Pending'}
                      </span>
                      {b.waiverSignedAt && <span className="text-[11px] font-bold bg-sky-50 text-sky-700 px-2.5 py-0.5 rounded-full">Waiver Signed ✓</span>}
                    </div>
                    <h3 className="text-lg font-bold text-[#0B3553] mt-1.5">{b.packageName} {b.roomTierName ? `• ${b.roomTierName}` : ''}</h3>
                    <PrepNotes prep={b.prep} />
                    <p className="text-xs text-slate-600 mt-0.5">
                      <strong>In:</strong> {dayTime(b.checkInDate, b.checkInTime)} → <strong>Out:</strong> {dayTime(b.checkOutDate, b.checkOutTime)}
                    </p>
                    <div className="flex gap-1.5 flex-wrap mt-2">
                      {stay && <span className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-full ${STAY_TONE[stay.tone]}`}>{stay.label}</span>}
                      {paid && <span className={`text-[11px] font-extrabold px-2.5 py-0.5 rounded-full ${PAY_TONE[paid.tone]}`}>{paid.label}</span>}
                    </div>
                  </div>
                  <div className="sm:text-right">
                    <p className="text-xs font-bold text-[#0B3553] flex items-center sm:justify-end gap-1">
                      <Users className="w-3.5 h-3.5" />
                      {b.guestName} • {b.guestCount} Pax
                    </p>
                    {b.guestPhone && <p className="text-xs text-slate-500">{b.guestPhone}</p>}
                    {b.admission ? (
                      <span className="inline-flex items-center gap-1 mt-1.5 text-xs font-bold text-emerald-700"><CheckCircle2 className="w-4 h-4" />Checked In</span>
                    ) : live && can('gatepass.validate') && (
                      <button type="button" onClick={() => onCheckIn(b.reference)} className="mt-1.5 px-3 py-2 rounded-xl bg-[#0B3553] text-white text-xs font-bold cursor-pointer">
                        Check in at gate
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E6DBC8] space-y-2 text-xs">
                    <p className="font-extrabold uppercase tracking-wider text-[#8A6D3B]">Gate Collection &amp; Prep Notes</p>
                    {due !== null && (
                      <p className="text-sm font-bold text-[#0B3553]">Collect Upon Arrival: <span className="text-lg">{formatPHP(Math.max(0, due))}</span></p>
                    )}
                    {canGate && due > 0 && (payFor === b.reference ? (
                      <form aria-label="Record gate payment" onSubmit={(e) => savePayment(e, b, due)} className="bg-white border-2 border-[#0B3553] rounded-2xl p-3 space-y-3">
                        <p className="font-extrabold text-[#0B3553]">Record gate payment</p>
                        <label className="block font-bold text-[#0B3553]">
                          {`Amount (part payment is fine, up to ${formatPHP(due)})`}
                          <input type="text" inputMode="numeric" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value.trim() })} className={`${field} mt-1 font-extrabold`} />
                        </label>
                        <div role="group" aria-label="Paid by" className="flex gap-1.5">
                          {[['CASH', 'Cash'], ['GCASH', 'GCash']].map(([m, name]) => (
                            <button key={m} type="button" aria-pressed={pay.method === m} onClick={() => setPay({ ...pay, method: m })}
                              className={`flex-1 py-2.5 rounded-xl font-bold border cursor-pointer ${pay.method === m ? 'bg-[#0B3553] text-white border-[#0B3553]' : 'bg-[#FAF8F5] text-[#0B3553] border-[#E6DBC8]'}`}>{name}</button>
                          ))}
                        </div>
                        {pay.method === 'GCASH' && (
                          <label className="block font-bold text-[#0B3553]">
                            GCash reference #
                            <input type="text" value={pay.reference} maxLength={60} onChange={(e) => setPay({ ...pay, reference: e.target.value })} placeholder="e.g. 9012345678" className={`${field} mt-1`} />
                          </label>
                        )}
                        {cardError && cardError.ref === b.reference && cardError.where === 'pay' && <div role="alert" className={noticeCls}>{cardError.text}</div>}
                        <div className="flex gap-2">
                          <button type="submit" disabled={busy} className="flex-1 py-3 rounded-xl bg-[#0B3553] text-white font-bold cursor-pointer disabled:opacity-40">{busy ? 'Saving…' : 'Save payment'}</button>
                          <button type="button" disabled={busy} onClick={() => { setPayFor(null); setPay(EMPTY_PAY); setCardError(null); }} className="px-4 py-3 rounded-xl border border-[#E6DBC8] font-bold cursor-pointer disabled:opacity-40">Cancel</button>
                        </div>
                      </form>
                    ) : (
                      <button type="button" disabled={busy} onClick={() => { setCardError(null); setPayFor(b.reference); setPay({ ...EMPTY_PAY, amount: String(due) }); }}
                        className="px-3.5 py-2.5 rounded-xl bg-[#0B3553] text-white text-xs font-bold cursor-pointer disabled:opacity-40">+ Record gate payment</button>
                    ))}
                    {(b.customerRemarks || b.addons.length > 0) && (
                      <p className="text-slate-600 bg-white p-2.5 rounded-xl border border-slate-200">
                        <strong>Prep / Add-Ons:</strong> {[b.customerRemarks, ...b.addons.map((a) => `${a.qty}× ${a.label}`)].filter(Boolean).join(', ')}
                      </p>
                    )}
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="font-semibold text-slate-600">₱100 Floater Deposit:</span>
                      <div className="flex gap-1">
                        {FLOATER.map(([st, name]) => (
                          <button key={st} type="button" aria-pressed={(b.floaterDepositStatus || 'none') === st} disabled={busy || !can('operations.update')}
                            onClick={() => act({ ref: b.reference, to: 'operations' }, 'PATCH', { floaterDepositStatus: st })}
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer disabled:opacity-40 ${(b.floaterDepositStatus || 'none') === st ? 'bg-[#0B3553] text-white' : 'bg-white border border-slate-200 text-slate-600'}`}>
                            {name}
                          </button>
                        ))}
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-500">Refundable cash deposit for pool floaters. Tap Holding when the guest pays it, Returned when you give it back.</p>
                  </div>

                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
                    <p className="font-extrabold uppercase tracking-wider text-[#0B3553] mb-1">Room &amp; Grounds Turnover Checklist</p>
                    {TURNOVER_CHECKLIST_ITEMS.map((item) => (
                      <label key={item.key} className="flex items-start gap-2 cursor-pointer py-1">
                        <input type="checkbox" checked={Boolean(b.checklist[item.key])} disabled={busy || !can('operations.update')}
                          onChange={() => act({ ref: b.reference, to: 'operations' }, 'PATCH', { checklist: { [item.key]: !b.checklist[item.key] } })}
                          className="accent-[#0B3553] w-4 h-4 mt-0.5 shrink-0" />
                        <span className={b.checklist[item.key] ? 'line-through text-slate-400' : 'text-slate-700'}>{item.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {cardError && cardError.ref === b.reference && (cardError.where === 'card' || payFor !== b.reference) && <div role="alert" className={noticeCls}>{cardError.text}</div>}

                {can('pos.add') && b.status === 'CONFIRMED' && posCatalog.length > 0 && (
                  <WalkInAddons catalog={b.lpgBooked ? posCatalog.filter((i) => i.itemKey !== 'lpg-cooking') : posCatalog} lines={cart[b.reference] || {}} busy={busy}
                    onSet={(key, qty) => setLine(b.reference, key, qty)} onSave={() => saveCart(b.reference)}
                    onClear={() => setCart((c) => { const next = { ...c }; delete next[b.reference]; return next; })} />
                )}

                {live && b.status === 'CONFIRMED' && can('operations.complete') && (
                  <div className="pt-3 border-t border-slate-100">
                    <button type="button" disabled={busy} onClick={() => setCompleting(b.reference)} className="w-full py-3 rounded-xl bg-[#0B3553] text-white text-sm font-extrabold cursor-pointer disabled:opacity-40">
                      Mark stay completed
                    </button>
                    <p className="text-[11px] text-slate-500 text-center mt-1.5">Ends the stay and switches off the guest&apos;s QR code. Available once the stay has started.</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {completing && (() => {
        const b = items.find((x) => x.reference === completing);
        return b && (
          <CompleteStay reference={completing} outstanding={outstandingOf(b)} onSignedOut={onSignedOut}
            onCancel={() => setCompleting(null)} onDone={() => { setCompleting(null); setReload((n) => n + 1); }} />
        );
      })()}
    </div>
  );
}

// Walk-in add-ons picked on one booking card: tap to add, adjust or remove, then Save records them.
function WalkInAddons({ catalog, lines, busy, onSet, onClear, onSave }) {
  const entries = Object.entries(lines);
  const itemOf = (key) => catalog.find((i) => i.itemKey === key);
  const labelOf = (key) => itemOf(key)?.label ?? key;
  const total = entries.reduce((s, [key, qty]) => s + (itemOf(key)?.unitPrice ?? 0) * qty, 0);
  return (
    <div className="pt-2 border-t border-slate-100">
      <p className="text-xs font-bold text-[#0B3553] flex items-center gap-1.5 mb-2">
        <ShoppingBag className="w-3.5 h-3.5 text-[#8A6D3B]" />
        Quick Log On-Site Walk-In Add-On (Auto-syncs to Analytics):
      </p>
      <div className="flex flex-wrap gap-1.5">
        {catalog.map((item) => (
          <button key={item.itemKey} type="button" disabled={busy} onClick={() => onSet(item.itemKey, (lines[item.itemKey] ?? 0) + 1)}
            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-[#FAF8F5] hover:bg-[#F5EFE6] border border-[#E6DBC8] text-[11px] font-bold text-[#0B3553] cursor-pointer disabled:opacity-40">
            <Plus className="w-3 h-3 text-[#8A6D3B]" />
            {item.label} (+{formatPHP(item.unitPrice)})
          </button>
        ))}
      </div>
      {entries.length > 0 && (
        <div aria-label="Add-ons to save" className="mt-2 bg-white border border-[#E6DBC8] rounded-xl p-2.5 space-y-1.5 text-[11px]">
          <p className="font-extrabold text-[#0B3553]">To add (not saved yet)</p>
          {entries.map(([key, qty]) => (
            <div key={key} className="flex items-center gap-2">
              <span className="flex-1 min-w-0 font-bold text-slate-700 truncate">{labelOf(key)}</span>
              <button type="button" disabled={busy} aria-label={`One less ${labelOf(key)}`} onClick={() => onSet(key, qty - 1)}
                className="w-7 h-7 rounded-lg border border-[#E6DBC8] bg-[#FAF8F5] flex items-center justify-center cursor-pointer disabled:opacity-40"><Minus className="w-3 h-3" /></button>
              <span className="w-5 text-center font-extrabold text-[#0B3553]">{qty}</span>
              <button type="button" disabled={busy || qty >= 50} aria-label={`One more ${labelOf(key)}`} onClick={() => onSet(key, qty + 1)}
                className="w-7 h-7 rounded-lg border border-[#E6DBC8] bg-[#FAF8F5] flex items-center justify-center cursor-pointer disabled:opacity-40"><Plus className="w-3 h-3" /></button>
              <span className="w-16 text-right font-bold text-slate-700">{formatPHP((itemOf(key)?.unitPrice ?? 0) * qty)}</span>
              <button type="button" disabled={busy} aria-label={`Remove ${labelOf(key)}`} onClick={() => onSet(key, 0)}
                className="w-7 h-7 rounded-lg text-rose-700 hover:bg-rose-50 flex items-center justify-center cursor-pointer disabled:opacity-40"><X className="w-3.5 h-3.5" /></button>
            </div>
          ))}
          <div className="flex items-center gap-2 pt-1.5 border-t border-slate-100">
            <span className="flex-1 font-extrabold text-[#0B3553]">Total {formatPHP(total)}</span>
            <button type="button" disabled={busy} onClick={onClear}
              className="px-3 py-2 rounded-xl border border-[#E6DBC8] font-bold cursor-pointer disabled:opacity-40">Clear</button>
            <button type="button" disabled={busy} onClick={onSave}
              className="px-3.5 py-2 rounded-xl bg-[#0B3553] text-white font-bold cursor-pointer disabled:opacity-40">{busy ? 'Saving…' : 'Save add-ons'}</button>
          </div>
        </div>
      )}
    </div>
  );
}
