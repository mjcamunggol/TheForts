import { useState } from 'react';
import { api } from '../api/client.js';
import { completeWarning } from './lib/bookings.js';

// Warn-then-allow dialog for "Mark stay completed". Props: reference, outstanding (pesos owed or null),
// onDone() after the stay is completed, onCancel() to close, onSignedOut(true) on a 401.
export default function CompleteStay({ reference, outstanding, onDone, onCancel, onSignedOut }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const warning = completeWarning({ collectible: outstanding });

  const submit = async () => {
    setBusy(true);
    const res = await api(`/bookings/${encodeURIComponent(reference)}/complete`, { method: 'POST', body: {} });
    setBusy(false);
    if (res.ok) return onDone();
    if (res.status === 401) return onSignedOut(true);
    setError(res.status === 403 ? "You don't have permission to do that." : res.error.message);
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Mark stay completed" className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl border border-[#E6DBC8] p-6 w-full max-w-sm space-y-4">
        <h3 className="text-lg font-brand-serif font-bold text-[#0B3553]">Mark stay completed</h3>
        <p className="text-sm text-slate-600">{warning || `Mark ${reference} as completed? This also deletes the guest's gatepass.`}</p>
        {error && <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">{error}</div>}
        <div className="flex justify-end gap-2 text-sm font-bold">
          <button type="button" onClick={onCancel} disabled={busy} className="px-4 py-2.5 rounded-xl border border-[#E6DBC8] disabled:opacity-40 cursor-pointer">Back</button>
          <button type="button" onClick={submit} disabled={busy} className="px-4 py-2.5 rounded-xl bg-[#0B3553] text-white disabled:opacity-40 cursor-pointer">
            {busy ? 'Saving…' : warning ? 'Complete anyway' : 'Mark completed'}
          </button>
        </div>
      </div>
    </div>
  );
}
