import { useState, useEffect, useCallback } from 'react';
import { Loader2, Save } from 'lucide-react';
import { api } from '../../api/client.js';
import { errorText } from '../lib/portal.js';
import { shrinkPhoto } from '../lib/photoUpload.js';
import { AMENITIES_GALLERY } from '../../data/siteContent.js';
import BuilderPhotos from './BuilderPhotos.jsx';

const SETTING_KEYS = ['banner', 'payment_accounts', 'rooms', 'amenities'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const inputCls =
  'w-full px-3.5 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DDD0] text-xs sm:text-sm text-[#102E46] focus:outline-none focus:border-[#102E46]';
const payInput =
  'w-full px-3.5 py-2 rounded-xl bg-[#FAF7F2] border border-[#E6DDD0] text-xs font-mono text-[#102E46] focus:outline-none focus:border-[#102E46]';
const DEFAULT_AMENITIES = AMENITIES_GALLERY.map(({ id, title, tag, description }) => ({
  id,
  title,
  tag,
  description
}));
const PKG_FIELDS = ['timeLabel', 'paxLabel', 'minPax', 'excessFeePerHead', 'extendedHourRate'];
const pkgNum =
  'w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#E6DDD0] font-mono font-semibold text-[#102E46]';

export default function BuilderTab({ onSignedOut, flash }) {
  const [saved, setSaved] = useState(null);
  const [settings, setSettings] = useState(null);
  const [packages, setPackages] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [photos, setPhotos] = useState({});
  const [busySlot, setBusySlot] = useState('');

  const fail = useCallback(
    (res) => {
      if (res.status === 401) onSignedOut(true);
      else if (res.error?.code === 'PHOTOS_UNAVAILABLE') {
        setError('Photo storage is not set up yet.');
      } else setError(errorText(res));
    },
    [onSignedOut]
  );

  useEffect(() => {
    let live = true;
    (async () => {
      const [s, p] = await Promise.all([api('/settings'), api('/packages')]);
      if (!live) return;
      const bad = [s, p].find((x) => !x.ok);
      if (bad) return fail(bad);
      const cfg = Object.fromEntries(SETTING_KEYS.map((k) => [k, s.data.items[k]]));
      cfg.amenities =
        Array.isArray(cfg.amenities) && cfg.amenities.length ? cfg.amenities : DEFAULT_AMENITIES;
      cfg.rooms = Array.isArray(cfg.rooms) ? cfg.rooms : [];
      setPhotos(s.data.items.site_photos || {});
      setSaved({ settings: cfg, packages: p.data.items });
      setSettings(cfg);
      setPackages(p.data.items);
    })();
    return () => {
      live = false;
    };
  }, [reload, fail]);

  const setPkg = (idx, patch) =>
    setPackages((list) => list.map((p, i) => (i === idx ? { ...p, ...patch } : p)));

  const replacePhoto = async (slot, file) => {
    if (busySlot) return;
    setBusySlot(slot);
    setError('');
    try {
      const blob = await shrinkPhoto(file);
      const res = await api(`/photos/${slot}`, { method: 'POST', body: blob });
      if (!res.ok) fail(res);
      else {
        setPhotos((p) => ({ ...p, [slot]: res.data.key }));
        flash('Photo updated on the website.');
      }
    } catch (e) {
      setError(
        e.message === 'TOO_LARGE'
          ? 'This photo is still too large after shrinking. Please choose a smaller one.'
          : "This photo can't be opened here. Please choose a JPEG or PNG."
      );
    }
    setBusySlot('');
  };

  const restorePhoto = async (slot) => {
    if (busySlot) return;
    setBusySlot(slot);
    setError('');
    const res = await api(`/photos/${slot}`, { method: 'DELETE' });
    if (!res.ok) fail(res);
    else {
      setPhotos((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== slot)));
      flash('Original photo restored.');
    }
    setBusySlot('');
  };

  const save = async () => {
    if (busy || !saved) return;
    setBusy(true);
    setError('');
    let failed = null;
    for (const key of SETTING_KEYS) {
      if (same(settings[key], saved.settings[key])) continue;
      const value =
        key === 'rooms'
          ? settings.rooms.map((r) => ({
              ...r,
              beds: (r.beds ?? []).filter((s) => s.trim()),
              features: (r.features ?? []).filter((s) => s.trim())
            }))
          : settings[key];
      const res = await api('/settings', { method: 'PUT', body: { key, value } });
      if (!res.ok) {
        failed = res;
        break;
      }
    }
    const changed = packages.filter((p, i) => !same(p, saved.packages[i]));
    if (!failed && changed.length) {
      const packagesBody = changed.map((p) => ({
        id: p.id,
        name: p.name,
        weekdayRate: p.weekdayRate,
        weekendRate: p.weekendRate,
        maxPax: p.maxPax,
        includedRooms: p.includedRooms,
        ...Object.fromEntries(PKG_FIELDS.map((k) => [k, p[k]]))
      }));
      const res = await api('/packages', { method: 'PUT', body: { packages: packagesBody } });
      if (!res.ok) failed = res;
    }
    setBusy(false);
    if (failed) fail(failed);
    else flash('Website Builder changes saved and live on the website.');
    setReload((n) => n + 1);
  };

  if (!settings) {
    return error ? (
      <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-semibold">
        {error}
      </div>
    ) : null;
  }

  const pay = settings.payment_accounts || {};
  const setPay = (patch) => setSettings({ ...settings, payment_accounts: { ...pay, ...patch } });

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-semibold">
          {error}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-4 forts-surface p-5 sm:p-6 rounded-3xl">
        <div>
          <span className="font-mono text-xs text-[#9E7D4E]">Live Resort CMS</span>
          <h2 className="text-2xl font-brand-serif font-medium text-[#102E46] mt-0.5">
            Website Content &amp; Rate Builder
          </h2>
          <p className="text-xs text-[#102E46]/65 max-w-2xl mt-0.5">
            Edit rates, packages, extra room prices, photos, room and amenity descriptions, the
            announcement banner, and payment accounts—then click Save to publish immediately.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={save}
          className="px-5 py-3 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] text-xs sm:text-sm font-semibold flex items-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4 text-[#C2A06B]" />}
          <span>{busy ? 'Publishing…' : 'Save & Publish to Website'}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="forts-surface rounded-3xl p-6 space-y-3">
          <h3 className="text-lg font-brand-serif font-medium text-[#102E46]">
            Announcement Bar &amp; Extra Room Prices
          </h3>
          <div>
            <label className="block text-xs font-semibold text-[#102E46] mb-1">
              Main Highlight Text
            </label>
            <input
              type="text"
              aria-label="Main Highlight Text"
              value={settings.banner?.highlight || ''}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  banner: { ...settings.banner, highlight: e.target.value }
                })
              }
              className={inputCls}
            />
          </div>
          <p className="text-xs font-semibold text-[#102E46] pt-1">
            Extra Room Prices (₱ per room per night)
          </p>
          <p className="text-[11px] text-[#102E46]/60 -mt-2">
            Rooms a package includes are free; guests can add any other room at this price.
          </p>
          {settings.rooms.map((room, idx) => (
            <div key={room.id}>
              <label className="block text-xs font-semibold text-[#102E46] mb-1">{room.name}</label>
              <input
                type="number"
                min="0"
                aria-label={`${room.name}: extra room price per night`}
                value={room.addonPrice ?? ''}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    rooms: settings.rooms.map((r, i) =>
                      i === idx ? { ...r, addonPrice: Number(e.target.value || 0) } : r
                    )
                  })
                }
                className={`${inputCls} font-mono font-semibold`}
              />
            </div>
          ))}
        </div>

        <div className="forts-surface rounded-3xl p-6 space-y-3">
          <h3 className="text-lg font-brand-serif font-medium text-[#102E46]">
            GCash &amp; BDO Payment Accounts
          </h3>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#102E46] mb-1">GCash #</label>
              <input
                type="text"
                aria-label="GCash number"
                value={pay.gcashNumber || ''}
                onChange={(e) =>
                  setPay({
                    gcashNumber: e.target.value,
                    gcashCopyValue: e.target.value.replace(/\D/g, '')
                  })
                }
                className={payInput}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#102E46] mb-1">BDO #</label>
              <input
                type="text"
                aria-label="BDO account number"
                value={pay.bdoNumber || ''}
                onChange={(e) =>
                  setPay({
                    bdoNumber: e.target.value,
                    bdoCopyValue: e.target.value.replace(/\D/g, '')
                  })
                }
                className={payInput}
              />
            </div>
          </div>
        </div>
      </div>

      <BuilderPhotos
        settings={settings}
        setSettings={setSettings}
        photos={photos}
        onReplace={replacePhoto}
        onRestore={restorePhoto}
        busySlot={busySlot}
      />

      <div className="forts-surface rounded-3xl p-6 space-y-4">
        <h3 className="text-lg font-brand-serif font-medium text-[#102E46]">
          Packages, Rates &amp; Guest Capacities
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {packages.map((pkg, idx) => (
            <div
              key={pkg.id}
              className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E6DDD0] space-y-2.5 text-xs"
            >
              <input
                type="text"
                aria-label="Package name"
                value={pkg.name}
                onChange={(e) => setPkg(idx, { name: e.target.value })}
                className="w-full font-semibold text-sm text-[#102E46] bg-white px-3 py-1.5 rounded-xl border border-[#E6DDD0]"
              />
              <div className="grid grid-cols-2 gap-2">
                {[
                  ['timeLabel', 'Time label'],
                  ['paxLabel', 'Guests label']
                ].map(([k, lbl]) => (
                  <div key={k}>
                    <label className="block text-[11px] font-medium text-[#102E46]/65 mb-0.5">
                      {lbl}
                    </label>
                    <input
                      aria-label={`${pkg.name}: ${lbl}`}
                      type="text"
                      value={pkg[k] ?? ''}
                      onChange={(e) => setPkg(idx, { [k]: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#E6DDD0] text-[#102E46]"
                    />
                  </div>
                ))}
              </div>
              {!pkg.isEvent && (
                <>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-[#102E46]/65 mb-0.5">
                        Weekday ₱
                      </label>
                      <input
                        aria-label={`${pkg.name}: Weekday ₱`}
                        type="number"
                        value={pkg.weekdayRate}
                        onChange={(e) => setPkg(idx, { weekdayRate: Number(e.target.value) })}
                        className={pkgNum}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#102E46]/65 mb-0.5">
                        Wknd/Hol ₱
                      </label>
                      <input
                        aria-label={`${pkg.name}: Wknd/Hol ₱`}
                        type="number"
                        value={pkg.weekendRate}
                        onChange={(e) => setPkg(idx, { weekendRate: Number(e.target.value) })}
                        className={pkgNum}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#102E46]/65 mb-0.5">
                        Max Pax
                      </label>
                      <input
                        aria-label={`${pkg.name}: Max Pax`}
                        type="number"
                        value={pkg.maxPax}
                        onChange={(e) => setPkg(idx, { maxPax: Number(e.target.value) })}
                        className={pkgNum}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      ['minPax', 'Min Pax'],
                      ['excessFeePerHead', 'Excess ₱/head'],
                      ['extendedHourRate', 'Extra hour ₱']
                    ].map(([k, lbl]) => (
                      <div key={k}>
                        <label className="block text-[11px] font-medium text-[#102E46]/65 mb-0.5">
                          {lbl}
                        </label>
                        <input
                          aria-label={`${pkg.name}: ${lbl}`}
                          type="number"
                          value={pkg[k] ?? ''}
                          onChange={(e) => setPkg(idx, { [k]: Number(e.target.value) })}
                          className={pkgNum}
                        />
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
                className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-[#E6DDD0] text-[#102E46]/80"
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
