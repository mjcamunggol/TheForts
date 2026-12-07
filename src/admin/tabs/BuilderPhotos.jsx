import { ROOMS_DATA, SITE_IMAGES } from '../../data/bookingData.js';
import { AMENITIES_GALLERY } from '../../data/siteContent.js';
import { photoUrl } from '../../../functions/lib/sitePhotos.js';

const inputCls = 'w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm';

function PhotoCard({ slot, title, builtIn, sitePhotos, busySlot, onReplace, onRestore, children }) {
  const url = photoUrl(sitePhotos, slot);
  const busy = busySlot === slot;
  return (
    <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E6DBC8] space-y-2.5 text-xs">
      <h4 className="font-bold text-sm text-[#0B3553]">{title}</h4>
      <img src={url || builtIn} alt={title} className="w-full h-36 object-cover rounded-xl border border-slate-200" />
      <div className="flex flex-wrap items-center gap-2">
        <label className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 font-bold text-[#0B3553] cursor-pointer">
          {busy ? 'Working...' : 'Replace photo'}
          <input
            type="file"
            accept="image/*"
            disabled={busy}
            className="sr-only"
            onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) onReplace(slot, f); }}
          />
        </label>
        {url && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onRestore(slot)}
            className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 font-bold text-slate-600 cursor-pointer disabled:opacity-50"
          >
            Use original
          </button>
        )}
      </div>
      {children}
    </div>
  );
}

const field = (label, value, onChange, max) => (
  <div key={label}>
    <label className="block text-[10px] font-bold text-slate-500">{label}</label>
    <input type="text" aria-label={label} maxLength={max} value={value ?? ''} onChange={(e) => onChange(e.target.value)} className={inputCls} />
  </div>
);

// One line per item (bed chips, checklist). Blank lines are kept while typing and dropped on save.
const lines = (label, value, onChange, rows) => (
  <div key={label}>
    <label className="block text-[10px] font-bold text-slate-500">{label}</label>
    <textarea aria-label={label} rows={rows} value={(value ?? []).join('\n')} onChange={(e) => onChange(e.target.value.split('\n'))} className={inputCls} />
  </div>
);

export default function BuilderPhotos({ settings, setSettings, photos, onReplace, onRestore, busySlot }) {
  const common = { sitePhotos: photos, busySlot, onReplace, onRestore };
  const patch = (key, id, p) => setSettings({ ...settings, [key]: settings[key].map((x) => (x.id === id ? { ...x, ...p } : x)) });
  return (
    <div className="bg-white rounded-3xl border border-[#E6DBC8] p-6 space-y-4">
      <h3 className="text-base font-bold text-[#0B3553]">Photos &amp; Text</h3>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <PhotoCard slot="cover" title="Cover photo" builtIn={SITE_IMAGES.heroBackground} {...common} />
      </div>
      <h4 className="text-sm font-bold text-[#0B3553]">Rooms</h4>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {settings.rooms.map((r) => {
          const base = ROOMS_DATA.find((x) => x.id === r.id);
          return (
            <PhotoCard key={r.id} slot={r.id} title={r.name} builtIn={base?.localSrc} {...common}>
              {field('Name', r.name, (v) => patch('rooms', r.id, { name: v }), 200)}
              {field('Subtitle', r.subtitle, (v) => patch('rooms', r.id, { subtitle: v }), 200)}
              {field('Tagline', r.tagline, (v) => patch('rooms', r.id, { tagline: v }), 200)}
              {field('Capacity', r.capacity, (v) => patch('rooms', r.id, { capacity: v }), 200)}
              {lines('Beds (one per line, e.g. 1 Queen Bed)', r.beds, (v) => patch('rooms', r.id, { beds: v }), 2)}
              {field('Bathroom', r.cr, (v) => patch('rooms', r.id, { cr: v }), 80)}
              {lines('Included (one per line)', r.features, (v) => patch('rooms', r.id, { features: v }), 4)}
              {field('Bottom note', r.extraMattressNote, (v) => patch('rooms', r.id, { extraMattressNote: v }), 200)}
            </PhotoCard>
          );
        })}
      </div>
      <h4 className="text-sm font-bold text-[#0B3553]">Amenities</h4>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {settings.amenities.map((a) => {
          const base = AMENITIES_GALLERY.find((x) => x.id === a.id);
          return (
            <PhotoCard key={a.id} slot={a.id} title={a.title} builtIn={base?.localSrc} {...common}>
              {field('Title', a.title, (v) => patch('amenities', a.id, { title: v }), 80)}
              {field('Tag', a.tag, (v) => patch('amenities', a.id, { tag: v }), 80)}
              <div>
                <label className="block text-[10px] font-bold text-slate-500">Description</label>
                <textarea aria-label="Description" rows={3} maxLength={500} value={a.description ?? ''} onChange={(e) => patch('amenities', a.id, { description: e.target.value })} className={inputCls} />
              </div>
            </PhotoCard>
          );
        })}
      </div>
    </div>
  );
}
