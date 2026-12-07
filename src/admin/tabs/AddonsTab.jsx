import { useState, useEffect, useCallback } from 'react';
import Req from '../../components/Req.jsx';
import { ChevronDown, ChevronRight, RefreshCw, Plus, Trash2 } from 'lucide-react';
import { api } from '../../api/client.js';
import { errorText } from '../lib/portal.js';

// Part B: the one add-on list. Customers pick "online" items when booking; staff sell "walk-in" items at the gate.
// Stock is not counted here: buying supplies goes to Expenses. Items are grouped by category (staff-made; '' = Other)
// and show only their name until opened.
const field = 'mt-1 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-normal normal-case w-full block disabled:opacity-60';
const label = 'text-[10px] uppercase font-extrabold text-[#0B3553]';
const SWITCHES = [
  ['enabled', 'On'],
  ['online', 'Customers can add when booking'],
  ['walkIn', 'Staff can sell at the gate'],
  ['mattress', 'Mattress (overnight packages only)'],
];
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
const blank = () => ({ itemKey: '', category: '', label: '', description: '', unitPrice: 0, per: 'stay', maxQty: 10, online: true, walkIn: true, enabled: true, mattress: false, isNew: true });

function ItemFields({ item, categories, onChange }) {
  return (
    <>
      <label className={label}>Name<Req />
        <input value={item.label} maxLength={80} onChange={(e) => onChange({ label: e.target.value })} className={field} />
      </label>
      <label className={label}>Category
        <select value={categories.includes(item.category) ? item.category : ''} onChange={(e) => onChange({ category: e.target.value })} className={field}>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          <option value="">Other</option>
        </select>
      </label>
      <label className={`${label} col-span-2`}>Note for staff (shown on the gate pass)
        <input value={item.description ?? ''} maxLength={200} onChange={(e) => onChange({ description: e.target.value })} className={field} />
      </label>
      <label className={label}>Price (₱)<Req />
        <input type="number" min="0" value={item.unitPrice} onChange={(e) => onChange({ unitPrice: e.target.value })} className={field} />
      </label>
      <label className={label}>Charged
        <select value={item.per} onChange={(e) => onChange({ per: e.target.value })} className={field}>
          <option value="stay">Once per booking</option>
          <option value="night">Per night</option>
        </select>
      </label>
      <label className={label}>Most per booking<Req />
        <input type="number" min="1" max="50" value={item.maxQty} onChange={(e) => onChange({ maxQty: e.target.value })} className={field} />
      </label>
      <div className="col-span-2 flex flex-wrap gap-x-4 gap-y-2">
        {SWITCHES.map(([k, text]) => (
          <label key={k} className="flex items-center gap-2 text-xs font-bold text-[#0B3553]">
            <input type="checkbox" checked={!!item[k]} onChange={(e) => onChange({ [k]: e.target.checked })} />{text}
          </label>
        ))}
      </div>
    </>
  );
}

