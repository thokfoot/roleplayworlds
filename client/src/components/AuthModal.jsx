import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, CheckCircle2, Fingerprint, KeyRound, Mail, ShieldCheck, Ticket, X
} from 'lucide-react';
import { apiFetch, setStoredToken } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { describePasskeyError, getPasskey, passkeysSupported } from '../lib/webauthn';

const GOOGLE_SCRIPT_ID = 'google-identity-services';

function loadGoogleScript() {
  if (typeof window === 'undefined') return Promise.reject(new Error('Google Sign-In is unavailable.'));
  if (window.google?.accounts?.id) return Promise.resolve(window.google);
  return new Promise((resolve, reject) => {
    const existing = document.getElementById(GOOGLE_SCRIPT_ID);
    const script = existing || document.createElement('script');
    script.id = GOOGLE_SCRIPT_ID;
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(window.google);
    script.onerror = () => reject(new Error('Could not load Google Sign-In. Check your connection.'));
    if (!existing) document.head.appendChild(script);
  });
}

export function AuthModal({ open, inviteOnly = false, onClose, onSuccess }) {
  const { t } = useI18n();
  const dialogRef = useDialogA11y(open, onClose);
  const [mode, setMode] = useState('email'); // email | passkey | google | code | appeal
  const [emailStep, setEmailStep] = useState('login'); // login | request | verify
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [newPassword, setNewPassword] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState('');
  const [passCode, setPassCode] = useState('');
  const [showSignupFields, setShowSignupFields] = useState(false);
  const [showPassCode, setShowPassCode] = useState(false);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [dob, setDob] = useState('1998-01-01');
  const [guidelines, setGuidelines] = useState(false);
  const [bypassCode, setBypassCode] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [appealPhone, setAppealPhone] = useState('');  const [appealCodeSent, setAppealCodeSent] = useState(false);
  const [appealCode, setAppealCode] = useState('');
  const [appealMessage, setAppealMessage] = useState('');
  const [appealDone, setAppealDone] = useState(null);
  const [providers, setProviders] = useState({
    google_configured: false,
    google_client_id: '',
    email_delivery: 'unknown',
    passkey_rp_id: 'localhost'
  });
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
    setRemember(true);
    setNewPassword('');
    setCode('');
    setDevCode('');
    setPassCode('');
    setError('');
    setNotice('');
    setSignedInUser(null);
    setAppealDone(null);
    setAppealCodeSent(false);
    apiFetch('/api/auth/signup-requirements')
      .then((res) => setProviders(res))
      .catch(() => null);
  }, [open, inviteOnly]);

  function finish(data) {
    if (data.token) setStoredToken(data.token, remember);
    if (data.pass && data.pass.ok === false) {
      // The account is valid but the pass was refused: say so instead of
      // pretending the role was granted.
      setSignedInUser(data.user);
      setNotice(t('authm.passNotApplied', { message: data.pass.message }));
      onSuccess?.(data.user);
      return;
    }
    onSuccess?.(data.user);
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
        body: JSON.stringify({ email, password, remember })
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
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/email/request-code', {
        method: 'POST',
        body: JSON.stringify({ email })
      });
      if (res.dev_code) setDevCode(res.dev_code);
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
          remember,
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

  async function signInWithPasskey() {
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const optionsRes = await apiFetch('/api/auth/passkey/login/options', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim() || undefined })
      });
      const credential = await getPasskey(optionsRes.options);
      const res = await apiFetch('/api/auth/passkey/login/verify', {
        method: 'POST',
        body: JSON.stringify({ challenge: optionsRes.options.challenge, credential })
      });
      finish(res);
    } catch (err) {
      setError(err?.name ? describePasskeyError(err) : err.message);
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
        googleButtonRef.current.innerHTML = '';
        google.accounts.id.renderButton(googleButtonRef.current, {
          theme: 'filled_black',
          size: 'large',
          shape: 'pill',
          text: 'continue_with',
          width: 300
        });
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
              onChange={(e) => setDob(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
            />
          </div>
          <label className="flex cursor-pointer items-start gap-2 text-[11px] text-slate-300">
            <input
              type="checkbox"
              checked={guidelines}
              onChange={(e) => setGuidelines(e.target.checked)}
              className="mt-0.5 accent-fuchsia-500"
            />
            <span>{t('authm.guidelinesAccept')}</span>
          </label>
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
        onChange={(e) => setPassCode(e.target.value)}
        placeholder="RW-MST-… or RW-ADM-…"
        autoComplete="off"
        className="w-full rounded-xl border border-amber-400/30 bg-[#090612] px-3 py-2.5 font-mono text-xs text-white"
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
                <button type="button" onClick={() => { setMode('passkey'); setError(''); }} className={tabClass('passkey')}>
                  <Fingerprint className="mx-auto mb-0.5 h-3.5 w-3.5" /> {t('authm.tabPasskey')}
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
                  <input
                    id="auth-password"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('authm.passwordPlaceholder')}
                    className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
                  />
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(e) => setRemember(e.target.checked)}
                    className="h-3.5 w-3.5 accent-fuchsia-500"
                  />
                  <span>{t('authm.rememberMe')}</span>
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
                <button
                  type="button"
                  onClick={() => { setEmailStep('request'); setError(''); setNotice(''); }}
                  className="w-full text-[11px] text-slate-300 hover:text-white"
                >
                  {t('authm.forgotPassword')}
                </button>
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
                  <input
                    id="auth-new-password"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={t('authm.newPasswordPlaceholder')}
                    className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
                  />
                </div>
                {signupFields}
                {passCodeBlock}
                {error && <div role="alert" className="text-rose-400">{error}</div>}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-fuchsia-600 py-2.5 font-semibold text-white hover:bg-fuchsia-500"
                >
                  {loading ? t('authm.verifying') : t('authm.verifyContinue')}
                </button>
                <button
                  type="button"
                  onClick={() => { setEmailStep('request'); setCode(''); setError(''); }}
                  className="flex w-full items-center justify-center gap-1.5 pt-1 text-[11px] text-slate-300 hover:text-white"
                >
                  <ArrowLeft className="h-3 w-3" /> {t('authm.differentEmail')}
                </button>
              </form>
            )}

            {mode === 'passkey' && (
              <div className="space-y-3 text-xs">
                <p className="text-[11px] leading-relaxed text-slate-300">
                  {t('authm.passkeyBody')}
                </p>
                <input
                  aria-label={t('authm.passkeyEmailAria')}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t('authm.passkeyEmailPlaceholder')}
                  className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
                />
                {!passkeysSupported() && (
                  <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                    {t('authm.passkeyUnsupported')}
                  </p>
                )}
                {error && <div role="alert" className="text-rose-400">{error}</div>}
                <button
                  type="button"
                  onClick={signInWithPasskey}
                  disabled={loading || !passkeysSupported()}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-600 py-3 font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                >
                  <Fingerprint className="h-4 w-4" />
                  {loading ? t('authm.passkeyWaiting') : t('authm.passkeyContinue')}
                </button>
                <p className="text-center text-[10px] text-slate-400">
                  {t('authm.passkeyAddHint')}
                </p>
              </div>
            )}

            {mode === 'google' && (
              <div className="space-y-3 text-xs">
                {providers.google_configured ? (
                  <>
                    <p className="text-[11px] leading-relaxed text-slate-300">
                      {t('authm.googleBody')}
                    </p>
                    {signupFields}
                    {passCodeBlock}
                    <div ref={googleButtonRef} className="flex justify-center py-1" />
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
                  placeholder="rwbp_…"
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
                  <input
                    id="auth-admin-password"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
                  />
                </div>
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
