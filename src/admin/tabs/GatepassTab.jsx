import { useState, useEffect, useRef } from 'react';
import { Camera, Minus, Plus } from 'lucide-react';
import Req from '../../components/Req.jsx';
import { api } from '../../api/client.js';
import { errorText } from '../lib/portal.js';
import { formatPHP } from '../../utils/dateUtils.js';
import { REJECT_REASONS, outstandingOf, rejectReason } from '../lib/bookings.js';
import PrepNotes from '../PrepNotes.jsx';

const noticeCls =
  'p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold';
const GREEN = {
  box: 'bg-emerald-50 border-emerald-300 text-emerald-900',
  title: 'Valid: OK to admit',
  sub: "Booked · inside today's entry window"
};
const AMBER = 'bg-amber-50 border-amber-300 text-amber-900';
const ROSE = 'bg-rose-50 border-rose-300 text-rose-900';
const atTime = (iso) =>
  new Date(iso).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
const slot = (d, t) => `${d}${t ? ` · ${t}` : ''}`;

function banner(r) {
  const { verdict, admission, window: w } = r;
  switch (verdict) {
    case 'OK':
      return GREEN;
    case 'ALREADY_ADMITTED':
      return {
        box: AMBER,
        title: 'Already admitted',
        sub: `Admitted by ${admission.staffUsername} at ${atTime(admission.at)} · ${
          admission.guestsAdmitted
        } guests`
      };
    case 'OUTSIDE_WINDOW':
      return {
        box: AMBER,
        title: 'Not valid today',
        sub: `Entry opens ${w ? atTime(w.opensAt) : '2 hours before check-in'} and closes ${
          w ? atTime(w.closesAt) : 'at check-out'
        }.`
      };
    case 'NOT_FOUND':
      return {
        box: AMBER,
        title: 'Code not found',
        sub: 'This code does not match any booking.'
      };
    case 'CANCELLED':
      return { box: ROSE, title: 'Booking cancelled', sub: 'This booking was cancelled.' };
    case 'EXPIRED':
      return {
        box: ROSE,
        title: 'Booking expired',
        sub: 'This booking expired before it was confirmed.'
      };
    case 'NOT_CONFIRMED':
      return {
        box: ROSE,
        title: 'Not confirmed',
        sub: 'This booking is still pending payment.'
      };
    default:
      return { box: AMBER, title: 'Cannot admit', sub: r.verdict };
  }
}

const fitGuests = (n) => Math.min(200, Math.max(1, Number.isFinite(n) ? n : 1));

