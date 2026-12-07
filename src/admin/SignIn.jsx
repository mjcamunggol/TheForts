import { useState } from 'react';
import Req from '../components/Req.jsx';
import { Lock } from 'lucide-react';
import { api } from '../api/client.js';

const input = 'w-full px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-sm focus:outline-none focus:border-[#0B3553]';
const label = 'block text-xs font-bold text-[#0B3553] mb-1';

// Steps: 'login' -> '2fa' -> (recovery) ; 'change' when the account must set a new password.
export default function SignIn({ onDone, onSignedOut, notice = '', mustChangePassword = false }) {
  const [step, setStep] = useState(mustChangePassword ? 'change' : 'login');
  const [sentTo, setSentTo] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [f, setF] = useState({ username: '', password: '', code: '', current: '', next: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    if (step === 'change' && f.next !== f.confirm) {
      setError('The new passwords do not match.');
      return;
    }
    setBusy(true);
    let res;
    if (step === 'login') res = await api('/auth/login', { method: 'POST', body: { username: f.username.trim(), password: f.password } });
    else if (step === '2fa') res = await api(recovery ? '/auth/recovery-code' : '/auth/verify-2fa', { method: 'POST', body: { code: f.code.replace(/\s/g, '') } });
    else res = await api('/auth/change-password', { method: 'POST', body: { currentPassword: f.current, newPassword: f.next } });
    setBusy(false);
    if (!res.ok) return setError(res.error.message);
    if (step === 'login' && res.data.step === '2fa') {
      setSentTo(res.data.sentTo || '');
      setStep('2fa');
    } else onDone();
  };

  const titles = { login: 'Staff Dashboard Sign In', '2fa': recovery ? 'Use a recovery code' : 'Check your email', change: 'Choose a new password' };

  return (
    <div className="min-h-screen bg-[#0B3553] flex items-center justify-center p-4">
      <form onSubmit={submit} className="bg-white rounded-3xl max-w-md w-full p-8 border-2 border-[#C8AD7F] shadow-2xl space-y-5">
        <div className="w-12 h-12 rounded-2xl bg-[#F5EFE6] text-[#0B3553] flex items-center justify-center">
          <Lock className="w-6 h-6" />
        </div>
        <div>
          <span className="text-[11px] uppercase tracking-widest font-extrabold text-[#8A6D3B]">The Forts Riverside</span>
          <h1 className="text-2xl sm:text-3xl font-brand-serif font-bold text-[#0B3553] mt-0.5">{titles[step]}</h1>
          {step === 'login' && (
            <p className="text-xs text-slate-500 mt-1">
              One login for the owner, admins and caretakers. You only see the tabs your role allows.
            </p>
          )}
          {step === '2fa' && !recovery && (
            <p className="text-xs text-slate-500 mt-1">We emailed a code to {sentTo}</p>
          )}
          {step === 'change' && (
            <p className="text-xs text-slate-500 mt-1">You must set a new password before continuing.</p>
          )}
        </div>

        {(error || notice) && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">{error || notice}</div>
        )}

        {step === 'login' && (
          <>
            <label className="block">
              <span className={label}>Username<Req /></span>
              <input type="text" required autoComplete="username" value={f.username} onChange={set('username')} className={input} />
            </label>
            <label className="block">
              <span className={label}>Password<Req /></span>
              <input type="password" required autoComplete="current-password" value={f.password} onChange={set('password')} className={input} />
            </label>
          </>
        )}
        {step === '2fa' && (
          <label className="block">
            <span className={label}>{recovery ? 'Recovery code' : '6-digit code'}<Req /></span>
            <input
              type="text"
              required
              inputMode={recovery ? 'text' : 'numeric'}
              autoComplete="one-time-code"
              maxLength={recovery ? 24 : 7}
              value={f.code}
              onChange={set('code')}
              className={`${input} font-mono text-center tracking-widest`}
            />
          </label>
        )}
        {step === 'change' && (
          <>
            <label className="block">
              <span className={label}>Current password<Req /></span>
              <input type="password" required autoComplete="current-password" value={f.current} onChange={set('current')} className={input} />
            </label>
            <label className="block">
              <span className={label}>New password<Req /></span>
              <input type="password" required autoComplete="new-password" value={f.next} onChange={set('next')} className={input} />
            </label>
            <label className="block">
              <span className={label}>Confirm new password<Req /></span>
              <input type="password" required autoComplete="new-password" value={f.confirm} onChange={set('confirm')} className={input} />
            </label>
          </>
        )}

        <button
          type="submit"
          disabled={busy}
          className="w-full py-3.5 rounded-xl bg-[#0B3553] hover:bg-[#16486B] text-white font-bold text-sm cursor-pointer disabled:opacity-60"
        >
          {step === 'login' ? 'Continue' : step === '2fa' ? 'Verify & Sign In' : 'Save new password'}
        </button>

        {step === '2fa' && (
          <button
            type="button"
            onClick={() => { setRecovery(!recovery); setError(''); setF((p) => ({ ...p, code: '' })); }}
            className="text-xs font-bold text-[#1D5B8C] underline cursor-pointer"
          >
            {recovery ? 'Use the emailed code' : 'Use a recovery code'}
          </button>
        )}
        {step === 'change' && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => { setBusy(true); await api('/auth/logout', { method: 'POST' }); onSignedOut(); }}
            className="text-xs font-bold text-[#1D5B8C] underline cursor-pointer"
          >
            Sign out
          </button>
        )}
        {step !== 'change' && (
          <p className="text-[11px] text-slate-500 text-center">After 5 wrong tries, sign-in pauses for 15 minutes.</p>
        )}
      </form>
    </div>
  );
}
