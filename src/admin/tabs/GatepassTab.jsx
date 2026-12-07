import { useState, useEffect, useRef } from 'react';
import Req from '../../components/Req.jsx';
import { api } from '../../api/client.js';
import { errorText } from '../lib/portal.js';
import { formatPHP } from '../../utils/dateUtils.js';
import { REJECT_REASONS, outstandingOf, rejectReason } from '../lib/bookings.js';
import PrepNotes from '../PrepNotes.jsx';

const noticeCls = 'p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold';
const GREEN = { box: 'bg-emerald-100 border-emerald-300 text-emerald-800', title: 'Valid: OK to admit', sub: "Booked · inside today's entry window" };
const AMBER = 'bg-amber-100 border-amber-300 text-amber-800';
const ROSE = 'bg-rose-100 border-rose-300 text-rose-800';
const atTime = (iso) => new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const slot = (d, t) => `${d}${t ? ` · ${t}` : ''}`;

function banner(r) {
  const { verdict, admission, window: w } = r;
  switch (verdict) {
    case 'OK': return GREEN;
    case 'ALREADY_ADMITTED': return { box: AMBER, title: 'Already admitted', sub: `Admitted by ${admission.staffUsername} at ${atTime(admission.at)} · ${admission.guestsAdmitted} guests` };
    case 'OUTSIDE_WINDOW': return { box: AMBER, title: 'Not valid today', sub: `Entry opens ${w ? atTime(w.opensAt) : '2 hours before check-in'} and closes ${w ? atTime(w.closesAt) : 'at check-out'}.` };
    case 'NOT_FOUND': return { box: AMBER, title: 'Code not found', sub: 'This code does not match any booking.' };
    case 'CANCELLED': return { box: ROSE, title: 'Booking cancelled', sub: 'This booking was cancelled.' };
    case 'EXPIRED': return { box: ROSE, title: 'Booking expired', sub: 'This booking expired before it was confirmed.' };
    case 'NOT_CONFIRMED': return { box: ROSE, title: 'Not confirmed', sub: 'This booking is still pending payment.' };
    default: return { box: AMBER, title: 'Cannot admit', sub: r.verdict };
  }
}

const fitGuests = (n) => Math.min(200, Math.max(1, Number.isFinite(n) ? n : 1));

