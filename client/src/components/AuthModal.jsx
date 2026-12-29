import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, CheckCircle2, Eye, EyeOff, KeyRound, LoaderCircle, Mail, ShieldCheck, Ticket, X
} from 'lucide-react';
import { apiFetch, setStoredToken } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { useDialogA11y } from '../hooks/useDialogA11y';

const GOOGLE_SCRIPT_ID = 'google-identity-services';
let googleScriptPromise = null;

function loadGoogleScript() {
  if (typeof window === 'undefined') return Promise.reject(new Error('Google Sign-In is unavailable.'));
  if (window.google?.accounts?.id) return Promise.resolve(window.google);
  if (googleScriptPromise) return googleScriptPromise;
  googleScriptPromise = new Promise((resolve, reject) => {
    // A failed earlier attempt leaves a dead tag behind, so start clean.
    document.getElementById(GOOGLE_SCRIPT_ID)?.remove();
    const script = document.createElement('script');
    script.id = GOOGLE_SCRIPT_ID;
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(window.google);
    script.onerror = () => {
      googleScriptPromise = null;
      reject(new Error('Could not load Google Sign-In. Check your connection.'));
    };
    document.head.appendChild(script);
  });
  return googleScriptPromise;
}

// The sign-in settings (does Google sign-in work, and its client id) are kept
// for the whole visit, so the Google tab never waits for the network again.
let providersCache = null;
let providersPromise = null;
function loadProviders() {
  if (providersCache) return Promise.resolve(providersCache);
  if (!providersPromise) {
    providersPromise = apiFetch('/api/auth/signup-requirements')
      .then((res) => { providersCache = res; return res; })
      .catch(() => { providersPromise = null; return null; });
  }
  return providersPromise;
}

// Start both downloads when the page opens, not when the sign-in box opens.
// The Google button is then ready on the first tap, not seconds later.
if (typeof window !== 'undefined') {
  loadGoogleScript().catch(() => {});
  loadProviders();
}

