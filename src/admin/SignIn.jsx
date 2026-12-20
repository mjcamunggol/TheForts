import { useState } from 'react';
import Req from '../components/Req.jsx';
import { ArrowLeft, Loader2, Lock } from 'lucide-react';
import { api } from '../api/client.js';

const input =
  'w-full px-4 py-3 rounded-xl bg-white border border-[#E6DDD0] text-sm text-[#102E46] focus:outline-none focus:border-[#102E46]';
const label = 'block text-xs font-semibold text-[#102E46] mb-1';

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
    if (step === 'login') {
      res = await api('/auth/login', {
        method: 'POST',
        body: { username: f.username.trim(), password: f.password }
      });
    } else if (step === '2fa') {
      res = await api(recovery ? '/auth/recovery-code' : '/auth/verify-2fa', {
        method: 'POST',
        body: { code: f.code.replace(/\s/g, '') }
      });
    } else {
      res = await api('/auth/change-password', {
        method: 'POST',
        body: { currentPassword: f.current, newPassword: f.next }
      });
    }
    setBusy(false);
    if (!res.ok) return setError(res.error.message);
    if (step === 'login' && res.data.step === '2fa') {
      setSentTo(res.data.sentTo || '');
      setStep('2fa');
    } else onDone();
  };

  const titles = {
    login: 'Staff Dashboard Sign In',
    '2fa': recovery ? 'Use a recovery code' : 'Check your email',
    change: 'Choose a new password'
  };

  return (
    <div
      className="min-h-screen bg-[#102E46] flex flex-col items-center justify-center p-4 relative overflow-hidden"
      style={{
        backgroundImage:
          'radial-gradient(ellipse 50% 45% at 20% 20%, rgba(60, 110, 145, 0.35), transparent 65%), radial-gradient(ellipse 45% 40% at 82% 80%, rgba(194, 160, 107, 0.16), transparent 65%)'
      }}
    >
      <div className="w-full max-w-md mb-4 flex justify-between items-center px-1">
        <a
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#FAF7F2]/80 hover:text-[#FAF7F2]"
        >
          <ArrowLeft className="w-3.5 h-3.5 text-[#C2A06B]" />
          <span>Back to Resort Website</span>
        </a>
        <span className="font-mono text-[11px] text-[#C2A06B]">Staff Portal</span>
      </div>

      <form
        onSubmit={submit}
        className="forts-glass-panel rounded-3xl max-w-md w-full p-7 sm:p-8 space-y-5 animate-modal-pop text-[#102E46]"
      >
        <div className="w-11 h-11 rounded-2xl bg-[#102E46] text-[#C2A06B] flex items-center justify-center shadow-sm">
          <Lock className="w-5 h-5" />
        </div>
        <div>
          <span className="font-mono text-xs text-[#9E7D4E]">The Forts Riverside</span>
          <h1 className="text-2xl sm:text-3xl font-brand-serif font-medium text-[#102E46] mt-0.5">
            {titles[step]}
          </h1>
          {step === 'login' && (
            <p className="text-xs text-[#102E46]/65 mt-1 leading-relaxed">
              One login for the owner, admins, and caretakers. Tabs adjust automatically to your role.
            </p>
          )}
          {step === '2fa' && !recovery && (
            <p className="text-xs text-[#102E46]/65 mt-1">We emailed a verification code to {sentTo}</p>
          )}
          {step === 'change' && (
            <p className="text-xs text-[#102E46]/65 mt-1">
              You must set a new password before continuing.
            </p>
          )}
        </div>

        {(error || notice) && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold animate-step-enter">
            {error || notice}
          </div>
        )}

        {step === 'login' && (
          <>
            <label className="block">
              <span className={label}>
                Username<Req />
              </span>
              <input
                type="text"
                required
                autoComplete="username"
                value={f.username}
                onChange={set('username')}
                className={input}
              />
            </label>
            <label className="block">
              <span className={label}>
                Password<Req />
              </span>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={f.password}
                onChange={set('password')}
                className={input}
              />
            </label>
          </>
        )}
        {step === '2fa' && (
          <label className="block">
            <span className={label}>
              {recovery ? 'Recovery code' : '6-digit code'}
              <Req />
            </span>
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
              <span className={label}>
                Current password<Req />
              </span>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={f.current}
                onChange={set('current')}
                className={input}
              />
            </label>
            <label className="block">
              <span className={label}>
                New password<Req />
              </span>
              <input
                type="password"
                required
                autoComplete="new-password"
                value={f.next}
                onChange={set('next')}
                className={input}
              />
            </label>
            <label className="block">
              <span className={label}>
                Confirm new password<Req />
              </span>
              <input
                type="password"
                required
                autoComplete="new-password"
                value={f.confirm}
                onChange={set('confirm')}
                className={input}
              />
            </label>
          </>
        )}

        <button
          type="submit"
          disabled={busy}
          className="w-full py-3.5 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] font-semibold text-xs sm:text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>
            {step === 'login'
              ? 'Continue'
              : step === '2fa'
              ? 'Verify & Sign In'
              : 'Save New Password'}
          </span>
        </button>

        {step === '2fa' && (
          <button
            type="button"
            onClick={() => {
              setRecovery(!recovery);
              setError('');
              setF((p) => ({ ...p, code: '' }));
            }}
            className="text-xs font-semibold text-[#3C6E91] hover:text-[#102E46] underline cursor-pointer"
          >
            {recovery ? 'Use the emailed code' : 'Use a recovery code'}
          </button>
        )}
        {step === 'change' && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await api('/auth/logout', { method: 'POST' });
              onSignedOut();
            }}
            className="text-xs font-semibold text-[#3C6E91] hover:text-[#102E46] underline cursor-pointer"
          >
            Sign out
          </button>
        )}
        {step !== 'change' && (
          <p className="text-[11px] text-[#102E46]/55 text-center">
            After 5 failed attempts, sign-in pauses for 15 minutes.
          </p>
        )}
      </form>
    </div>
  );
}
