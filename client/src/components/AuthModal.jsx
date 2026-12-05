import { useEffect, useState } from 'react';
import { KeyRound, Lock, Phone, Send, ShieldCheck, Sparkles, Theater, UserRound, X } from 'lucide-react';
import { apiFetch, setStoredToken } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { useDialogA11y } from '../hooks/useDialogA11y.js';

const LOGIN_ROLES = [
  { id: 'participant', labelKey: 'auth.roleAudience', Icon: UserRound },
  { id: 'master', labelKey: 'auth.roleMasterTab', Icon: Theater },
  { id: 'admin', labelKey: 'auth.roleAdmin', Icon: ShieldCheck }
];

export function AuthModal({ open, inviteOnly = false, onClose, onSuccess }) {
  const { t } = useI18n();
  const [role, setRole] = useState('participant');
  const [step, setStep] = useState(inviteOnly ? 'bypass' : 'phone'); // phone | otp | bypass
  const dialogRef = useDialogA11y(open, onClose);

  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [bypassCode, setBypassCode] = useState('');
  const [demoOtpHint, setDemoOtpHint] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [dob, setDob] = useState('1998-06-15');
  const [guidelinesAccepted, setGuidelinesAccepted] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [appealMode, setAppealMode] = useState(false);
  const [appealOtpSent, setAppealOtpSent] = useState(false);
  const [appealMessage, setAppealMessage] = useState('');
  const [appealDone, setAppealDone] = useState(null);
  const [telegramState, setTelegramState] = useState('idle'); // idle | pending | linked | error
  const [telegramError, setTelegramError] = useState('');

  const isAdmin = role === 'admin';

  useEffect(() => {
    if (open) {
      setError('');
      setOtp('');
      setBypassCode('');
      setDemoOtpHint('');
      setAppealMode(false);
      setAppealOtpSent(false);
      setAppealMessage('');
      setAppealDone(null);
      setTelegramState('idle');
      setTelegramError('');
      setStep(inviteOnly || role === 'admin' ? 'bypass' : 'phone');
    }
  }, [open, inviteOnly, role]);

  // Poll the link status only while the user is expected to finish linking in
  // Telegram, so a closed modal or idle screen never keeps a timer running.
  useEffect(() => {
    if (!open || telegramState !== 'pending') return undefined;
    const digits = phone.replace(/\D/g, '').slice(-10);
    if (digits.length !== 10) return undefined;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const res = await apiFetch(`/api/auth/telegram/link-status?phone=${digits}`);
        if (!cancelled && res.linked) setTelegramState('linked');
      } catch {
        // Keep polling; a transient failure should not cancel the link attempt.
      }
    }, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [open, telegramState, phone]);

  async function handleAppealRequestOtp(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/request-otp', {
        method: 'POST',
        body: JSON.stringify({ phone })
      });
      if (res.demo_otp) setDemoOtpHint(res.demo_otp);
      setAppealOtpSent(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleAppealSubmit(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/appeal', {
        method: 'POST',
        body: JSON.stringify({ phone, code: otp, message: appealMessage })
      });
      setAppealDone(res.appeal);
      setOtp('');
      setAppealMessage('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  if (!open) return null;

  if (appealMode) {
    return (
      <div className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:items-center">
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="appeal-modal-title"
          tabIndex={-1}
          className="max-h-[calc(100dvh-1.5rem)] w-full max-w-md space-y-3 overflow-y-auto rounded-3xl border border-white/12 bg-[#0f0b1a]/80 p-5 shadow-[0_40px_100px_-40px_rgba(0,0,0,0.95)] backdrop-blur-2xl"
        >
          <div className="flex items-center justify-between">
            <h3 id="appeal-modal-title" className="flex items-center gap-2 text-sm font-bold text-white">
              <ShieldCheck className="h-5 w-5 text-fuchsia-400" />
              {t('auth.appealTitle')}
            </h3>
            <button
              data-dialog-initial-focus
              onClick={onClose}
              aria-label={t('common.close')}
              className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {appealDone ? (
            <div className="space-y-3 text-xs">
              <div className="space-y-1 rounded-xl border border-emerald-500/30 bg-emerald-500/15 p-3 text-emerald-100">
                <div className="font-semibold text-white">{t('auth.appealSubmittedTitle')}</div>
                <p className="leading-relaxed">
                  {t('auth.appealSubmittedBody').replace('{id}', String(appealDone.id))}
                </p>
              </div>
              <button
                type="button"
                onClick={() => { setAppealMode(false); setAppealDone(null); }}
                className="w-full rounded-xl bg-fuchsia-600 py-2.5 font-semibold text-white hover:bg-fuchsia-500"
              >
                {t('auth.appealBackToLogin')}
              </button>
            </div>
          ) : (
            <form onSubmit={handleAppealSubmit} className="space-y-3 text-xs">
              <p className="text-[11px] leading-relaxed text-slate-300">{t('auth.appealIntro')}</p>
              <div>
                <label htmlFor="appeal-phone" className="mb-1 block text-[10px] text-slate-300">
                  {t('auth.appealPhoneLabel')}
                </label>
                <input
                  id="appeal-phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder={t('auth.phonePlaceholder')}
                  required
                  className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
                />
              </div>

              {!appealOtpSent ? (
                <button
                  type="button"
                  onClick={handleAppealRequestOtp}
                  disabled={loading}
                  className="w-full rounded-xl bg-cyan-600 py-2.5 font-semibold text-white hover:bg-cyan-500"
                >
                  {loading ? t('auth.sendingOtp') : t('auth.appealSendCode')}
                </button>
              ) : (
                <>
                  {demoOtpHint && (
                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-3 py-2 text-emerald-200">
                      {t('auth.demoOtpLabel')} <strong className="font-mono">{demoOtpHint}</strong>
                    </div>
                  )}
                  <input
                    aria-label={t('auth.otpPlaceholder')}
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                    placeholder={t('auth.otpPlaceholder')}
                    required
                    className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
                  />
                  <div>
                    <label htmlFor="appeal-message" className="mb-1 block text-[10px] text-slate-300">
                      {t('auth.appealMessageLabel')}
                    </label>
                    <textarea
                      id="appeal-message"
                      rows={4}
                      maxLength={1000}
                      value={appealMessage}
                      onChange={(e) => setAppealMessage(e.target.value)}
                      placeholder={t('auth.appealMessagePlaceholder')}
                      required
                      className="w-full resize-none rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-xl bg-fuchsia-600 py-2.5 font-semibold text-white hover:bg-fuchsia-500"
                  >
                    {loading ? t('auth.appealSubmitting') : t('auth.appealSubmit')}
                  </button>
                </>
              )}

              {error && <div role="alert" className="text-rose-400">{error}</div>}
              <button
                type="button"
                onClick={() => { setError(''); setAppealMode(false); setAppealOtpSent(false); }}
                className="w-full text-[11px] text-cyan-300 hover:text-cyan-200"
              >
                {t('auth.appealBackToLogin')}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  async function handleTelegramLink() {
    setError('');
    setTelegramError('');
    const digits = phone.replace(/\D/g, '').slice(-10);
    if (digits.length !== 10) {
      setError('Enter a valid 10-digit Indian mobile number.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch('/api/auth/telegram/link', {
        method: 'POST',
        body: JSON.stringify({ phone: digits })
      });
      setTelegramState('pending');
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setTelegramState('error');
      setTelegramError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleRequestOtp(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/request-otp', {
        method: 'POST',
        body: JSON.stringify({ phone, email: email.trim() || undefined })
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

  async function handleBypassLogin(e) {
    e.preventDefault();
    if (!bypassCode.trim()) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/bypass-login', {
        method: 'POST',
        body: JSON.stringify({
          bypass_token: bypassCode.trim(),
          as_role: isAdmin ? 'admin' : undefined
        })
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

  function selectRole(nextRole) {
    setError('');
    setRole(nextRole);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-sm">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        tabIndex={-1}
        className="max-h-[calc(100dvh-1.5rem)] w-full max-w-md overflow-y-auto rounded-3xl border border-white/12 bg-[#0f0b1a]/80 p-5 shadow-[0_40px_100px_-40px_rgba(0,0,0,0.95)] backdrop-blur-2xl space-y-4"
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
            className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-400"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {!inviteOnly && (
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-2">
            <div id="auth-role-label" className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {t('auth.signInAs')}
            </div>
            <div role="group" aria-labelledby="auth-role-label" className="grid grid-cols-3 gap-1.5 text-xs">
              {LOGIN_ROLES.map(({ id, labelKey, Icon }) => {
                const selected = role === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => selectRole(id)}
                    aria-pressed={selected}
                    className={`flex flex-col items-center gap-1 rounded-lg border px-1 py-2 font-semibold transition ${
                      selected
                        ? 'border-fuchsia-400 bg-fuchsia-500/15 text-white'
                        : 'border-white/10 bg-[#090612] text-slate-300 hover:border-white/25'
                    }`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    {t(labelKey)}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {isAdmin && !inviteOnly && (
          <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3 text-[11px] text-cyan-100 flex items-start gap-2.5">
            <ShieldCheck className="h-4 w-4 text-cyan-300 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-semibold text-white">{t('auth.adminOnlyTitle')}</div>
              <div className="text-cyan-200/80 mt-0.5">{t('auth.adminOnlyBody')}</div>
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

        {step === 'phone' && !inviteOnly && !isAdmin ? (
          <div className="space-y-3">
            <form onSubmit={handleRequestOtp} className="space-y-3 text-sm">
              <div>
                <label htmlFor="auth-phone" className="mb-1 block text-xs text-slate-300">{t('auth.mobileLabel')}</label>
                <div className="flex items-center rounded-xl border border-white/10 bg-[#090612] px-3">
                  <Phone className="h-4 w-4 text-slate-500 mr-2" />
                  <span className="text-slate-300 text-xs mr-1">+91</span>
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
              <div>
                <label htmlFor="auth-email" className="mb-1 block text-xs text-slate-300">{t('auth.emailLabel')}</label>
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
                />
              </div>
              {error && <div role="alert" className="text-xs text-rose-400">{error}</div>}
              <button type="submit" disabled={loading} className="w-full rounded-xl bg-fuchsia-600 py-2.5 font-semibold text-white hover:bg-fuchsia-500">
                {loading ? t('auth.sendingOtp') : t('auth.sendOtp')}
              </button>
            </form>
            <button
              type="button"
              onClick={handleTelegramLink}
              disabled={loading || telegramState === 'pending'}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-sky-500/40 bg-sky-500/10 py-2.5 text-sm font-semibold text-sky-100 transition hover:bg-sky-500/20 disabled:opacity-60"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              {telegramState === 'pending' ? t('auth.telegramWaiting') : t('auth.telegramOtp')}
            </button>
            {telegramState === 'pending' && (
              <p className="text-[11px] leading-relaxed text-slate-400">{t('auth.telegramLinkHint')}</p>
            )}
            {telegramState === 'linked' && (
              <p className="text-[11px] text-emerald-300">{t('auth.telegramLinked')}</p>
            )}
            {telegramError && <p role="alert" className="text-[11px] text-rose-400">{telegramError}</p>}
            <button
              type="button"
              onClick={() => { setError(''); setStep('bypass'); }}
              className="w-full inline-flex items-center justify-center gap-1.5 text-[11px] text-cyan-300 hover:text-cyan-200 pt-1"
            >
              <KeyRound className="h-3.5 w-3.5" /> {t('auth.haveCode')}
            </button>
          </div>
        ) : step === 'bypass' || inviteOnly || isAdmin ? (
          <form onSubmit={handleBypassLogin} className="space-y-3 text-xs">
            <label htmlFor="auth-bypass-code" className="block text-slate-300 font-medium">
              {isAdmin ? t('auth.adminCodeLabel') : t('auth.inviteCodeLabel')}
            </label>
            <input
              id="auth-bypass-code"
              value={bypassCode}
              onChange={(e) => setBypassCode(e.target.value)}
              placeholder="rwbp_..."
              required
              className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 font-mono text-white"
            />
            {error && <div role="alert" className="text-rose-400">{error}</div>}
            <button type="submit" disabled={loading} className="w-full rounded-xl bg-cyan-600 py-2.5 font-semibold text-white hover:bg-cyan-500">
              {loading ? t('auth.signingIn') : t('auth.bypassSignIn')}
            </button>
            {!inviteOnly && (
              <button
                type="button"
                onClick={() => { setError(''); setRole('participant'); setStep('phone'); }}
                className="w-full text-[11px] text-slate-300 hover:text-white pt-1"
              >
                {t('auth.backToPhone')}
              </button>
            )}
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-3 text-xs">
            <div className="text-[11px] text-slate-400">
              {t('auth.signingInAs')}{' '}
              <strong className="text-slate-200">{t(role === 'master' ? 'auth.roleMasterTab' : 'auth.roleAudience')}</strong>
            </div>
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
              className="w-full min-w-0 rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
            />
            <div className="grid grid-cols-1 gap-2">
              <input
                aria-label={t('auth.usernamePlaceholder')}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={t("auth.usernamePlaceholder")}
                className="w-full min-w-0 rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
              />
              <input
                aria-label={t('auth.displayPlaceholder')}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={t("auth.displayPlaceholder")}
                className="w-full min-w-0 rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
              />
            </div>
            <div>
              <label htmlFor="auth-dob" className="text-[10px] text-slate-300">{t('auth.dobLabel')}</label>
              <input
                id="auth-dob"
                type="date"
                value={dob}
                onChange={(e) => setDob(e.target.value)}
                required
                className="w-full min-w-0 rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
              />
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

        {!isAdmin && (
          <button
            type="button"
            onClick={() => { setError(''); setAppealMode(true); }}
            className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] font-semibold text-slate-300 hover:border-white/25 hover:text-white"
          >
            {t('auth.appealLink')}
          </button>
        )}
      </div>
    </div>
  );
}
