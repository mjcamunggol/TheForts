import { useState, useEffect, useCallback } from 'react';
import { Save } from 'lucide-react';
import { api } from '../../api/client.js';
import { errorText } from '../lib/portal.js';
import { shrinkPhoto } from '../lib/photoUpload.js';
import { AMENITIES_GALLERY } from '../../data/siteContent.js';
import BuilderPhotos from './BuilderPhotos.jsx';

const SETTING_KEYS = ['banner', 'room_upgrade_rate', 'payment_accounts', 'rooms', 'amenities', 'mattress_fees'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const inputCls = 'w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm';
const payInput = 'w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs';
const DEFAULT_FEES = { single: 150, double: 200 };
const DEFAULT_AMENITIES = AMENITIES_GALLERY.map(({ id, title, tag, description }) => ({ id, title, tag, description }));
const PKG_FIELDS = ['timeLabel', 'paxLabel', 'minPax', 'excessFeePerHead', 'extendedHourRate', 'gasFeeOption'];
const pkgNum = 'w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-bold';

export default function BuilderTab({ onSignedOut, flash }) {
  const [saved, setSaved] = useState(null); // {settings, packages} as last loaded from the server
  const [settings, setSettings] = useState(null);
  const [packages, setPackages] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [photos, setPhotos] = useState({}); // site_photos: {slot: key}; changed only by upload/restore, never saved with settings
  const [busySlot, setBusySlot] = useState('');

  const fail = useCallback((res) => {
    if (res.status === 401) onSignedOut(true);
    else if (res.error?.code === 'PHOTOS_UNAVAILABLE') setError('Photo storage is not set up yet.');
    else setError(errorText(res));
  }, [onSignedOut]);

  useEffect(() => {
    let live = true;
    (async () => {
      const [s, p] = await Promise.all([api('/settings'), api('/packages')]);
      if (!live) return;
      const bad = [s, p].find((x) => !x.ok);
      if (bad) return fail(bad);
      const cfg = Object.fromEntries(SETTING_KEYS.map((k) => [k, s.data.items[k]]));
      cfg.mattress_fees = { ...DEFAULT_FEES, ...cfg.mattress_fees };
      cfg.amenities = Array.isArray(cfg.amenities) && cfg.amenities.length ? cfg.amenities : DEFAULT_AMENITIES;
      cfg.rooms = Array.isArray(cfg.rooms) ? cfg.rooms : [];
      setPhotos(s.data.items.site_photos || {});
      setSaved({ settings: cfg, packages: p.data.items });
      setSettings(cfg);
      setPackages(p.data.items);
    })();
    return () => { live = false; };
  }, [reload, fail]);

  const setPkg = (idx, patch) => setPackages((list) => list.map((p, i) => (i === idx ? { ...p, ...patch } : p)));

  const replacePhoto = async (slot, file) => {
    if (busySlot) return;
    setBusySlot(slot);
    setError('');
    try {
      const blob = await shrinkPhoto(file);
      const res = await api(`/photos/${slot}`, { method: 'POST', body: blob });
      if (!res.ok) fail(res);
      else { setPhotos((p) => ({ ...p, [slot]: res.data.key })); flash('Photo updated on the website.'); }
    } catch (e) {
      setError(e.message === 'TOO_LARGE'
        ? 'This photo is still too large after shrinking. Please choose a smaller one.'
        : "This photo can't be opened here. Please choose a JPEG or PNG.");
    }
    setBusySlot('');
  };

  const restorePhoto = async (slot) => {
    if (busySlot) return;
    setBusySlot(slot);
    setError('');
    const res = await api(`/photos/${slot}`, { method: 'DELETE' });
    if (!res.ok) fail(res);
    else { setPhotos((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== slot))); flash('Original photo restored.'); }
    setBusySlot('');
  };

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
      const packagesBody = changed.map((p) => ({ id: p.id, name: p.name, weekdayRate: p.weekdayRate, weekendRate: p.weekendRate, maxPax: p.maxPax, includedRooms: p.includedRooms, ...Object.fromEntries(PKG_FIELDS.map((k) => [k, p[k]])) }));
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
            Edit rates, packages, mattress prices, photos, room and amenity text, the announcement banner and payment accounts below and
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
              aria-label="Main Highlight Text"
              value={settings.banner?.highlight || ''}
              onChange={(e) => setSettings({ ...settings, banner: { ...settings.banner, highlight: e.target.value } })}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">Room Upgrade Fee Per Tier Per Night (PHP)</label>
            <input
              type="number"
              aria-label="Room Upgrade Fee Per Tier Per Night (PHP)"
              value={settings.room_upgrade_rate ?? 1000}
              onChange={(e) => setSettings({ ...settings, room_upgrade_rate: Number(e.target.value || 0) })}
              className={`${inputCls} font-bold`}
            />
          </div>
          {[['single', 'Extra Single Mattress (PHP/night)'], ['double', 'Extra Double Mattress (PHP/night)']].map(([k, label]) => (
            <div key={k}>
              <label className="block text-xs font-bold text-slate-600 mb-1">{label}</label>
              <input
                type="number"
                aria-label={label}
                value={settings.mattress_fees[k]}
                onChange={(e) => setSettings({ ...settings, mattress_fees: { ...settings.mattress_fees, [k]: Number(e.target.value || 0) } })}
                className={`${inputCls} font-bold`}
              />
            </div>
          ))}
        </div>

        <div className="bg-white rounded-3xl border border-[#E6DBC8] p-6 space-y-3">
          <h3 className="text-base font-bold text-[#0B3553]">GCash &amp; BDO Settings</h3>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">GCash #</label>
              <input
                type="text"
                aria-label="GCash number"
                value={pay.gcashNumber || ''}
                onChange={(e) => setPay({ gcashNumber: e.target.value, gcashCopyValue: e.target.value.replace(/\D/g, '') })}
                className={payInput}
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">BDO #</label>
              <input
                type="text"
                aria-label="BDO account number"
                value={pay.bdoNumber || ''}
                onChange={(e) => setPay({ bdoNumber: e.target.value, bdoCopyValue: e.target.value.replace(/\D/g, '') })}
                className={payInput}
              />
            </div>
          </div>
        </div>
      </div>

      <BuilderPhotos settings={settings} setSettings={setSettings} photos={photos} onReplace={replacePhoto} onRestore={restorePhoto} busySlot={busySlot} />

      {/* Packages Editor */}
      <div className="bg-white rounded-3xl border border-[#E6DBC8] p-6 space-y-4">
        <h3 className="text-base font-bold text-[#0B3553]">Packages, Rates &amp; Guest Capacities</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {packages.map((pkg, idx) => (
            <div key={pkg.id} className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E6DBC8] space-y-2.5 text-xs">
              <input
                type="text"
                aria-label="Package name"
                value={pkg.name}
                onChange={(e) => setPkg(idx, { name: e.target.value })}
                className="w-full font-bold text-sm text-[#0B3553] bg-white px-3 py-1.5 rounded-lg border border-slate-200"
              />
              <div className="grid grid-cols-2 gap-2">
                {[['timeLabel', 'Time label'], ['paxLabel', 'Guests label']].map(([k, label]) => (
                  <div key={k}>
                    <label className="block text-[10px] font-bold text-slate-500">{label}</label>
                    <input aria-label={`${pkg.name}: ${label}`} type="text" value={pkg[k] ?? ''} onChange={(e) => setPkg(idx, { [k]: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-600" />
                  </div>
                ))}
              </div>
              {!pkg.isEvent && (
                <>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500">Weekday ₱</label>
                    <input aria-label={`${pkg.name}: Weekday ₱`} type="number" value={pkg.weekdayRate} onChange={(e) => setPkg(idx, { weekdayRate: Number(e.target.value) })} className={pkgNum} />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500">Wknd/Hol ₱</label>
                    <input aria-label={`${pkg.name}: Wknd/Hol ₱`} type="number" value={pkg.weekendRate} onChange={(e) => setPkg(idx, { weekendRate: Number(e.target.value) })} className={pkgNum} />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500">Max Pax</label>
                    <input aria-label={`${pkg.name}: Max Pax`} type="number" value={pkg.maxPax} onChange={(e) => setPkg(idx, { maxPax: Number(e.target.value) })} className={pkgNum} />
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[['minPax', 'Min Pax'], ['excessFeePerHead', 'Excess ₱/head'], ['extendedHourRate', 'Extra hour ₱'], ['gasFeeOption', 'Gas fee ₱']].map(([k, label]) => (
                    <div key={k}>
                      <label className="block text-[10px] font-bold text-slate-500">{label}</label>
                      <input aria-label={`${pkg.name}: ${label}`} type="number" value={pkg[k] ?? ''} onChange={(e) => setPkg(idx, { [k]: Number(e.target.value) })} className={pkgNum} />
                    </div>
                  ))}
                </div>
                </>
              )}
              <input
                type="text"
                aria-label={`${pkg.name}: included rooms text`}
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
