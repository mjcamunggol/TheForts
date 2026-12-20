import { useState, useEffect, useRef } from 'react';
import { api } from '../api/client.js';
import { errorText } from './lib/portal.js';
import { completeWarning } from './lib/bookings.js';

export default function CompleteStay({ reference, outstanding, onDone, onCancel, onSignedOut }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const warning = completeWarning({ collectible: outstanding });
  const sent = useRef(false);

  const submit = async () => {
    setBusy(true);
    const res = await api(`/bookings/${encodeURIComponent(reference)}/complete`, {
      method: 'POST',
      body: {}
    });
    setBusy(false);
    if (res.ok) return onDone();
    if (res.status === 401) return onSignedOut(true);
    setError(errorText(res));
  };

  useEffect(() => {
    if (warning || sent.current) return;
    sent.current = true;
    submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label="Mark stay completed"
      className="fixed inset-0 z-[60] bg-[#0C2235]/55 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="forts-glass-panel rounded-3xl p-6 w-full max-w-sm space-y-4 animate-modal-pop text-[#102E46]">
        <h3 className="text-xl font-brand-serif font-medium text-[#102E46]">
          Mark stay completed
        </h3>
        <p className="text-xs sm:text-sm text-[#102E46]/75 leading-relaxed">
          {warning || `Completing ${reference}…`}
        </p>
        {error && (
          <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
            {error}
          </div>
        )}
        <div className="flex justify-end gap-2 text-xs font-semibold">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="px-4 py-2.5 rounded-full bg-white border border-[#E6DDD0] text-[#102E46] disabled:opacity-40 cursor-pointer"
          >
            Go back
          </button>
          {warning && (
            <button
              type="button"
              onClick={submit}
              disabled={busy}
              className="px-5 py-2.5 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] disabled:opacity-40 cursor-pointer"
            >
              {busy ? 'Saving…' : 'Complete anyway'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
