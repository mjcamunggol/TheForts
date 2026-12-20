import { useState, useEffect, useCallback, useRef } from 'react';
import { X } from 'lucide-react';
import Req from '../components/Req.jsx';
import { api } from '../api/client.js';
import { errorText, newKey } from './lib/portal.js';
import { formatPHP } from '../utils/dateUtils.js';
import CompleteStay from './CompleteStay.jsx';
import { outstandingOf } from './lib/bookings.js';

const METHODS = ['GCASH', 'BDO', 'CASH', 'OTHER'];
const field =
  'mt-1 px-3 py-2 rounded-xl bg-white border border-[#E6DDD0] text-sm font-normal normal-case text-[#102E46] w-full block focus:outline-none focus:border-[#102E46]';
const btn = 'px-4 py-2 rounded-full text-xs font-semibold disabled:opacity-40 cursor-pointer';
const primary = `${btn} bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2]`;
const danger = `${btn} bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200`;
const ghost = `${btn} bg-[#FAF7F2] hover:border-[#102E46] text-[#102E46] border border-[#E6DDD0]`;
const emptyPay = { kind: 'PAYMENT', amount: '', method: 'GCASH', reference: '', paidOn: '', notes: '' };

const when = (iso) =>
  iso
    ? new Date(iso).toLocaleString('en-PH', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Manila'
      })
    : '';
const words = (a) => {
  const s = a.toLowerCase().replace(/_/g, ' ');
  return s[0].toUpperCase() + s.slice(1);
};

function Section({ title, children }) {
  return (
    <section className="p-5 border-b border-[#E6DDD0]/80 space-y-2.5">
      <h3 className="text-lg font-brand-serif font-medium text-[#102E46]">{title}</h3>
      {children}
    </section>
  );
}

const Row = ({ k, v }) =>
  v ? (
    <p className="text-xs flex justify-between gap-4">
      <span className="text-[#102E46]/60 shrink-0">{k}</span>
      <span className="font-semibold text-[#102E46] text-right">{v}</span>
    </p>
  ) : null;

function ReasonBox({ label, action, busy, onSubmit, onClose, danger: isDanger }) {
  const [text, setText] = useState('');
  const ok = text.trim().length >= 3;
  return (
    <div className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#E6DDD0] space-y-2.5 text-xs font-semibold text-[#102E46] animate-step-enter">
      <label className="block">
        {label}
        <Req />
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={500}
          rows={2}
          className={field}
        />
      </label>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy || !ok}
          onClick={() => onSubmit(text.trim())}
          className={isDanger ? danger : primary}
        >
          {action}
        </button>
        <button type="button" disabled={busy} onClick={onClose} className={ghost}>
          Back
        </button>
      </div>
    </div>
  );
}

function PriceBox({ current, busy, onSubmit, onClose }) {
  const [price, setPrice] = useState(current ? String(current) : '');
  const [reason, setReason] = useState('');
  const ok = /^\d+$/.test(price) && reason.trim().length >= 3;
  return (
    <div className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#E6DDD0] grid grid-cols-2 gap-2.5 text-xs font-semibold text-[#102E46] animate-step-enter">
      <label>
        Final price (₱)
        <Req />
        <input
          inputMode="numeric"
          value={price}
          onChange={(e) => setPrice(e.target.value.trim())}
          className={`${field} font-mono`}
        />
      </label>
      <p className="self-end pb-2 font-normal text-[#102E46]/60">Deposit becomes half of this.</p>
      <label className="col-span-2">
        Reason
        <Req />
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
          placeholder="e.g. Quoted by phone"
          className={field}
        />
      </label>
      <div className="col-span-2 flex gap-2">
        <button
          type="button"
          disabled={busy || !ok}
          onClick={() => onSubmit(Number(price), reason.trim())}
          className={primary}
        >
          Save price
        </button>
        <button type="button" disabled={busy} onClick={onClose} className={ghost}>
          Back
        </button>
      </div>
    </div>
  );
}