export function AuthModal({ open, inviteOnly = false, onClose, onSuccess }) {
  const { t } = useI18n();
  const dialogRef = useDialogA11y(open, onClose);
  const [mode, setMode] = useState('email'); // email | google | code | appeal
  const [emailStep, setEmailStep] = useState('login'); // login | request | verify
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState('');
  const [passCode, setPassCode] = useState('');
  const [showSignupFields, setShowSignupFields] = useState(false);
  const [showPassCode, setShowPassCode] = useState(false);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [dob, setDob] = useState('');
  const [guidelines] = useState(true);
  const [bypassCode, setBypassCode] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [appealPhone, setAppealPhone] = useState('');  const [appealCodeSent, setAppealCodeSent] = useState(false);
  const [appealCode, setAppealCode] = useState('');
  const [appealMessage, setAppealMessage] = useState('');
  const [appealDone, setAppealDone] = useState(null);
  const [providers, setProviders] = useState(providersCache || {
    google_configured: false,
    google_client_id: '',
    email_delivery: 'unknown'
  });
  const [providersReady, setProvidersReady] = useState(Boolean(providersCache));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [signedInUser, setSignedInUser] = useState(null);

  const googleButtonRef = useRef(null);
  const profileRef = useRef({});

  profileRef.current = {
    username,
    display_name: displayName,
    dob_declared: dob,
    guidelines_accepted: guidelines,
    pass_code: passCode.trim() || undefined
  };

  useEffect(() => {
    if (!open) return;
    setMode(inviteOnly ? 'code' : 'email');
    setEmailStep('login');
    setPassword('');
    setNewPassword('');
    setRememberMe(true);
    setShowAdminPassword(false);
    setShowLoginPassword(false);
    setShowNewPassword(false);
    setCode('');
    setDevCode('');
    setPassCode('');
    setDob('');
    setError('');
    setNotice('');
    setSignedInUser(null);
    setAppealDone(null);
    setAppealCodeSent(false);
    // Warm the Google script even when the box opens on the email tab, so a
    // later tap on the Google tab shows the button at once.
    loadGoogleScript().catch(() => {});
    if (providersCache) {
      setProviders(providersCache);
      setProvidersReady(true);
    }
    let cancelled = false;
    loadProviders().then((res) => {
      if (cancelled) return;
      if (res) setProviders(res);
      setProvidersReady(true);
    });
    return () => { cancelled = true; };
  }, [open, inviteOnly]);

  function finish(data) {
    // Keep the sign-in on this device: the next visit opens signed in.
    if (data.token) setStoredToken(data.token, rememberMe);
    if (data.pass && data.pass.ok === false) {
      // The account is valid but the pass was refused: say so instead of
      // pretending the role was granted.
      setSignedInUser(data.user);
      setNotice(t('authm.passNotApplied', { message: data.pass.message }));
      onSuccess?.(data.user, data.trial_credit);
      return;
    }
    onSuccess?.(data.user, data.trial_credit);
    onClose?.();
  }

  async function submitPasswordLogin(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/auth/email/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, remember: rememberMe })
      });
      finish(res);
    } catch (err) {
      if (err.data?.code === 'PASSWORD_NOT_SET') {
        // The address is known but has no password yet: the one-time email code
        // is the way to create one.
        setNotice(err.message);
        setEmailStep('request');
      } else {
        setError(err.message);
      }
    } finally {
      setLoading(false);
    }
  }

  async function requestEmailCode(e) {
    e?.preventDefault?.();
    const resending = emailStep === 'verify';
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/auth/email/request-code', {
        method: 'POST',
        body: JSON.stringify({ email })
      });
      if (res.dev_code) setDevCode(res.dev_code);
      setCode('');
      if (resending) setNotice(t('authm.codeResent'));
      setEmailStep('verify');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function verifyEmailCode(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/email/verify', {
        method: 'POST',
        body: JSON.stringify({
          email,
          code,
          remember: true,
          password: newPassword,
          username: username || undefined,
          display_name: displayName || undefined,
          dob_declared: dob,
          guidelines_accepted: guidelines,
          pass_code: passCode.trim() || undefined
        })
      });
      finish(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function submitGoogle(credential) {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({ credential, ...profileRef.current })
      });
      finish(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!open || mode !== 'google' || !providers.google_client_id) return undefined;
    let cancelled = false;
    loadGoogleScript()
      .then((google) => {
        if (cancelled || !googleButtonRef.current) return;
        google.accounts.id.initialize({
          client_id: providers.google_client_id,
          callback: (response) => submitGoogle(response.credential)
        });
        const renderButton = () => {
          const el = googleButtonRef.current;
          if (cancelled || !el) return;
          // Google squashes its personalized "Continue as <name>" button inside a
          // small modal, so always draw the medium button (never personalized)
          // and scale it up to match the other buttons.
          const holderWidth = el.parentElement?.clientWidth || 320;
          const avail = Math.min(320, Math.max(200, Math.floor(holderWidth)));
          const scale = Math.min(1.25, avail / 200);
          const baseWidth = Math.max(200, Math.floor(avail / scale));
          el.innerHTML = '';
          el.style.width = `${Math.floor(baseWidth * scale)}px`;
          el.style.height = `${Math.round(32 * scale)}px`;
          google.accounts.id.renderButton(el, {
            theme: 'filled_black',
            size: 'medium',
            shape: 'pill',
            text: 'continue_with',
            width: baseWidth
          });
          const widget = el.firstElementChild;
          if (widget) {
            widget.style.transform = `scale(${scale})`;
            widget.style.transformOrigin = 'top left';
          }
        };
        renderButton();
        window.addEventListener('resize', renderButton);
        const observer = typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver(() => renderButton())
          : null;
        if (observer && googleButtonRef.current?.parentElement) {
          observer.observe(googleButtonRef.current.parentElement);
        }
        return () => {
          cancelled = true;
          window.removeEventListener('resize', renderButton);
          observer?.disconnect();
        };
      })
      .catch((err) => setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [open, mode, providers.google_client_id]);

  async function submitAccessCode(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/bypass-login', {
        method: 'POST',
        body: JSON.stringify({ bypass_token: bypassCode.trim() })
      });
      finish(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function submitAdminLogin(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/admin-login', {
        method: 'POST',
        body: JSON.stringify({ email: adminEmail.trim(), password: adminPassword })
      });
      finish(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function requestAppealCode(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/request-otp', {
        method: 'POST',
        body: JSON.stringify({ phone: appealPhone })
      });
      if (res.demo_otp) setDevCode(res.demo_otp);
      setAppealCodeSent(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function submitAppeal(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/appeal', {
        method: 'POST',
        body: JSON.stringify({ phone: appealPhone, code: appealCode, message: appealMessage })
      });
      setAppealDone(res.appeal);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  if (!open) return null;

  const tabClass = (id) => `flex-1 rounded-xl px-2 py-2 text-[11px] font-semibold transition ${
    mode === id ? 'bg-fuchsia-600 text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white'
  }`;

  const signupFields = (
    <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3">
      <button
        type="button"
        onClick={() => setShowSignupFields((value) => !value)}
        className="flex w-full items-center justify-between text-[11px] font-semibold text-slate-200"
      >
        <span>{t('authm.signupToggle')}</span>
        <span className="text-slate-400">{showSignupFields ? '−' : '+'}</span>
      </button>
      {showSignupFields ? (
        <div className="space-y-2 pt-1">
          <input
            aria-label={t('authm.usernameAria')}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={t('authm.usernamePlaceholder')}
            className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
          />
          <input
            aria-label={t('authm.displayNameAria')}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder={t('authm.displayNamePlaceholder')}
            className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
          />
          <div>
            <label htmlFor="auth-dob" className="text-[10px] text-slate-300">{t('authm.dobLabel')}</label>
            <input
              id="auth-dob"
              type="date"
              value={dob}
              required
              max={new Date().toISOString().slice(0, 10)}
              onChange={(e) => setDob(e.target.value)}
              style={{ colorScheme: 'dark' }}
              className="rw-date-input w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
            />
            <p className="mt-1 text-[10px] text-slate-300">{t('authm.dobHint')}</p>
          </div>
        </div>
      ) : null}
    </div>
  );

  const passCodeBlock = (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
      <button
        type="button"
        onClick={() => setShowPassCode((value) => !value)}
        className="flex w-full items-center justify-between gap-2 text-[11px] font-semibold text-slate-200"
      >
        <span className="inline-flex items-center gap-1.5">
          <Ticket className="h-3 w-3" /> {t('authm.passLabel')}
        </span>
        <span className="text-slate-400">{showPassCode ? '−' : '+'}</span>
      </button>
      {showPassCode ? <div className="pt-2">{passCodeField}</div> : null}
    </div>
  );

  const passCodeField = (
    <div>
      <label htmlFor="auth-pass-code" className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold text-amber-200">
        <Ticket className="h-3 w-3" /> {t('authm.passLabel')}
      </label>
      <input
        id="auth-pass-code"
        value={passCode}
        onChange={(e) => setPassCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
        inputMode="numeric"
        maxLength={6}
        placeholder="123456"
        autoComplete="off"
        className="w-full rounded-xl border border-amber-400/30 bg-[#090612] px-3 py-2.5 text-center font-mono text-base tracking-[0.4em] text-white"
      />
      <p className="mt-1 text-[10px] leading-relaxed text-slate-400">
        {t('authm.passHint')}
      </p>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-sm sm:items-center">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        tabIndex={-1}
        className="max-h-[calc(100dvh-1.5rem)] w-full max-w-md space-y-4 overflow-y-auto rounded-3xl border border-white/12 bg-[#0f0b1a]/85 p-5 shadow-[0_40px_100px_-40px_rgba(0,0,0,0.95)] backdrop-blur-2xl"
      >
        <div className="flex items-start justify-between">
          <div>
            <h3 id="auth-modal-title" className="text-sm font-bold text-white">
              {t('authm.title')}
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {t('authm.subtitle')}
            </p>
          </div>
          <button
            data-dialog-initial-focus
            onClick={onClose}
            aria-label={t('common.close')}
            className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {signedInUser ? (
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-amber-100">
              {notice}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-xl bg-fuchsia-600 py-2.5 font-semibold text-white hover:bg-fuchsia-500"
            >
              {t('authm.continue')}
            </button>
          </div>
        ) : (
          <>
            {!inviteOnly && mode !== 'admin' && (
              <div className="flex gap-1.5 rounded-2xl border border-white/10 bg-[#090612] p-1.5">
                <button type="button" onClick={() => { setMode('email'); setError(''); }} className={tabClass('email')}>
                  <Mail className="mx-auto mb-0.5 h-3.5 w-3.5" /> {t('authm.tabEmail')}
                </button>
                <button type="button" onClick={() => { setMode('google'); setError(''); }} className={tabClass('google')}>
                  <ShieldCheck className="mx-auto mb-0.5 h-3.5 w-3.5" /> {t('authm.tabGoogle')}
                </button>
              </div>
            )}

            {mode === 'email' && emailStep === 'login' && (
              <form onSubmit={submitPasswordLogin} className="space-y-3 text-xs">
                <div>
                  <label htmlFor="auth-email" className="mb-1 block text-[10px] font-semibold text-slate-300">
                    {t('authm.emailLabel')}
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
                  />
                </div>
                <div>
                  <label htmlFor="auth-password" className="mb-1 block text-[10px] font-semibold text-slate-300">
                    {t('authm.passwordLabel')}
                  </label>
                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showLoginPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t('authm.passwordPlaceholder')}
                      className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 pr-10 text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword((v) => !v)}
                      aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                    >
                      {showLoginPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-[11px] text-slate-300">
                  <input type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} className="h-3.5 w-3.5 rounded border-white/20 bg-[#090612]" />
                  Remember me
                </label>
                {notice && (
                  <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                    {notice}
                  </p>
                )}
                {error && <div role="alert" className="text-rose-400">{error}</div>}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-fuchsia-600 py-2.5 font-semibold text-white hover:bg-fuchsia-500 disabled:opacity-50"
                >
                  {loading ? t('authm.signingIn') : t('authm.signIn')}
                </button>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => { setEmailStep('request'); setShowSignupFields(true); setError(''); setNotice(''); }}
                    className="font-semibold text-fuchsia-200 hover:text-white"
                  >
                    {t('authm.createAccountLink')}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setEmailStep('request'); setShowSignupFields(false); setError(''); setNotice(''); }}
                    className="text-slate-300 hover:text-white"
                  >
                    {t('authm.forgotLink')}
                  </button>
                </div>
              </form>
            )}

            {mode === 'email' && emailStep === 'request' && (
              <form onSubmit={requestEmailCode} className="space-y-3 text-xs">
                <div>
                  <label htmlFor="auth-email" className="mb-1 block text-[10px] font-semibold text-slate-300">
                    {t('authm.emailLabel')}
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
                  />
                </div>
                {signupFields}
                {passCodeBlock}
                {providers.email_delivery === 'unconfigured' && (
                  <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                    {t('authm.emailNotConfigured')}
                  </p>
                )}
                {notice && (
                  <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                    {notice}
                  </p>
                )}
                {error && <div role="alert" className="text-rose-400">{error}</div>}
                <button
                  type="submit"
                  disabled={loading || providers.email_delivery === 'unconfigured'}
                  className="w-full rounded-xl bg-fuchsia-600 py-2.5 font-semibold text-white hover:bg-fuchsia-500 disabled:opacity-50"
                >
                  {loading ? t('authm.sendingCode') : t('authm.sendCode')}
                </button>
                <button
                  type="button"
                  onClick={() => { setEmailStep('login'); setError(''); }}
                  className="flex w-full items-center justify-center gap-1.5 pt-1 text-[11px] text-slate-300 hover:text-white"
                >
                  <ArrowLeft className="h-3 w-3" /> {t('authm.backToSignIn')}
                </button>
              </form>
            )}

            {mode === 'email' && emailStep === 'verify' && (
              <form onSubmit={verifyEmailCode} className="space-y-3 text-xs">
                <div className="text-[11px] text-slate-300">
                  {t('authm.codeSentTo')} <strong className="text-white">{email}</strong>
                </div>
                {devCode && (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-3 py-2 text-emerald-200">
                    {t('authm.devCode')} <strong className="font-mono">{devCode}</strong>
                  </div>
                )}
                <input
                  aria-label={t('authm.codeAria')}
                  inputMode="numeric"
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456"
                  className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-3 text-center font-mono text-lg tracking-[0.3em] text-white"
                />
                <div>
                  <label htmlFor="auth-new-password" className="mb-1 block text-[10px] font-semibold text-slate-300">
                    {t('authm.newPasswordLabel')}
                  </label>
                  <div className="relative">
                    <input
                      id="auth-new-password"
                      type={showNewPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder={t('authm.newPasswordPlaceholder')}
                      className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 pr-10 text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((v) => !v)}
                      aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                    >
                      {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                {signupFields}
                {passCodeBlock}
                {notice && (
                  <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200">
                    {notice}
                  </p>
                )}
                {error && <div role="alert" className="text-rose-400">{error}</div>}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-fuchsia-600 py-2.5 font-semibold text-white hover:bg-fuchsia-500 disabled:opacity-50"
                >
                  {loading ? t('authm.verifying') : t('authm.verifyContinue')}
                </button>
                <button
                  type="button"
                  onClick={() => requestEmailCode()}
                  disabled={loading}
                  className="w-full rounded-xl border border-white/10 py-2 text-[11px] font-semibold text-slate-200 hover:bg-white/10 disabled:opacity-50"
                >
                  {t('authm.resendCode')}
                </button>
                <button
                  type="button"
                  onClick={() => { setEmailStep('request'); setCode(''); setError(''); setNotice(''); }}
                  className="flex w-full items-center justify-center gap-1.5 pt-1 text-[11px] text-slate-300 hover:text-white"
                >
                  <ArrowLeft className="h-3 w-3" /> {t('authm.differentEmail')}
                </button>
              </form>
            )}

            {mode === 'google' && (
              <div className="space-y-3 text-xs">
                {!providersReady ? (
                  <div className="flex min-h-[44px] w-full items-center justify-center gap-2 text-[11px] text-slate-300">
                    <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
                    {t('common.loading')}
                  </div>
                ) : providers.google_configured ? (
                  <>
                    <p className="text-[11px] leading-relaxed text-slate-300">
                      {t('authm.googleBody')}
                    </p>
                    {signupFields}
                    {passCodeBlock}
                    <div className="flex min-h-[44px] w-full items-center justify-center">
                      <div ref={googleButtonRef} />
                    </div>
                  </>
                ) : (
                  <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                    {t('authm.googleNotConfigured')}
                  </p>
                )}
                {error && <div role="alert" className="text-rose-400">{error}</div>}
              </div>
            )}

            {mode === 'code' && (
              <form onSubmit={submitAccessCode} className="space-y-3 text-xs">
                <label htmlFor="auth-access-code" className="block text-[10px] font-semibold text-slate-300">
                  {t('authm.accessCodeLabel')}
                </label>
                <input
                  id="auth-access-code"
                  value={bypassCode}
                  onChange={(e) => setBypassCode(e.target.value)}
                  placeholder="123456"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  required
                  className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 font-mono text-white"
                />
                <p className="text-[10px] leading-relaxed text-slate-400">
                  {t('authm.accessCodeHint')}
                </p>
                {error && <div role="alert" className="text-rose-400">{error}</div>}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-cyan-600 py-2.5 font-semibold text-white hover:bg-cyan-500"
                >
                  {loading ? t('authm.signingIn') : t('authm.signInWithCode')}
                </button>
              </form>
            )}

            {mode === 'admin' && (
              <form onSubmit={submitAdminLogin} className="space-y-3 text-xs">
                <div>
                  <label htmlFor="auth-admin-email" className="mb-1 block text-[10px] font-semibold text-slate-300">
                    {t('authm.adminEmailLabel')}
                  </label>
                  <input
                    id="auth-admin-email"
                    type="email"
                    autoComplete="username"
                    required
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    placeholder="owner@example.com"
                    className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
                  />
                </div>
                <div>
                  <label htmlFor="auth-admin-password" className="mb-1 block text-[10px] font-semibold text-slate-300">
                    {t('authm.adminPasswordLabel')}
                  </label>
                  <div className="relative">
                    <input
                      id="auth-admin-password"
                      type={showAdminPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 pr-10 text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowAdminPassword((v) => !v)}
                      aria-label={showAdminPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                    >
                      {showAdminPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-[11px] text-slate-300">
                  <input type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} className="h-3.5 w-3.5 rounded border-white/20 bg-[#090612]" />
                  Remember me
                </label>
                <p className="text-[10px] leading-relaxed text-slate-400">
                  {t('authm.adminHint')}
                </p>
                {error && <div role="alert" className="text-rose-400">{error}</div>}
                <button
                  type="submit"
                  disabled={loading}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 py-2.5 font-semibold text-[#1a1206] hover:bg-amber-400 disabled:opacity-50"
                >
                  <ShieldCheck className="h-4 w-4" />
                  {loading ? t('authm.signingIn') : t('authm.adminSignIn')}
                </button>
                <button
                  type="button"
                  onClick={() => { setMode(inviteOnly ? 'code' : 'email'); setError(''); }}
                  className="flex w-full items-center justify-center gap-1.5 text-[11px] text-slate-300 hover:text-white"
                >
                  <ArrowLeft className="h-3 w-3" /> {t('authm.backToSignIn')}
                </button>
              </form>
            )}

            {mode === 'appeal' && (
              <div className="space-y-3 text-xs">
                {appealDone ? (
                  <div className="space-y-3">
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/15 p-3 text-emerald-100">
                      {t('authm.appealSubmitted', { id: appealDone.id })}
                    </div>
                    <button
                      type="button"
                      onClick={() => { setMode('email'); setAppealDone(null); }}
                      className="w-full rounded-xl bg-fuchsia-600 py-2.5 font-semibold text-white"
                    >
                      {t('authm.backToSignIn')}
                    </button>
                  </div>
                ) : (
                  <form onSubmit={appealCodeSent ? submitAppeal : requestAppealCode} className="space-y-3">
                    <p className="text-[11px] leading-relaxed text-slate-300">
                      {t('authm.appealBody')}
                    </p>
                    <input
                      aria-label={t('authm.appealPhoneAria')}
                      inputMode="numeric"
                      required
                      value={appealPhone}
                      onChange={(e) => setAppealPhone(e.target.value)}
                      placeholder={t('authm.appealPhonePlaceholder')}
                      className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
                    />
                    {appealCodeSent && (
                      <>
                        {devCode && (
                          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-3 py-2 text-emerald-200">
                            {t('authm.devCode')} <strong className="font-mono">{devCode}</strong>
                          </div>
                        )}
                        <input
                          aria-label={t('authm.otpAria')}
                          required
                          value={appealCode}
                          onChange={(e) => setAppealCode(e.target.value)}
                          placeholder={t('authm.otpPlaceholder')}
                          className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
                        />
                        <textarea
                          aria-label={t('authm.appealMessageAria')}
                          required
                          rows={4}
                          value={appealMessage}
                          onChange={(e) => setAppealMessage(e.target.value)}
                          placeholder={t('authm.appealMessagePlaceholder')}
                          className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
                        />
                      </>
                    )}
                    {error && <div role="alert" className="text-rose-400">{error}</div>}
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full rounded-xl bg-cyan-600 py-2.5 font-semibold text-white hover:bg-cyan-500"
                    >
                      {loading ? t('authm.working') : (appealCodeSent ? t('authm.submitAppeal') : t('authm.sendCodeShort'))}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setMode('email'); setError(''); }}
                      className="flex w-full items-center justify-center gap-1.5 text-[11px] text-slate-300 hover:text-white"
                    >
                      <ArrowLeft className="h-3 w-3" /> {t('authm.backToSignIn')}
                    </button>
                  </form>
                )}
              </div>
            )}

            {!inviteOnly && mode !== 'appeal' && mode !== 'admin' && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3 text-[10px]">
                <button
                  type="button"
                  onClick={() => { setMode('code'); setError(''); }}
                  className="inline-flex items-center gap-1.5 text-cyan-300 hover:text-cyan-200"
                >
                  <KeyRound className="h-3 w-3" /> {t('authm.haveCode')}
                </button>
                <button
                  type="button"
                  onClick={() => { setMode('admin'); setError(''); }}
                  className="inline-flex items-center gap-1.5 text-amber-300 hover:text-amber-200"
                >
                  <ShieldCheck className="h-3 w-3" /> {t('authm.adminLink')}
                </button>
                <button
                  type="button"
                  onClick={() => { setMode('appeal'); setError(''); }}
                  className="inline-flex items-center gap-1.5 text-slate-400 hover:text-white"
                >
                  <ShieldCheck className="h-3 w-3" /> {t('authm.appealLink')}
                </button>
              </div>
            )}

            {inviteOnly && mode === 'code' && (
              <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                <CheckCircle2 className="h-3 w-3" /> {t('authm.closedBeta')}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
