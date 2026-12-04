import { useState, useEffect, useCallback } from 'react';
import { RefreshCw } from 'lucide-react';
import { api } from '../../api/client.js';

export default function InventoryTab({ session, onSignedOut }) {
  const canManage = session.permissions.includes('inventory.manage');
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  const fail = useCallback((res) => {
    if (res.status === 401) onSignedOut(true);
    else setError(res.status === 403 && res.error.code === 'FORBIDDEN' ? "You don't have permission to do that." : res.error.message);
  }, [onSignedOut]);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await api('/inventory');
      if (!live) return;
      if (res.ok) { setItems(res.data.items); setError(''); } else fail(res);
    })();
    return () => { live = false; };
  }, [reload, fail]);

  const adjust = async (item, delta) => {
    if (busy) return;
    setBusy(true);
    setError('');
    const res = await api(`/inventory/${encodeURIComponent(item.itemKey)}`, { method: 'PATCH', body: { stockCount: Math.max(0, item.stockCount + delta) } });
    setBusy(false);
    if (!res.ok) return fail(res);
    setItems((all) => all.map((i) => (i.itemKey === item.itemKey ? res.data : i)));
  };

  return (
    <div className="space-y-4">
      {error && <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">{error}</div>}
      <div className="flex justify-end">
        <button type="button" onClick={() => setReload((n) => n + 1)} title="Refresh" aria-label="Refresh" className="p-2 rounded-xl bg-white border border-[#E6DBC8] cursor-pointer">
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {items.map((item) => (
          <div key={item.itemKey} className="bg-white rounded-2xl border border-[#E6DBC8] p-5 flex items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-bold text-[#0B3553]">{item.itemName}</h4>
              <p className="text-xs text-slate-500">Alert at ≤{item.lowStockThreshold} {item.unitLabel}</p>
              {item.low && (
                <span className="inline-block mt-1 text-[11px] font-extrabold text-rose-700 bg-rose-50 px-2 py-0.5 rounded">
                  Low Stock — Restock Soon
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {canManage && (
                <button type="button" disabled={busy || item.stockCount <= 0} onClick={() => adjust(item, -1)} aria-label={`Remove one ${item.itemName}`}
                  className="w-10 h-10 rounded-xl bg-slate-100 font-bold text-[#0B3553] cursor-pointer disabled:opacity-40">-</button>
              )}
              <span className="w-12 text-center font-extrabold text-base text-[#0B3553]">{item.stockCount}</span>
              {canManage && (
                <button type="button" disabled={busy} onClick={() => adjust(item, 1)} aria-label={`Add one ${item.itemName}`}
                  className="w-10 h-10 rounded-xl bg-[#0B3553] text-white font-bold cursor-pointer disabled:opacity-40">+</button>
              )}
            </div>
          </div>
        ))}
        {!items.length && !error && <div className="bg-white rounded-2xl border border-[#E6DBC8] p-8 text-center text-sm text-slate-500">No inventory items.</div>}
      </div>
    </div>
  );
}
