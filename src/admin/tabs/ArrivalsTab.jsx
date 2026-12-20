import { useState, useEffect, useCallback, useRef } from 'react';
import Req from '../../components/Req.jsx';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Minus,
  Plus,
  QrCode,
  RefreshCw,
  ShoppingBag,
  Users,
  X
} from 'lucide-react';
import { api } from '../../api/client.js';
import { errorText, newKey } from '../lib/portal.js';
import { TURNOVER_CHECKLIST_ITEMS } from '../../data/siteContent.js';
import { formatPHP } from '../../utils/dateUtils.js';
import CompleteStay from '../CompleteStay.jsx';
import PrepNotes from '../PrepNotes.jsx';
import { cartSet, gateAmountError, outstandingOf, payBadge, stayBadge } from '../lib/bookings.js';

const STAY_TONE = {
  done: 'bg-[#E6DDD0]/80 text-[#102E46]',
  in: 'bg-sky-50 border border-sky-200 text-sky-800'
};
const PAY_TONE = {
  ok: 'bg-emerald-50 border border-emerald-200 text-emerald-800',
  due: 'bg-amber-50 border border-amber-200 text-amber-800'
};
const EMPTY_PAY = { amount: '', method: 'CASH', reference: '' };
const field =
  'px-3.5 py-2.5 rounded-xl bg-white border border-[#E6DDD0] text-base font-normal text-[#102E46] w-full focus:outline-none focus:border-[#102E46]';
const noticeCls =
  'p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold';
const dayTime = (d, t) => `${d}${t ? ` (${t})` : ''}`;

