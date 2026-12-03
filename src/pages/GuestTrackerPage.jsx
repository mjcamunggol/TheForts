import { useState, useEffect, useCallback } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  FileCheck2,
  Search,
  ShieldCheck,
  Upload
} from 'lucide-react';
import QrCodeSvg from '../components/QrCodeSvg.jsx';
import { formatPHP } from '../utils/dateUtils.js';
import {
  apiFetchWithFallback,
  getLocalDemoState,
  saveLocalDemoState
} from '../utils/localStoreFallback.js';
import { DEFAULT_PAYMENT_ACCOUNTS } from '../data/siteContent.js';

export default function GuestTrackerPage() {
  const initialRef = new URLSearchParams(window.location.search).get('ref') || '';
  const [searchRef, setSearchRef] = useState(initialRef);
  const [booking, setBooking] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [loading, setLoading] = useState(false);

  const [paymentRef, setPaymentRef] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('GCash');
  const [receiptDataUrl, setReceiptDataUrl] = useState('');
  const [uploadNotice, setUploadNotice] = useState('');

  const [signerName, setSignerName] = useState('');
  const [agreedRules, setAgreedRules] = useState(false);
  const [waiverNotice, setWaiverNotice] = useState('');
  const [copiedKey, setCopiedKey] = useState('');

  const fetchBookingByRef = useCallback(async (refToFind) => {
    const clean = String(refToFind || '').trim().toUpperCase();
    if (!clean) return null;
    return apiFetchWithFallback(
      `/public/track?ref=${encodeURIComponent(clean)}`,
      { method: 'GET' },
      async () => {
        const local = getLocalDemoState();
        const found = local.bookings.find((b) => String(b.booking_id).toUpperCase() === clean);
        return found
          ? { status: 'success', booking: found }
          : { status: 'error', message: 'Reference ID not found.' };
      }
    );
  }, []);

  const lookupBooking = async (refToFind) => {
    const clean = String(refToFind || '').trim().toUpperCase();
    if (!clean) return;
    setLoading(true);
    setErrorMsg('');
    setUploadNotice('');
    setWaiverNotice('');

    const res = await fetchBookingByRef(clean);
    if (res?.ok && res.data?.booking) {
      setBooking(res.data.booking);
      setPaymentRef(res.data.booking.payment_ref || '');
      setSignerName(res.data.booking.waiver_signer_name || res.data.booking.guest_name || '');
    } else {
      setBooking(null);
      setErrorMsg(res?.data?.message || 'Booking Reference ID not found.');
    }
    setLoading(false);
  };

  useEffect(() => {
    document.title = 'Booking Gate Pass & Tracker — The Forts Riverside';
    if (!initialRef) return;
    let cancelled = false;
    fetchBookingByRef(initialRef).then((res) => {
      if (cancelled || !res) return;
      if (res.ok && res.data?.booking) {
        setBooking(res.data.booking);
        setPaymentRef(res.data.booking.payment_ref || '');
        setSignerName(res.data.booking.waiver_signer_name || res.data.booking.guest_name || '');
      } else {
        setErrorMsg(res.data?.message || 'Booking Reference ID not found.');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [initialRef, fetchBookingByRef]);

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setReceiptDataUrl(String(reader.result || ''));
    };
    reader.readAsDataURL(file);
  };

  const handleUploadReceipt = async (e) => {
    e.preventDefault();
    if (!booking) return;

    const { ok, data } = await apiFetchWithFallback(
      '/public/track',
      {
        method: 'POST',
        body: JSON.stringify({
          action: 'upload_receipt',
          bookingId: booking.booking_id,
          paymentMethod,
          paymentRef,
          receiptDataUrl
        })
      },
      async () => {
        const local = getLocalDemoState();
        local.bookings = local.bookings.map((b) =>
          b.booking_id === booking.booking_id
            ? {
                ...b,
                payment_method: paymentMethod,
                payment_ref: paymentRef,
                receipt_url: receiptDataUrl || 'uploaded-demo',
                has_receipt: true
              }
            : b
        );
        saveLocalDemoState(local);
        return {
          status: 'success',
          message: 'Payment proof uploaded! Our team has been alerted to verify your deposit.'
        };
      }
    );

    if (ok) {
      setUploadNotice(data.message);
      setBooking((prev) => ({ ...prev, payment_ref: paymentRef, has_receipt: true }));
    }
  };

  const handleSignWaiver = async (e) => {
    e.preventDefault();
    if (!booking || !agreedRules || !signerName.trim()) return;

    const { ok, data } = await apiFetchWithFallback(
      '/public/track',
      {
        method: 'POST',
        body: JSON.stringify({
          action: 'sign_waiver',
          bookingId: booking.booking_id,
          signerName: signerName.trim()
        })
      },
      async () => {
        const signedAt = new Date().toISOString();
        const local = getLocalDemoState();
        local.bookings = local.bookings.map((b) =>
          b.booking_id === booking.booking_id
            ? { ...b, waiver_signed_at: signedAt, waiver_signer_name: signerName.trim() }
            : b
        );
        saveLocalDemoState(local);
        return {
          status: 'success',
          waiverSignedAt: signedAt,
          message: 'Digital House Rules & Pool Safety Waiver signed!'
        };
      }
    );

    if (ok) {
      setWaiverNotice(data.message);
      setBooking((prev) => ({
        ...prev,
        waiver_signed_at: data.waiverSignedAt || new Date().toISOString(),
        waiver_signer_name: signerName.trim()
      }));
    }
  };

  const copyText = (val, key) => {
    navigator.clipboard?.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 2000);
  };

  const remainingBalance = booking
    ? Math.max(
        0,
        Number(booking.total_rate || 0) -
          Number(booking.down_payment_50 || 0) +
          Number(booking.on_site_addons_total || 0)
      )
    : 0;

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-slate-800 py-10 px-4">
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <a
            href="/"
            className="inline-flex items-center gap-2 text-xs sm:text-sm font-bold text-[#0B3553] hover:underline"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to The Forts Website
          </a>
          <span className="text-xs font-bold uppercase tracking-widest text-[#8A6D3B]">
            Self-Service Guest Pass
          </span>
        </div>

        <div className="bg-white rounded-3xl border border-[#E6DBC8] p-6 sm:p-8 shadow-xs">
          <h1 className="text-2xl sm:text-3xl font-brand-serif font-bold text-[#0B3553]">
            Track Reservation, Upload Receipt &amp; Gate Pass
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Enter your Reference ID (e.g., <code className="font-mono font-bold">FORTS-482910</code>)
            to view live status, submit payment proof, or open your arrival QR pass.
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              lookupBooking(searchRef);
            }}
            className="mt-4 flex gap-2"
          >
            <input
              type="text"
              value={searchRef}
              onChange={(e) => setSearchRef(e.target.value.toUpperCase())}
              placeholder="FORTS-123456"
              className="flex-1 px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-sm focus:outline-none focus:border-[#0B3553]"
            />
            <button
              type="submit"
              disabled={loading}
              className="px-5 py-3 rounded-xl bg-[#0B3553] hover:bg-[#16486B] text-white text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer"
            >
              <Search className="w-4 h-4" />
              {loading ? 'Checking...' : 'Find Booking'}
            </button>
          </form>

          {errorMsg && (
            <p className="mt-3 text-xs font-semibold text-rose-600 bg-rose-50 border border-rose-200 rounded-xl p-3">
              {errorMsg}
            </p>
          )}
        </div>

        {booking && (
          <div className="space-y-6 animate-step-enter">
            {/* QR GATE PASS + STATUS CARD */}
            <div className="bg-white rounded-3xl border border-[#E6DBC8] overflow-hidden shadow-xs">
              <div className="p-6 bg-[#0B3553] text-white flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="text-[11px] uppercase tracking-widest text-[#C8AD7F] font-bold">
                    Official Resort Gate Pass
                  </span>
                  <h2 className="text-xl sm:text-2xl font-brand-serif font-bold mt-0.5">
                    {booking.package_name}
                  </h2>
                </div>
                <span
                  className={`px-3.5 py-1.5 rounded-full text-xs font-extrabold uppercase ${
                    booking.status === 'Booked' || booking.status === 'Done'
                      ? 'bg-emerald-400 text-[#0B3553]'
                      : booking.status === 'Canceled'
                      ? 'bg-rose-500 text-white'
                      : 'bg-[#F5EFE6] text-[#0B3553]'
                  }`}
                >
                  {booking.status}
                </span>
              </div>

              <div className="p-6 sm:p-8 grid grid-cols-1 sm:grid-cols-12 gap-6 items-center">
                <div className="sm:col-span-5 flex flex-col items-center">
                  <QrCodeSvg value={booking.booking_id} size={136} />
                  <p className="text-[11px] text-slate-500 text-center mt-2">
                    Show this QR pass at the gate upon arrival
                  </p>
                </div>

                <div className="sm:col-span-7 space-y-2 text-xs sm:text-sm">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Guest:</span>
                    <span className="font-bold text-[#0B3553]">
                      {booking.guest_name} ({booking.guest_count} Pax)
                    </span>
                  </div>
                  {booking.room_tier_name && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">Room Tier:</span>
                      <span className="font-semibold text-slate-800">{booking.room_tier_name}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-slate-500">Check-In:</span>
                    <span className="font-semibold text-slate-800">
                      {booking.check_in_date} ({booking.check_in_time})
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Check-Out:</span>
                    <span className="font-semibold text-slate-800">
                      {booking.check_out_date} ({booking.check_out_time})
                    </span>
                  </div>
                  {booking.category !== 'events' && (
                    <div className="pt-2 border-t border-slate-100 space-y-1.5">
                      <div className="flex justify-between">
                        <span className="text-slate-500">Total Package Rate:</span>
                        <span className="font-bold text-[#0B3553]">
                          {formatPHP(booking.total_rate)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">50% Deposit (24h Hold):</span>
                        <span className="font-bold text-[#8A6D3B]">
                          {formatPHP(booking.down_payment_50)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Payable Upon Arrival:</span>
                        <span className="font-bold text-slate-800">
                          {formatPHP(remainingBalance)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* ZERO-FEE PAYMENT RECEIPT UPLOADER */}
            {booking.status === 'Reserved' && booking.category !== 'events' && (
              <form
                onSubmit={handleUploadReceipt}
                className="bg-white rounded-3xl border border-[#E6DBC8] p-6 sm:p-8 space-y-4 shadow-xs"
              >
                <div className="flex items-center gap-2.5">
                  <Upload className="w-5 h-5 text-[#1D5B8C]" />
                  <h3 className="text-lg font-bold text-[#0B3553]">
                    Step 1: Settle 50% Deposit ({formatPHP(booking.down_payment_50)}) &amp; Upload Receipt
                  </h3>
                </div>

                <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#E6DBC8] text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span>
                      <strong>GCash:</strong> {DEFAULT_PAYMENT_ACCOUNTS.gcashNumber} (
                      {DEFAULT_PAYMENT_ACCOUNTS.gcashAccountName})
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(DEFAULT_PAYMENT_ACCOUNTS.gcashCopyValue, 'gcash')}
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-bold text-[#0B3553] flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'gcash' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      Copy
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>
                      <strong>BDO Bank:</strong> {DEFAULT_PAYMENT_ACCOUNTS.bdoNumber} (
                      {DEFAULT_PAYMENT_ACCOUNTS.bdoAccountName})
                    </span>
                    <button
                      type="button"
                      onClick={() => copyText(DEFAULT_PAYMENT_ACCOUNTS.bdoCopyValue, 'bdo')}
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-bold text-[#0B3553] flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'bdo' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      Copy
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-[#0B3553] mb-1">
                      Payment Channel
                    </label>
                    <select
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm"
                    >
                      <option value="GCash">GCash</option>
                      <option value="BDO">BDO Bank Transfer</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-[#0B3553] mb-1">
                      GCash / Bank Reference # *
                    </label>
                    <input
                      type="text"
                      required
                      value={paymentRef}
                      onChange={(e) => setPaymentRef(e.target.value)}
                      placeholder="e.g. 901234567890"
                      className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#0B3553] mb-1">
                    Attach Payment Screenshot (Optional but faster verification)
                  </label>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFileChange}
                    className="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3.5 file:rounded-xl file:border-0 file:bg-[#F5EFE6] file:text-[#0B3553] file:font-bold"
                  />
                </div>

                {uploadNotice && (
                  <p className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    {uploadNotice}
                  </p>
                )}

                <button
                  type="submit"
                  className="w-full py-3 rounded-xl bg-[#0B3553] hover:bg-[#16486B] text-white text-xs sm:text-sm font-bold cursor-pointer"
                >
                  Submit Payment Proof for Verification
                </button>
              </form>
            )}

            {/* DIGITAL HOUSE RULES & POOL SAFETY WAIVER */}
            <div className="bg-white rounded-3xl border border-[#E6DBC8] p-6 sm:p-8 space-y-4 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="w-5 h-5 text-[#1D5B8C]" />
                  <h3 className="text-lg font-bold text-[#0B3553]">
                    Pre-Arrival Digital House Rules &amp; Pool Safety Waiver
                  </h3>
                </div>
                {booking.waiver_signed_at && (
                  <span className="inline-flex items-center gap-1 text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 px-3 py-1 rounded-full">
                    <FileCheck2 className="w-3.5 h-3.5" />
                    Signed
                  </span>
                )}
              </div>

              {booking.waiver_signed_at ? (
                <p className="text-xs sm:text-sm text-emerald-800 bg-emerald-50/70 border border-emerald-200 rounded-xl p-4">
                  Signed electronically by <strong>{booking.waiver_signer_name}</strong> on{' '}
                  {new Date(booking.waiver_signed_at).toLocaleString()}. Fast gate entry is ready!
                </p>
              ) : (
                <form onSubmit={handleSignWaiver} className="space-y-3">
                  <ul className="text-xs text-slate-600 space-y-1.5 bg-[#FAF8F5] p-4 rounded-2xl border border-[#E6DBC8]">
                    <li>• Children will be supervised by a responsible adult around the pool at all times.</li>
                    <li>• Karaoke strictly ends at 10:00 PM; no smoking inside air-conditioned rooms.</li>
                    <li>• No glass containers, food, drinks, or pets inside the swimming pool.</li>
                    <li>• Lead guest accepts responsibility for registered headcount and resort property care.</li>
                  </ul>

                  <label className="flex items-start gap-2.5 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={agreedRules}
                      onChange={(e) => setAgreedRules(e.target.checked)}
                      className="mt-0.5 accent-[#0B3553]"
                    />
                    <span>I have read and agree to The Forts Riverside House Rules &amp; Pool Safety Terms on behalf of our group.</span>
                  </label>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      required
                      value={signerName}
                      onChange={(e) => setSignerName(e.target.value)}
                      placeholder="Type Full Name to Sign"
                      className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm"
                    />
                    <button
                      type="submit"
                      disabled={!agreedRules || !signerName.trim()}
                      className="px-5 py-2.5 rounded-xl bg-[#0B3553] disabled:bg-slate-300 text-white text-xs sm:text-sm font-bold cursor-pointer"
                    >
                      Sign Digital Waiver
                    </button>
                  </div>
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