export default function GatepassTab({
  session,
  onSignedOut,
  flash,
  initialCode = '',
  onInitialCodeUsed
}) {
  const [code, setCode] = useState(initialCode);
  const [result, setResult] = useState(null);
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
  const busyRef = useRef(false);

  useEffect(() => {
    if (initialCode) onInitialCodeUsed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fail = (res, set) => {
    if (res.status === 401) onSignedOut(true);
    else set(errorText(res));
  };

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
    if (!res) return undefined;
    if (!res.ok) return fail(res, setScanErr);
    setResult({ ...res.data, code: c });
    setGuests(fitGuests(res.data.booking?.guestCount));
    setAcceptErr('');
    setSheet(false);
    return undefined;
  };

  useEffect(() => {
    if (!scanning) return undefined;
    let scanner;
    let gone = false;
    (async () => {
      try {
        const { default: QrScanner } = await import('qr-scanner');
        if (gone) return;
        if (!(await QrScanner.hasCamera())) {
          setScanErr('No camera found. Type the code below.');
          setScanning(false);
          return;
        }
        scanner = new QrScanner(
          videoRef.current,
          (r) => {
            setScanning(false);
            setCode(r.data);
            validate(r.data);
          },
          {
            returnDetailedScanResult: true,
            highlightScanRegion: true,
            preferredCamera: camIdx >= 0 && cams[camIdx] ? cams[camIdx].id : 'environment'
          }
        );
        await scanner.start();
        if (gone) {
          scanner.destroy();
          return;
        }
        if (!cams.length) setCams(await QrScanner.listCameras());
      } catch (err) {
        if (gone) return;
        const m = String(err?.message || err);
        setScanErr(
          /not ?found|no camera/i.test(m)
            ? 'No camera found. Type the code below.'
            : 'Camera access was blocked. Allow it in the browser settings, or type the code below.'
        );
        setScanning(false);
      }
    })();
    return () => {
      gone = true;
      scanner?.destroy();
    };
  }, [scanning, camIdx]); // eslint-disable-line react-hooks/exhaustive-deps

  const startScan = () => {
    setScanErr('');
    setScanning(true);
  };
  const switchCamera = () => setCamIdx((i) => (i + 1) % cams.length);

  const accept = async () => {
    setAcceptErr('');
    const res = await send('/gatepass/accept', {
      code: result.code,
      guestsAdmitted: fitGuests(parseInt(guests, 10))
    });
    if (!res) return undefined;
    if (!res.ok) return fail(res, setAcceptErr);
    flash(
      `Admitted ${res.data.admission.guestsAdmitted} guests · ${res.data.booking.reference}`
    );
    setResult(null);
    setCode('');
    return undefined;
  };

  const reject = async (e) => {
    e.preventDefault();
    setRejectErr('');
    const res = await send('/gatepass/reject', {
      code: result.code,
      reason: rejectReason(chip, details)
    });
    if (!res) return undefined;
    if (!res.ok) return fail(res, setRejectErr);
    flash(`Turned away · ${res.data.reference || result.code}`);
    setSheet(false);
    setResult(null);
    setCode('');
    setDetails('');
    setChip(REJECT_REASONS[0]);
    return undefined;
  };

  const field = 'px-3.5 py-2.5 rounded-xl bg-white border border-[#E6DDD0] text-base text-[#102E46]';

  if (result) {
    const b = result.booking;
    const ban = banner(result);
    const due = b ? outstandingOf(b) : null;
    const can = (p) => session.permissions.includes(p);
    const step = (d) => setGuests(fitGuests((parseInt(guests, 10) || 0) + d));
    return (
      <div className="max-w-md mx-auto space-y-4 animate-step-enter">
        <div className={`rounded-2xl border p-4 ${ban.box}`}>
          <p className="text-lg font-brand-serif font-semibold">{ban.title}</p>
          <p className="text-xs font-medium mt-0.5">{ban.sub}</p>
        </div>
        {b && (
          <section className="forts-surface rounded-3xl p-5 grid grid-cols-2 gap-3 text-xs tabular-nums">
            <div>
              <p className="text-[#102E46]/60">Reference</p>
              <p className="font-mono font-semibold text-[#102E46] mt-0.5">{b.reference}</p>
            </div>
            <div>
              <p className="text-[#102E46]/60">Guest</p>
              <p className="font-semibold text-[#102E46] mt-0.5">{b.guestName}</p>
            </div>
            <div>
              <p className="text-[#102E46]/60">Package</p>
              <p className="font-semibold text-[#102E46] mt-0.5">{b.packageName}</p>
            </div>
            <div>
              <p className="text-[#102E46]/60">Booked guests</p>
              <p className="font-semibold text-[#102E46] mt-0.5">{b.guestCount} pax</p>
            </div>
            <div>
              <p className="text-[#102E46]/60">Check-in</p>
              <p className="font-semibold text-[#102E46] mt-0.5">
                {slot(b.checkInDate, b.checkInTime)}
              </p>
            </div>
            <div>
              <p className="text-[#102E46]/60">Check-out</p>
              <p className="font-semibold text-[#102E46] mt-0.5">
                {slot(b.checkOutDate, b.checkOutTime)}
              </p>
            </div>
            {due > 0 && (
              <div className="col-span-2 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 text-amber-900 font-semibold">
                Balance to collect: <span className="font-mono">{formatPHP(due)}</span>
              </div>
            )}
            <PrepNotes prep={b.prep} className="col-span-2 mt-0" />
          </section>
        )}
        {result.verdict === 'OK' && (
          <>
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#102E46]">
              <span>
                Guests arriving now (actual headcount)
                <Req />
              </span>
              <span className="flex items-center gap-2.5">
                <button
                  type="button"
                  aria-label="Fewer guests"
                  onClick={() => step(-1)}
                  className="w-11 h-11 rounded-full border border-[#E6DDD0] bg-white hover:bg-[#F4EFE6] text-[#102E46] flex items-center justify-center cursor-pointer"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={200}
                  value={guests}
                  onChange={(e) => {
                    const n = parseInt(e.target.value, 10);
                    setGuests(Number.isFinite(n) ? Math.min(200, Math.max(0, n)) : '');
                  }}
                  className="flex-1 min-w-0 p-2.5 rounded-2xl border border-[#E6DDD0] bg-white font-mono text-xl font-semibold text-center text-[#102E46] tabular-nums"
                />
                <button
                  type="button"
                  aria-label="More guests"
                  onClick={() => step(1)}
                  className="w-11 h-11 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] flex items-center justify-center cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </span>
            </label>
            {!(parseInt(guests, 10) >= 1) && (
              <p className="text-xs font-semibold text-amber-800">
                Enter how many guests are arriving.
              </p>
            )}
            {can('gatepass.accept') && (
              <button
                type="button"
                disabled={busy || !(parseInt(guests, 10) >= 1)}
                onClick={accept}
                className="w-full py-3.5 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold cursor-pointer disabled:opacity-50 shadow-sm"
              >
                {busy ? 'Admitting…' : 'Accept Admission'}
              </button>
            )}
            {acceptErr && <div className={noticeCls}>{acceptErr}</div>}
          </>
        )}
        {can('gatepass.reject') && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setRejectErr('');
              setSheet(true);
            }}
            className="w-full py-3 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-50"
          >
            Reject…
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setResult(null);
            setCode('');
          }}
          className="w-full text-xs font-semibold text-[#3C6E91] hover:text-[#102E46] py-1 cursor-pointer"
        >
          Scan another pass
        </button>

        {sheet && (
          <div className="fixed inset-0 z-50 flex items-end bg-[#0C2235]/55 backdrop-blur-sm">
            <form
              aria-label="Turn guests away"
              onSubmit={reject}
              className="w-full max-w-md mx-auto forts-glass-panel rounded-t-3xl p-6 space-y-3.5 max-h-[90vh] overflow-y-auto animate-step-enter text-[#102E46]"
            >
              <div>
                <h2 className="font-brand-serif text-2xl font-medium text-[#102E46]">
                  Turn guests away
                </h2>
                <p className="text-xs text-[#102E46]/65 mt-0.5">
                  Records who, when, and why. Does not cancel the booking.
                </p>
              </div>
              <fieldset className="flex flex-wrap gap-1.5">
                <legend className="pb-1.5 text-xs font-semibold text-[#102E46]">Reason</legend>
                {REJECT_REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={chip === r}
                    onClick={() => setChip(r)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer ${
                      chip === r
                        ? 'bg-[#102E46] border-[#102E46] text-[#FAF7F2]'
                        : 'bg-[#FAF7F2] border-[#E6DDD0] text-[#102E46]'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </fieldset>
              <label className="flex flex-col gap-1 text-xs font-semibold text-[#102E46]">
                Details
                <textarea
                  rows={2}
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  maxLength={400}
                  className={`${field} text-sm font-normal resize-none`}
                />
              </label>
              {rejectErr && <div className={noticeCls}>{rejectErr}</div>}
              <button
                type="submit"
                disabled={busy}
                className="w-full py-3.5 rounded-full bg-rose-700 hover:bg-rose-800 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Recording…' : 'Turn away & record'}
              </button>
              <button
                type="button"
                onClick={() => setSheet(false)}
                className="w-full text-xs font-semibold text-[#3C6E91] hover:text-[#102E46] py-1 cursor-pointer"
              >
                Go back
              </button>
            </form>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto forts-surface rounded-3xl p-6 space-y-4">
      <div>
        <span className="font-mono text-xs text-[#9E7D4E]">Gate Check-In</span>
        <h2 className="text-2xl font-brand-serif font-medium text-[#102E46] mt-0.5">
          Scan or Enter Gate Pass
        </h2>
      </div>

      {scanning ? (
        <>
          <div className="h-72 rounded-2xl bg-[#0C2235] relative overflow-hidden border border-[#E6DDD0]">
            <video ref={videoRef} muted playsInline className="w-full h-full object-cover" />
            <p className="absolute bottom-3 inset-x-0 text-center text-xs text-[#FAF7F2]/90">
              Point the camera at the guest&apos;s QR code
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setScanning(false)}
              className="flex-1 py-3 rounded-full bg-[#102E46] text-[#FAF7F2] text-xs sm:text-sm font-semibold cursor-pointer"
            >
              Stop camera
            </button>
            {cams.length > 1 && (
              <button
                type="button"
                onClick={switchCamera}
                className="flex-1 py-3 rounded-full bg-white border border-[#E6DDD0] text-[#102E46] text-xs sm:text-sm font-semibold cursor-pointer"
              >
                Switch camera
              </button>
            )}
          </div>
        </>
      ) : (
        <button
          type="button"
          onClick={startScan}
          className="w-full py-3.5 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <Camera className="w-4 h-4 text-[#C2A06B]" />
          <span>Scan QR Pass</span>
        </button>
      )}
      {scanErr && <div className={noticeCls}>{scanErr}</div>}
      <div className="flex items-center gap-2.5 text-[#9E7D4E] font-mono text-xs">
        <span className="flex-1 h-px bg-[#E6DDD0]" />
        <span>or type reference</span>
        <span className="flex-1 h-px bg-[#E6DDD0]" />
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          validate(code);
        }}
        className="space-y-3.5"
      >
        <label className="flex flex-col gap-1.5 text-xs font-semibold text-[#102E46]">
          <span>
            Booking reference
            <Req />
          </span>
          <input
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoCapitalize="characters"
            autoComplete="off"
            placeholder="FORTS-123456"
            className="px-4 py-3 rounded-2xl bg-[#FAF7F2] border border-[#E6DDD0] font-mono text-lg font-semibold tracking-wider text-[#102E46] focus:outline-none focus:border-[#102E46]"
          />
        </label>
        <button
          type="submit"
          disabled={busy}
          className="w-full py-3.5 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
        >
          {busy ? 'Checking…' : 'Validate'}
        </button>
      </form>
      <p className="text-[11px] text-[#102E46]/60 leading-relaxed">
        The camera only starts when you tap Scan. If camera access is blocked, enter the reference
        code above.
      </p>
    </div>
  );
}