export default function AddonsTab({ session, onSignedOut }) {
  const canManage = session.permissions.includes('inventory.manage');
  const [items, setItems] = useState([]);
  const [categories, setCategories] = useState([]);
  const [openKey, setOpenKey] = useState(null); // itemKey of the one opened item
  const [draft, setDraft] = useState(null); // the Add item pop-up's new item
  const [newCat, setNewCat] = useState('');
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
      if (res.ok) { setItems(res.data.items); setCategories(res.data.categories || []); setError(''); setDirty(false); } else fail(res);
    })();
    return () => { live = false; };
  }, [reload, fail]);

  const change = (idx, patch) => {
    setItems((all) => all.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
    setDirty(true);
    setSaved('');
  };

  // Saves the whole list (the API replaces it). Returns true when saved.
  const save = async (list = items) => {
    if (busy) return false;
    setBusy(true);
    setError('');
    const body = {
      categories,
      items: list.map(({ isNew, ...it }) => ({
        ...it,
        itemKey: isNew ? slug(it.itemKey || it.label) : it.itemKey,
        unitPrice: Number(it.unitPrice),
        maxQty: Number(it.maxQty),
      })),
    };
    const res = await api('/addons', { method: 'PUT', body });
    setBusy(false);
    if (!res.ok) { fail(res); return false; }
    setItems(res.data.items);
    setCategories(res.data.categories || []);
    setDirty(false);
    setSaved('Saved. New bookings use these prices; existing bookings keep theirs.');
    return true;
  };

  const addItem = async (e) => {
    e.preventDefault();
    if (await save([...items, draft])) setDraft(null);
  };

  const addCategory = (e) => {
    e.preventDefault();
    const name = newCat.trim();
    if (!name) return;
    if (categories.some((c) => c.toLowerCase() === name.toLowerCase())) return setError(`There is already a ${name} category.`);
    setCategories((all) => [...all, name]);
    setNewCat('');
    setError('');
    setDirty(true);
    setSaved('');
  };
  const groups = [...categories, ''].map((c) => [c, items.map((item, idx) => [item, idx]).filter(([item]) => (categories.includes(item.category) ? item.category : '') === c)]);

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
            <button type="button" onClick={() => { setDraft(blank()); setError(''); }}
              className="px-3 py-2 rounded-xl bg-white border border-[#E6DBC8] text-xs font-bold text-[#0B3553] flex items-center gap-1 cursor-pointer">
              <Plus className="w-4 h-4" /> Add item
            </button>
          )}
          {canManage && (
            <button type="button" disabled={busy || !dirty} onClick={() => save()}
              className="px-4 py-2 rounded-xl bg-[#0B3553] text-white text-xs font-bold cursor-pointer disabled:opacity-40">
              {busy ? 'Saving…' : 'Save add-ons'}
            </button>
          )}
          <button type="button" onClick={() => setReload((n) => n + 1)} title="Refresh" aria-label="Refresh" className="p-2 rounded-xl bg-white border border-[#E6DBC8] cursor-pointer">
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>
      {canManage && (
        <form onSubmit={addCategory} className="flex flex-wrap items-center gap-2">
          <input value={newCat} maxLength={40} onChange={(e) => setNewCat(e.target.value)} placeholder="New category, e.g. Sari-sari Store *"
            aria-label="New category name" className="px-3 py-2 rounded-xl bg-white border border-[#E6DBC8] text-sm w-64 max-w-full" />
          <button type="submit" disabled={!newCat.trim()}
            className="px-3 py-2 rounded-xl bg-white border border-[#E6DBC8] text-xs font-bold text-[#0B3553] flex items-center gap-1 cursor-pointer disabled:opacity-40">
            <Plus className="w-4 h-4" /> Add category
          </button>
        </form>
      )}
      {groups.map(([cat, list]) => (!list.length && !cat ? null : (
        <section key={cat || 'other'} className="space-y-2">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-extrabold uppercase tracking-widest text-[#8A6D3B]">{cat || 'Other'}</h3>
            <span className="text-[11px] text-slate-400">{list.length} item{list.length === 1 ? '' : 's'}</span>
            {canManage && cat && !list.length && (
              <button type="button" onClick={() => { setCategories((all) => all.filter((c) => c !== cat)); setDirty(true); setSaved(''); }}
                className="ml-auto text-[11px] font-bold text-rose-700 flex items-center gap-1 cursor-pointer">
                <Trash2 className="w-3.5 h-3.5" /> Remove category
              </button>
            )}
          </div>
          {!list.length && <p className="text-xs text-slate-500">No items yet. Add an item and pick {cat} as its category.</p>}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2 items-start">
        {list.map(([item, idx]) => {
          const isOpen = openKey === item.itemKey;
          return (
          <div key={item.itemKey} className={`bg-white rounded-2xl border border-[#E6DBC8] ${item.enabled ? '' : 'opacity-70'}`}>
            <button type="button" aria-expanded={isOpen} onClick={() => setOpenKey(isOpen ? null : item.itemKey)}
              className="w-full px-4 py-3 flex items-center gap-2 text-left text-sm font-bold text-[#0B3553] cursor-pointer">
              {isOpen ? <ChevronDown className="w-4 h-4 shrink-0 text-[#8A6D3B]" /> : <ChevronRight className="w-4 h-4 shrink-0 text-[#8A6D3B]" />}
              <span className="flex-1 min-w-0 truncate">{item.label || 'Unnamed item'}</span>
            </button>
          {isOpen && (
          <fieldset disabled={!canManage}
            className="m-0 border-0 px-5 pb-5 pt-1 grid grid-cols-2 gap-3">
            <ItemFields item={item} categories={categories} onChange={(patch) => change(idx, patch)} />
            {canManage && (
              <button type="button" onClick={() => { setItems((all) => all.filter((_, i) => i !== idx)); setDirty(true); }}
                className="col-span-2 justify-self-start text-xs font-bold text-rose-700 flex items-center gap-1 cursor-pointer">
                <Trash2 className="w-3.5 h-3.5" /> Remove (past bookings keep it)
              </button>
            )}
          </fieldset>
          )}
          </div>
          );
        })}
          </div>
        </section>
      )))}
      {draft && (
        <div role="dialog" aria-modal="true" aria-label="Add item" className="fixed inset-0 z-50 bg-[#0B3553]/55 overflow-y-auto p-4 sm:py-10 flex justify-center items-start">
          <form onSubmit={addItem} className="w-full max-w-lg bg-white rounded-3xl overflow-hidden shadow-2xl">
            <div className="bg-[#0B3553] text-white px-6 py-4 flex justify-between items-start border-b-2 border-[#C8AD7F]">
              <div>
                <span className="text-[10px] uppercase tracking-widest text-[#C8AD7F] font-bold">Add-ons &amp; POS</span>
                <h1 className="font-brand-serif text-2xl font-bold">Add Item</h1>
              </div>
              <button type="button" aria-label="Close" onClick={() => setDraft(null)} className="w-9 h-9 rounded-xl bg-white/10 cursor-pointer">✕</button>
            </div>
            <fieldset disabled={busy} className="m-0 border-0 p-5 sm:p-6 grid grid-cols-2 gap-3">
              {error && <div className="col-span-2 p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">{error}</div>}
              <ItemFields item={draft} categories={categories} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} />
              <div className="col-span-2 flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setDraft(null)} className="px-4 py-2 rounded-xl bg-white border border-[#E6DBC8] text-xs font-bold text-[#0B3553] cursor-pointer">Cancel</button>
                <button type="submit" disabled={!draft.label.trim()} className="px-4 py-2 rounded-xl bg-[#0B3553] text-white text-xs font-bold cursor-pointer disabled:opacity-40">
                  {busy ? 'Saving…' : 'Add & save'}
                </button>
              </div>
            </fieldset>
          </form>
        </div>
      )}
      {!items.length && !error && <div className="bg-white rounded-2xl border border-[#E6DBC8] p-8 text-center text-sm text-slate-500">No add-ons yet.</div>}
    </div>
  );
}
