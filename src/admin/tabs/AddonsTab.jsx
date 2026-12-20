import { useState, useEffect, useCallback } from 'react';
import Req from '../../components/Req.jsx';
import { ChevronDown, ChevronRight, RefreshCw, Plus, Trash2, X } from 'lucide-react';
import { api } from '../../api/client.js';
import { errorText } from '../lib/portal.js';

const field =
  'mt-1 px-3 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DDD0] text-sm font-normal normal-case text-[#102E46] w-full block disabled:opacity-60 focus:outline-none focus:border-[#102E46]';
const label = 'text-xs font-semibold text-[#102E46]';
const SWITCHES = [
  ['enabled', 'On'],
  ['online', 'Customers can add when booking'],
  ['walkIn', 'Staff can sell at the gate'],
  ['mattress', 'Mattress (overnight packages only)']
];
const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
const blank = () => ({
  itemKey: '',
  category: '',
  label: '',
  description: '',
  unitPrice: 0,
  per: 'stay',
  maxQty: 10,
  online: true,
  walkIn: true,
  enabled: true,
  mattress: false,
  isNew: true
});

function ItemFields({ item, categories, onChange }) {
  return (
    <>
      <label className={label}>
        Name
        <Req />
        <input
          value={item.label}
          maxLength={80}
          onChange={(e) => onChange({ label: e.target.value })}
          className={field}
        />
      </label>
      <label className={label}>
        Category
        <select
          value={categories.includes(item.category) ? item.category : ''}
          onChange={(e) => onChange({ category: e.target.value })}
          className={field}
        >
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
          <option value="">Other</option>
        </select>
      </label>
      <label className={`${label} col-span-2`}>
        Note for staff (shown on the gate pass)
        <input
          value={item.description ?? ''}
          maxLength={200}
          onChange={(e) => onChange({ description: e.target.value })}
          className={field}
        />
      </label>
      <label className={label}>
        Price (₱)
        <Req />
        <input
          type="number"
          min="0"
          value={item.unitPrice}
          onChange={(e) => onChange({ unitPrice: e.target.value })}
          className={`${field} font-mono`}
        />
      </label>
      <label className={label}>
        Charged
        <select
          value={item.per}
          onChange={(e) => onChange({ per: e.target.value })}
          className={field}
        >
          <option value="stay">Once per booking</option>
          <option value="night">Per night</option>
        </select>
      </label>
      <label className={label}>
        Most per booking
        <Req />
        <input
          type="number"
          min="1"
          max="50"
          value={item.maxQty}
          onChange={(e) => onChange({ maxQty: e.target.value })}
          className={`${field} font-mono`}
        />
      </label>
      <div className="col-span-2 flex flex-wrap gap-x-4 gap-y-2 pt-1">
        {SWITCHES.map(([k, text]) => (
          <label
            key={k}
            className="flex items-center gap-2 text-xs font-medium text-[#102E46] cursor-pointer"
          >
            <input
              type="checkbox"
              checked={!!item[k]}
              onChange={(e) => onChange({ [k]: e.target.checked })}
              className="accent-[#102E46]"
            />
            <span>{text}</span>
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
  const [openKey, setOpenKey] = useState(null);
  const [draft, setDraft] = useState(null);
  const [newCat, setNewCat] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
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
      const res = await api('/addons');
      if (!live) return;
      if (res.ok) {
        setItems(res.data.items);
        setCategories(res.data.categories || []);
        setError('');
        setDirty(false);
      } else fail(res);
    })();
    return () => {
      live = false;
    };
  }, [reload, fail]);

  const change = (idx, patch) => {
    setItems((all) => all.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
    setDirty(true);
    setSaved('');
  };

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
        maxQty: Number(it.maxQty)
      }))
    };
    const res = await api('/addons', { method: 'PUT', body });
    setBusy(false);
    if (!res.ok) {
      fail(res);
      return false;
    }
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
    if (!name) return undefined;
    if (categories.some((c) => c.toLowerCase() === name.toLowerCase())) {
      return setError(`There is already a ${name} category.`);
    }
    setCategories((all) => [...all, name]);
    setNewCat('');
    setError('');
    setDirty(true);
    setSaved('');
    return undefined;
  };
  const groups = [...categories, ''].map((c) => [
    c,
    items
      .map((item, idx) => [item, idx])
      .filter(([item]) => (categories.includes(item.category) ? item.category : '') === c)
  ]);

  return (
    <div className="space-y-5">
      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
          {error}
        </div>
      )}
      {saved && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold animate-step-enter">
          {saved}
        </div>
      )}

      <div className="forts-surface rounded-3xl p-5 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-[#102E46]/70 max-w-xl leading-relaxed">
          Add-ons guests can select while booking and staff can sell at the gate. Staff notes appear
          on the gate pass for caretaker preparation.
        </p>
        <div className="flex items-center gap-2">
          {canManage && (
            <button
              type="button"
              onClick={() => {
                setDraft(blank());
                setError('');
              }}
              className="px-4 py-2 rounded-full bg-white border border-[#E6DDD0] hover:border-[#102E46] text-xs font-semibold text-[#102E46] flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-[#9E7D4E]" />
              <span>Add item</span>
            </button>
          )}
          {canManage && (
            <button
              type="button"
              disabled={busy || !dirty}
              onClick={() => save()}
              className="px-5 py-2 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] text-xs font-semibold cursor-pointer disabled:opacity-40"
            >
              {busy ? 'Saving…' : 'Save add-ons'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setReload((n) => n + 1)}
            title="Refresh"
            aria-label="Refresh"
            className="p-2 rounded-full bg-white border border-[#E6DDD0] hover:border-[#102E46] text-[#102E46] cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {canManage && (
        <form onSubmit={addCategory} className="flex flex-wrap items-center gap-2">
          <input
            value={newCat}
            maxLength={40}
            onChange={(e) => setNewCat(e.target.value)}
            placeholder="New category, e.g. Sari-sari Store"
            aria-label="New category name"
            className="px-4 py-2 rounded-full bg-white border border-[#E6DDD0] text-xs sm:text-sm text-[#102E46] w-64 max-w-full focus:outline-none focus:border-[#102E46]"
          />
          <button
            type="submit"
            disabled={!newCat.trim()}
            className="px-4 py-2 rounded-full bg-white border border-[#E6DDD0] hover:border-[#102E46] text-xs font-semibold text-[#102E46] flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5 text-[#9E7D4E]" />
            <span>Add category</span>
          </button>
        </form>
      )}

      {groups.map(([cat, list]) =>
        !list.length && !cat ? null : (
          <section key={cat || 'other'} className="space-y-2.5">
            <div className="flex items-center gap-2">
              <h3 className="font-mono text-xs font-medium text-[#9E7D4E]">{cat || 'Other'}</h3>
              <span className="text-[11px] font-mono text-[#102E46]/50">
                {list.length} item{list.length === 1 ? '' : 's'}
              </span>
              {canManage && cat && !list.length && (
                <button
                  type="button"
                  onClick={() => {
                    setCategories((all) => all.filter((c) => c !== cat));
                    setDirty(true);
                    setSaved('');
                  }}
                  className="ml-auto text-xs font-semibold text-rose-700 flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove category</span>
                </button>
              )}
            </div>
            {!list.length && (
              <p className="text-xs text-[#102E46]/55">
                No items yet. Add an item and pick {cat} as its category.
              </p>
            )}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 items-start">
              {list.map(([item, idx]) => {
                const isOpen = openKey === item.itemKey;
                return (
                  <div
                    key={item.itemKey}
                    className={`forts-surface rounded-2xl ${item.enabled ? '' : 'opacity-65'}`}
                  >
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenKey(isOpen ? null : item.itemKey)}
                      className="w-full px-4 py-3.5 flex items-center gap-2 text-left text-sm font-semibold text-[#102E46] cursor-pointer"
                    >
                      {isOpen ? (
                        <ChevronDown className="w-4 h-4 shrink-0 text-[#9E7D4E]" />
                      ) : (
                        <ChevronRight className="w-4 h-4 shrink-0 text-[#9E7D4E]" />
                      )}
                      <span className="flex-1 min-w-0 truncate">
                        {item.label || 'Unnamed item'}
                      </span>
                      <span className="font-mono text-xs text-[#102E46]/60 tabular-nums">
                        ₱{Number(item.unitPrice || 0).toLocaleString('en-PH')}
                      </span>
                    </button>
                    {isOpen && (
                      <fieldset
                        disabled={!canManage}
                        className="m-0 border-0 border-t border-[#E6DDD0]/70 px-5 pb-5 pt-3.5 grid grid-cols-2 gap-3 animate-step-enter"
                      >
                        <ItemFields
                          item={item}
                          categories={categories}
                          onChange={(patch) => change(idx, patch)}
                        />
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => {
                              setItems((all) => all.filter((_, i) => i !== idx));
                              setDirty(true);
                            }}
                            className="col-span-2 justify-self-start text-xs font-semibold text-rose-700 flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove (past bookings keep it)</span>
                          </button>
                        )}
                      </fieldset>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )
      )}

      {draft && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add item"
          className="fixed inset-0 z-50 bg-[#0C2235]/55 backdrop-blur-sm overflow-y-auto p-4 sm:py-10 flex justify-center items-start"
        >
          <form
            onSubmit={addItem}
            className="w-full max-w-lg forts-glass-panel rounded-3xl overflow-hidden animate-modal-pop text-[#102E46]"
          >
            <div className="forts-glass-dark border-0 border-b border-[#FAF7F2]/15 text-[#FAF7F2] px-6 py-4 flex justify-between items-start">
              <div>
                <span className="font-mono text-xs text-[#C2A06B]">Add-ons &amp; POS</span>
                <h1 className="font-brand-serif text-2xl font-medium mt-0.5">Add Item</h1>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setDraft(null)}
                className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <fieldset disabled={busy} className="m-0 border-0 p-5 sm:p-6 grid grid-cols-2 gap-3">
              {error && (
                <div className="col-span-2 p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                  {error}
                </div>
              )}
              <ItemFields
                item={draft}
                categories={categories}
                onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
              />
              <div className="col-span-2 flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDraft(null)}
                  className="px-4 py-2 rounded-full bg-white border border-[#E6DDD0] text-xs font-semibold text-[#102E46] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!draft.label.trim()}
                  className="px-5 py-2 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] text-xs font-semibold cursor-pointer disabled:opacity-40"
                >
                  {busy ? 'Saving…' : 'Add & save'}
                </button>
              </div>
            </fieldset>
          </form>
        </div>
      )}
      {!items.length && !error && (
        <div className="forts-surface rounded-3xl p-8 text-center text-sm text-[#102E46]/60">
          No add-ons configured yet.
        </div>
      )}
    </div>
  );
}
