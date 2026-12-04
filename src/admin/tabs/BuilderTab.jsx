import { useState, useEffect, useCallback } from 'react';
import { Save } from 'lucide-react';
import { api } from '../../api/client.js';

const SETTING_KEYS = ['banner', 'room_upgrade_rate', 'payment_accounts'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const inputCls = 'w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm';
const payInput = 'w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs';
const pkgNum = 'w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-bold';

export default function BuilderTab({ onSignedOut, flash }) {
  const [saved, setSaved] = useState(null); // {settings, packages} as last loaded from the server
  const [settings, setSettings] = useState(null);
  const [packages, setPackages] = useState([]);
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
      const [s, p] = await Promise.all([api('/settings'), api('/packages')]);
      if (!live) return;
      const bad = [s, p].find((x) => !x.ok);
      if (bad) return fail(bad);
      const cfg = Object.fromEntries(SETTING_KEYS.map((k) => [k, s.data.items[k]]));
      setSaved({ settings: cfg, packages: p.data.items });
      setSettings(cfg);
      setPackages(p.data.items);
    })();
    return () => { live = false; };
  }, [reload, fail]);

  const setPkg = (idx, patch) => setPackages((list) => list.map((p, i) => (i === idx ? { ...p, ...patch } : p)));

  const save = async () => {
    if (busy || !saved) return;
    setBusy(true);
    setError('');
    let failed = null;
    for (const key of SETTING_KEYS) {
      if (same(settings[key], saved.settings[key])) continue;
      const res = await api('/settings', { method: 'PUT', body: { key, value: settings[key] } });
      if (!res.ok) { failed = res; break; }
    }
    const changed = packages.filter((p, i) => !same(p, saved.packages[i]));
    if (!failed && changed.length) {
      const packagesBody = changed.map((p) => ({ id: p.id, name: p.name, weekdayRate: p.weekdayRate, weekendRate: p.weekendRate, maxPax: p.maxPax, includedRooms: p.includedRooms }));
      const res = await api('/packages', { method: 'PUT', body: { packages: packagesBody } });
      if (!res.ok) failed = res;
    }
    setBusy(false);
    if (failed) fail(failed);
    else flash('Website Builder changes saved and live on the website!');
    setReload((n) => n + 1); // reload even after a partial failure so the form shows what is really saved
  };

  if (!settings) return error ? <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-bold">{error}</div> : null;

  const pay = settings.payment_accounts || {};
  const setPay = (patch) => setSettings({ ...settings, payment_accounts: { ...pay, ...patch } });

  return (
    <div className="space-y-6">
      {error && <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-bold">{error}</div>}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-5 rounded-3xl border border-[#E6DBC8]">
        <div>
          <h2 className="text-xl font-brand-serif font-bold text-[#0B3553]">Live Website Content &amp; Rate Builder</h2>
          <p className="text-xs text-slate-500">
            Edit rates, room tiers, announcement banners, payment accounts, or FAQs below and
            click Save to update the website immediately without editing GitHub code.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={save}
          className="px-5 py-3 rounded-xl bg-[#0B3553] hover:bg-[#16486B] text-white text-xs sm:text-sm font-bold flex items-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
        >
          <Save className="w-4 h-4" />
          Save &amp; Publish to Website
        </button>
      </div>

      {/* Banner + Payment Accounts + Room Upgrade Fee */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-3xl border border-[#E6DBC8] p-6 space-y-3">
          <h3 className="text-base font-bold text-[#0B3553]">Top Announcement Bar &amp; Upgrade Rate</h3>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">Main Highlight Text</label>
            <input
              type="text"
              value={settings.banner?.highlight || ''}
              onChange={(e) => setSettings({ ...settings, banner: { ...settings.banner, highlight: e.target.value } })}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">Room Upgrade Fee Per Tier Per Night (PHP)</label>
            <input
              type="number"
              value={settings.room_upgrade_rate ?? 1000}
              onChange={(e) => setSettings({ ...settings, room_upgrade_rate: Number(e.target.value || 0) })}
              className={`${inputCls} font-bold`}
            />
          </div>
        </div>

        <div className="bg-white rounded-3xl border border-[#E6DBC8] p-6 space-y-3">
          <h3 className="text-base font-bold text-[#0B3553]">GCash &amp; BDO Settings</h3>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">GCash #</label>
              <input
                type="text"
                value={pay.gcashNumber || ''}
                onChange={(e) => setPay({ gcashNumber: e.target.value, gcashCopyValue: e.target.value.replace(/\D/g, '') })}
                className={payInput}
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">BDO #</label>
              <input
                type="text"
                value={pay.bdoNumber || ''}
                onChange={(e) => setPay({ bdoNumber: e.target.value, bdoCopyValue: e.target.value.replace(/\D/g, '') })}
                className={payInput}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Packages Editor */}
      <div className="bg-white rounded-3xl border border-[#E6DBC8] p-6 space-y-4">
        <h3 className="text-base font-bold text-[#0B3553]">Packages, Rates &amp; Guest Capacities</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {packages.map((pkg, idx) => (
            <div key={pkg.id} className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E6DBC8] space-y-2.5 text-xs">
              <input
                type="text"
                value={pkg.name}
                onChange={(e) => setPkg(idx, { name: e.target.value })}
                className="w-full font-bold text-sm text-[#0B3553] bg-white px-3 py-1.5 rounded-lg border border-slate-200"
              />
              {!pkg.isEvent && (
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500">Weekday ₱</label>
                    <input type="number" value={pkg.weekdayRate} onChange={(e) => setPkg(idx, { weekdayRate: Number(e.target.value) })} className={pkgNum} />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500">Wknd/Hol ₱</label>
                    <input type="number" value={pkg.weekendRate} onChange={(e) => setPkg(idx, { weekendRate: Number(e.target.value) })} className={pkgNum} />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500">Max Pax</label>
                    <input type="number" value={pkg.maxPax} onChange={(e) => setPkg(idx, { maxPax: Number(e.target.value) })} className={pkgNum} />
                  </div>
                </div>
              )}
              <input
                type="text"
                value={pkg.includedRooms ?? ''}
                onChange={(e) => setPkg(idx, { includedRooms: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-600"
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
