import { useState, useEffect, useCallback, useRef } from 'react';
import Req from '../components/Req.jsx';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  FileCheck2,
  Loader2,
  QrCode,
  Search,
  ShieldCheck,
  Upload
} from 'lucide-react';
import QrCodeSvg from '../components/QrCodeSvg.jsx';
import { formatPHP } from '../utils/dateUtils.js';
import { api } from '../api/client.js';
import { compressToLimit, toTrackerBooking, trackerCodeFromSearch } from '../api/guest.js';
import { DEFAULT_PAYMENT_ACCOUNTS, hasBdoAccount } from '../data/siteContent.js';

async function encodeJpeg(bmp, maxSide, quality) {
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new Error('toBlob failed');
  return blob;
}

const blobToDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });

export default function GuestTrackerPage() {
  const initialRef = trackerCodeFromSearch(window.location.search);
  const [searchRef, setSearchRef] = useState(initialRef);
  const [booking, setBooking] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [loading, setLoading] = useState(Boolean(initialRef));
  const [paymentAccounts, setPaymentAccounts] = useState(DEFAULT_PAYMENT_ACCOUNTS);

  const [paymentRef, setPaymentRef] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('GCash');
  const [receiptFile, setReceiptFile] = useState(null);
  const [uploadNotice, setUploadNotice] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [uploading, setUploading] = useState(false);
  const uploadingRef = useRef(false);

  const [signerName, setSignerName] = useState('');
  const [agreedRules, setAgreedRules] = useState(false);
  const [waiverNotice, setWaiverNotice] = useState('');
  const [waiverError, setWaiverError] = useState('');
  const [signingWaiver, setSigningWaiver] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  const fetchBookingByRef = useCallback(async (code) => {
    const { ok, data, error } = await api('/public/track?code=' + encodeURIComponent(code));
    if (!ok) return { error: error.message };
    return { booking: toTrackerBooking(data) };
  }, []);

  const showResult = (res) => {
    if (res.booking) {
      setBooking(res.booking);
      setPaymentRef('');
      setSignerName(res.booking.waiver_signer_name || res.booking.guest_name || '');
    } else {
      setBooking(null);
      setErrorMsg(res.error);
    }
  };

  const lookupBooking = async (refToFind) => {
    const clean = String(refToFind || '').trim().toUpperCase();
    if (!clean) return;
    setLoading(true);
    setErrorMsg('');
    setUploadNotice('');
    setUploadError('');
    setWaiverNotice('');
    setWaiverError('');
    showResult(await fetchBookingByRef(clean));
    setLoading(false);
  };

  useEffect(() => {
    document.title = 'Booking Gate Pass & Tracker — The Forts Riverside';
    let cancelled = false;
    api('/public/bootstrap').then((res) => {
      if (!cancelled && res.ok && res.data?.siteConfig?.payment_accounts) {
        setPaymentAccounts({ ...DEFAULT_PAYMENT_ACCOUNTS, ...res.data.siteConfig.payment_accounts });
      }
    });
    if (initialRef) {
      fetchBookingByRef(initialRef).then((res) => {
        if (!cancelled) {
          showResult(res);
          setLoading(false);
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [initialRef, fetchBookingByRef]);

  const refreshBooking = async (code) => {
    const res = await fetchBookingByRef(code);
    if (res.booking) setBooking(res.booking);
  };

  const handleFileChange = (e) => {
    setReceiptFile(e.target.files?.[0] || null);
    setUploadError('');
  };

  const handleUploadReceipt = async (e) => {
    e.preventDefault();
    if (!booking || uploadingRef.current) return;
    setUploadNotice('');
    setUploadError('');

    if (!receiptFile) {
      setUploadError('Please attach your payment screenshot.');
      return;
    }
    uploadingRef.current = true;
    setUploading(true);
    try {
      let blob;
      let bmp;
      try {
        bmp = await createImageBitmap(receiptFile);
        blob = await compressToLimit((maxSide, q) => encodeJpeg(bmp, maxSide, q));
      } catch {
        setUploadError("We couldn't read that image. Please send a screenshot instead.");
        return;
      } finally {
        bmp?.close();
      }
      if (!blob) {
        setUploadError('This photo is too large. Please send a screenshot of the receipt instead.');
        return;
      }
      let image;
      try {
        image = await blobToDataUrl(blob);
      } catch {
        setUploadError("We couldn't read that image. Please send a screenshot instead.");
        return;
      }
      const { ok, status, error } = await api('/public/track/receipt', {
        method: 'POST',
        body: {
          code: booking.booking_id,
          image,
          method: paymentMethod === 'GCash' ? 'GCASH' : 'BDO',
          reference: paymentRef || undefined
        }
      });

      if (ok) {
        setUploadNotice('Payment proof uploaded. Our team has been alerted to verify your deposit.');
        setBooking((prev) => ({ ...prev, has_receipt: true }));
      } else {
        setUploadError(error.message);
        if (status === 404) refreshBooking(booking.booking_id);
      }
    } finally {
      uploadingRef.current = false;
      setUploading(false);
    }
  };

  const handleSignWaiver = async (e) => {
    e.preventDefault();
    if (!booking || !agreedRules || !signerName.trim() || signingWaiver) return;
    setWaiverNotice('');
    setWaiverError('');
    setSigningWaiver(true);

    const { ok, status, data, error } = await api('/public/track/waiver', {
      method: 'POST',
      body: { code: booking.booking_id, signerName: signerName.trim() }
    });
    setSigningWaiver(false);

    if (ok) {
      setWaiverNotice('Digital House Rules & Pool Safety Waiver signed.');
      setBooking((prev) => ({
        ...prev,
        waiver_signed_at: data.waiverSignedAt,
        waiver_signer_name: signerName.trim()
      }));
    } else {
      setWaiverError(error.message);
      if (status === 404 || status === 409) refreshBooking(booking.booking_id);
    }
  };

  const copyText = (val, key) => {
    navigator.clipboard?.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 2000);
  };

  const depositDone = booking && (booking.has_receipt || booking.raw_status === 'CONFIRMED');
  const waiverDone = Boolean(booking?.waiver_signed_at);
  const qrReady = booking?.raw_status === 'CONFIRMED' && Boolean(booking?.gatepass_code);

  return (
    <div className="forts-section-wash min-h-screen bg-white text-[#102E46] pb-16">
      {/* FLOATING LIQUID-GLASS TOP BAR */}
      <header className="sticky top-0 z-30 px-4 pt-3 sm:pt-4">
        <div className="max-w-2xl mx-auto forts-glass-light rounded-full px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3">
          <a
            href="/"
            className="inline-flex items-center gap-2 text-xs font-semibold text-[#102E46] hover:text-[#3C6E91]"
          >
            <ArrowLeft className="w-4 h-4 text-[#7A5E36]" />
            <span>Back to Resort Website</span>
          </a>
          <span className="tabular-nums text-xs font-medium text-[#7A5E36] inline-flex items-center gap-1.5">
            <QrCode className="w-3.5 h-3.5" />
            <span>Guest Gate Pass</span>
          </span>
        </div>
      </header>

      <div className="max-w-2xl mx-auto px-4 pt-6 space-y-6">
        <div className="forts-surface rounded-3xl p-6 sm:p-8">
          <span className="tabular-nums text-xs text-[#7A5E36]">The Forts Riverside</span>
          <h1 className="text-2xl sm:text-3xl font-brand-serif font-medium text-[#102E46] mt-1">
            Track Reservation, Upload Receipt &amp; Gate Pass
          </h1>
          <p className="text-xs sm:text-sm text-[#102E46]/80 mt-1.5 leading-relaxed">
            Enter your Reference ID (for example,{' '}
            <code className="tabular-nums font-semibold text-[#102E46]">FORTS-482910</code>) to check
            live status, submit your 50% deposit proof, or open your arrival QR pass.
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              lookupBooking(searchRef);
            }}
            className="mt-5 flex flex-col sm:flex-row gap-2.5"
          >
            <label htmlFor="tracker-ref" className="sr-only">
              Booking reference
            </label>
            <input
              id="tracker-ref"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={searchRef}
              onChange={(e) => setSearchRef(e.target.value.toUpperCase().trim())}
              placeholder="FORTS-123456"
              className="flex-1 px-4 py-3 rounded-full bg-[#F6F5F2] border border-[#E3DFD7] tabular-nums text-sm text-[#102E46] placeholder:text-[#102E46]/80 focus:outline-none focus:border-[#102E46]"
            />
            <button
              type="submit"
              disabled={loading || !searchRef.trim()}
              className="px-6 py-3 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              <span>{loading ? 'Checking…' : 'Find Booking'}</span>
            </button>
          </form>

          {errorMsg && (
            <div
              role="alert"
              className="mt-3 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-2xl p-3.5 space-y-1.5 animate-step-enter"
            >
              <p className="font-semibold">{errorMsg}</p>
              <p>
                References look like <span className="tabular-nums font-semibold">FORTS-482910</span>{' '}
                and are in your booking email (check spam too). Can&rsquo;t find it?{' '}
                <a
                  href={paymentAccounts.facebookUrl || 'https://www.facebook.com/theforts.ph/'}
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold underline underline-offset-2"
                >
                  Message us on Facebook
                </a>{' '}
                with your name and stay date and we&rsquo;ll look it up.
              </p>
            </div>
          )}
        </div>

        {booking && (
          <div className="space-y-6 animate-step-enter">
            {/* PRE-ARRIVAL STEP PROGRESS STRIP */}
            {booking.status !== 'Canceled' && booking.status !== 'Expired' && (
              <div className="forts-surface rounded-2xl p-3.5 grid grid-cols-3 gap-2 text-xs">
                {[
                  { label: '1. Deposit Proof', done: depositDone },
                  { label: '2. Safety Waiver', done: waiverDone },
                  { label: '3. QR Gate Pass', done: qrReady }
                ].map((step) => (
                  <div
                    key={step.label}
                    className={`px-3 py-2 rounded-xl flex items-center gap-1.5 font-medium ${
                      step.done
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-[#F6F5F2] text-[#102E46]/80 border border-[#E3DFD7]'
                    }`}
                  >
                    <span
                      className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                        step.done ? 'bg-emerald-600 text-white' : 'bg-[#E6DDD0] text-[#102E46]/80'
                      }`}
                    >
                      {step.done ? <Check className="w-2.5 h-2.5 stroke-[3]" /> : null}
                    </span>
                    <span className="truncate">{step.label}</span>
                  </div>
                ))}
              </div>
            )}

            {/* QR GATE PASS + STATUS CARD */}
            <div id="tracker-modal" className="forts-surface rounded-3xl overflow-hidden">
              <div className="p-6 forts-glass-dark border-0 border-b border-[#FAF7F2]/15 text-[#FAF7F2] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-xl sm:text-2xl font-brand-serif font-medium mt-0.5">
                    {booking.package_name}
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold ${
                      booking.status === 'Booked' || booking.status === 'Done'
                        ? 'bg-emerald-400 text-[#102E46]'
                        : booking.status === 'Canceled'
                        ? 'bg-rose-500 text-white'
                        : 'bg-[#F1EFEA] text-[#102E46]'
                    }`}
                  >
                    {booking.status}
                  </span>
                  <span
                    id="tracker-status-badge"
                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold ${
                      booking.has_receipt && booking.waiver_signed_at
                        ? 'bg-[#C2A06B] text-[#102E46]'
                        : booking.has_receipt
                        ? 'bg-amber-200 text-[#102E46]'
                        : 'bg-white/12 text-[#FAF7F2] border border-white/25'
                    }`}
                  >
                    {booking.has_receipt && booking.waiver_signed_at
                      ? 'Gate Pass Ready'
                      : booking.has_receipt
                      ? 'Receipt Attached'
                      : 'Awaiting 50% Deposit'}
                  </span>
                </div>
              </div>

              <div className="p-6 sm:p-8 grid grid-cols-1 sm:grid-cols-12 gap-6 items-center">
                <div className="sm:col-span-5 flex flex-col items-center p-4 rounded-2xl bg-[#F6F5F2] border border-[#E3DFD7]">
                  {qrReady ? (
                    <>
                      <QrCodeSvg value={booking.gatepass_code} size={140} />
                      <p className="text-xs text-[#102E46]/80 text-center mt-2.5">
                        Show this QR pass at the gate upon arrival
                      </p>
                    </>
                  ) : (
                    <>
                      <span className="tabular-nums text-sm font-semibold tracking-wider text-[#102E46]">
                        {booking.booking_id}
                      </span>
                      <p className="text-xs text-[#102E46]/80 text-center mt-2">
                        Your scannable QR gate pass unlocks here as soon as our team confirms your deposit.
                      </p>
                    </>
                  )}
                </div>

                <div className="sm:col-span-7 space-y-2 text-xs sm:text-sm tabular-nums">
                  <div className="flex justify-between gap-3">
                    <span className="text-[#102E46]/80">Guest</span>
                    <span className="font-semibold text-[#102E46]">
                      {booking.guest_name} ({booking.guest_count} guests)
                    </span>
                  </div>
                  {booking.room_tier_name && (
                    <div className="flex justify-between gap-3">
                      <span className="text-[#102E46]/80 shrink-0">Rooms</span>
                      <span className="font-medium text-[#102E46] text-right">
                        {[booking.room_tier_name, ...(booking.prep?.extraRooms || [])].join(' + ')}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between gap-3">
                    <span className="text-[#102E46]/80">Check-in</span>
                    <span className="font-medium text-[#102E46]">
                      {booking.check_in_date} ({booking.check_in_time})
                    </span>
                  </div>
                  <div className="flex justify-between gap-3">
                    <span className="text-[#102E46]/80">Check-out</span>
                    <span className="font-medium text-[#102E46]">
                      {booking.check_out_date} ({booking.check_out_time})
                    </span>
                  </div>
                  {booking.category !== 'events' && (
                    <div className="pt-2.5 border-t border-[#E3DFD7] space-y-1.5">
                      {booking.price_lines.map((l, i) => (
                        <div
                          key={i}
                          className={`flex justify-between gap-3 ${
                            l.amount < 0 ? 'text-emerald-700 font-semibold' : 'text-[#102E46]/75'
                          }`}
                        >
                          <span>{l.label}</span>
                          <span className="tabular-nums">
                            {l.amount < 0 ? '−' : ''}
                            {formatPHP(Math.abs(l.amount))}
                          </span>
                        </div>
                      ))}
                      <div className="flex justify-between pt-1 border-t border-[#E3DFD7]/60">
                        <span className="text-[#102E46]/80">Total Rate</span>
                        <span className="tabular-nums font-semibold text-[#102E46]">
                          {formatPHP(booking.total_rate)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#102E46]/80">50% Deposit (24h Hold)</span>
                        <span className="tabular-nums font-semibold text-[#7A5E36]">
                          {formatPHP(booking.down_payment_50)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#102E46]/80">Payable on Arrival</span>
                        <span className="tabular-nums font-semibold text-[#102E46]">
                          {formatPHP(booking.arrival_balance)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {booking.has_receipt && booking.waiver_signed_at && (
              <div
                id="gate-pass-ready-banner"
                className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm font-semibold flex items-center gap-2.5 animate-step-enter"
              >
                <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600" />
                <span>Your deposit receipt and digital waiver are complete. Gate Pass Ready.</span>
              </div>
            )}

            {/* ZERO-FEE PAYMENT RECEIPT UPLOADER */}
            {booking.status === 'Reserved' && booking.category !== 'events' && (
              <form
                onSubmit={handleUploadReceipt}
                className="forts-surface rounded-3xl p-6 sm:p-8 space-y-4"
              >
                <div className="flex items-center gap-2.5">
                  <Upload className="w-5 h-5 text-[#7A5E36]" />
                  <h3 className="text-xl font-brand-serif font-medium text-[#102E46]">
                    Step 1: Settle 50% Deposit ({formatPHP(booking.down_payment_50)}) &amp; Upload Receipt
                  </h3>
                </div>

                <div className="p-4 rounded-2xl bg-[#F6F5F2] border border-[#E3DFD7] text-xs space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span>
                      <strong>GCash:</strong> {paymentAccounts.gcashNumber} (
                      {paymentAccounts.gcashAccountName})
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(paymentAccounts.gcashCopyValue, 'gcash')}
                      className="px-3 py-1 rounded-full bg-white border border-[#E3DFD7] font-semibold text-[#102E46] inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'gcash' ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedKey === 'gcash' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  {hasBdoAccount(paymentAccounts) && (
                  <div className="flex items-center justify-between gap-2">
                    <span>
                      <strong>BDO Bank:</strong> {paymentAccounts.bdoNumber} (
                      {paymentAccounts.bdoAccountName})
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(paymentAccounts.bdoCopyValue, 'bdo')}
                      className="px-3 py-1 rounded-full bg-white border border-[#E3DFD7] font-semibold text-[#102E46] inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'bdo' ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedKey === 'bdo' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#102E46] mb-1">
                      Payment Channel<Req />
                    </label>
                    <select
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F5F2] border border-[#E3DFD7] text-xs sm:text-sm text-[#102E46]"
                    >
                      <option value="GCash">GCash</option>
                      {hasBdoAccount(paymentAccounts) && (
                        <option value="BDO">BDO Bank Transfer</option>
                      )}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#102E46] mb-1">
                      GCash / Bank Reference #<Req />
                    </label>
                    <input
                      type="text"
                      required
                      value={paymentRef}
                      onChange={(e) => setPaymentRef(e.target.value)}
                      placeholder="e.g. 901234567890"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F5F2] border border-[#E3DFD7] text-xs sm:text-sm text-[#102E46] tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#102E46] mb-1">
                    Attach Payment Screenshot<Req />
                  </label>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFileChange}
                    className="w-full text-xs text-[#102E46]/75 file:mr-3 file:py-2 file:px-4 file:rounded-full file:border file:border-[#E3DFD7] file:bg-[#F1EFEA] file:text-[#102E46] file:font-semibold file:cursor-pointer"
                  />
                </div>

                {uploadError && (
                  <p className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3 animate-step-enter">
                    {uploadError}
                  </p>
                )}
                {uploadNotice && (
                  <p className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2 animate-step-enter">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{uploadNotice}</span>
                  </p>
                )}

                <button
                  type="submit"
                  disabled={uploading}
                  className="w-full py-3 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {uploading && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {uploading ? 'Uploading Receipt…' : 'Submit Payment Proof for Verification'}
                  </span>
                </button>
              </form>
            )}

            {/* DIGITAL HOUSE RULES & POOL SAFETY WAIVER */}
            <div className="forts-surface rounded-3xl p-6 sm:p-8 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="w-5 h-5 text-[#7A5E36]" />
                  <h3 className="text-xl font-brand-serif font-medium text-[#102E46]">
                    Pre-Arrival Digital House Rules &amp; Pool Safety Waiver
                  </h3>
                </div>
                {booking.waiver_signed_at && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 px-3 py-1 rounded-full shrink-0">
                    <FileCheck2 className="w-3.5 h-3.5" />
                    <span>Signed</span>
                  </span>
                )}
              </div>

              {booking.waiver_signed_at ? (
                <p className="text-xs sm:text-sm text-emerald-800 bg-emerald-50/75 border border-emerald-200 rounded-2xl p-4">
                  Signed electronically by <strong>{booking.waiver_signer_name}</strong> on{' '}
                  {new Date(booking.waiver_signed_at).toLocaleString()}. Fast gate entry is ready.
                </p>
              ) : (
                <form onSubmit={handleSignWaiver} className="space-y-3.5">
                  <ul className="text-xs text-[#102E46]/75 space-y-1.5 bg-[#F6F5F2] p-4 rounded-2xl border border-[#E3DFD7] leading-relaxed">
                    <li>• Children will be supervised by a responsible adult around the pool at all times.</li>
                    <li>• Karaoke ends at 10:00 PM; no smoking inside air-conditioned rooms.</li>
                    <li>• No glass containers, food, drinks, or pets inside the swimming pool.</li>
                    <li>• Lead guest accepts responsibility for registered headcount and resort property care.</li>
                  </ul>

                  <label className="flex items-start gap-2.5 text-xs font-medium text-[#102E46] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={agreedRules}
                      onChange={(e) => setAgreedRules(e.target.checked)}
                      className="mt-0.5 accent-[#102E46]"
                    />
                    <span>
                      I have read and agree to The Forts Riverside House Rules &amp; Pool Safety Terms on behalf of our group.<Req />
                    </span>
                  </label>

                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <input
                      type="text"
                      required
                      value={signerName}
                      onChange={(e) => setSignerName(e.target.value)}
                      placeholder="Type Full Name to Sign"
                      className="flex-1 px-4 py-2.5 rounded-full bg-[#F6F5F2] border border-[#E3DFD7] text-xs sm:text-sm text-[#102E46]"
                    />
                    <button
                      type="submit"
                      disabled={!agreedRules || !signerName.trim() || signingWaiver}
                      className="px-6 py-2.5 rounded-full bg-[#102E46] hover:bg-[#153B59] disabled:bg-[#E6DDD0] disabled:text-[#102E46]/80 text-[#FAF7F2] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {signingWaiver && <Loader2 className="w-4 h-4 animate-spin" />}
                      <span>{signingWaiver ? 'Signing…' : 'Sign Digital Waiver'}</span>
                    </button>
                  </div>
                  {waiverError && (
                    <p className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3">
                      {waiverError}
                    </p>
                  )}
                  {waiverNotice && (
                    <p className="text-xs font-semibold text-emerald-700">{waiverNotice}</p>
                  )}
                </form>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