export default function BookingDrawer({ reference, session, onClose, onChanged, onSignedOut }) {
  const can = (p) => session.permissions.includes(p);
  const [data, setData] = useState(null);
  const [activity, setActivity] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState(null);
  const [pay, setPay] = useState(emptyPay);
  const [notes, setNotes] = useState('');
  const payKey = useRef(newKey());
  const path = `/bookings/${encodeURIComponent(reference)}`;

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  const fail = useCallback(
    (res) => {
      if (res.status === 401) onSignedOut(true);
      else setError(errorText(res));
    },
    [onSignedOut]
  );

  const load = useCallback(async () => {
    const [b, a] = await Promise.all([api(path), api(`${path}/activity`)]);
    if (!b.ok) return fail(b);
    setData(b.data);
    setNotes(b.data.booking.internalNotes || '');
    if (a.ok) setActivity(a.data.items);
    return undefined;
  }, [path, fail]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const run = async (call, after) => {
    if (busy) return;
    setBusy(true);
    setError('');
    const res = await call();
    if (res.ok) {
      setPanel(null);
      if (after) after();
      await load();
      onChanged();
    } else if (
      res.status === 422 &&
      res.error.code === 'DEPOSIT_REQUIRED' &&
      can('bookings.override_deposit')
    ) {
      setPanel('override');
    } else if (res.status === 422 && res.error.code === 'EVENT_NOT_QUOTED' && canPrice) {
      setError(res.error.message);
      setPanel('price');
    } else {
      fail(res);
    }
    setBusy(false);
  };

  const post = (p, body) => api(p, { method: 'POST', body });
  const confirm = (overrideReason) =>
    run(() => post(`${path}/confirm`, overrideReason ? { overrideReason } : {}));
  const submitPay = (e) => {
    e.preventDefault();
    const body = { ...pay, amount: /^\d+$/.test(pay.amount) ? Number(pay.amount) : pay.amount };
    if (!body.paidOn) delete body.paidOn;
    run(
      () =>
        api(`${path}/payments`, {
          method: 'POST',
          body,
          headers: { 'Idempotency-Key': payKey.current }
        }),
      () => {
        setPay(emptyPay);
        payKey.current = newKey();
      }
    );
  };

  const b = data && data.booking;
  const money = b && b.money;
  const live = b && (b.status === 'PENDING' || b.status === 'CONFIRMED');
  const canPayment = live && can('payments.record');
  const canRefund = can('payments.refund');
  const canPrice = live && can('bookings.edit') && can('bookings.override_price');
  const unquoted = b && b.category === 'events' && money && !money.priceOverridden;
  const set = (k) => (e) => setPay((p) => ({ ...p, [k]: e.target.value }));

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#0C2235]/50 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Booking ${reference}`}
        className="bg-[#FAF7F2] border-l border-[#E6DDD0] w-full sm:max-w-xl h-full overflow-y-auto shadow-2xl animate-drawer-slide"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-5 forts-glass-dark border-0 border-b border-[#FAF7F2]/15 text-[#FAF7F2] flex items-start justify-between gap-3 sticky top-0 z-10">
          <div>
            <span className="font-mono text-xs text-[#C2A06B]">Reservation</span>
            <h2 className="text-xl font-mono font-semibold mt-0.5">{reference}</h2>
            {b && (
              <span className="inline-block mt-1 font-mono text-[11px] px-2.5 py-0.5 rounded-full bg-white/12 text-[#FAF7F2]">
                {b.status}
                {b.completedAt ? ' · completed' : ''}
              </span>
            )}
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="m-5 p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-semibold">
            {error}
          </div>
        )}
        {!b && !error && <p className="p-5 text-sm text-[#102E46]/60">Loading booking…</p>}

        {b && (
          <div className="bg-white/80">
            <Section title="Details">
              <Row k="Guest" v={`${b.guestName} · ${b.guestCount} guests`} />
              <Row k="Contact" v={[b.guestPhone, b.guestEmail].filter(Boolean).join(' · ')} />
              <Row k="Package" v={b.packageName} />
              <Row
                k="Rooms"
                v={
                  b.prep &&
                  [
                    b.prep.rooms.join(' + '),
                    b.prep.extraRooms.length ? `extra: ${b.prep.extraRooms.join(', ')}` : ''
                  ]
                    .filter(Boolean)
                    .join(' · ')
                }
              />
              <Row
                k="Add-ons"
                v={b.prep && b.prep.addons.map((a) => `${a.label} × ${a.qty}`).join(', ')}
              />
              <Row
                k="Stay"
                v={`${b.checkInDate} ${b.checkInTime} → ${b.checkOutDate} ${b.checkOutTime}`}
              />
              <Row
                k="Source"
                v={[b.source, money && money.promoCode && `promo ${money.promoCode}`]
                  .filter(Boolean)
                  .join(' · ')}
              />
              <Row
                k="Waiver"
                v={b.waiverSignedAt && `Signed by ${b.waiverSignerName}, ${when(b.waiverSignedAt)}`}
              />
              <Row k="Guest's note" v={b.customerRemarks} />
              <Row
                k="Cancelled"
                v={b.cancelledAt && `${when(b.cancelledAt)} — ${b.cancelReason}`}
              />
            </Section>

            {money && (
              <Section title="Money">
                <div className="grid grid-cols-2 gap-2.5 text-xs tabular-nums">
                  <div className="p-3 rounded-2xl bg-[#FAF7F2] border border-[#E6DDD0]">
                    <span className="text-[#102E46]/60">Total</span>
                    <b className="block text-base font-mono font-semibold text-[#102E46] mt-0.5">
                      {formatPHP(money.finalPrice)}
                    </b>
                  </div>
                  <div className="p-3 rounded-2xl bg-[#FAF7F2] border border-[#E6DDD0]">
                    <span className="text-[#102E46]/60">Paid</span>
                    <b className="block text-base font-mono font-semibold text-emerald-700 mt-0.5">
                      {formatPHP(money.amountPaid)}
                    </b>
                  </div>
                  <div className="p-3 rounded-2xl bg-[#FAF7F2] border border-[#E6DDD0]">
                    <span className="text-[#102E46]/60">Outstanding</span>
                    <b className="block text-base font-mono font-semibold text-amber-700 mt-0.5">
                      {formatPHP(money.outstanding)}
                    </b>
                  </div>
                  <div className="p-3 rounded-2xl bg-[#FAF7F2] border border-[#E6DDD0]">
                    <span className="text-[#102E46]/60">Deposit due</span>
                    <b className="block text-base font-mono font-semibold text-[#102E46] mt-0.5">
                      {formatPHP(money.requiredDeposit)}
                    </b>
                  </div>
                </div>
                {money.lines && (
                  <ul className="text-xs text-[#102E46]/75 space-y-1 pt-1 tabular-nums">
                    {money.lines.map((l, i) => (
                      <li
                        key={i}
                        className={`flex justify-between gap-3 ${
                          l.amount < 0 ? 'text-emerald-700 font-semibold' : ''
                        }`}
                      >
                        <span>{l.label}</span>
                        <span className="font-mono">
                          {l.amount < 0 ? '−' : ''}
                          {formatPHP(Math.abs(l.amount))}
                        </span>
                      </li>
                    ))}
                    {money.priceOverridden && (
                      <li className="font-semibold text-amber-800">
                        Price set by staff: {formatPHP(money.finalPrice)}
                      </li>
                    )}
                  </ul>
                )}
                {unquoted && (
                  <p className="text-xs font-semibold text-amber-800">
                    The event price is not set yet. Set it before confirming the booking.
                  </p>
                )}
                {canPrice &&
                  (panel === 'price' ? (
                    <PriceBox
                      current={money.finalPrice}
                      busy={busy}
                      onClose={() => setPanel(null)}
                      onSubmit={(finalPrice, reason) =>
                        run(() =>
                          api(path, {
                            method: 'PATCH',
                            body: { priceOverride: { finalPrice, reason } }
                          })
                        )
                      }
                    />
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setPanel('price')}
                      className={ghost}
                    >
                      {unquoted ? 'Set event price' : 'Change price'}
                    </button>
                  ))}
                <ul className="divide-y divide-[#E6DDD0]/70 text-xs tabular-nums">
                  {(data.payments || []).map((p) => (
                    <li
                      key={p.id}
                      className={`py-2 flex flex-wrap items-center justify-between gap-2 ${
                        p.voidedAt ? 'text-[#102E46]/40 line-through' : ''
                      }`}
                    >
                      <span>
                        {p.paidOn} · {p.method}
                        {p.reference ? ` · ref ${p.reference}` : ''} · {p.recordedBy}
                        {p.kind === 'REFUND' ? ' · refund' : ''}
                      </span>
                      <span className="font-mono font-semibold">
                        {p.kind === 'REFUND' ? '−' : ''}
                        {formatPHP(p.amount)}
                        {!p.voidedAt && can('payments.void') && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setPanel({ void: p.id })}
                            className="ml-2 font-sans text-rose-700 underline cursor-pointer disabled:opacity-40"
                          >
                            Void
                          </button>
                        )}
                      </span>
                      {p.voidedAt && (
                        <span className="w-full no-underline text-[#102E46]/55">
                          Voided: {p.voidReason}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                {panel && panel.void && (
                  <ReasonBox
                    label="Reason for voiding"
                    action="Void payment"
                    danger
                    busy={busy}
                    onClose={() => setPanel(null)}
                    onSubmit={(reason) => run(() => post(`/payments/${panel.void}/void`, { reason }))}
                  />
                )}
                {(canPayment || canRefund) &&
                  (panel === 'pay' ? (
                    <form
                      onSubmit={submitPay}
                      className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#E6DDD0] grid grid-cols-2 gap-2.5 text-xs font-semibold text-[#102E46] animate-step-enter"
                    >
                      <label>
                        Kind
                        <select value={pay.kind} onChange={set('kind')} className={field}>
                          {canPayment && <option value="PAYMENT">Payment</option>}
                          {canRefund && <option value="REFUND">Refund</option>}
                        </select>
                      </label>
                      <label>
                        Amount (₱)
                        <Req />
                        <input
                          inputMode="numeric"
                          value={pay.amount}
                          onChange={set('amount')}
                          required
                          className={`${field} font-mono`}
                        />
                      </label>
                      <label>
                        Method
                        <select value={pay.method} onChange={set('method')} className={field}>
                          {METHODS.map((m) => (
                            <option key={m}>{m}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Paid on
                        <input
                          type="date"
                          value={pay.paidOn}
                          onChange={set('paidOn')}
                          className={field}
                        />
                      </label>
                      <label className="col-span-2">
                        Reference
                        <input
                          value={pay.reference}
                          onChange={set('reference')}
                          maxLength={100}
                          className={field}
                        />
                      </label>
                      <label className="col-span-2">
                        Notes
                        <input
                          value={pay.notes}
                          onChange={set('notes')}
                          maxLength={500}
                          className={field}
                        />
                      </label>
                      <div className="col-span-2 flex gap-2">
                        <button type="submit" disabled={busy} className={primary}>
                          {pay.kind === 'REFUND' ? 'Record refund' : 'Record payment'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setPanel(null)}
                          className={ghost}
                        >
                          Back
                        </button>
                      </div>
                    </form>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setPay({ ...emptyPay, kind: canPayment ? 'PAYMENT' : 'REFUND' });
                        setPanel('pay');
                      }}
                      className={ghost}
                    >
                      + Record payment
                    </button>
                  ))}
              </Section>
            )}

            {data.receipts && data.receipts.length > 0 && (
              <Section title="Receipts">
                <div className="flex flex-wrap gap-3">
                  {data.receipts
                    .filter((r) => !r.purged)
                    .map((r) => (
                      <a
                        key={r.id}
                        href={`/api/bookings/${encodeURIComponent(reference)}/receipts/${r.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] text-[#102E46]/65 hover:text-[#102E46]"
                      >
                        <img
                          src={`/api/bookings/${encodeURIComponent(reference)}/receipts/${r.id}`}
                          alt={`${r.method} receipt`}
                          className="w-24 h-24 object-cover rounded-xl border border-[#E6DDD0] mb-1"
                        />
                        {r.method} · {when(r.uploadedAt)}
                      </a>
                    ))}
                </div>
              </Section>
            )}

            {b.internalNotes !== undefined && (b.internalNotes || can('bookings.edit')) && (
              <Section title="Internal notes">
                <textarea
                  aria-label="Internal notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  readOnly={!can('bookings.edit')}
                  maxLength={2000}
                  rows={3}
                  className={field}
                />
                {can('bookings.edit') && (
                  <button
                    type="button"
                    disabled={busy || notes === (b.internalNotes || '')}
                    onClick={() =>
                      run(() => api(path, { method: 'PATCH', body: { internalNotes: notes } }))
                    }
                    className={ghost}
                  >
                    Save notes
                  </button>
                )}
              </Section>
            )}

            <Section title="Activity">
              {activity.length === 0 && (
                <p className="text-xs text-[#102E46]/55">No activity recorded yet.</p>
              )}
              <ul className="space-y-2 text-xs">
                {activity.map((a) => (
                  <li key={a.id} className="flex justify-between gap-3">
                    <span>
                      <b className="font-semibold text-[#102E46]">{words(a.action)}</b>
                      {a.actorLabel ? ` · ${a.actorLabel}` : ''}
                      {a.details && (a.details.reason || a.details.overrideReason)
                        ? ` — ${a.details.reason || a.details.overrideReason}`
                        : ''}
                    </span>
                    <span className="text-[#102E46]/50 whitespace-nowrap font-mono text-[11px]">
                      {when(a.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </Section>

            <div className="p-5 space-y-3">
              {panel === 'override' && (
                <ReasonBox
                  label="The deposit is unpaid. Reason to confirm anyway"
                  action="Confirm without deposit"
                  busy={busy}
                  onClose={() => setPanel(null)}
                  onSubmit={confirm}
                />
              )}
              {panel === 'cancel' && (
                <ReasonBox
                  label="Reason for cancelling"
                  action="Cancel booking"
                  danger
                  busy={busy}
                  onClose={() => setPanel(null)}
                  onSubmit={(reason) => run(() => post(`${path}/cancel`, { reason }))}
                />
              )}
              <div className="flex flex-wrap gap-2">
                {b.status === 'PENDING' && can('bookings.confirm') && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => confirm()}
                    className={primary}
                  >
                    Confirm booking
                  </button>
                )}
                {live && can('bookings.cancel') && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setPanel('cancel')}
                    className={danger}
                  >
                    Cancel booking…
                  </button>
                )}
                {b.status === 'CONFIRMED' && !b.completedAt && can('operations.complete') && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setPanel('complete')}
                    className={ghost}
                  >
                    Mark stay completed
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
        {panel === 'complete' && b && (
          <CompleteStay
            reference={reference}
            outstanding={outstandingOf(b)}
            onSignedOut={onSignedOut}
            onCancel={() => setPanel(null)}
            onDone={async () => {
              setPanel(null);
              await load();
              onChanged();
            }}
          />
        )}
      </aside>
    </div>
  );
}
