import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2, Fingerprint, KeyRound, Mail, ShieldCheck, Ticket, Trash2
} from 'lucide-react';
import { apiFetch, setStoredToken } from '../api';
import { createPasskey, describePasskeyError, passkeysSupported } from '../lib/webauthn';
import { useI18n } from '../i18n/I18nProvider.jsx';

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
    script.onerror = () => reject(new Error('Could not load Google Sign-In.'));
    if (!existing) document.head.appendChild(script);
  });
}

function methodBadge(active, label) {
  return (
    <span className={`rw-badge border ${active
      ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
      : 'border-white/15 bg-white/5 text-slate-300'}`}>
      {label}
    </span>
  );
}

export function SecuritySettings({ currentUser, onUserUpdated, onToast }) {
  const { t } = useI18n();
  const [methods, setMethods] = useState(null);
  const [access, setAccess] = useState(null);
  const [passCode, setPassCode] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [linkStage, setLinkStage] = useState('idle');
  const [linkEmail, setLinkEmail] = useState('');
  const [linkCode, setLinkCode] = useState('');
  const [linkDevCode, setLinkDevCode] = useState('');
  const googleButtonRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const [methodsRes, accessRes] = await Promise.all([
        apiFetch('/api/auth/methods'),
        apiFetch('/api/auth/access')
      ]);
      setMethods(methodsRes);
      setAccess(accessRes);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!access?.google_client_id || methods?.google_linked || !googleButtonRef.current) return undefined;
    let cancelled = false;
    loadGoogleScript()
      .then((google) => {
        if (cancelled || !googleButtonRef.current) return;
        google.accounts.id.initialize({
          client_id: access.google_client_id,
          callback: async (response) => {
            setBusy('google');
            setError('');
            try {
              const res = await apiFetch('/api/auth/google/link', {
                method: 'POST',
                body: JSON.stringify({ credential: response.credential })
              });
              setStoredToken(res.token);
              onUserUpdated?.(res.user);
              setNotice(t('security.googleLinkedNotice', { email: res.user.email }));
              setBusy('');
              load();
            } catch (err) {
              setError(err.message);
              setBusy('');
            }
          }
        });
        googleButtonRef.current.innerHTML = '';
        google.accounts.id.renderButton(googleButtonRef.current, {
          theme: 'filled_black',
          size: 'medium',
          shape: 'pill',
          text: 'continue_with',
          width: 260
        });
      })
      .catch((err) => setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [access?.google_client_id, methods?.google_linked, load, onUserUpdated]);

  async function addPasskey() {
    setBusy('passkey');
    setError('');
    setNotice('');
    try {
      const optionsRes = await apiFetch('/api/auth/passkey/register/options', { method: 'POST' });
      const credential = await createPasskey(optionsRes.options);
      const platform = navigator.userAgentData?.platform || navigator.platform || 'This device';
      const res = await apiFetch('/api/auth/passkey/register/verify', {
        method: 'POST',
        body: JSON.stringify({
          challenge: optionsRes.options.challenge,
          credential,
          device_label: t('security.devicePasskey', { platform }).slice(0, 40)
        })
      });
      setMethods((prev) => ({ ...prev, passkeys: res.passkeys }));
      setNotice(t('security.passAdded'));
      onToast?.(t('security.passAddedToast'));
    } catch (err) {
      setError(err?.name ? describePasskeyError(err) : err.message);
    } finally {
      setBusy('');
    }
  }

  async function removePasskey(passkey) {
    setBusy(`remove-${passkey.id}`);
    setError('');
    try {
      const res = await apiFetch(`/api/auth/passkey/${passkey.id}`, { method: 'DELETE' });
      setMethods((prev) => ({ ...prev, passkeys: res.passkeys }));
      setNotice(t('security.removedPasskey', { label: passkey.device_label }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  async function redeemPass(e) {
    e.preventDefault();
    setBusy('pass');
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/auth/passes/redeem', {
        method: 'POST',
        body: JSON.stringify({ code: passCode })
      });
      if (res.token) setStoredToken(res.token);
      onUserUpdated?.(res.user);
      setPassCode('');
      setNotice(res.message);
      onToast?.(res.message);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  async function requestEmailLink(e) {
    e.preventDefault();
    setBusy('link-request');
    setError('');
    setNotice('');
    try {
      const res = await apiFetch('/api/auth/email/request-code', {
        method: 'POST',
        body: JSON.stringify({ email: linkEmail, purpose: 'link' })
      });
      setLinkDevCode(res.dev_code || '');
      setLinkStage('code');
      setNotice(t('security.codeSentNotice', { email: linkEmail }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  async function verifyEmailLink(e) {
    e.preventDefault();
    setBusy('link-verify');
    setError('');
    try {
      const res = await apiFetch('/api/auth/email/verify', {
        method: 'POST',
        body: JSON.stringify({ email: linkEmail, code: linkCode })
      });
      if (res.token) setStoredToken(res.token);
      onUserUpdated?.(res.user);
      setNotice(t('security.emailLinked', { email: res.user.email }));
      onToast?.(t('security.emailLinkedToast'));
      setLinkStage('idle');
      setLinkEmail('');
      setLinkCode('');
      setLinkDevCode('');
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  const roleLabel = access?.role === 'admin'
    ? (access.is_root_admin ? t('security.roleRootAdmin') : t('security.roleDelegated'))
    : access?.role === 'master'
      ? t('security.roleMaster')
      : t('security.roleParticipant');

  return (
    <section className="rw-card space-y-4 p-5">
      <div>
        <p className="rw-eyebrow">
          <span className="rw-eyebrow-rule" aria-hidden="true" />
          {t('security.eyebrow')}
        </p>
        <h3 className="rw-display mt-1.5 text-2xl text-ivory">{t('security.title')}</h3>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
          {t('security.subtitle')}
        </p>
      </div>

      {error ? <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/15 p-3 text-[11px] text-rose-200">{error}</div> : null}
      {notice ? <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/15 p-3 text-[11px] text-emerald-200">{notice}</div> : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rw-card-inset space-y-2 p-3.5 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold text-white">
              <Mail className="h-3.5 w-3.5 text-cyan-300" /> {t('security.email')}
            </span>
            {methodBadge(Boolean(methods?.email_linked), methods?.email_linked ? t('security.linked') : t('security.notLinked'))}
          </div>
          <div className="truncate text-slate-300">
            {methods?.email || (methods?.legacy_phone_linked ? t('security.legacyPhone') : t('security.noEmail'))}
          </div>
          {methods?.email && !methods?.email_verified ? (
            <div className="text-[10px] text-amber-200">{t('security.emailNotVerified')}</div>
          ) : null}
          {methods && !methods.email_linked ? (
            linkStage === 'idle' ? (
              <button
                type="button"
                onClick={() => { setLinkStage('email'); setError(''); setNotice(''); }}
                className="min-h-8 rounded-lg border border-white/15 px-2.5 py-1 text-[10px] font-semibold text-slate-200 hover:border-cyan-300/50 hover:text-white"
              >
                {t('security.addEmail')}
              </button>
            ) : (
              <form onSubmit={linkStage === 'code' ? verifyEmailLink : requestEmailLink} className="space-y-2 pt-1">
                {linkStage === 'email' ? (
                  <input
                    type="email"
                    required
                    aria-label={t('security.emailAria')}
                    value={linkEmail}
                    onChange={(event) => setLinkEmail(event.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-lg border border-white/10 bg-[#090612] px-2.5 py-2 text-[11px] text-white"
                  />
                ) : (
                  <>
                    <p className="text-[10px] text-slate-300">{t('security.codeSentTo', { email: linkEmail })}</p>
                    {linkDevCode ? (
                      <p className="text-[10px] text-emerald-200">{t('security.devCode')} <strong>{linkDevCode}</strong></p>
                    ) : null}
                    <input
                      required
                      aria-label={t('security.codeAria')}
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      value={linkCode}
                      onChange={(event) => setLinkCode(event.target.value.replace(/\D/g, ''))}
                      placeholder="123456"
                      className="w-full rounded-lg border border-white/10 bg-[#090612] px-2.5 py-2 text-center font-mono tracking-[0.4em] text-white"
                    />
                  </>
                )}
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={busy === 'link-request' || busy === 'link-verify' || (linkStage === 'code' && linkCode.length !== 6)}
                    className="rw-btn rw-btn-primary px-3 py-1.5 text-[10px] disabled:opacity-50"
                  >
                    {linkStage === 'code' ? t('security.linkEmail') : t('security.sendCode')}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setLinkStage('idle'); setLinkCode(''); setLinkDevCode(''); setError(''); }}
                    className="rounded-lg border border-white/10 px-2.5 py-1 text-[10px] text-slate-300 hover:text-white"
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              </form>
            )
          ) : null}
        </div>

        <div className="rw-card-inset space-y-2 p-3.5 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold text-white">
              <ShieldCheck className="h-3.5 w-3.5 text-fuchsia-300" /> {t('security.google')}
            </span>
            {methodBadge(Boolean(methods?.google_linked), methods?.google_linked ? t('security.linked') : t('security.notLinked'))}
          </div>
          {methods?.google_linked ? (
            <div className="truncate text-slate-300">{methods.google_account || t('security.googleLinked')}</div>
          ) : access?.google_client_id ? (
            <div ref={googleButtonRef} className="pt-1" />
          ) : (
            <div className="text-[10px] text-slate-400">{t('security.googleNotConfigured')}</div>
          )}
        </div>
      </div>

      <div className="rw-card-inset space-y-3 p-3.5 text-[11px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 font-semibold text-white">
            <Fingerprint className="h-3.5 w-3.5 text-cyan-300" /> {t('security.passkeys')}
          </span>
          <button
            type="button"
            onClick={addPasskey}
            disabled={busy === 'passkey' || !passkeysSupported()}
            className="rw-btn rw-btn-quiet px-3 py-1.5 text-[10px] disabled:opacity-50"
          >
            {busy === 'passkey' ? t('security.waitingDevice') : t('security.addPasskey')}
          </button>
        </div>
        {!passkeysSupported() ? (
          <p className="text-[10px] text-slate-400">{t('security.passkeysUnsupported')}</p>
        ) : null}
        {methods?.passkeys?.length ? (
          <ul className="space-y-1.5">
            {methods.passkeys.map((passkey) => (
              <li key={passkey.id} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-2">
                <div className="min-w-0">
                  <div className="truncate font-semibold text-slate-200">{passkey.device_label}</div>
                  <div className="text-[10px] text-slate-400">
                    {t('security.added', { date: new Date(passkey.created_at).toLocaleDateString() })}
                    {passkey.last_used_at ? ` · ${t('security.lastUsed', { date: new Date(passkey.last_used_at).toLocaleDateString() })}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => removePasskey(passkey)}
                  disabled={busy === `remove-${passkey.id}`}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-[10px] text-slate-300 hover:border-rose-400/40 hover:text-rose-200"
                >
                  <Trash2 className="h-3 w-3" /> {t('security.remove')}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[10px] text-slate-400">
            {t('security.noPasskey')}
          </p>
        )}
        {methods?.passkeys?.length ? (
          <p className="text-[10px] text-slate-500">
            {t('security.lastPasskeyNote')}
          </p>
        ) : null}
      </div>

      <form onSubmit={redeemPass} className="rw-card-inset space-y-2 p-3.5 text-[11px]">
        <span className="flex items-center gap-1.5 font-semibold text-white">
          <Ticket className="h-3.5 w-3.5 text-amber-300" /> {t('security.specialPass')}
        </span>
        <div className="flex flex-wrap items-center gap-2 text-slate-300">
          <span>{t('security.currentAccess')} <strong className="text-white">{roleLabel}</strong></span>
          {access?.master_pass_granted_at ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" /> : null}
        </div>
        {access?.is_root_admin ? (
          <p className="text-[10px] text-slate-400">
            {t('security.rootAdminNote')}
          </p>
        ) : access?.admin_tier === 'delegated' ? (
          <p className="text-[10px] text-slate-400">
            {t('security.permissions', { list: (access.admin_permissions || []).join(', ') || t('security.none') })}
          </p>
        ) : access?.master_pass_required && access?.role === 'participant' ? (
          <p className="text-[10px] text-amber-200">
            {t('security.masterPassRequired')}
          </p>
        ) : null}
        <div className="flex gap-2">
          <input
            aria-label={t('security.passCodeAria')}
            value={passCode}
            onChange={(e) => setPassCode(e.target.value)}
            placeholder="RW-MST-… / RW-ADM-…"
            className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#090612] px-3 py-2 font-mono text-xs text-white"
          />
          <button
            type="submit"
            disabled={busy === 'pass' || passCode.trim().length < 12}
            className="rw-btn rw-btn-primary px-3 text-[10px] disabled:opacity-50"
          >
            <KeyRound className="h-3 w-3" /> {t('security.redeem')}
          </button>
        </div>
        <p className="text-[10px] leading-relaxed text-slate-500">
          {t('security.codesNote')}
        </p>
      </form>
    </section>
  );
}
