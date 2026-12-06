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
  const [emailStep, setEmailStep] = useState('request'); // request | verify
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState('');
  const [passCode, setPassCode] = useState('');
  const [showSignupFields, setShowSignupFields] = useState(false);
  const [codeTtl, setCodeTtl] = useState(0);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [dob, setDob] = useState('');
  const [flashTick, setFlashTick] = useState(0);
  const [guidelines, setGuidelines] = useState(false);
  const [bypassCode, setBypassCode] = useState('');
  const [appealPhone, setAppealPhone] = useState('');
  const [appealCodeSent, setAppealCodeSent] = useState(false);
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
  const guidelinesRef = useRef(null);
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
    setEmailStep('request');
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
    if (data.token) setStoredToken(data.token);
    if (data.pass && data.pass.ok === false) {
      // The account is valid but the pass was refused: say so instead of
      // pretending the role was granted.
      setSignedInUser(data.user);
      setNotice(`Signed in, but the pass was not applied: ${data.pass.message}`);
      onSuccess?.(data.user);
      return;
    }
    onSuccess?.(data.user);
    onClose?.();
  }

  // The guidelines checkbox lives inside the collapsible signup panel. When the
  // server rejects a new account for it, open that panel and say where to tick.
  // The mandatory guidelines tick lives in the collapsible signup panel, so a
  // missed tick flashes that box instead of only printing red text.
  function flashGuidelines() {
    setShowSignupFields(true);
    setFlashTick((value) => value + 1);
    window.setTimeout(() => {
      guidelinesRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    }, 90);
  }

  function declaredAge(value) {
    if (!value) return null;
    const born = new Date(value);
    if (Number.isNaN(born.getTime())) return null;
    return (Date.now() - born.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
  }

  // Name and date of birth are required for a new account, and the guidelines
  // tick is mandatory. Checked here so a fixable mistake never spends a code.
  function validateSignupForm() {
    const name = displayName.trim();
    const fillingSignup = showSignupFields && (username.trim() !== '' || name !== '' || dob !== '' || guidelines);
    if (!fillingSignup) return true;
    if (name.length < 2) {
      setShowSignupFields(true);
      setError(t('auth.nameRequired'));
      return false;
    }
    if (!dob) {
      setShowSignupFields(true);
      setError(t('auth.dobRequired'));
      return false;
    }
    const age = declaredAge(dob);
    if (age === null || age < 18) {
      setShowSignupFields(true);
      setError(t('auth.ageRequired'));
      return false;
    }
    if (!guidelines) {
      flashGuidelines();
      setError(t('auth.guidelinesRequired'));
      return false;
    }
    return true;
  }

  function handleAuthError(input) {
    const text = typeof input === 'string' ? input : String(input?.message || '');
    const code = typeof input === 'string' ? '' : String(input?.code || input?.data?.code || '');
    if (code === 'GUIDELINES_REQUIRED' || /community guidelines/i.test(text)) {
      setShowSignupFields(true);
      flashGuidelines();
      setError(t('auth.guidelinesRequiredServer'));
      return;
    }
    if (code === 'NAME_REQUIRED') {
      setShowSignupFields(true);
      setError(t('auth.nameRequired'));
      return;
    }
    if (code === 'DOB_REQUIRED') {
      setShowSignupFields(true);
      setError(t('auth.dobRequired'));
      return;
    }
    if (code === 'AGE_RESTRICTED') {
      setShowSignupFields(true);
      setError(t('auth.ageRequired'));
      return;
    }
    setError(text);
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
      setCodeTtl(Number(res.expires_in_minutes) || 0);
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
          username: username || undefined,
          display_name: displayName || undefined,
          dob_declared: dob,
          guidelines_accepted: guidelines,
          pass_code: passCode.trim() || undefined
        })
      });
      finish(res);
    } catch (err) {
      handleAuthError(err);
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
      handleAuthError(err?.name ? describePasskeyError(err) : err);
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
      handleAuthError(err);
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
        <span>New here? Create your account</span>
        <span className="text-slate-400">{showSignupFields ? '−' : '+'}</span>
      </button>
      {showSignupFields ? (
        <div className="space-y-2 pt-1">
          <input
            aria-label="Username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Username (letters, numbers, _)"
            className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
          />
          <input
            id="auth-display-name"
            aria-label="Display name"
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder={t('auth.displayNamePlaceholder')}
            className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
          />
          <div>
            <label htmlFor="auth-dob" className="text-[10px] text-slate-300">{t('auth.dobLabelRequired')}</label>
            <input
              id="auth-dob"
              type="date"
              required
              value={dob}
              onChange={(e) => setDob(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
            />
          </div>
          <label
            key={flashTick}
            ref={guidelinesRef}
            className={`flex cursor-pointer items-start gap-2 rounded-xl p-1.5 text-[11px] text-slate-300 ${flashTick ? 'rw-guidelines-flash' : ''}`}
          >
            <input
              type="checkbox"
              checked={guidelines}
              onChange={(e) => setGuidelines(e.target.checked)}
              className="mt-0.5 accent-fuchsia-500"
            />
            <span>{t('auth.guidelinesAcceptRequired')}</span>
          </label>
        </div>
      ) : null}
    </div>
  );

  const passCodeField = (
    <div>
      <label htmlFor="auth-pass-code" className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold text-amber-200">
        <Ticket className="h-3 w-3" /> Special Access Pass (optional)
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
        A Master Pass unlocks Story Master Studio. An Admin Pass grants only the permissions assigned to it.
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
              Sign in to Roleplay Worlds
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-400">
              No phone number needed. Use email, a passkey or Google.
            </p>
          </div>
          <button
            data-dialog-initial-focus
            onClick={onClose}
            aria-label="Close"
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
              Continue
            </button>
          </div>
        ) : (
          <>
            {!inviteOnly && (
              <div className="flex gap-1.5 rounded-2xl border border-white/10 bg-[#090612] p-1.5">
                <button type="button" onClick={() => { setMode('email'); setError(''); }} className={tabClass('email')}>
                  <Mail className="mx-auto mb-0.5 h-3.5 w-3.5" /> Email
                </button>
                <button type="button" onClick={() => { setMode('passkey'); setError(''); }} className={tabClass('passkey')}>
                  <Fingerprint className="mx-auto mb-0.5 h-3.5 w-3.5" /> Passkey
                </button>
                <button type="button" onClick={() => { setMode('google'); setError(''); }} className={tabClass('google')}>
                  <ShieldCheck className="mx-auto mb-0.5 h-3.5 w-3.5" /> Google
                </button>
              </div>
            )}

            {mode === 'email' && emailStep === 'request' && (
              <form onSubmit={requestEmailCode} className="space-y-3 text-xs">
                <div>
                  <label htmlFor="auth-email" className="mb-1 block text-[10px] font-semibold text-slate-300">
                    Email address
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
                {passCodeField}
                {providers.email_delivery === 'unconfigured' && (
                  <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                    Email delivery is not configured on this deployment. Use a passkey or Google instead.
                  </p>
                )}
                {error && <div role="alert" className="text-rose-400">{error}</div>}
                <button
                  type="submit"
                  disabled={loading || providers.email_delivery === 'unconfigured'}
                  className="w-full rounded-xl bg-fuchsia-600 py-2.5 font-semibold text-white hover:bg-fuchsia-500 disabled:opacity-50"
                >
                  {loading ? 'Sending code…' : 'Email me a sign-in code'}
                </button>
              </form>
            )}

            {mode === 'email' && emailStep === 'verify' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (validateSignupForm()) verifyEmailCode(e);
                }}
                className="space-y-3 text-xs"
              >
                <div className="text-[11px] text-slate-300">
                  Code sent to <strong className="text-white">{email}</strong>
                </div>
                {codeTtl > 0 && (
                  <div className="text-[10px] text-slate-400">{t('auth.codeExpires', { minutes: codeTtl })}</div>
                )}
                {devCode && (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-3 py-2 text-emerald-200">
                    Development code: <strong className="font-mono">{devCode}</strong>
                  </div>
                )}
                <input
                  aria-label="6-digit code"
                  inputMode="numeric"
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456"
                  className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-3 text-center font-mono text-lg tracking-[0.3em] text-white"
                />
                {signupFields}
                {passCodeField}
                {error && <div role="alert" className="text-rose-400">{error}</div>}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-fuchsia-600 py-2.5 font-semibold text-white hover:bg-fuchsia-500"
                >
                  {loading ? 'Verifying…' : 'Verify & continue'}
                </button>
                {!guidelines && (
                  <p className="text-[10px] leading-relaxed text-slate-400">
                    {t('auth.signupHint')}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => { setEmailStep('request'); setCode(''); setError(''); }}
                  className="flex w-full items-center justify-center gap-1.5 pt-1 text-[11px] text-slate-300 hover:text-white"
                >
                  <ArrowLeft className="h-3 w-3" /> Use a different email
                </button>
              </form>
            )}

            {mode === 'passkey' && (
              <div className="space-y-3 text-xs">
                <p className="text-[11px] leading-relaxed text-slate-300">
                  Your passkey is created and kept on your own device. Roleplay Worlds only stores its public key —
                  never a fingerprint, face or any biometric data.
                </p>
                <input
                  aria-label="Email for passkey"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email (optional if your device offers a passkey)"
                  className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
                />
                {!passkeysSupported() && (
                  <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                    This browser does not support passkeys. Use email or Google instead.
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
                  {loading ? 'Waiting for your device…' : 'Continue with a passkey'}
                </button>
                <p className="text-center text-[10px] text-slate-400">
                  Add a passkey after signing in from Account → Sign-in &amp; security.
                </p>
              </div>
            )}

            {mode === 'google' && (
              <div className="space-y-3 text-xs">
                {providers.google_configured ? (
                  <>
                    <p className="text-[11px] leading-relaxed text-slate-300">
                      Google sign-in is free and links to one Roleplay Worlds account by your verified email.
                    </p>
                    {signupFields}
                    {passCodeField}
                    <div ref={googleButtonRef} className="flex justify-center py-1" />
                  </>
                ) : (
                  <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                    Google sign-in is not configured on this deployment. Add GOOGLE_CLIENT_ID to enable it,
                    or use email/passkey.
                  </p>
                )}
                {error && <div role="alert" className="text-rose-400">{error}</div>}
              </div>
            )}

            {mode === 'code' && (
              <form onSubmit={submitAccessCode} className="space-y-3 text-xs">
                <label htmlFor="auth-access-code" className="block text-[10px] font-semibold text-slate-300">
                  Admin / invite access code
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
                  Issued by a Root Admin from the Admin console. Codes are single-use and expire.
                </p>
                {error && <div role="alert" className="text-rose-400">{error}</div>}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-cyan-600 py-2.5 font-semibold text-white hover:bg-cyan-500"
                >
                  {loading ? 'Signing in…' : 'Sign in with access code'}
                </button>
              </form>
            )}

            {mode === 'appeal' && (
              <div className="space-y-3 text-xs">
                {appealDone ? (
                  <div className="space-y-3">
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/15 p-3 text-emerald-100">
                      Appeal #{appealDone.id} submitted for review. You will be notified when it is decided.
                    </div>
                    <button
                      type="button"
                      onClick={() => { setMode('email'); setAppealDone(null); }}
                      className="w-full rounded-xl bg-fuchsia-600 py-2.5 font-semibold text-white"
                    >
                      Back to sign in
                    </button>
                  </div>
                ) : (
                  <form onSubmit={appealCodeSent ? submitAppeal : requestAppealCode} className="space-y-3">
                    <p className="text-[11px] leading-relaxed text-slate-300">
                      For an existing account that was restricted. This legacy path uses the phone number already on
                      that account; it is never collected from new members.
                    </p>
                    <input
                      aria-label="Account phone number"
                      inputMode="numeric"
                      required
                      value={appealPhone}
                      onChange={(e) => setAppealPhone(e.target.value)}
                      placeholder="10-digit number on the account"
                      className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
                    />
                    {appealCodeSent && (
                      <>
                        {devCode && (
                          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-3 py-2 text-emerald-200">
                            Development code: <strong className="font-mono">{devCode}</strong>
                          </div>
                        )}
                        <input
                          aria-label="OTP code"
                          required
                          value={appealCode}
                          onChange={(e) => setAppealCode(e.target.value)}
                          placeholder="OTP code"
                          className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-white"
                        />
                        <textarea
                          aria-label="Appeal message"
                          required
                          rows={4}
                          value={appealMessage}
                          onChange={(e) => setAppealMessage(e.target.value)}
                          placeholder="Explain the situation (at least 20 characters)"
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
                      {loading ? 'Working…' : (appealCodeSent ? 'Submit appeal' : 'Send code')}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setMode('email'); setError(''); }}
                      className="flex w-full items-center justify-center gap-1.5 text-[11px] text-slate-300 hover:text-white"
                    >
                      <ArrowLeft className="h-3 w-3" /> Back to sign in
                    </button>
                  </form>
                )}
              </div>
            )}

            {!inviteOnly && mode !== 'appeal' && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3 text-[10px]">
                <button
                  type="button"
                  onClick={() => { setMode('code'); setError(''); }}
                  className="inline-flex items-center gap-1.5 text-cyan-300 hover:text-cyan-200"
                >
                  <KeyRound className="h-3 w-3" /> Have an access code?
                </button>
                <button
                  type="button"
                  onClick={() => { setMode('appeal'); setError(''); }}
                  className="inline-flex items-center gap-1.5 text-slate-400 hover:text-white"
                >
                  <ShieldCheck className="h-3 w-3" /> Restricted account appeal
                </button>
              </div>
            )}

            {inviteOnly && mode === 'code' && (
              <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                <CheckCircle2 className="h-3 w-3" /> Closed beta: an Admin-issued access code is required.
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