export default function GatepassTab({ session, onSignedOut, flash, initialCode = '', onInitialCodeUsed }) {
  const [code, setCode] = useState(initialCode);
  const [result, setResult] = useState(null); // {verdict, booking, admission, window, code}
  const [scanning, setScanning] = useState(false);
  const [cams, setCams] = useState([]);
  const [camIdx, setCamIdx] = useState(-1);
  const [scanErr, setScanErr] = useState('');
  const [guests, setGuests] = useState(1);
  const [acceptErr, setAcceptErr] = useState('');
  const [sheet, setSheet] = useState(false);
  const [chip, setChip] = useState(REJECT_REASONS[0]);
  const [details, setDetails] = useState('');
  const [rejectErr, setRejectErr] = useState('');
  const [busy, setBusy] = useState(false);
  const videoRef = useRef(null);
  const busyRef = useRef(false); // sync guard: state alone lets two fast taps through

  // The code box is pre-filled once; later visits must not show a stale code.
  useEffect(() => { if (initialCode) onInitialCodeUsed?.(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const fail = (res, set) => {
    if (res.status === 401) onSignedOut(true);
    else set(errorText(res));
  };

  // One in-flight request at a time; returns the response, or null if one was already running.
  const send = async (path, body) => {
    if (busyRef.current) return null;
    busyRef.current = true;
    setBusy(true);
    const res = await api(path, { method: 'POST', body });
    busyRef.current = false;
    setBusy(false);
    return res;
  };

  const validate = async (raw) => {
    const c = raw.trim();
    if (!c) return setScanErr('Enter or scan a booking reference.');
    setScanErr('');
    const res = await send('/gatepass/validate', { code: c });
    if (!res) return;
    if (!res.ok) return fail(res, setScanErr);
    setResult({ ...res.data, code: c });
    setGuests(fitGuests(res.data.booking?.guestCount));
    setAcceptErr('');
    setSheet(false);
  };

  // The camera runs only while `scanning`; cleanup stops and destroys it on Stop, on a scan, and on unmount.
  useEffect(() => {
    if (!scanning) return undefined;
    let scanner;
    let gone = false;
    (async () => {
      try {
        const { default: QrScanner } = await import('qr-scanner');
        if (gone) return;
        if (!(await QrScanner.hasCamera())) { setScanErr('No camera found. Type the code below.'); setScanning(false); return; }
        scanner = new QrScanner(videoRef.current, (r) => { setScanning(false); setCode(r.data); validate(r.data); }, {
          returnDetailedScanResult: true,
          highlightScanRegion: true,
          preferredCamera: camIdx >= 0 && cams[camIdx] ? cams[camIdx].id : 'environment',
        });
        await scanner.start();
        if (gone) { scanner.destroy(); return; }
        if (!cams.length) setCams(await QrScanner.listCameras());
      } catch (err) {
        if (gone) return;
        const m = String(err?.message || err);
        setScanErr(/not ?found|no camera/i.test(m) ? 'No camera found. Type the code below.' : 'Camera access was blocked. Allow it in the browser settings, or type the code below.');
        setScanning(false);
      }
    })();
    return () => { gone = true; scanner?.destroy(); };
  }, [scanning, camIdx]); // eslint-disable-line react-hooks/exhaustive-deps

  const startScan = () => { setScanErr(''); setScanning(true); };
  const switchCamera = () => setCamIdx((i) => (i + 1) % cams.length);

  const accept = async () => {
    setAcceptErr('');
    const res = await send('/gatepass/accept', { code: result.code, guestsAdmitted: fitGuests(parseInt(guests, 10)) });
    if (!res) return;
    if (!res.ok) return fail(res, setAcceptErr);
    flash(`Admitted ${res.data.admission.guestsAdmitted} guests · ${res.data.booking.reference}`);
    setResult(null);
    setCode('');
  };

  const reject = async (e) => {
    e.preventDefault();
    setRejectErr('');
    const res = await send('/gatepass/reject', { code: result.code, reason: rejectReason(chip, details) });
    if (!res) return;
    if (!res.ok) return fail(res, setRejectErr);
    flash(`Turned away · ${res.data.reference || result.code}`);
    setSheet(false);
    setResult(null);
    setCode('');
    setDetails('');
    setChip(REJECT_REASONS[0]);
  };

  const field = 'px-3 py-2.5 rounded-xl bg-white border border-slate-200 text-base';

  if (result) {
    const b = result.booking;
    const ban = banner(result);
    const due = b ? outstandingOf(b) : null;
    const can = (p) => session.permissions.includes(p);
    const step = (d) => setGuests(fitGuests((parseInt(guests, 10) || 0) + d));
    return (
      <div className="max-w-md mx-auto space-y-3">
        <div className={`rounded-2xl border p-4 ${ban.box}`}>
          <p className="text-lg font-extrabold">{ban.title}</p>
          <p className="text-xs font-semibold mt-0.5">{ban.sub}</p>
        </div>
        {b && (
          <section className="bg-white rounded-3xl border border-[#E6DBC8] p-4 grid grid-cols-2 gap-3 text-xs">
            <div><p className="text-slate-500">Reference</p><p className="font-mono font-extrabold text-[#0B3553]">{b.reference}</p></div>
            <div><p className="text-slate-500">Guest</p><p className="font-bold">{b.guestName}</p></div>
            <div><p className="text-slate-500">Package</p><p className="font-bold">{b.packageName}</p></div>
            <div><p className="text-slate-500">Booked guests</p><p className="font-bold">{b.guestCount} pax</p></div>
            <div><p className="text-slate-500">Check-in</p><p className="font-bold">{slot(b.checkInDate, b.checkInTime)}</p></div>
            <div><p className="text-slate-500">Check-out</p><p className="font-bold">{slot(b.checkOutDate, b.checkOutTime)}</p></div>
            {due > 0 && <div className="col-span-2 bg-amber-100 rounded-xl px-3 py-2 text-amber-800 font-extrabold">Balance to collect: {formatPHP(due)}</div>}
            <PrepNotes prep={b.prep} className="col-span-2 mt-0" />
          </section>
        )}
        {result.verdict === 'OK' && (
          <>
            <label className="flex flex-col gap-1 text-xs font-bold text-[#0B3553]"><span>Guests arriving now (actual headcount)<Req /></span>
              <span className="flex items-center gap-2.5">
                <button type="button" aria-label="Fewer guests" onClick={() => step(-1)} className="w-11 h-11 rounded-xl border border-[#E6DBC8] bg-white text-xl text-[#0B3553] cursor-pointer">−</button>
                <input type="number" inputMode="numeric" min={1} max={200} value={guests} onChange={(e) => { const n = parseInt(e.target.value, 10); setGuests(Number.isFinite(n) ? Math.min(200, Math.max(0, n)) : ''); }}
                  className="flex-1 min-w-0 p-2.5 rounded-xl border border-slate-200 bg-white text-xl font-extrabold text-center text-[#0B3553]" />
                <button type="button" aria-label="More guests" onClick={() => step(1)} className="w-11 h-11 rounded-xl bg-[#0B3553] text-xl text-white cursor-pointer">+</button>
              </span>
            </label>
            {!(parseInt(guests, 10) >= 1) && <p className="text-xs font-bold text-amber-800">Enter how many guests are arriving.</p>}
            {can('gatepass.accept') && <button type="button" disabled={busy || !(parseInt(guests, 10) >= 1)} onClick={accept} className="w-full p-4 rounded-xl bg-emerald-700 text-white text-base font-extrabold cursor-pointer disabled:opacity-50">
              {busy ? 'Admitting…' : 'Accept Admission'}
            </button>}
            {acceptErr && <div className={noticeCls}>{acceptErr}</div>}
          </>
        )}
        {can('gatepass.reject') && <button type="button" disabled={busy} onClick={() => { setRejectErr(''); setSheet(true); }}
          className="w-full p-3 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-sm font-bold cursor-pointer disabled:opacity-50">Reject…</button>}
        <button type="button" onClick={() => { setResult(null); setCode(''); }} className="w-full text-xs font-bold text-[#1D5B8C] cursor-pointer">Scan another</button>

        {sheet && (
          <div className="fixed inset-0 z-50 flex items-end bg-[#0B3553]/45">
            <form aria-label="Turn guests away" onSubmit={reject} className="w-full max-w-md mx-auto bg-white rounded-t-3xl p-5 space-y-3 shadow-2xl max-h-[90vh] overflow-y-auto">
              <div>
                <h2 className="font-brand-serif text-2xl font-bold text-[#0B3553]">Turn guests away</h2>
                <p className="text-xs text-slate-500 mt-0.5">This records who, when and why. It does not cancel the booking.</p>
              </div>
              <fieldset className="flex flex-wrap gap-1.5">
                <legend className="pb-1.5 text-xs font-bold text-[#0B3553]">Reason</legend>
                {REJECT_REASONS.map((r) => (
                  <button key={r} type="button" aria-pressed={chip === r} onClick={() => setChip(r)}
                    className={`px-3 py-2 rounded-full text-xs font-bold border cursor-pointer ${chip === r ? 'bg-[#0B3553] border-[#0B3553] text-white' : 'bg-[#FAF8F5] border-[#E6DBC8] text-[#0B3553]'}`}>{r}</button>
                ))}
              </fieldset>
              <label className="flex flex-col gap-1 text-xs font-bold text-[#0B3553]">Details
                <textarea rows={2} value={details} onChange={(e) => setDetails(e.target.value)} maxLength={400} className={`${field} text-sm font-normal resize-none bg-slate-50`} />
              </label>
              {rejectErr && <div className={noticeCls}>{rejectErr}</div>}
              <button type="submit" disabled={busy} className="w-full p-3.5 rounded-xl bg-rose-700 text-white text-sm font-extrabold cursor-pointer disabled:opacity-50">
                {busy ? 'Recording…' : 'Turn away & record'}
              </button>
              <button type="button" onClick={() => setSheet(false)} className="w-full text-sm font-bold text-[#1D5B8C] cursor-pointer">Go back</button>
            </form>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto space-y-3.5">
      {scanning ? (
        <>
          <div className="h-72 rounded-3xl bg-slate-900 relative overflow-hidden">
            <video ref={videoRef} muted playsInline className="w-full h-full object-cover" />
            <p className="absolute bottom-3 inset-x-0 text-center text-xs text-slate-200">Point the camera at the guest's QR code</p>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => setScanning(false)} className="flex-1 p-3 rounded-xl bg-[#0B3553] text-white text-sm font-bold cursor-pointer">Stop camera</button>
            {cams.length > 1 && <button type="button" onClick={switchCamera} className="flex-1 p-3 rounded-xl bg-white border border-[#E6DBC8] text-[#0B3553] text-sm font-bold cursor-pointer">Switch camera</button>}
          </div>
        </>
      ) : (
        <button type="button" onClick={startScan} className="w-full p-3.5 rounded-xl bg-[#0B3553] text-white text-sm font-bold cursor-pointer">Scan</button>
      )}
      {scanErr && <div className={noticeCls}>{scanErr}</div>}
      <div className="flex items-center gap-2.5 text-[#8A6D3B] text-[11px] font-extrabold uppercase tracking-widest">
        <span className="flex-1 h-px bg-[#E6DBC8]" />or type the code<span className="flex-1 h-px bg-[#E6DBC8]" />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); validate(code); }} className="space-y-3.5">
        <label className="flex flex-col gap-1 text-xs font-bold text-[#0B3553]"><span>Booking reference<Req /></span>
          <input type="text" value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" autoComplete="off" placeholder="FORTS-123456"
            className="px-3.5 py-3 rounded-xl bg-white border border-slate-200 font-mono text-lg font-extrabold tracking-wider text-[#0B3553]" />
        </label>
        <button type="submit" disabled={busy} className="w-full p-3.5 rounded-xl bg-emerald-700 text-white text-sm font-extrabold cursor-pointer disabled:opacity-50">
          {busy ? 'Checking…' : 'Validate'}
        </button>
      </form>
      <p className="text-[11px] text-slate-500">The camera only starts when you tap Scan. If camera access is blocked, type the code instead.</p>
    </div>
  );
}
