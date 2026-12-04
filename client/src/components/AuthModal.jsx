import { useEffect, useState } from 'react';
import { KeyRound, Lock, Phone, Sparkles, X } from 'lucide-react';
import { apiFetch, setStoredToken } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { useDialogA11y } from '../hooks/useDialogA11y.js';

export function AuthModal({ open, inviteOnly = false, demoOtpMode = false, onClose, onSuccess }) {
  const { t } = useI18n();
  const [step, setStep] = useState(inviteOnly ? 'bypass' : 'phone'); // phone | otp | bypass
  const dialogRef = useDialogA11y(open, onClose);

  useEffect(() => {
    if (open) {
      setError('');
      setStep(inviteOnly ? 'bypass' : 'phone');
    }
  }, [open, inviteOnly]);

  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [bypassCode, setBypassCode] = useState('');
  const [demoOtpHint, setDemoOtpHint] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [dob, setDob] = useState('1998-06-15');
  const [role, setRole] = useState('participant');
  const [guidelinesAccepted, setGuidelinesAccepted] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  async function handleRequestOtp(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/request-otp', {
        method: 'POST',
        body: JSON.stringify({ phone })
      });
      if (res.demo_otp) setDemoOtpHint(res.demo_otp);
      setStep('otp');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({
          phone,
          code: otp,
          username,
          display_name: displayName,
          dob_declared: dob,
          guidelines_accepted: guidelinesAccepted,
          role
        })
      });
      setStoredToken(res.token);
      onSuccess(res.user);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleDemoLogin(demoUsername) {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/demo-login', {
        method: 'POST',
        body: JSON.stringify({ username: demoUsername })
      });
      setStoredToken(res.token);
      onSuccess(res.user);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleBypassLogin(e) {
    e.preventDefault();
    if (!bypassCode.trim()) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/bypass-login', {
        method: 'POST',
        body: JSON.stringify({ bypass_token: bypassCode.trim() })
      });
      setStoredToken(res.token);
      setBypassCode('');
      onSuccess(res.user);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-sm">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        tabIndex={-1}
        className="max-h-[calc(100dvh-1.5rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-white/10 bg-slate-900 p-5 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-fuchsia-400">
            <Sparkles className="h-5 w-5" />
            <h3 id="auth-modal-title" className="font-bold text-white">{t('auth.title')}</h3>
          </div>
          <button
            data-dialog-initial-focus
            onClick={onClose}
            aria-label={t('common.close')}
            className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-400"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 1-Click Demo Switcher (only shown in local demo mode) */}
        {demoOtpMode && !inviteOnly && (
          <div className="rounded-xl border border-fuchsia-500/30 bg-fuchsia-500/10 p-3 space-y-2">
            <div className="text-[11px] font-semibold text-fuchsia-200 uppercase tracking-wider">{t('auth.quickDemo')}</div>
            <div className="grid grid-cols-3 gap-1.5 text-xs">
              <button onClick={() => handleDemoLogin('rohan_rp')} className="rounded-lg bg-slate-950/80 border border-white/10 py-1.5 px-2 text-white hover:border-fuchsia-400">
                {t('auth.userDemo')}
              </button>
              <button onClick={() => handleDemoLogin('master_meera')} className="rounded-lg bg-slate-950/80 border border-white/10 py-1.5 px-2 text-amber-200 hover:border-amber-400">
                {t('auth.masterDemo')}
              </button>
              <button onClick={() => handleDemoLogin('admin_arya')} className="rounded-lg bg-slate-950/80 border border-white/10 py-1.5 px-2 text-cyan-200 hover:border-cyan-400">
                {t('auth.adminDemo')}
              </button>
            </div>
          </div>
        )}

        {inviteOnly && (
          <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3 text-xs text-cyan-100 flex items-start gap-2.5">
            <Lock className="h-4 w-4 text-cyan-300 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-white">Invite-Only Closed Beta</div>
              <div className="text-[11px] text-cyan-200/80 mt-0.5">
                Public OTP signups are paused. Use your Admin-issued invite link or paste your bypass code below.
              </div>
            </div>
          </div>
        )}

        {step === 'phone' && !inviteOnly ? (
          <div className="space-y-3">
            <form onSubmit={handleRequestOtp} className="space-y-3 text-sm">
              <div>
                <label htmlFor="auth-phone" className="mb-1 block text-xs text-slate-300">{t('auth.mobileLabel')}</label>
                <div className="flex items-center rounded-xl border border-white/10 bg-slate-950 px-3">
                  <Phone className="h-4 w-4 text-slate-500 mr-2" />
                  <span className="text-slate-400 text-xs mr-1">+91</span>
                  <input
                    id="auth-phone"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder={t('auth.phonePlaceholder')}
                    required
                    className="w-full bg-transparent py-2.5 text-white focus:outline-none"
                  />
                </div>
              </div>
              {error && <div role="alert" className="text-xs text-rose-400">{error}</div>}
              <button type="submit" disabled={loading} className="w-full rounded-xl bg-fuchsia-600 py-2.5 font-semibold text-white hover:bg-fuchsia-500">
                {loading ? t('auth.sendingOtp') : t('auth.sendOtp')}
              </button>
            </form>
            <button
              type="button"
              onClick={() => { setError(''); setStep('bypass'); }}
              className="w-full inline-flex items-center justify-center gap-1.5 text-[11px] text-cyan-300 hover:text-cyan-200 pt-1"
            >
              <KeyRound className="h-3.5 w-3.5" /> Have an Admin Bypass / Invite Code?
            </button>
          </div>
        ) : step === 'bypass' || inviteOnly ? (
          <form onSubmit={handleBypassLogin} className="space-y-3 text-xs">
            <label htmlFor="auth-bypass-code" className="block text-slate-300 font-medium">Enter Admin Bypass / Invite Code</label>
            <input
              id="auth-bypass-code"
              value={bypassCode}
              onChange={(e) => setBypassCode(e.target.value)}
              placeholder="rwbp_..."
              required
              className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 font-mono text-white"
            />
            {error && <div role="alert" className="text-rose-400">{error}</div>}
            <button type="submit" disabled={loading} className="w-full rounded-xl bg-cyan-600 py-2.5 font-semibold text-white hover:bg-cyan-500">
              {loading ? 'Signing in...' : 'Sign In with Bypass Code'}
            </button>
            {!inviteOnly && (
              <button
                type="button"
                onClick={() => { setError(''); setStep('phone'); }}
                className="w-full text-[11px] text-slate-400 hover:text-white pt-1"
              >
                Back to Phone OTP Login
              </button>
            )}
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-3 text-xs">
            {demoOtpHint && (
              <div className="rounded-lg bg-emerald-500/15 border border-emerald-500/30 px-3 py-2 text-emerald-200">
                {t('auth.demoOtpLabel')} <strong className="font-mono">{demoOtpHint}</strong>
              </div>
            )}
            <input
              aria-label={t('auth.otpPlaceholder')}
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              placeholder={t("auth.otpPlaceholder")}
              required
              className="w-full min-w-0 rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-white"
            />
            <div className="grid grid-cols-1 gap-2">
              <input
                aria-label={t('auth.usernamePlaceholder')}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={t("auth.usernamePlaceholder")}
                className="w-full min-w-0 rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-white"
              />
              <input
                aria-label={t('auth.displayPlaceholder')}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={t("auth.displayPlaceholder")}
                className="w-full min-w-0 rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-white"
              />
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <label htmlFor="auth-dob" className="text-[10px] text-slate-400">{t('auth.dobLabel')}</label>
                <input
                  id="auth-dob"
                  type="date"
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                  required
                  className="w-full min-w-0 rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-white"
                />
              </div>
              <div>
                <label htmlFor="auth-role" className="text-[10px] text-slate-400">{t('auth.roleLabel')}</label>
                <select id="auth-role" value={role} onChange={(e) => setRole(e.target.value)} className="w-full min-w-0 rounded-xl border border-white/10 bg-slate-950 px-3 py-2.5 text-white">
                  <option value="participant">{t('auth.roleParticipant')}</option>
                  <option value="master">{t('auth.roleMaster')}</option>
                </select>
              </div>
            </div>

            <label className="flex items-start gap-2 text-[11px] text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={guidelinesAccepted}
                onChange={(e) => setGuidelinesAccepted(e.target.checked)}
                className="mt-0.5 accent-fuchsia-500"
              />
              <span>
                {t('auth.acceptGuidelines')}</span>
            </label>

            {error && <div role="alert" className="text-rose-400">{error}</div>}
            <button type="submit" disabled={loading} className="w-full rounded-xl bg-fuchsia-600 py-2.5 font-semibold text-white">
              {loading ? t('auth.verifying') : t('auth.verifyEnter')}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