export default function ArrivalsTab({ session, onSignedOut, onCheckIn }) {
  const can = (p) => session.permissions.includes(p);
  const canGate = can('payments.record_gate') || can('payments.record');
  const [items, setItems] = useState([]);
  const [posCatalog, setPosCatalog] = useState([]);
  const [posCategories, setPosCategories] = useState([]);
  const [error, setError] = useState('');
  const [cardError, setCardError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState('');
  const [payFor, setPayFor] = useState(null);
  const [pay, setPay] = useState(EMPTY_PAY);
  const [completing, setCompleting] = useState(null);
  const payKeys = useRef({});
  const posKeys = useRef({});
  const [cart, setCart] = useState({});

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
      const res = await api('/operations/arrivals');
      if (!live) return;
      if (!res.ok) return fail(res);
      setError('');
      setItems(res.data.items);
      setPosCatalog(res.data.posCatalog || []);
      setPosCategories(res.data.posCategories || []);
    })();
    return () => {
      live = false;
    };
  }, [reload, fail]);

  const act = async (path, method, body, headers) => {
    if (busy) return false;
    setBusy(true);
    setCardError(null);
    const res = await api(`/bookings/${encodeURIComponent(path.ref)}/${path.to}`, {
      method,
      body,
      headers
    });
    setBusy(false);
    if (!res.ok) {
      if (res.status === 401) onSignedOut(true);
      else {
        setCardError({
          ref: path.ref,
          where: path.to === 'payments' ? 'pay' : 'card',
          text: errorText(res)
        });
      }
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
    if (
      await act({ ref: b.reference, to: 'payments' }, 'POST', body, {
        'Idempotency-Key': (payKeys.current[b.reference] ??= newKey())
      })
    ) {
      setPayFor(null);
      setPay(EMPTY_PAY);
      delete payKeys.current[b.reference];
    }
    return undefined;
  };

  const setLine = (ref, itemKey, qty) => setCart((c) => cartSet(c, ref, itemKey, qty));

  const saveCart = async (ref) => {
    if (busy) return;
    setBusy(true);
    setCardError(null);
    for (const [itemKey, qty] of Object.entries(cart[ref] || {})) {
      const k = `${ref}:${itemKey}:${qty}`;
      const res = await api(`/bookings/${encodeURIComponent(ref)}/addons`, {
        method: 'POST',
        body: { itemKey, qty },
        headers: { 'Idempotency-Key': (posKeys.current[k] ??= newKey()) }
      });
      if (!res.ok) {
        if (res.status === 401) {
          setBusy(false);
          onSignedOut(true);
          return;
        }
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
  const shown = items.filter(
    (b) => !q || b.reference.toLowerCase().includes(q) || b.guestName.toLowerCase().includes(q)
  );

  return (
    <div className="space-y-5">
      {error && <div className={noticeCls}>{error}</div>}
      <div className="flex items-center gap-2">
        <div className="relative flex-1 max-w-xs">
          <QrCode className="w-4 h-4 text-[#9E7D4E] absolute left-3.5 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Find reference or guest…"
            aria-label="Find reference or guest"
            className="w-full pl-9 pr-4 py-2.5 rounded-full bg-white border border-[#E6DDD0] text-xs font-medium text-[#102E46] focus:outline-none focus:border-[#102E46]"
          />
        </div>
        <button
          type="button"
          onClick={() => setReload((n) => n + 1)}
          title="Refresh"
          aria-label="Refresh"
          className="p-2.5 rounded-full bg-white border border-[#E6DDD0] hover:border-[#102E46] text-[#102E46] cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>

      {shown.length === 0 ? (
        <div className="forts-surface rounded-3xl p-8 text-center text-sm text-[#102E46]/60">
          No active upcoming arrivals found.
        </div>
      ) : (
        <div className="space-y-5">
          {shown.map((b) => {
            const stay = stayBadge(b);
            const paid = payBadge(b);
            const due = outstandingOf(b);
            const live = !b.completedAt;
            return (
              <div key={b.reference} className="forts-surface rounded-3xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3.5 border-b border-[#E6DDD0]/80">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-semibold bg-[#F4EFE6] text-[#102E46] px-2.5 py-1 rounded-lg border border-[#E6DDD0]">
                        {b.reference}
                      </span>
                      <span
                        className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                          b.status === 'CONFIRMED'
                            ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                            : 'bg-amber-50 border border-amber-200 text-amber-800'
                        }`}
                      >
                        {b.status === 'CONFIRMED' ? 'Booked' : 'Pending'}
                      </span>
                      {b.waiverSignedAt && (
                        <span className="text-[11px] font-semibold bg-sky-50 border border-sky-200 text-sky-700 px-2.5 py-0.5 rounded-full">
                          Waiver Signed
                        </span>
                      )}
                    </div>
                    <h3 className="text-xl font-brand-serif font-medium text-[#102E46] mt-1.5">
                      {b.packageName} {b.roomTierName ? `· ${b.roomTierName}` : ''}
                    </h3>
                    <PrepNotes prep={b.prep} />
                    <p className="text-xs text-[#102E46]/70 mt-1.5 tabular-nums">
                      <strong>In:</strong> {dayTime(b.checkInDate, b.checkInTime)} →{' '}
                      <strong>Out:</strong> {dayTime(b.checkOutDate, b.checkOutTime)}
                    </p>
                    <div className="flex gap-1.5 flex-wrap mt-2">
                      {stay && (
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                            STAY_TONE[stay.tone]
                          }`}
                        >
                          {stay.label}
                        </span>
                      )}
                      {paid && (
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                            PAY_TONE[paid.tone]
                          }`}
                        >
                          {paid.label}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="sm:text-right">
                    <p className="text-xs font-semibold text-[#102E46] flex items-center sm:justify-end gap-1.5">
                      <Users className="w-3.5 h-3.5 text-[#9E7D4E]" />
                      <span>
                        {b.guestName} · {b.guestCount} pax
                      </span>
                    </p>
                    {b.guestPhone && (
                      <p className="font-mono text-xs text-[#102E46]/60 mt-0.5">{b.guestPhone}</p>
                    )}
                    {b.admission ? (
                      <span className="inline-flex items-center gap-1 mt-2 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Checked In</span>
                      </span>
                    ) : (
                      live &&
                      can('gatepass.validate') && (
                        <button
                          type="button"
                          onClick={() => onCheckIn(b.reference)}
                          className="mt-2 px-4 py-2 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] text-xs font-semibold cursor-pointer"
                        >
                          Check in at gate
                        </button>
                      )
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E6DDD0] space-y-2.5 text-xs tabular-nums">
                    <p className="font-mono text-[11px] font-medium text-[#9E7D4E]">
                      Gate Collection &amp; Prep Notes
                    </p>
                    {due !== null && (
                      <p className="text-sm font-semibold text-[#102E46]">
                        Collect Upon Arrival:{' '}
                        <span className="font-mono text-lg">{formatPHP(Math.max(0, due))}</span>
                      </p>
                    )}
                    {canGate &&
                      due > 0 &&
                      (payFor === b.reference ? (
                        <form
                          aria-label="Record gate payment"
                          onSubmit={(e) => savePayment(e, b, due)}
                          className="bg-white border border-[#102E46] rounded-2xl p-3.5 space-y-3 animate-step-enter"
                        >
                          <p className="font-semibold text-[#102E46]">Record gate payment</p>
                          <label className="block font-semibold text-[#102E46]">
                            {`Amount (part payment allowed, up to ${formatPHP(due)})`}
                            <Req />
                            <input
                              type="text"
                              inputMode="numeric"
                              value={pay.amount}
                              onChange={(e) => setPay({ ...pay, amount: e.target.value.trim() })}
                              className={`${field} mt-1 font-mono font-semibold`}
                            />
                          </label>
                          <div role="group" aria-label="Paid by" className="flex gap-1.5">
                            {[
                              ['CASH', 'Cash'],
                              ['GCASH', 'GCash']
                            ].map(([m, name]) => (
                              <button
                                key={m}
                                type="button"
                                aria-pressed={pay.method === m}
                                onClick={() => setPay({ ...pay, method: m })}
                                className={`flex-1 py-2 rounded-full font-semibold border cursor-pointer ${
                                  pay.method === m
                                    ? 'bg-[#102E46] text-[#FAF7F2] border-[#102E46]'
                                    : 'bg-[#FAF7F2] text-[#102E46] border-[#E6DDD0]'
                                }`}
                              >
                                {name}
                              </button>
                            ))}
                          </div>
                          {pay.method === 'GCASH' && (
                            <label className="block font-semibold text-[#102E46]">
                              GCash reference #
                              <input
                                type="text"
                                value={pay.reference}
                                maxLength={60}
                                onChange={(e) => setPay({ ...pay, reference: e.target.value })}
                                placeholder="e.g. 9012345678"
                                className={`${field} mt-1 font-mono`}
                              />
                            </label>
                          )}
                          {cardError &&
                            cardError.ref === b.reference &&
                            cardError.where === 'pay' && (
                              <div role="alert" className={noticeCls}>
                                {cardError.text}
                              </div>
                            )}
                          <div className="flex gap-2">
                            <button
                              type="submit"
                              disabled={busy}
                              className="flex-1 py-2.5 rounded-full bg-[#102E46] text-[#FAF7F2] font-semibold cursor-pointer disabled:opacity-40"
                            >
                              {busy ? 'Saving…' : 'Save payment'}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setPayFor(null);
                                setPay(EMPTY_PAY);
                                setCardError(null);
                              }}
                              className="px-4 py-2.5 rounded-full border border-[#E6DDD0] bg-white font-semibold cursor-pointer disabled:opacity-40"
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setCardError(null);
                            setPayFor(b.reference);
                            setPay({ ...EMPTY_PAY, amount: String(due) });
                          }}
                          className="px-4 py-2 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] text-xs font-semibold cursor-pointer disabled:opacity-40"
                        >
                          + Record gate payment
                        </button>
                      ))}
                    {(b.customerRemarks || b.addons.length > 0) && (
                      <p className="text-[#102E46]/75 bg-white p-3 rounded-xl border border-[#E6DDD0]">
                        <strong>Prep / Add-Ons:</strong>{' '}
                        {[b.customerRemarks, ...b.addons.map((a) => `${a.qty}× ${a.label}`)]
                          .filter(Boolean)
                          .join(', ')}
                      </p>
                    )}
                  </div>

                  <div className="p-4 rounded-2xl bg-[#F4EFE6]/60 border border-[#E6DDD0] space-y-1.5 text-xs">
                    <p className="font-mono text-[11px] font-medium text-[#9E7D4E] mb-1">
                      Room &amp; Grounds Turnover Checklist
                    </p>
                    {TURNOVER_CHECKLIST_ITEMS.map((item) => (
                      <label
                        key={item.key}
                        className="flex items-start gap-2.5 cursor-pointer py-1"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(b.checklist[item.key])}
                          disabled={busy || !can('operations.update')}
                          onChange={() =>
                            act({ ref: b.reference, to: 'operations' }, 'PATCH', {
                              checklist: { [item.key]: !b.checklist[item.key] }
                            })
                          }
                          className="accent-[#102E46] w-4 h-4 mt-0.5 shrink-0"
                        />
                        <span
                          className={
                            b.checklist[item.key]
                              ? 'line-through text-[#102E46]/40'
                              : 'text-[#102E46]'
                          }
                        >
                          {item.label}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>

                {cardError &&
                  cardError.ref === b.reference &&
                  (cardError.where === 'card' || payFor !== b.reference) && (
                    <div role="alert" className={noticeCls}>
                      {cardError.text}
                    </div>
                  )}

                {can('pos.add') && b.status === 'CONFIRMED' && posCatalog.length > 0 && (
                  <WalkInAddons
                    catalog={
                      b.lpgBooked
                        ? posCatalog.filter((i) => i.itemKey !== 'lpg-cooking')
                        : posCatalog
                    }
                    categories={posCategories}
                    lines={cart[b.reference] || {}}
                    busy={busy}
                    onSet={(key, qty) => setLine(b.reference, key, qty)}
                    onSave={() => saveCart(b.reference)}
                    onClear={() =>
                      setCart((c) => {
                        const next = { ...c };
                        delete next[b.reference];
                        return next;
                      })
                    }
                  />
                )}

                {live && b.status === 'CONFIRMED' && can('operations.complete') && (
                  <div className="pt-3 border-t border-[#E6DDD0]/80">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setCompleting(b.reference)}
                      className="w-full py-3 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-40"
                    >
                      Mark stay completed
                    </button>
                    <p className="text-[11px] text-[#102E46]/55 text-center mt-1.5">
                      Ends the stay and deactivates the guest&apos;s QR code once the stay has started.
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {completing &&
        (() => {
          const b = items.find((x) => x.reference === completing);
          return (
            b && (
              <CompleteStay
                reference={completing}
                outstanding={outstandingOf(b)}
                onSignedOut={onSignedOut}
                onCancel={() => setCompleting(null)}
                onDone={() => {
                  setCompleting(null);
                  setReload((n) => n + 1);
                }}
              />
            )
          );
        })()}
    </div>
  );
}

function WalkInAddons({ catalog, categories = [], lines, busy, onSet, onClear, onSave }) {
  const [openCat, setOpenCat] = useState(null);
  const groups = [...categories, '']
    .map((c) => [
      c,
      catalog.filter((i) => (categories.includes(i.category) ? i.category : '') === c)
    ])
    .filter(([, list]) => list.length);
  const open = groups.find(([c]) => c === openCat);
  const entries = Object.entries(lines);
  const itemOf = (key) => catalog.find((i) => i.itemKey === key);
  const labelOf = (key) => itemOf(key)?.label ?? key;
  const total = entries.reduce((s, [key, qty]) => s + (itemOf(key)?.unitPrice ?? 0) * qty, 0);

  return (
    <div className="pt-2.5 border-t border-[#E6DDD0]/80">
      <p className="text-xs font-semibold text-[#102E46] flex items-center gap-1.5 mb-2">
        <ShoppingBag className="w-3.5 h-3.5 text-[#9E7D4E]" />
        <span>Quick Log On-Site Walk-In Add-On</span>
      </p>
      <div className="flex flex-wrap gap-1.5">
        {groups.map(([c]) => (
          <button
            key={c || 'other'}
            type="button"
            aria-expanded={openCat === c}
            onClick={() => setOpenCat(openCat === c ? null : c)}
            className={`inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full border text-xs font-semibold cursor-pointer ${
              openCat === c
                ? 'bg-[#102E46] text-[#FAF7F2] border-[#102E46]'
                : 'bg-white text-[#102E46] border-[#E6DDD0] hover:border-[#102E46]'
            }`}
          >
            <span>{c || 'Other'}</span>
            {openCat === c ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronRight className="w-3 h-3" />
            )}
          </button>
        ))}
      </div>
      {open && (
        <div className="flex flex-wrap gap-1.5 mt-2 animate-step-enter">
          {open[1].map((item) => (
            <button
              key={item.itemKey}
              type="button"
              disabled={busy}
              onClick={() => onSet(item.itemKey, (lines[item.itemKey] ?? 0) + 1)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#FAF7F2] hover:bg-[#F4EFE6] border border-[#E6DDD0] text-xs font-medium text-[#102E46] cursor-pointer disabled:opacity-40"
            >
              <Plus className="w-3 h-3 text-[#9E7D4E]" />
              <span>
                {item.label} (+{formatPHP(item.unitPrice)})
              </span>
            </button>
          ))}
        </div>
      )}
      {entries.length > 0 && (
        <div
          aria-label="Add-ons to save"
          className="mt-2.5 bg-[#FAF7F2] border border-[#E6DDD0] rounded-2xl p-3 space-y-2 text-xs tabular-nums animate-step-enter"
        >
          <p className="font-semibold text-[#102E46]">To add (not saved yet)</p>
          {entries.map(([key, qty]) => (
            <div key={key} className="flex items-center gap-2">
              <span className="flex-1 min-w-0 font-medium text-[#102E46] truncate">
                {labelOf(key)}
              </span>
              <button
                type="button"
                disabled={busy}
                aria-label={`One less ${labelOf(key)}`}
                onClick={() => onSet(key, qty - 1)}
                className="w-7 h-7 rounded-full border border-[#E6DDD0] bg-white flex items-center justify-center cursor-pointer disabled:opacity-40"
              >
                <Minus className="w-3 h-3" />
              </button>
              <span className="w-5 text-center font-mono font-semibold text-[#102E46]">{qty}</span>
              <button
                type="button"
                disabled={busy || qty >= 50}
                aria-label={`One more ${labelOf(key)}`}
                onClick={() => onSet(key, qty + 1)}
                className="w-7 h-7 rounded-full border border-[#E6DDD0] bg-white flex items-center justify-center cursor-pointer disabled:opacity-40"
              >
                <Plus className="w-3 h-3" />
              </button>
              <span className="w-16 text-right font-mono font-semibold text-[#102E46]">
                {formatPHP((itemOf(key)?.unitPrice ?? 0) * qty)}
              </span>
              <button
                type="button"
                disabled={busy}
                aria-label={`Remove ${labelOf(key)}`}
                onClick={() => onSet(key, 0)}
                className="w-7 h-7 rounded-full text-rose-700 hover:bg-rose-50 flex items-center justify-center cursor-pointer disabled:opacity-40"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
          <div className="flex items-center gap-2 pt-2 border-t border-[#E6DDD0]">
            <span className="flex-1 font-mono font-semibold text-[#102E46]">
              Total {formatPHP(total)}
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={onClear}
              className="px-3.5 py-1.5 rounded-full bg-white border border-[#E6DDD0] font-semibold cursor-pointer disabled:opacity-40"
            >
              Clear
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onSave}
              className="px-4 py-1.5 rounded-full bg-[#102E46] text-[#FAF7F2] font-semibold cursor-pointer disabled:opacity-40"
            >
              {busy ? 'Saving…' : 'Save add-ons'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
