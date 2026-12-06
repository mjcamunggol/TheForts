import { useState, useEffect, useCallback } from 'react';
import { RefreshCw, Plus, Trash2 } from 'lucide-react';
import { api } from '../../api/client.js';
import { errorText } from '../lib/portal.js';

// Part B: the one add-on list. Customers pick "online" items when booking; staff sell "walk-in" items at the gate.
// Stock is not counted here: buying supplies goes to Expenses.
const field = 'mt-1 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-normal normal-case w-full block disabled:opacity-60';
const label = 'text-[10px] uppercase font-extrabold text-[#0B3553]';
const SWITCHES = [
  ['enabled', 'On'],
  ['online', 'Customers can add when booking'],
  ['walkIn', 'Staff can sell at the gate'],
  ['mattress', 'Mattress (overnight packages only)'],
];
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
const blank = () => ({ itemKey: '', label: '', description: '', unitPrice: 0, per: 'stay', maxQty: 10, online: true, walkIn: true, enabled: true, mattress: false, isNew: true });

export default function AddonsTab({ session, onSignedOut }) {
  const canManage = session.permissions.includes('inventory.manage');
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [reload, setReload] = useState(0);

  const fail = useCallback((res) => {
    if (res.status === 401) onSignedOut(true);
    else setError(errorText(res));
  }, [onSignedOut]);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await api('/addons');
      if (!live) return;
      if (res.ok) { setItems(res.data.items); setError(''); setDirty(false); } else fail(res);
    })();
    return () => { live = false; };
  }, [reload, fail]);

  const change = (idx, patch) => {
    setItems((all) => all.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
    setDirty(true);
    setSaved('');
  };

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    const body = {
      items: items.map(({ isNew, ...it }) => ({
        ...it,
        itemKey: isNew ? slug(it.itemKey || it.label) : it.itemKey,
        unitPrice: Number(it.unitPrice),
        maxQty: Number(it.maxQty),
      })),
    };
    const res = await api('/addons', { method: 'PUT', body });
    setBusy(false);
    if (!res.ok) return fail(res);
    setItems(res.data.items);
    setDirty(false);
    setSaved('Saved. New bookings use these prices; existing bookings keep theirs.');
  };

  return (
    <div className="space-y-4">
      {error && <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">{error}</div>}
      {saved && <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">{saved}</div>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500 max-w-xl">
          Add-ons customers can pick when booking and staff can sell at the gate. Notes show on the gate pass so the caretaker can prepare them.
          Supplies you buy go to Expenses.
        </p>
        <div className="flex items-center gap-2">
          {canManage && (
            <button type="button" onClick={() => { setItems((all) => [...all, blank()]); setDirty(true); }}
              className="px-3 py-2 rounded-xl bg-white border border-[#E6DBC8] text-xs font-bold text-[#0B3553] flex items-center gap-1 cursor-pointer">
              <Plus className="w-4 h-4" /> Add item
            </button>
          )}
          {canManage && (
            <button type="button" disabled={busy || !dirty} onClick={save}
              className="px-4 py-2 rounded-xl bg-[#0B3553] text-white text-xs font-bold cursor-pointer disabled:opacity-40">
              {busy ? 'Saving…' : 'Save add-ons'}
            </button>
          )}
          <button type="button" onClick={() => setReload((n) => n + 1)} title="Refresh" aria-label="Refresh" className="p-2 rounded-xl bg-white border border-[#E6DBC8] cursor-pointer">
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {items.map((item, idx) => (
          <fieldset key={item.isNew ? `new-${idx}` : item.itemKey} disabled={!canManage}
            className={`m-0 bg-white rounded-2xl border border-[#E6DBC8] p-5 grid grid-cols-2 gap-3 ${item.enabled ? '' : 'opacity-70'}`}>
            <label className={`${label} col-span-2`}>Name
              <input value={item.label} maxLength={80} onChange={(e) => change(idx, { label: e.target.value })} className={field} />
            </label>
            <label className={`${label} col-span-2`}>Note for staff (shown on the gate pass)
              <input value={item.description ?? ''} maxLength={200} onChange={(e) => change(idx, { description: e.target.value })} className={field} />
            </label>
            <label className={label}>Price (₱)
              <input type="number" min="0" value={item.unitPrice} onChange={(e) => change(idx, { unitPrice: e.target.value })} className={field} />
            </label>
            <label className={label}>Charged
              <select value={item.per} onChange={(e) => change(idx, { per: e.target.value })} className={field}>
                <option value="stay">Once per booking</option>
                <option value="night">Per night</option>
              </select>
            </label>
            <label className={label}>Most per booking
              <input type="number" min="1" max="50" value={item.maxQty} onChange={(e) => change(idx, { maxQty: e.target.value })} className={field} />
            </label>
            <div className="col-span-2 flex flex-wrap gap-x-4 gap-y-2">
              {SWITCHES.map(([k, text]) => (
                <label key={k} className="flex items-center gap-2 text-xs font-bold text-[#0B3553]">
                  <input type="checkbox" checked={!!item[k]} onChange={(e) => change(idx, { [k]: e.target.checked })} />{text}
                </label>
              ))}
            </div>
            {canManage && (
              <button type="button" onClick={() => { setItems((all) => all.filter((_, i) => i !== idx)); setDirty(true); }}
                className="col-span-2 justify-self-start text-xs font-bold text-rose-700 flex items-center gap-1 cursor-pointer">
                <Trash2 className="w-3.5 h-3.5" /> Remove (past bookings keep it)
              </button>
            )}
          </fieldset>
        ))}
        {!items.length && !error && <div className="bg-white rounded-2xl border border-[#E6DBC8] p-8 text-center text-sm text-slate-500">No add-ons yet.</div>}
      </div>
    </div>
  );
}
