import { useCallback, useEffect, useState } from 'react';
import {
  ALargeSmall, ArrowRight, Check, Download, Eye, Globe2, Languages, Lock,
  LogOut, Save, Trash2, User, UserCheck, Users, Wallet, X
} from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { isLocaleComplete } from '../i18n/index';
import { INTERESTS, TEXT_SCALES, interestLabel } from '../lib/social';
import { NotificationPreferences } from './NotificationPreferences';
import { PageHeader } from './ui';

const LANGUAGE_CODES = ['en', 'hi', 'ur', 'es', 'pt-BR', 'fr', 'de', 'ar', 'id', 'ja', 'ko', 'bn', 'ta'];

export function MySpaceView({
  currentUser,
  preferences,
  interests,
  deletionRequest,
  onPreferencesChange,
  onUserUpdated,
  onNavigateProfile,
  onNavigate,
  onOpenCommunity,
  onToast,
  onLogout,
  onBack
}) {
  const { t, registry, setAppLanguage, messages, formatCurrency } = useI18n();
  const [trialWallet, setTrialWallet] = useState(null);
  const [prefs, setPrefs] = useState(preferences || {
    interface_language: '', community_language: '', profile_visibility: 'public',
    age_visibility: 'hidden', text_scale: 'normal', primary_mode: 'audience'
  });
  const [selectedInterests, setSelectedInterests] = useState(interests || []);
  const [deletion, setDeletion] = useState(deletionRequest || null);
  const [myCommunities, setMyCommunities] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [followedHosts, setFollowedHosts] = useState([]);
  const [displayName, setDisplayName] = useState(currentUser?.display_name || '');
  const [bio, setBio] = useState(currentUser?.bio || '');
  const [busy, setBusy] = useState('');
  const [confirmText, setConfirmText] = useState('');

  useEffect(() => {
    setPrefs(preferences || {
      interface_language: '', community_language: '', profile_visibility: 'public',
      age_visibility: 'hidden', text_scale: 'normal', primary_mode: 'audience'
    });
  }, [preferences]);

  useEffect(() => { setSelectedInterests(interests || []); }, [interests]);
  useEffect(() => { setDeletion(deletionRequest || null); }, [deletionRequest]);
  useEffect(() => { setDisplayName(currentUser?.display_name || ''); }, [currentUser]);
  useEffect(() => { setBio(currentUser?.bio || ''); }, [currentUser]);

  const loadMine = useCallback(async () => {
    const [mineRes, inviteRes, followingRes] = await Promise.all([
      apiFetch('/api/me/communities').catch(() => ({ communities: [] })),
      apiFetch('/api/me/invitations').catch(() => ({ invitations: [] })),
      apiFetch('/api/me/following').catch(() => ({ hosts: [] }))
    ]);
    setMyCommunities(mineRes.communities || []);
    setInvitations(inviteRes.invitations || []);
    setFollowedHosts(followingRes.hosts || []);
  }, []);

  useEffect(() => { loadMine(); }, [loadMine]);

  useEffect(() => {
    if (!currentUser) return undefined;
    let alive = true;
    apiFetch('/api/payments/trial-wallet')
      .then((res) => { if (alive) setTrialWallet(res); })
      .catch(() => {});
    return () => { alive = false; };
  }, [currentUser]);

  async function savePrefs(patch) {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    try {
      const res = await apiFetch('/api/me/preferences', {
        method: 'PATCH',
        body: JSON.stringify(patch)
      });
      onPreferencesChange?.({ preferences: res.preferences, interests: selectedInterests, deletion_request: deletion });
      onToast?.(t('myspace.savedToast'));
    } catch (err) {
      onToast?.(err.message);
    }
  }

  async function saveInterests(next) {
    setSelectedInterests(next);
    try {
      const res = await apiFetch('/api/me/interests', {
        method: 'PUT',
        body: JSON.stringify({ interests: next })
      });
      onPreferencesChange?.({ preferences: prefs, interests: res.interests, deletion_request: deletion });
      onToast?.(t('myspace.savedToast'));
    } catch (err) {
      onToast?.(err.message);
    }
  }

  async function saveProfile(e) {
    e.preventDefault();
    setBusy('profile');
    try {
      const res = await apiFetch('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ display_name: displayName, bio })
      });
      onUserUpdated?.(res.user);
      onToast?.(t('myspace.savedToast'));
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setBusy('');
    }
  }

  async function exportData() {
    setBusy('export');
    try {
      const data = await apiFetch('/api/me/account/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `roleplay-worlds-export-${currentUser?.id || 'me'}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      onToast?.(t('myspace.exportToast'));
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setBusy('');
    }
  }

  async function requestDeletion() {
    setBusy('delete');
    try {
      const res = await apiFetch('/api/me/account/delete', {
        method: 'POST',
        body: JSON.stringify({ confirm: confirmText })
      });
      setDeletion(res.deletion_request);
      setConfirmText('');
      onPreferencesChange?.({ preferences: prefs, interests: selectedInterests, deletion_request: res.deletion_request });
      onToast?.(t('myspace.deletionScheduledToast', { days: res.grace_days }));
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setBusy('');
    }
  }

  async function cancelDeletion() {
    setBusy('cancel-delete');
    try {
      await apiFetch('/api/me/account/delete/cancel', { method: 'POST' });
      setDeletion(null);
      onPreferencesChange?.({ preferences: prefs, interests: selectedInterests, deletion_request: null });
      onToast?.(t('myspace.deletionCancelledToast'));
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setBusy('');
    }
  }

  async function answerInvitation(communityId, action) {
    setBusy(`invite-${communityId}`);
    try {
      await apiFetch(`/api/me/invitations/${communityId}/${action}`, { method: 'POST' });
      await loadMine();
      onToast?.(action === 'accept' ? t('myspace.inviteAcceptedToast') : t('myspace.inviteDeclinedToast'));
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setBusy('');
    }
  }

  async function unfollowHost(hostId) {
    setBusy(`follow-${hostId}`);
    try {
      await apiFetch(`/api/me/following/${hostId}`, { method: 'DELETE' });
      setFollowedHosts((current) => current.filter((host) => host.id !== hostId));
      onToast?.(t('myspace.unfollowedToast'));
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setBusy('');
    }
  }

  if (!currentUser) return null;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        eyebrow={t('myspace.eyebrow')}
        title={t('myspace.title')}
        subtitle={t('myspace.subtitle')}
        backLabel={t('common.back')}
        onBack={onBack}
        action={(
          <button type="button" onClick={onNavigateProfile} className="rw-btn rw-btn-quiet min-h-10 px-4 text-xs">
            <User className="h-4 w-4" aria-hidden="true" />
            {t('myspace.photoAndProfile')}
          </button>
        )}
      />

      <section className="rw-card mb-5 flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
        <img
          src={resolveMediaUrl(currentUser.avatar_url)}
          alt=""
          className="h-20 w-20 shrink-0 rounded-full bg-slate-800 object-cover ring-2 ring-fuchsia-400/30"
        />
        <div className="min-w-0 flex-1">
          <h2 className="rw-display text-2xl leading-tight text-ivory">{currentUser.display_name}</h2>
          <p className="text-xs text-slate-400">@{currentUser.username}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <span className="rw-badge border border-fuchsia-400/25 bg-fuchsia-500/10 text-fuchsia-200">{currentUser.role}</span>
            <span className="rw-badge border border-white/10 bg-white/[0.04] text-slate-300">
              {t('communities.adultsOnly')}
            </span>
          </div>
        </div>
        <button type="button" onClick={onLogout} className="rw-btn rw-btn-ghost min-h-9 shrink-0 px-3 text-[11px] text-rose-300">
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          {t('menu.signOut')}
        </button>
      </section>

      <section className="rw-card mb-5 flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30">
            <Wallet className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400">{t('wallet.trialBalance')}</div>
            <div className="rw-display mt-0.5 text-2xl leading-none text-emerald-300 tabular-nums">
              {trialWallet ? formatCurrency(Number(trialWallet.trial_balance_inr || 0), 'INR', 2) : '…'}
            </div>
            <div className="mt-1 text-[10px] text-slate-400">{t('wallet.trialVirtual')}</div>
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <button type="button" onClick={onNavigateProfile} className="rw-btn rw-btn-quiet min-h-9 shrink-0 px-3 text-[11px]">
            {t('myspace.photoAndProfile')}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <span className="max-w-[14rem] text-right text-[10px] leading-snug text-slate-500">{t('wallet.trialComingSoon')}</span>
        </div>
      </section>

      <div className="mb-5 grid gap-2 sm:grid-cols-3">
        {[
          { id: 'notifications', label: t('menu.notifications') },
          { id: 'characters', label: t('menu.characters') },
          { id: 'safety', label: t('menu.safety') },
          { id: 'referrals', label: t('menu.referrals') },
          { id: 'flow', label: t('nav.howItWorks') },
          ...(currentUser?.role === 'admin' ? [{ id: 'admin', label: t('menu.adminPanel') }] : [])
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onNavigate?.(item.id)}
            className="rw-card rw-card-lift flex min-h-10 items-center justify-between gap-2 px-4 py-2.5 text-left text-[12px] font-semibold text-ivory"
          >
            {item.label}
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-fuchsia-300" aria-hidden="true" />
          </button>
        ))}
      </div>

      {deletion ? (
        <div className="mb-5 flex flex-col gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/[0.08] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-xs font-bold text-rose-100">{t('myspace.deletionPendingTitle')}</div>
            <p className="mt-0.5 text-[11px] leading-relaxed text-rose-100/80">
              {t('myspace.deletionPendingBody', { date: new Date(deletion.scheduled_for).toLocaleDateString() })}
            </p>
          </div>
          <button type="button" onClick={cancelDeletion} disabled={busy === 'cancel-delete'} className="rw-btn rw-btn-quiet min-h-9 shrink-0 px-3 text-[11px]">
            {t('myspace.cancelDeletion')}
          </button>
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2 lg:items-start">
        <section className="rw-card space-y-4 p-5">
          <div>
            <p className="rw-eyebrow"><span className="rw-eyebrow-rule" aria-hidden="true" />{t('myspace.identityEyebrow')}</p>
            <h2 className="rw-display mt-1.5 text-2xl text-ivory">{t('myspace.identityTitle')}</h2>
          </div>
          <form onSubmit={saveProfile} className="space-y-3">
            <div>
              <label className="rw-label" htmlFor="myspace-name">{t('myspace.displayNameLabel')}</label>
              <input
                id="myspace-name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={40}
                required
                className="rw-field"
              />
            </div>
            <div>
              <label className="rw-label" htmlFor="myspace-bio">{t('myspace.bioLabel')}</label>
              <textarea
                id="myspace-bio"
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                maxLength={220}
                rows={3}
                className="rw-field resize-none"
              />
            </div>
            <button type="submit" disabled={busy === 'profile'} className="rw-btn rw-btn-primary w-full text-xs">
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              {t('myspace.saveDetails')}
            </button>
          </form>
        </section>

        <section className="rw-card space-y-4 p-5">
          <div>
            <p className="rw-eyebrow"><span className="rw-eyebrow-rule" aria-hidden="true" />{t('myspace.interestsEyebrow')}</p>
            <h2 className="rw-display mt-1.5 text-2xl text-ivory">{t('myspace.interestsTitle')}</h2>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{t('myspace.interestsSubtitle')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {INTERESTS.map((interest) => {
              const active = selectedInterests.includes(interest.key);
              return (
                <button
                  key={interest.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    const next = active
                      ? selectedInterests.filter((key) => key !== interest.key)
                      : selectedInterests.length >= 12
                        ? selectedInterests
                        : [...selectedInterests, interest.key];
                    saveInterests(next);
                  }}
                  className="rw-chip"
                >
                  {t(`interest.${interest.key}`) || interestLabel(interest.key)}
                </button>
              );
            })}
          </div>
        </section>

        <section className="rw-card space-y-4 p-5">
          <div>
            <p className="rw-eyebrow"><span className="rw-eyebrow-rule" aria-hidden="true" />{t('myspace.privacyEyebrow')}</p>
            <h2 className="rw-display mt-1.5 text-2xl text-ivory">{t('myspace.privacyTitle')}</h2>
          </div>
          <div>
            <label className="rw-label" htmlFor="privacy-visibility">{t('myspace.profileVisibilityLabel')}</label>
            <select
              id="privacy-visibility"
              value={prefs.profile_visibility}
              onChange={(e) => savePrefs({ profile_visibility: e.target.value })}
              className="rw-field"
            >
              <option value="public">{t('myspace.visibilityPublic')}</option>
              <option value="members">{t('myspace.visibilityMembers')}</option>
              <option value="private">{t('myspace.visibilityPrivate')}</option>
            </select>
          </div>
          <div>
            <label className="rw-label" htmlFor="privacy-age">{t('myspace.ageVisibilityLabel')}</label>
            <select
              id="privacy-age"
              value={prefs.age_visibility}
              onChange={(e) => savePrefs({ age_visibility: e.target.value })}
              className="rw-field"
            >
              <option value="hidden">{t('myspace.ageHidden')}</option>
              <option value="band">{t('myspace.ageBand')}</option>
            </select>
            <p className="mt-1 text-[10px] leading-relaxed text-slate-500">{t('myspace.ageNote')}</p>
          </div>
          <div className="flex items-start gap-2 rounded-xl border border-cyan-500/25 bg-cyan-500/[0.07] p-3">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-300" aria-hidden="true" />
            <p className="text-[11px] leading-relaxed text-cyan-100/80">{t('myspace.dmNote')}</p>
          </div>
        </section>

        <section className="rw-card space-y-4 p-5">
          <div>
            <p className="rw-eyebrow"><span className="rw-eyebrow-rule" aria-hidden="true" />{t('myspace.languageEyebrow')}</p>
            <h2 className="rw-display mt-1.5 text-2xl text-ivory">{t('myspace.languageTitle')}</h2>
          </div>
          <div>
            <label className="rw-label" htmlFor="pref-interface">{t('myspace.interfaceLanguageLabel')}</label>
            <select
              id="pref-interface"
              value={prefs.interface_language || ''}
              onChange={(e) => {
                const value = e.target.value;
                setAppLanguage(value || 'en');
                savePrefs({ interface_language: value });
              }}
              className="rw-field"
            >
              <option value="">{t('myspace.languageAppDefault')}</option>
              {registry.map((locale) => (
                <option key={locale.code} value={locale.code} disabled={!isLocaleComplete(locale.code)}>
                  {locale.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="rw-label" htmlFor="pref-community">{t('myspace.communityLanguageLabel')}</label>
            <select
              id="pref-community"
              value={prefs.community_language || ''}
              onChange={(e) => savePrefs({ community_language: e.target.value })}
              className="rw-field"
            >
              <option value="">{t('myspace.languageAny')}</option>
              {LANGUAGE_CODES.map((code) => (
                <option key={code} value={code}>
                  {registry.find((locale) => locale.code === code)?.label || code.toUpperCase()}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="rw-label" htmlFor="pref-primary-mode">{t('myspace.modeLabel')}</label>
            <select
              id="pref-primary-mode"
              value={prefs.primary_mode || 'audience'}
              onChange={(e) => savePrefs({ primary_mode: e.target.value })}
              className="rw-field"
            >
              <option value="audience">{t('myspace.modeAudience')}</option>
              <option value="owner">{t('myspace.modeOwner')}</option>
              <option value="both">{t('myspace.modeBoth')}</option>
            </select>
            <p className="mt-1 text-[10px] leading-relaxed text-slate-500">
              {t('myspace.modeHint')}
            </p>
          </div>
          <div>
            <label className="rw-label" htmlFor="pref-text-scale">
              <ALargeSmall className="mr-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />
              {t('myspace.textScaleLabel')}
            </label>
            <select
              id="pref-text-scale"
              value={prefs.text_scale}
              onChange={(e) => {
                savePrefs({ text_scale: e.target.value });
                onPreferencesChange?.({
                  preferences: { ...prefs, text_scale: e.target.value },
                  interests: selectedInterests,
                  deletion_request: deletion
                });
              }}
              className="rw-field"
            >
              {TEXT_SCALES.map((scale) => (
                <option key={scale} value={scale}>{t(`myspace.textScale_${scale}`)}</option>
              ))}
            </select>
            <p className="mt-1 text-[10px] leading-relaxed text-slate-500">{t('myspace.textScaleNote')}</p>
          </div>
        </section>

        <section className="rw-card space-y-3 p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-bold text-ivory">
              <Users className="h-4 w-4 text-fuchsia-300" aria-hidden="true" />
              {t('myspace.myCommunitiesTitle')}
            </h2>
            <span className="text-[11px] text-slate-500">{myCommunities.length}</span>
          </div>
          {myCommunities.length === 0 ? (
            <div className="space-y-2">
              <p className="text-[11px] text-slate-400">{t('myspace.noCommunities')}</p>
              <button
                type="button"
                onClick={() => onNavigate?.('communities')}
                className="rw-btn rw-btn-quiet min-h-9 px-3 text-[11px]"
              >
                {t('nav.communities')}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              {myCommunities.map((community) => (
                <button
                  key={community.id}
                  type="button"
                  onClick={() => onOpenCommunity(community.id)}
                  className="rw-card-inset flex w-full items-center justify-between gap-2 p-2.5 text-left"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[12px] font-semibold text-ivory">{community.name}</span>
                    <span className="block text-[10px] uppercase tracking-[0.12em] text-slate-500">
                      {community.membership_status}
                      {community.membership_role === 'host' ? ' · host' : community.membership_role === 'moderator' ? ' · moderator' : ''}
                    </span>
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-fuchsia-300" aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="rw-card space-y-3 p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-bold text-ivory">
              <UserCheck className="h-4 w-4 text-fuchsia-300" aria-hidden="true" />
              {t('myspace.followingTitle')}
            </h2>
            <span className="text-[11px] text-slate-500">{followedHosts.length}</span>
          </div>
          <p className="text-[11px] leading-relaxed text-slate-400">{t('myspace.followingNote')}</p>
          {followedHosts.length === 0 ? (
            <div className="space-y-2">
              <p className="text-[11px] text-slate-400">{t('myspace.followingEmpty')}</p>
              <button
                type="button"
                onClick={() => onNavigate?.('rooms')}
                className="rw-btn rw-btn-quiet min-h-9 px-3 text-[11px]"
              >
                {t('nav.liveRooms')}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              {followedHosts.map((host) => (
                <div key={host.id} className="rw-card-inset flex items-center gap-2 p-2.5">
                  <img
                    src={resolveMediaUrl(host.avatar_url)}
                    alt=""
                    className="h-8 w-8 shrink-0 rounded-full bg-slate-800 object-cover ring-1 ring-white/15"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] font-semibold text-ivory">{host.display_name}</span>
                    <span className="block text-[10px] text-slate-500">
                      {t('myspace.followingCommunities', { count: host.community_count })}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => unfollowHost(host.id)}
                    disabled={busy === `follow-${host.id}`}
                    className="rw-btn rw-btn-ghost min-h-8 shrink-0 px-2 text-[10px] text-rose-300"
                  >
                    {t('myspace.unfollow')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rw-card space-y-4 p-5">
          <div>
            <p className="rw-eyebrow"><span className="rw-eyebrow-rule" aria-hidden="true" />{t('myspace.notificationsEyebrow')}</p>
            <h2 className="rw-display mt-1.5 text-2xl text-ivory">{t('myspace.notificationsTitle')}</h2>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{t('myspace.notificationsNote')}</p>
          </div>
          <NotificationPreferences onSave={() => onToast?.(t('notif.savedToast'))} />
        </section>

        <section className="rw-card space-y-3 p-5">
          <h2 className="flex items-center gap-2 text-sm font-bold text-ivory">
            <Eye className="h-4 w-4 text-cyan-300" aria-hidden="true" />
            {t('myspace.invitationsTitle')}
          </h2>
          {invitations.length === 0 ? (
            <p className="text-[11px] text-slate-400">{t('myspace.noInvitations')}</p>
          ) : (
            invitations.map((invite) => (
              <div key={invite.id} className="rw-card-inset space-y-1.5 p-2.5">
                <div className="truncate text-[12px] font-semibold text-ivory">{invite.name}</div>
                <div className="text-[10px] text-slate-500">{t('myspace.invitedBy')} {invite.host_name || invite.host_username}</div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => answerInvitation(invite.id, 'accept')}
                    disabled={busy === `invite-${invite.id}`}
                    className="rw-btn rw-btn-primary min-h-8 flex-1 px-2 text-[11px]"
                  >
                    <Check className="h-3 w-3" aria-hidden="true" />
                    {t('myspace.accept')}
                  </button>
                  <button
                    type="button"
                    onClick={() => answerInvitation(invite.id, 'decline')}
                    disabled={busy === `invite-${invite.id}`}
                    className="rw-btn rw-btn-quiet min-h-8 flex-1 px-2 text-[11px]"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                    {t('myspace.decline')}
                  </button>
                </div>
              </div>
            ))
          )}
        </section>

        <section className="rw-card space-y-3 p-5 lg:col-span-2">
          <h2 className="flex items-center gap-2 text-sm font-bold text-ivory">
            <Download className="h-4 w-4 text-emerald-300" aria-hidden="true" />
            {t('myspace.dataTitle')}
          </h2>
          <p className="text-[11px] leading-relaxed text-slate-300">{t('myspace.dataBody')}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={exportData} disabled={busy === 'export'} className="rw-btn rw-btn-quiet min-h-10 px-4 text-xs">
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              {t('myspace.exportBtn')}
            </button>
          </div>

          {!deletion ? (
            <div className="space-y-2 rounded-xl border border-rose-500/25 bg-rose-500/[0.06] p-3.5">
              <div className="flex items-center gap-2 text-xs font-bold text-rose-100">
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                {t('myspace.deleteTitle')}
              </div>
              <p className="text-[11px] leading-relaxed text-rose-100/75">{t('myspace.deleteBody')}</p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  placeholder={t('myspace.deleteConfirmPlaceholder')}
                  aria-label={t('myspace.deleteConfirmPlaceholder')}
                  className="rw-field min-h-9 min-w-0 flex-1 px-3 text-[12px]"
                />
                <button
                  type="button"
                  onClick={requestDeletion}
                  disabled={busy === 'delete' || confirmText !== 'DELETE'}
                  className="rw-btn rw-btn-ember min-h-9 shrink-0 px-4 text-[11px]"
                >
                  {t('myspace.deleteBtn')}
                </button>
              </div>
            </div>
          ) : null}
        </section>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
        <Languages className="h-3.5 w-3.5" aria-hidden="true" />
        {t('myspace.footerNote')}
        <Globe2 className="ml-2 h-3.5 w-3.5" aria-hidden="true" />
      </div>
    </div>
  );
}
