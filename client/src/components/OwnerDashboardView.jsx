import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight, CalendarPlus, Check, Hash, Megaphone, Plus, Radio, Settings,
  ShieldCheck, Trash2, UserPlus, Users, X
} from 'lucide-react';
import { apiFetch } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { ageBandLabel, categoryLabel } from '../lib/social';
import { PageHeader } from './ui';

const TABS = ['overview', 'channels', 'events', 'members', 'moderation', 'settings'];

function Stat({ label, value }) {
  return (
    <div className="rw-card-inset p-4">
      <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">{label}</div>
      <div className="rw-display mt-1 text-2xl text-ivory">{value}</div>
    </div>
  );
}

export function OwnerDashboardView({
  currentUser,
  initialCommunityId = null,
  onOpenCommunity,
  onRequireAuth,
  onToast
}) {
  const { t, formatDateTime } = useI18n();
  const [communities, setCommunities] = useState([]);
  const [selectedId, setSelectedId] = useState(initialCommunityId);
  const [detail, setDetail] = useState(null);
  const [channels, setChannels] = useState([]);
  const [requests, setRequests] = useState([]);
  const [moderation, setModeration] = useState([]);
  const [tab, setTab] = useState('overview');
  const [status, setStatus] = useState('loading');
  const [busy, setBusy] = useState('');
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [channelForm, setChannelForm] = useState({ name: '', description: '', kind: 'topic', is_read_only: false });
  const [eventForm, setEventForm] = useState({ title: '', kind: 'social', location: '', starts_at: '' });
  const [inviteName, setInviteName] = useState('');
  const [settings, setSettings] = useState(null);

  const loadCommunities = useCallback(async () => {
    if (!currentUser) { onRequireAuth(); return; }
    setStatus('loading');
    try {
      const res = await apiFetch('/api/communities/mine');
      const manageable = (res.communities || []).filter((row) => row.membership_role === 'host' || row.membership_role === 'moderator');
      setCommunities(manageable);
      setSelectedId((current) => (
        current && manageable.some((row) => row.id === current) ? current : manageable[0]?.id || null
      ));
      setStatus('ready');
    } catch (err) {
      onToast?.(err.message);
      setStatus('error');
    }
  }, [currentUser, onRequireAuth, onToast]);

  useEffect(() => { loadCommunities(); }, [loadCommunities]);

  const loadDetail = useCallback(async (communityId) => {
    if (!communityId) { setDetail(null); return; }
    try {
      const res = await apiFetch(`/api/communities/${communityId}`);
      setDetail(res);
      setSettings({
        name: res.community.name,
        description: res.community.description,
        visibility: res.community.visibility,
        join_policy: res.community.join_policy || 'open',
        rules: res.community.rules || '',
        max_participants: res.community.max_participants
      });
      const [channelRes, requestRes, moderationRes] = await Promise.all([
        apiFetch(`/api/communities/${communityId}/channels`).catch(() => ({ channels: [] })),
        apiFetch(`/api/communities/${communityId}/requests`).catch(() => ({ requests: [] })),
        apiFetch(`/api/communities/${communityId}/moderation`).catch(() => ({ reports: [] }))
      ]);
      setChannels(channelRes.channels || []);
      setRequests(requestRes.requests || []);
      setModeration(moderationRes.reports || []);
    } catch (err) {
      onToast?.(err.message);
    }
  }, [onToast]);

  useEffect(() => { loadDetail(selectedId); }, [selectedId, loadDetail]);

  async function run(key, fn) {
    setBusy(key);
    try { await fn(); } catch (err) { onToast?.(err.message); } finally { setBusy(''); }
  }

  const community = detail?.community || null;
  const isOwner = community?.membership_role === 'host';

  if (!currentUser) {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader eyebrow={t('ownerDash.eyebrow')} title={t('ownerDash.title')} subtitle={t('ownerDash.signedOut')} />
        <button type="button" onClick={onRequireAuth} className="rw-btn rw-btn-primary min-h-11 px-5 text-xs">
          {t('nav.loginJoin')}
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        eyebrow={t('ownerDash.eyebrow')}
        title={t('ownerDash.title')}
        subtitle={t('ownerDash.subtitle')}
        action={(
          <button type="button" onClick={() => onOpenCommunity?.(selectedId)} disabled={!selectedId} className="rw-btn rw-btn-quiet min-h-10 px-4 text-xs">
            {t('ownerDash.openCommunity')}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      />

      {status === 'loading' ? (
        <div className="rw-skeleton h-32 w-full rounded-2xl" />
      ) : communities.length === 0 ? (
        <div className="rw-glass rounded-3xl p-8 text-center">
          <h2 className="rw-display text-xl text-ivory">{t('ownerDash.emptyTitle')}</h2>
          <p className="mx-auto mt-2 max-w-md text-[13px] text-slate-300">{t('ownerDash.emptyBody')}</p>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[16rem_1fr] lg:items-start">
          <aside className="space-y-1.5">
            {communities.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => setSelectedId(row.id)}
                aria-current={row.id === selectedId ? 'true' : undefined}
                className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-[12px] ${
                  row.id === selectedId
                    ? 'border-fuchsia-400/40 bg-fuchsia-500/10 text-ivory'
                    : 'border-white/[0.07] bg-white/[0.02] text-slate-300 hover:bg-white/[0.05]'
                }`}
              >
                <span className="min-w-0 flex-1 truncate font-semibold">{row.name}</span>
                <span className="shrink-0 text-[9px] font-bold uppercase tracking-[0.1em] text-fuchsia-300">
                  {row.membership_role === 'host' ? t('communities.roleHost') : t('communities.roleModerator')}
                </span>
              </button>
            ))}
          </aside>

          <div className="min-w-0 space-y-4">
            {community ? (
              <>
                <div className="rw-card p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fuchsia-300">
                        {categoryLabel(community.category_slug)} · {ageBandLabel(community.age_group, t)}
                      </p>
                      <h2 className="rw-display mt-1 text-2xl text-ivory">{community.name}</h2>
                      <p className="mt-1 text-[12px] text-slate-400">{community.description}</p>
                    </div>
                    <span className="rw-badge border border-white/10 bg-white/[0.04] text-slate-200">
                      {community.join_policy === 'open'
                        ? t('ownerDash.policyOpen')
                        : community.join_policy === 'invite' ? t('ownerDash.policyInvite') : t('ownerDash.policyApproval')}
                    </span>
                  </div>
                </div>

                <div className="no-scrollbar rw-mask-fade flex gap-1 overflow-x-auto border-b border-line/60" role="tablist">
                  {TABS.map((item) => {
                    if (!isOwner && ['channels', 'settings'].includes(item)) return null;
                    return (
                      <button
                        key={item}
                        type="button"
                        role="tab"
                        aria-selected={tab === item}
                        onClick={() => setTab(item)}
                        className={`shrink-0 border-b-2 px-3 py-2 text-[12px] font-semibold ${
                          tab === item ? 'border-fuchsia-400 text-ivory' : 'border-transparent text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {t(`ownerDash.tab_${item}`)}
                      </button>
                    );
                  })}
                </div>

                {tab === 'overview' ? (
                  <div className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-4">
                      <Stat label={t('ownerDash.members')} value={community.member_count} />
                      <Stat label={t('ownerDash.channels')} value={detail.channel_count || channels.length} />
                      <Stat label={t('ownerDash.events')} value={detail.events?.length || 0} />
                      <Stat label={t('ownerDash.liveSessions')} value={detail.sessions?.length || 0} />
                    </div>
                    <section className="rw-card p-5">
                      <h3 className="text-sm font-bold text-ivory">{t('ownerDash.upcoming')}</h3>
                      {(detail.events || []).length === 0 ? (
                        <p className="mt-2 text-[12px] text-slate-400">{t('events.empty')}</p>
                      ) : (
                        <ul className="mt-2 space-y-2">
                          {detail.events.map((event) => (
                            <li key={event.id} className="rw-card-inset flex items-center justify-between gap-2 p-3 text-[12px] text-slate-200">
                              <span className="min-w-0 truncate">{event.title}</span>
                              <span className="shrink-0 text-slate-400">{formatDateTime(event.starts_at)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  </div>
                ) : null}

                {tab === 'channels' && isOwner ? (
                  <section className="rw-card space-y-3 p-5">
                    <h3 className="text-sm font-bold text-ivory">{t('ownerDash.channelTitle')}</h3>
                    <div className="space-y-1.5">
                      {channels.map((channel) => (
                        <div key={channel.id} className="rw-card-inset flex flex-wrap items-center justify-between gap-2 p-2.5">
                          <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-slate-200">
                            <Hash className="h-3.5 w-3.5 text-fuchsia-300" aria-hidden="true" />
                            <span className="truncate">{channel.name}</span>
                            {channel.is_read_only ? (
                              <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-amber-300">{t('ownerDash.announcementBadge')}</span>
                            ) : null}
                          </span>
                          {channel.kind !== 'general' ? (
                            <button
                              type="button"
                              onClick={() => run(`disable-${channel.id}`, async () => {
                                await apiFetch(`/api/communities/${selectedId}/channels/${channel.id}`, { method: 'DELETE' });
                                await loadDetail(selectedId);
                                onToast?.(t('ownerDash.channelDisabled'));
                              })}
                              className="rw-btn rw-btn-ghost min-h-8 px-2.5 text-[11px] text-rose-300"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                              {t('ownerDash.disable')}
                            </button>
                          ) : (
                            <span className="text-[10px] text-slate-500">{t('ownerDash.requiredChannel')}</span>
                          )}
                        </div>
                      ))}
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        run('channel', async () => {
                          await apiFetch(`/api/communities/${selectedId}/channels`, {
                            method: 'POST',
                            body: JSON.stringify(channelForm)
                          });
                          setChannelForm({ name: '', description: '', kind: 'topic', is_read_only: false });
                          await loadDetail(selectedId);
                          onToast?.(t('ownerDash.channelCreated'));
                        });
                      }}
                      className="space-y-2 border-t border-line/60 pt-3"
                    >
                      <div className="grid gap-2 sm:grid-cols-2">
                        <input
                          value={channelForm.name}
                          onChange={(e) => setChannelForm({ ...channelForm, name: e.target.value })}
                          required minLength={2} maxLength={40}
                          placeholder={t('ownerDash.channelName')}
                          aria-label={t('ownerDash.channelName')}
                          className="rw-field"
                        />
                        <input
                          value={channelForm.description}
                          onChange={(e) => setChannelForm({ ...channelForm, description: e.target.value })}
                          maxLength={160}
                          placeholder={t('ownerDash.channelDescription')}
                          aria-label={t('ownerDash.channelDescription')}
                          className="rw-field"
                        />
                      </div>
                      <label className="flex items-center gap-2 text-[11px] text-slate-300">
                        <input
                          type="checkbox"
                          checked={channelForm.is_read_only}
                          onChange={(e) => setChannelForm({ ...channelForm, is_read_only: e.target.checked })}
                          className="h-4 w-4 rounded border-white/20 bg-slate-900"
                        />
                        <Megaphone className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                        {t('ownerDash.readOnlyChannel')}
                      </label>
                      <button type="submit" disabled={busy === 'channel'} className="rw-btn rw-btn-primary min-h-9 px-4 text-[11px]">
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        {t('ownerDash.addChannel')}
                      </button>
                    </form>
                  </section>
                ) : null}

                {tab === 'events' ? (
                  <section className="rw-card space-y-3 p-5">
                    <h3 className="text-sm font-bold text-ivory">{t('events.title')}</h3>
                    {(detail.events || []).length === 0 ? (
                      <p className="text-[12px] text-slate-400">{t('events.empty')}</p>
                    ) : (
                      <ul className="space-y-2">
                        {detail.events.map((event) => (
                          <li key={event.id} className="rw-card-inset space-y-1 p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[12px] font-semibold text-ivory">{event.title}</span>
                              <span className="rw-badge border border-cyan-400/25 bg-cyan-500/10 text-cyan-200">{event.kind}</span>
                            </div>
                            <p className="text-[11px] text-slate-400">
                              {formatDateTime(event.starts_at)}{event.location ? ` · ${event.location}` : ''}
                            </p>
                            <button
                              type="button"
                              onClick={() => run(`cancel-${event.id}`, async () => {
                                await apiFetch(`/api/communities/${selectedId}/events/${event.id}`, { method: 'DELETE' });
                                await loadDetail(selectedId);
                                onToast?.(t('events.cancelledToast'));
                              })}
                              className="rw-btn rw-btn-ghost min-h-8 px-2.5 text-[10px] text-rose-300"
                            >
                              {t('events.cancel')}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        run('event', async () => {
                          await apiFetch(`/api/communities/${selectedId}/events`, {
                            method: 'POST',
                            body: JSON.stringify({
                              ...eventForm,
                              starts_at: eventForm.starts_at ? new Date(eventForm.starts_at).toISOString() : ''
                            })
                          });
                          setEventForm({ title: '', kind: 'social', location: '', starts_at: '' });
                          await loadDetail(selectedId);
                          onToast?.(t('events.createdToast'));
                        });
                      }}
                      className="space-y-2 border-t border-line/60 pt-3"
                    >
                      <input
                        value={eventForm.title}
                        onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })}
                        required minLength={3} maxLength={80}
                        placeholder={t('events.titlePlaceholder')}
                        aria-label={t('events.titlePlaceholder')}
                        className="rw-field"
                      />
                      <div className="grid gap-2 sm:grid-cols-3">
                        <select
                          value={eventForm.kind}
                          onChange={(e) => setEventForm({ ...eventForm, kind: e.target.value })}
                          aria-label={t('events.kind')}
                          className="rw-field"
                        >
                          {['social', 'discussion', 'game', 'story', 'other'].map((kind) => (
                            <option key={kind} value={kind}>{t(`events.kind_${kind}`)}</option>
                          ))}
                        </select>
                        <input
                          type="datetime-local"
                          value={eventForm.starts_at}
                          onChange={(e) => setEventForm({ ...eventForm, starts_at: e.target.value })}
                          required
                          aria-label={t('events.startsAt')}
                          className="rw-field"
                        />
                        <input
                          value={eventForm.location}
                          onChange={(e) => setEventForm({ ...eventForm, location: e.target.value })}
                          maxLength={80}
                          placeholder={t('events.location')}
                          aria-label={t('events.location')}
                          className="rw-field"
                        />
                      </div>
                      <button type="submit" disabled={busy === 'event'} className="rw-btn rw-btn-primary min-h-9 px-4 text-[11px]">
                        <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        {t('events.create')}
                      </button>
                    </form>
                  </section>
                ) : null}

                {tab === 'members' ? (
                  <section className="rw-card space-y-3 p-5">
                    <h3 className="flex items-center gap-2 text-sm font-bold text-ivory">
                      <Users className="h-4 w-4 text-cyan-300" aria-hidden="true" />
                      {t('ownerDash.memberDirectory')}
                    </h3>
                    <div className="space-y-1.5">
                      {(detail.members || []).map((member) => (
                        <div key={member.id} className="rw-card-inset flex flex-wrap items-center justify-between gap-2 p-2.5">
                          <span className="min-w-0 truncate text-[12px] text-slate-200">{member.display_name}</span>
                          <span className="flex items-center gap-1.5">
                            <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-fuchsia-300">{member.role}</span>
                            {isOwner && member.role !== 'host' ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => run(`role-${member.id}`, async () => {
                                    await apiFetch(`/api/communities/${selectedId}/members/${member.id}/role`, {
                                      method: 'POST',
                                      body: JSON.stringify({ role: member.role === 'moderator' ? 'member' : 'moderator' })
                                    });
                                    await loadDetail(selectedId);
                                  })}
                                  className="rw-btn rw-btn-ghost min-h-7 px-2 text-[10px]"
                                >
                                  {member.role === 'moderator' ? t('communities.demote') : t('communities.makeModerator')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => run(`remove-${member.id}`, async () => {
                                    await apiFetch(`/api/communities/${selectedId}/members/${member.id}/remove`, { method: 'POST' });
                                    await loadDetail(selectedId);
                                  })}
                                  aria-label={t('communities.removeMember')}
                                  className="rw-btn rw-btn-ghost min-h-7 px-2 text-[10px] text-rose-300"
                                >
                                  <X className="h-3 w-3" aria-hidden="true" />
                                </button>
                              </>
                            ) : null}
                          </span>
                        </div>
                      ))}
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        run('invite', async () => {
                          await apiFetch(`/api/communities/${selectedId}/invitations`, {
                            method: 'POST',
                            body: JSON.stringify({ username: inviteName })
                          });
                          setInviteName('');
                          onToast?.(t('communities.inviteSentToast'));
                        });
                      }}
                      className="flex gap-2 border-t border-line/60 pt-3"
                    >
                      <input
                        value={inviteName}
                        onChange={(e) => setInviteName(e.target.value)}
                        placeholder={t('communities.invitePlaceholder')}
                        aria-label={t('communities.invitePlaceholder')}
                        className="rw-field min-h-9 min-w-0 flex-1 px-3 text-[12px]"
                      />
                      <button type="submit" disabled={busy === 'invite' || !inviteName.trim()} className="rw-btn rw-btn-quiet min-h-9 shrink-0 px-3 text-[11px]">
                        <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        {t('communities.inviteBtn')}
                      </button>
                    </form>
                    {requests.length ? (
                      <div className="space-y-1.5 border-t border-line/60 pt-3">
                        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">{t('communities.requestsTitle')}</p>
                        {requests.map((request) => (
                          <div key={request.membership_id} className="rw-card-inset flex items-center justify-between gap-2 p-2.5">
                            <span className="min-w-0 truncate text-[12px] text-slate-200">@{request.username}</span>
                            <span className="flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => run(`approve-${request.id}`, async () => {
                                  await apiFetch(`/api/communities/${selectedId}/requests/${request.id}/approve`, { method: 'POST' });
                                  await loadDetail(selectedId);
                                })}
                                aria-label={t('communities.approve')}
                                className="rw-btn rw-btn-primary min-h-8 px-2.5 text-[11px]"
                              >
                                <Check className="h-3 w-3" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                onClick={() => run(`reject-${request.id}`, async () => {
                                  await apiFetch(`/api/communities/${selectedId}/requests/${request.id}/reject`, { method: 'POST' });
                                  await loadDetail(selectedId);
                                })}
                                aria-label={t('communities.reject')}
                                className="rw-btn rw-btn-quiet min-h-8 px-2.5 text-[11px]"
                              >
                                <X className="h-3 w-3" aria-hidden="true" />
                              </button>
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </section>
                ) : null}

                {tab === 'moderation' ? (
                  <section className="rw-card space-y-3 p-5">
                    <h3 className="flex items-center gap-2 text-sm font-bold text-ivory">
                      <ShieldCheck className="h-4 w-4 text-rose-300" aria-hidden="true" />
                      {t('communities.moderationTitle')}
                    </h3>
                    {moderation.length === 0 ? (
                      <p className="text-[12px] text-slate-400">{t('communities.moderationEmpty')}</p>
                    ) : moderation.map((report) => (
                      <div key={report.id} className="rw-card-inset space-y-2 p-3">
                        <div className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-[0.12em]">
                          <span className="font-bold text-rose-300">{report.report_category.replaceAll('_', ' ')}</span>
                          <span className="text-slate-500">{report.status.replaceAll('_', ' ')}</span>
                        </div>
                        <p className="text-[12px] text-slate-200">
                          <span className="font-semibold text-fuchsia-300">{report.message_author}: </span>
                          {report.message_excerpt}
                        </p>
                        {['received', 'under_review'].includes(report.status) ? (
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => run(`handle-${report.id}`, async () => {
                                await apiFetch(`/api/communities/${selectedId}/moderation/${report.id}`, {
                                  method: 'PATCH', body: JSON.stringify({ status: 'action_taken' })
                                });
                                await loadDetail(selectedId);
                              })}
                              className="rw-btn rw-btn-primary min-h-8 px-2.5 text-[11px]"
                            >
                              {t('communities.markHandled')}
                            </button>
                            <button
                              type="button"
                              onClick={() => run(`dismiss-${report.id}`, async () => {
                                await apiFetch(`/api/communities/${selectedId}/moderation/${report.id}`, {
                                  method: 'PATCH', body: JSON.stringify({ status: 'no_violation' })
                                });
                                await loadDetail(selectedId);
                              })}
                              className="rw-btn rw-btn-quiet min-h-8 px-2.5 text-[11px]"
                            >
                              {t('communities.noViolation')}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </section>
                ) : null}

                {tab === 'settings' && isOwner && settings ? (
                  <section className="rw-card space-y-3 p-5">
                    <h3 className="flex items-center gap-2 text-sm font-bold text-ivory">
                      <Settings className="h-4 w-4 text-fuchsia-300" aria-hidden="true" />
                      {t('ownerDash.settingsTitle')}
                    </h3>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        run('settings', async () => {
                          await apiFetch(`/api/communities/${selectedId}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ ...settings, max_participants: Number(settings.max_participants) })
                          });
                          await loadDetail(selectedId);
                          await loadCommunities();
                          onToast?.(t('common.saved'));
                        });
                      }}
                      className="space-y-2"
                    >
                      <div>
                        <label className="rw-label" htmlFor="owner-name">{t('communitiesPage.nameLabel')}</label>
                        <input id="owner-name" value={settings.name} onChange={(e) => setSettings({ ...settings, name: e.target.value })} required minLength={3} maxLength={60} className="rw-field" />
                      </div>
                      <div>
                        <label className="rw-label" htmlFor="owner-description">{t('communitiesPage.descriptionLabel')}</label>
                        <textarea id="owner-description" value={settings.description} onChange={(e) => setSettings({ ...settings, description: e.target.value })} required minLength={10} maxLength={280} rows={3} className="rw-field resize-none" />
                      </div>
                      <div className="grid gap-2 sm:grid-cols-3">
                        <div>
                          <label className="rw-label" htmlFor="owner-visibility">{t('communitiesPage.visibilityLabel')}</label>
                          <select id="owner-visibility" value={settings.visibility} onChange={(e) => setSettings({ ...settings, visibility: e.target.value })} className="rw-field">
                            <option value="public">{t('communities.public')}</option>
                            <option value="private">{t('communities.private')}</option>
                          </select>
                        </div>
                        <div>
                          <label className="rw-label" htmlFor="owner-policy">{t('createCommunity.joinPolicyLabel')}</label>
                          <select id="owner-policy" value={settings.join_policy} onChange={(e) => setSettings({ ...settings, join_policy: e.target.value })} className="rw-field">
                            <option value="open">{t('createCommunity.policyOpen')}</option>
                            <option value="approval">{t('createCommunity.policyApproval')}</option>
                            <option value="invite">{t('createCommunity.policyInvite')}</option>
                          </select>
                        </div>
                        <div>
                          <label className="rw-label" htmlFor="owner-max">{t('communitiesPage.maxLabel')}</label>
                          <input id="owner-max" type="number" min={5} max={200} value={settings.max_participants} onChange={(e) => setSettings({ ...settings, max_participants: e.target.value })} className="rw-field" />
                        </div>
                      </div>
                      <div>
                        <label className="rw-label" htmlFor="owner-rules">{t('communitiesPage.rulesLabel')}</label>
                        <textarea id="owner-rules" value={settings.rules} onChange={(e) => setSettings({ ...settings, rules: e.target.value })} maxLength={1000} rows={4} className="rw-field resize-none" />
                      </div>
                      <button type="submit" disabled={busy === 'settings'} className="rw-btn rw-btn-primary min-h-10 px-4 text-xs">
                        {t('ownerDash.save')}
                      </button>
                    </form>

                    <div className="space-y-2 rounded-xl border border-rose-500/25 bg-rose-500/[0.06] p-3">
                      <p className="text-[11px] leading-relaxed text-rose-100/85">{t('ownerDash.archiveWarning')}</p>
                      {confirmArchive ? (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => run('archive', async () => {
                              await apiFetch(`/api/communities/${selectedId}/archive`, { method: 'POST' });
                              setConfirmArchive(false);
                              await loadCommunities();
                              onToast?.(t('ownerDash.archivedToast'));
                            })}
                            className="rw-btn rw-btn-primary min-h-9 px-3 text-[11px]"
                          >
                            {t('ownerDash.confirmArchive')}
                          </button>
                          <button type="button" onClick={() => setConfirmArchive(false)} className="rw-btn rw-btn-quiet min-h-9 px-3 text-[11px]">
                            {t('common.cancel')}
                          </button>
                        </div>
                      ) : (
                        <button type="button" onClick={() => setConfirmArchive(true)} className="rw-btn rw-btn-ghost min-h-9 px-3 text-[11px] text-rose-300">
                          {t('ownerDash.archive')}
                        </button>
                      )}
                    </div>
                  </section>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
