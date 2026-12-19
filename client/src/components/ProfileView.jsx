import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Clock, IndianRupee, Lock, LogOut, Plus, ShieldCheck, Upload, Wallet, XCircle } from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { PageHeader } from './ui';
import { SecuritySettings } from './SecuritySettings';

export function ProfileView({ currentUser, onUserUpdated, onBack, onToast, onLogout }) {
  const { t, formatCurrency, formatDateTime } = useI18n();
  const [displayName, setDisplayName] = useState(currentUser?.display_name || '');
  const [bio, setBio] = useState(currentUser?.bio || '');
  const [gender, setGender] = useState(currentUser?.gender || '');
  const [latestRequest, setLatestRequest] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [localPreview, setLocalPreview] = useState('');
  const [uploading, setUploading] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [error, setError] = useState('');
  const [overview, setOverview] = useState(null);
  const [topupAmount, setTopupAmount] = useState('100');
  const [toppingUp, setToppingUp] = useState(false);
  // Hosted stories show today by default. From / To pick another date range.
  const dayKey = (d) => {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const today = dayKey(new Date());
  const [hostedFrom, setHostedFrom] = useState(today);
  const [hostedTo, setHostedTo] = useState(today);
  const fileInputRef = useRef(null);

  useEffect(() => {
    setDisplayName(currentUser?.display_name || '');
    setBio(currentUser?.bio || '');
    setGender(currentUser?.gender || '');
  }, [currentUser]);

  const loadStatus = useCallback(async () => {
    try {
      const res = await apiFetch('/api/auth/profile-image/status');
      setLatestRequest(res.latest_request || null);
    } catch {
      // ignore initial status fetch error
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const loadOverview = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (hostedFrom) params.set('from', hostedFrom);
      if (hostedTo) params.set('to', hostedTo);
      const query = params.toString();
      const res = await apiFetch(`/api/me/profile-overview${query ? `?${query}` : ''}`);
      setOverview(res);
    } catch {
      // keep the page usable when the overview cannot load
    }
  }, [hostedFrom, hostedTo]);

  useEffect(() => {
    if (currentUser) loadOverview();
  }, [currentUser, loadOverview]);

  async function handleTopup(e) {
    e.preventDefault();
    setToppingUp(true);
    setError('');
    try {
      const res = await apiFetch('/api/payments/wallet/topup', {
        method: 'POST',
        body: JSON.stringify({ amount_inr: Number(topupAmount) })
      });
      setOverview((prev) => ({
        ...prev,
        wallet: {
          ...(prev?.wallet || {}),
          balance_inr: res.balance_inr,
          transactions: res.transactions || []
        }
      }));
      onToast?.(t('wallet.topupToast', { amount: formatCurrency(Number(topupAmount), 'INR', 0) }));
    } catch (err) {
      setError(err.message);
    } finally {
      setToppingUp(false);
    }
  }

  useEffect(() => {
    return () => {
      if (localPreview) URL.revokeObjectURL(localPreview);
    };
  }, [localPreview]);

  function handleFileChange(e) {
    setError('');
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError(t('profilePage.errType'));
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError(t('profilePage.errSize'));
      return;
    }
    if (localPreview) URL.revokeObjectURL(localPreview);
    setSelectedFile(file);
    setLocalPreview(URL.createObjectURL(file));
  }

  async function handleUploadSubmit(e) {
    e.preventDefault();
    if (!selectedFile) {
      setError(t('profilePage.errSelect'));
      return;
    }
    setUploading(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', selectedFile);
      const res = await apiFetch('/api/auth/profile-image', {
        method: 'POST',
        body: form
      });
      setLatestRequest(res.request);
      setSelectedFile(null);
      if (localPreview) {
        URL.revokeObjectURL(localPreview);
        setLocalPreview('');
      }
      if (fileInputRef.current) fileInputRef.current.value = '';
      onToast?.(res.message || t('profilePage.submittedToast'));
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  async function handleSaveDetails(e) {
    e.preventDefault();
    setSavingProfile(true);
    setError('');
    try {
      const res = await apiFetch('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ display_name: displayName, bio, gender })
      });
      onUserUpdated?.(res.user);
      onToast?.(t('profilePage.savedToast'));
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingProfile(false);
    }
  }

  if (!currentUser) return null;

  const statusChip = latestRequest ? {
    pending: { icon: Clock, label: t('profilePage.pendingApproval'), className: 'border-amber-400/30 bg-amber-500/10 text-amber-200' },
    approved: { icon: CheckCircle2, label: t('common.approved'), className: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200' },
    rejected: { icon: XCircle, label: t('common.rejected'), className: 'border-rose-400/30 bg-rose-500/10 text-rose-200' }
  }[latestRequest.status] : null;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        eyebrow={t('profilePage.eyebrow')}
        title={t('profilePage.title')}
        subtitle={t('profilePage.subtitle')}
        backLabel={t('common.back')}
        onBack={onBack}
      />

      {error ? (
        <div className="mb-5 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      ) : null}

      {/* Identity card */}
      <section className="rw-card mb-5 flex flex-col gap-5 p-6 sm:flex-row sm:items-center">
        <div className="relative shrink-0 self-start">
          <img
            src={localPreview || resolveMediaUrl(currentUser.avatar_url)}
            alt={currentUser.display_name}
            className="h-24 w-24 rounded-full bg-slate-800 object-cover ring-2 ring-fuchsia-400/40"
          />
          <span className="absolute -bottom-1 -right-1 rounded-full bg-fuchsia-600 p-2 ring-2 ring-[#0f0b1a]">
            <Camera className="h-3.5 w-3.5 text-white" aria-hidden="true" />
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="rw-display text-3xl leading-tight text-ivory">{currentUser.display_name}</h2>
          <p className="text-xs text-slate-300">@{currentUser.username}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="rw-badge border border-fuchsia-400/30 bg-fuchsia-500/10 text-fuchsia-200">
              {currentUser.role}
            </span>
            {currentUser.verified_girl ? (
              <span className="rw-badge border border-white/10 bg-white/[0.04] text-slate-300">
                <ShieldCheck className="h-2.5 w-2.5" aria-hidden="true" />
                {t('profilePage.verifiedGirl')}
              </span>
            ) : null}
          </div>
          {bio ? <p className="mt-3 max-w-lg text-xs leading-relaxed text-slate-300">{bio}</p> : null}
        </div>
      </section>

      <div className="mb-5 grid gap-5 md:grid-cols-2">
        {/* Wallet */}
        <section className="rw-card flex flex-col gap-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="rw-eyebrow">
                <span className="rw-eyebrow-rule" aria-hidden="true" />
                {t('wallet.eyebrow')}
              </p>
              <h3 className="rw-display mt-1.5 flex items-center gap-2 text-2xl text-ivory">
                <Wallet className="h-5 w-5 text-fuchsia-300" aria-hidden="true" />
                {t('wallet.title')}
              </h3>
            </div>
            <div className="text-right">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">{t('wallet.balanceLabel')}</div>
              <div className="rw-display mt-0.5 text-2xl text-ivory tabular-nums">
                {overview ? formatCurrency(overview.wallet?.balance_inr || 0, 'INR', 2) : '…'}
              </div>
            </div>
          </div>

          <form onSubmit={handleTopup} className="flex flex-col gap-2 sm:flex-row">
            <input
              type="number"
              min={1}
              max={100000}
              step="1"
              value={topupAmount}
              onChange={(e) => setTopupAmount(e.target.value)}
              aria-label={t('wallet.addMoney')}
              className="rw-field min-h-10 min-w-0 flex-1 px-3 text-sm"
            />
            <button
              type="submit"
              disabled={toppingUp || !(Number(topupAmount) > 0)}
              className="rw-btn rw-btn-primary min-h-10 shrink-0 px-4 text-xs"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {toppingUp ? t('wallet.adding') : t('wallet.addMoney')}
            </button>
          </form>
          <p className="text-[10px] leading-relaxed text-slate-400">{t('wallet.flowNote')}</p>

          <div className="rw-card-inset space-y-2 p-3">
            <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">{t('wallet.recent')}</div>
            {!overview?.wallet?.transactions?.length ? (
              <p className="text-[11px] text-slate-400">{t('wallet.noTransactions')}</p>
            ) : (
              <ul className="space-y-1.5">
                {overview.wallet.transactions.slice(0, 12).map((tx) => (
                  <li key={tx.id} className="flex items-start justify-between gap-2 text-[11px]">
                    <span className="min-w-0">
                      <span className="block truncate text-slate-200">
                        {t(`wallet.kind_${tx.kind}`) || tx.kind}
                        {tx.note ? ` · ${tx.note}` : ''}
                      </span>
                      <span className="block text-[10px] text-slate-500">{tx.created_at ? formatDateTime(tx.created_at) : ''}</span>
                    </span>
                    <span className={`shrink-0 font-semibold tabular-nums ${Number(tx.amount_inr) >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                      {Number(tx.amount_inr) >= 0 ? '+' : '-'}{formatCurrency(Math.abs(Number(tx.amount_inr)), 'INR', 2)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {overview?.wallet?.payouts?.length ? (
            <div className="rw-card-inset space-y-1.5 p-3">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">{t('wallet.payoutsTitle')}</div>
              {overview.wallet.payouts.slice(0, 6).map((payout) => (
                <div key={payout.id} className="flex items-center justify-between gap-2 text-[11px] text-slate-200">
                  <span>#{payout.id} · {payout.status}</span>
                  <span className="font-semibold tabular-nums">{formatCurrency(Number(payout.amount_inr), 'INR', 2)}</span>
                </div>
              ))}
            </div>
          ) : null}
        </section>

        {/* Stories hosted */}
        <section className="rw-card flex flex-col gap-4 p-5">
          <div>
            <p className="rw-eyebrow">
              <span className="rw-eyebrow-rule" aria-hidden="true" />
              {t('hosted.eyebrow')}
            </p>
            <h3 className="rw-display mt-1.5 flex items-center gap-2 text-2xl text-ivory">
              <IndianRupee className="h-5 w-5 text-fuchsia-300" aria-hidden="true" />
              {t('hosted.title')}
            </h3>
          </div>

          <div className="flex flex-wrap items-end gap-2" role="group" aria-label={t('profilePage.hostedFilterAria')}>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-slate-300">{t('rooms.endedFrom')}</span>
              <input
                type="date"
                value={hostedFrom}
                max={hostedTo || undefined}
                onChange={(e) => setHostedFrom(e.target.value)}
                className="h-9 rounded-lg border border-white/15 bg-white/5 px-2 text-xs text-ivory"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-slate-300">{t('rooms.endedTo')}</span>
              <input
                type="date"
                value={hostedTo}
                min={hostedFrom || undefined}
                onChange={(e) => setHostedTo(e.target.value)}
                className="h-9 rounded-lg border border-white/15 bg-white/5 px-2 text-xs text-ivory"
              />
            </label>
            {hostedFrom !== today || hostedTo !== today ? (
              <button
                type="button"
                onClick={() => { setHostedFrom(today); setHostedTo(today); }}
                className="h-9 rounded-lg border border-white/15 bg-white/5 px-3 text-xs font-semibold text-fuchsia-200"
              >
                {t('rooms.endedClear')}
              </button>
            ) : null}
          </div>

          {!overview ? (
            <div className="rw-skeleton h-24 w-full rounded-xl" />
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2">
                <div className="rw-card-inset p-3">
                  <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400">{t('hosted.total')}</div>
                  <div className="rw-display mt-1 text-2xl text-ivory">{overview.hosted?.total || 0}</div>
                </div>
                <div className="rw-card-inset p-3">
                  <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-emerald-300">{t('hosted.completed')}</div>
                  <div className="rw-display mt-1 text-2xl text-ivory">{overview.hosted?.completed_count || 0}</div>
                </div>
                <div className="rw-card-inset p-3">
                  <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-amber-300">{t('hosted.incomplete')}</div>
                  <div className="rw-display mt-1 text-2xl text-ivory">{overview.hosted?.incomplete_count || 0}</div>
                </div>
              </div>

              {!overview.hosted?.total ? (
                <p className="text-[11px] text-slate-400">
                  {hostedFrom || hostedTo ? t('profilePage.hostedEmpty') : t('hosted.empty')}
                </p>
              ) : (
                <div className="space-y-3">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-300">{t('hosted.completed')}</div>
                    {!overview.hosted.completed?.length ? (
                      <p className="mt-1 text-[11px] text-slate-400">{t('hosted.noneCompleted')}</p>
                    ) : (
                      <ul className="mt-1.5 space-y-1.5">
                        {overview.hosted.completed.slice(0, 12).map((room) => (
                          <li key={room.id} className="rw-card-inset p-2.5 text-[11px]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="min-w-0 truncate font-semibold text-ivory">{room.title}</span>
                              <span className="shrink-0 text-[10px] text-slate-500">{room.code}</span>
                            </div>
                            <div className="mt-0.5 text-[10px] text-slate-400">
                              {formatDateTime(room.ended_at || room.ends_at)} · {t('hosted.players', { count: room.player_count || 0 })} · {t('hosted.messages', { count: room.message_count || 0 })}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-amber-300">{t('hosted.incomplete')}</div>
                    {!overview.hosted.incomplete?.length ? (
                      <p className="mt-1 text-[11px] text-slate-400">{t('hosted.noneIncomplete')}</p>
                    ) : (
                      <ul className="mt-1.5 space-y-1.5">
                        {overview.hosted.incomplete.slice(0, 12).map((room) => (
                          <li key={room.id} className="rw-card-inset p-2.5 text-[11px]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="min-w-0 truncate font-semibold text-ivory">{room.title}</span>
                              <span className="shrink-0 text-[10px] text-slate-500">{room.status}</span>
                            </div>
                            <div className="mt-0.5 text-[10px] text-slate-400">
                              {formatDateTime(room.started_at)} · {t('hosted.players', { count: room.player_count || 0 })} · {t('hosted.messages', { count: room.message_count || 0 })}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      <div className="mb-5 flex items-start gap-3 rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.08] p-4">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" aria-hidden="true" />
        <div>
          <div className="text-xs font-bold text-white">{t('profilePage.photoPrivacyTitle')}</div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-cyan-100/85">
            {t('profilePage.photoPrivacyBody')}
          </p>
        </div>
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        {/* Profile photo */}
        <form onSubmit={handleUploadSubmit} className="rw-card flex flex-col gap-4 p-5">
          <div>
            <p className="rw-eyebrow">
              <span className="rw-eyebrow-rule" aria-hidden="true" />
              {t('profilePage.portraitEyebrow')}
            </p>
            <h3 className="rw-display mt-1.5 text-2xl text-ivory">{t('profilePage.changePhoto')}</h3>
          </div>

          <label className="block cursor-pointer">
            <span className="rw-label">{t('profilePage.imageLabel')}</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileChange}
              className="block w-full text-xs text-slate-300 file:mr-3 file:rounded-full file:border-0 file:bg-white/10 file:px-3.5 file:py-2 file:text-xs file:font-semibold file:text-white hover:file:bg-white/20"
            />
          </label>

          <button
            type="submit"
            disabled={!selectedFile || uploading}
            className="rw-btn rw-btn-primary w-full text-xs"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            {uploading ? t('profilePage.uploading') : t('profilePage.submitApproval')}
          </button>

          {latestRequest ? (
            <div className="rw-card-inset space-y-1.5 p-3.5 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-300">{t('profilePage.latestUpload')}</span>
                {statusChip ? (
                  <span className={`rw-badge border ${statusChip.className}`}>
                    <statusChip.icon className="h-2.5 w-2.5" aria-hidden="true" />
                    {statusChip.label}
                  </span>
                ) : null}
              </div>
              <div className="truncate text-slate-300">{latestRequest.original_filename}</div>
              {latestRequest.moderation_notes ? (
                <div className="text-slate-300">{latestRequest.moderation_notes}</div>
              ) : null}
            </div>
          ) : null}
        </form>

        {/* Details */}
        <form onSubmit={handleSaveDetails} className="rw-card flex flex-col gap-4 p-5">
          <div>
            <p className="rw-eyebrow">
              <span className="rw-eyebrow-rule" aria-hidden="true" />
              {t('profilePage.detailsEyebrow')}
            </p>
            <h3 className="rw-display mt-1.5 text-2xl text-ivory">{t('myspace.identityTitle')}</h3>
          </div>

          <div>
            <label className="rw-label" htmlFor="profile-display-name">{t('myspace.displayNameLabel')}</label>
            <input
              id="profile-display-name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={40}
              required
              className="rw-field"
            />
          </div>

          <div>
            <label className="rw-label" htmlFor="profile-gender">{t('profilePage.genderLabel')}</label>
            <select
              id="profile-gender"
              value={gender}
              onChange={(e) => setGender(e.target.value)}
              className="rw-field"
            >
              <option value="">{t('profilePage.genderPlaceholder')}</option>
              <option value="female">{t('profilePage.genderFemale')}</option>
              <option value="male">{t('profilePage.genderMale')}</option>
            </select>
            <p className="mt-1 text-[10px] text-slate-400">
              {t('profilePage.genderNote')}
            </p>
          </div>

          <div>
            <label className="rw-label" htmlFor="profile-bio">{t('myspace.bioLabel')}</label>
            <textarea
              id="profile-bio"
              rows={5}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={220}
              placeholder={t('profilePage.bioPlaceholder')}
              className="rw-field resize-none"
            />
            <p className="mt-1.5 text-right text-[10px] text-slate-500">{bio.length}/220</p>
          </div>

          <button
            type="submit"
            disabled={savingProfile}
            className="rw-btn rw-btn-quiet mt-auto w-full text-xs"
          >
            {savingProfile ? t('profilePage.saving') : t('myspace.saveDetails')}
          </button>
        </form>
      </div>

      <div className="mt-5">
        <SecuritySettings currentUser={currentUser} onUserUpdated={onUserUpdated} onToast={onToast} />
      </div>

      {onLogout ? (
        <section className="rw-card mt-5 flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-bold text-ivory">{t('menu.signOut')}</h3>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">{t('profilePage.signOutNote')}</p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="rw-btn rw-btn-ghost min-h-10 shrink-0 px-4 text-xs text-rose-300"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            {t('menu.signOut')}
          </button>
        </section>
      ) : null}
    </div>
  );
}
