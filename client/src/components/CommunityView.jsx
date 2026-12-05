import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight, Check, Clock, Flag, Globe2, Lock, LogOut, MessageSquare, Play, Plus,
  Radio, Send, ShieldCheck, Sparkles, Trophy, UserPlus, Users, X
} from 'lucide-react';
import { apiFetch, connectSessionSocket, resolveMediaUrl } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { ageBandLabel, categoryLabel, SESSION_FORMATS } from '../lib/social';
import { ReportModal } from './ReportModal';
import { PageHeader } from './ui';

const FORMAT_LABELS = {
  discussion: 'communities.formatDiscussion',
  qa: 'communities.formatQa',
  hangout: 'communities.formatHangout',
  activity: 'communities.formatActivity'
};

function SessionCard({ session, onOpen, disabledReason }) {
  const { t, formatDateTime } = useI18n();
  const live = session.status === 'live';
  return (
    <article className="rw-card flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rw-badge border ${live ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200' : 'border-cyan-400/25 bg-cyan-500/10 text-cyan-200'}`}>
            {live ? t('communities.sessionLive') : t('communities.sessionScheduled')}
          </span>
          <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
            {t(FORMAT_LABELS[session.format] || 'communities.formatDiscussion')}
          </span>
        </div>
        <h3 className="rw-display mt-1 text-[1.2rem] leading-tight text-ivory">{session.title}</h3>
        <p className="mt-0.5 text-[11px] text-slate-400">
          {live ? t('communities.startedAt', { time: formatDateTime(session.started_at) })
            : t('communities.scheduledFor', { time: formatDateTime(session.scheduled_for) })}
          {' · '}
          {t('communities.durationShort', { mins: session.duration_minutes })}
        </p>
      </div>
      <button
        type="button"
        onClick={onOpen}
        disabled={!live || Boolean(disabledReason)}
        title={disabledReason || undefined}
        className="rw-btn rw-btn-primary min-h-10 shrink-0 px-4 text-xs"
      >
        {live ? <Radio className="h-3.5 w-3.5" aria-hidden="true" /> : <Clock className="h-3.5 w-3.5" aria-hidden="true" />}
        {live ? t('communities.openChat') : t('communities.opensAtTime')}
      </button>
    </article>
  );
}

export function CommunityView({ communityId, currentUser, onBack, onRequireAuth, onToast }) {
  const { t, formatDateTime } = useI18n();
  const [data, setData] = useState(null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  const [requests, setRequests] = useState([]);
  const [activeSessionId, setActiveSessionId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [templates, setTemplates] = useState([]);
  const [activity, setActivity] = useState(null);
  const [busy, setBusy] = useState('');
  const [reportTarget, setReportTarget] = useState(null);
  const [channels, setChannels] = useState([]);
  const [activeChannelId, setActiveChannelId] = useState(null);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatDraft, setChatDraft] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [moderation, setModeration] = useState([]);
  const [schedule, setSchedule] = useState({ title: '', format: 'discussion', duration_minutes: 60, scheduled_for: '' });
  const [inviteName, setInviteName] = useState('');
  const socketRef = useRef(null);

  const load = useCallback(async () => {
    setStatus('loading');
    setError('');
    try {
      const res = await apiFetch(`/api/communities/${communityId}`);
      setData(res);
      setStatus('ready');
      if (res.can_manage) {
        const reqRes = await apiFetch(`/api/communities/${communityId}/requests`).catch(() => ({ requests: [] }));
        setRequests(reqRes.requests || []);
      }
    } catch (err) {
      setError(err.message);
      setStatus('error');
    }
  }, [communityId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => () => socketRef.current?.close(), []);

  const community = data?.community || null;
  const isMember = Boolean(community?.is_member);
  const canManage = Boolean(data?.can_manage);
  const activeSession = (data?.sessions || []).find((s) => s.id === activeSessionId) || null;

  useEffect(() => {
    if (!activeSession || !isMember) return undefined;
    let cancelled = false;
    apiFetch(`/api/communities/sessions/${activeSession.id}/messages`)
      .then((res) => { if (!cancelled) setMessages(res.messages || []); })
      .catch((err) => onToast?.(err.message));

    socketRef.current?.close();
    socketRef.current = connectSessionSocket(activeSession.id, (event) => {
      if (event.type === 'new_session_message' && event.payload?.id) {
        setMessages((current) => (
          current.some((message) => message.id === event.payload.id) ? current : [...current, event.payload]
        ));
      }
      if (event.type === 'session_ended') {
        onToast?.(t('communities.sessionEndedToast'));
        setActivity(null);
        load();
      }
    });
    return () => {
      cancelled = true;
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [activeSession?.id, isMember, load, onToast, t]);

  // The community keeps one persistent chat channel, independent of sessions.
  useEffect(() => {
    if (!isMember) {
      setChannels([]);
      setActiveChannelId(null);
      setChatMessages([]);
      return undefined;
    }
    let cancelled = false;
    apiFetch(`/api/communities/${communityId}/channels`)
      .then((res) => {
        if (cancelled) return;
        const list = res.channels || [];
        setChannels(list);
        setActiveChannelId((current) => current
          || list.find((channel) => channel.kind === 'general')?.id
          || list[0]?.id
          || null);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [communityId, isMember]);

  // Poll for new messages so a slow connection still catches up; messages are
  // appended by id and never duplicated.
  useEffect(() => {
    if (!activeChannelId || !isMember) return undefined;
    let cancelled = false;
    let timer = null;
    let lastId = 0;
    setChatMessages([]);

    async function pull() {
      try {
        const res = await apiFetch(`/api/communities/channels/${activeChannelId}/messages?after=${lastId}`);
        if (cancelled) return;
        const incoming = res.messages || [];
        if (incoming.length) {
          lastId = incoming[incoming.length - 1].id;
          setChatMessages((current) => {
            const seen = new Set(current.map((message) => message.id));
            return [...current, ...incoming.filter((message) => !seen.has(message.id))];
          });
        }
      } catch {
        // A failed poll is retried on the next tick.
      }
      if (!cancelled) timer = setTimeout(pull, 5000);
    }

    pull();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [activeChannelId, isMember]);

  useEffect(() => {
    if (!canManage) { setModeration([]); return undefined; }
    let cancelled = false;
    apiFetch(`/api/communities/${communityId}/moderation`)
      .then((res) => { if (!cancelled) setModeration(res.reports || []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [communityId, canManage]);

  useEffect(() => {
    if (!activeSession || !isMember) { setActivity(null); return undefined; }
    let cancelled = false;
    apiFetch(`/api/activities/sessions/${activeSession.id}`)
      .then((res) => { if (!cancelled) setActivity(res.activity || null); })
      .catch(() => {});
    if (canManage && !templates.length) {
      apiFetch('/api/activities')
        .then((res) => { if (!cancelled) setTemplates(res.templates || []); })
        .catch(() => {});
    }
    return () => { cancelled = true; };
  }, [activeSession?.id, isMember, canManage, templates.length]);

  async function runAction(key, fn) {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setBusy('');
    }
  }

  async function handleJoin() {
    if (!currentUser) { onRequireAuth(); return; }
    await runAction('join', async () => {
      const res = await apiFetch(`/api/communities/${communityId}/join`, { method: 'POST' });
      onToast?.(res.membership_status === 'pending'
        ? t('communities.requestedToast')
        : t('communities.joinedToast'));
      await load();
    });
  }

  async function handleLeave() {
    await runAction('leave', async () => {
      await apiFetch(`/api/communities/${communityId}/leave`, { method: 'POST' });
      onToast?.(t('communities.leftToast'));
      setActiveSessionId(null);
      await load();
    });
  }

  async function toggleFollowHost() {
    if (!currentUser) { onRequireAuth(); return; }
    await runAction('follow-host', async () => {
      const res = await apiFetch(`/api/communities/${communityId}/follow`, {
        method: community.host_followed ? 'DELETE' : 'POST'
      });
      onToast?.(res.following
        ? t('communities.followHostToast')
        : t('communities.unfollowHostToast'));
      await load();
    });
  }

  async function handleSend(e) {
    e.preventDefault();
    if (!draft.trim() || !activeSession) return;
    setSending(true);
    try {
      const res = await apiFetch(`/api/communities/sessions/${activeSession.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: draft.trim() })
      });
      setDraft('');
      setMessages((current) => (
        current.some((message) => message.id === res.message.id) ? current : [...current, res.message]
      ));
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setSending(false);
    }
  }

  async function handleChatSend(e) {
    e.preventDefault();
    if (!chatDraft.trim() || !activeChannelId) return;
    setChatSending(true);
    try {
      const res = await apiFetch(`/api/communities/channels/${activeChannelId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: chatDraft.trim() })
      });
      setChatDraft('');
      setChatMessages((current) => (
        current.some((message) => message.id === res.message.id) ? current : [...current, res.message]
      ));
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setChatSending(false);
    }
  }

  async function handleSchedule(e) {
    e.preventDefault();
    await runAction('schedule', async () => {
      await apiFetch(`/api/communities/${communityId}/sessions`, {
        method: 'POST',
        body: JSON.stringify({
          ...schedule,
          scheduled_for: schedule.scheduled_for ? new Date(schedule.scheduled_for).toISOString() : undefined
        })
      });
      onToast?.(t('communities.sessionScheduledToast'));
      setSchedule({ title: '', format: 'discussion', duration_minutes: 60, scheduled_for: '' });
      await load();
    });
  }

  if (status === 'error') {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader eyebrow={t('communitiesPage.eyebrow')} title={t('communitiesPage.title')} backLabel={t('common.back')} onBack={onBack} />
        <div role="alert" className="rw-card p-8 text-center">
          <p className="text-sm font-semibold text-rose-100">{error}</p>
          <button type="button" onClick={load} className="rw-btn rw-btn-quiet mx-auto mt-4 min-h-10 px-4 text-xs">
            {t('common.retry')}
          </button>
        </div>
      </div>
    );
  }

  if (status === 'loading' || !community) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <div className="rw-skeleton h-10 w-1/3 rounded" />
        <div className="rw-card p-6">
          <div className="rw-skeleton h-8 w-2/3 rounded" />
          <div className="rw-skeleton mt-4 h-24 w-full rounded" />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        eyebrow={categoryLabel(community.category_slug)}
        title={community.name}
        subtitle={community.description}
        backLabel={t('communitiesPage.backToCommunities')}
        onBack={onBack}
      />

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <span className="rw-badge border border-white/10 bg-white/[0.04] text-slate-200">
          {community.visibility === 'private'
            ? <Lock className="h-2.5 w-2.5" aria-hidden="true" />
            : <Globe2 className="h-2.5 w-2.5" aria-hidden="true" />}
          {community.visibility === 'private' ? t('communities.private') : t('communities.public')}
        </span>
        <span className="rw-badge border border-fuchsia-400/25 bg-fuchsia-500/10 text-fuchsia-200">
          <Users className="h-2.5 w-2.5" aria-hidden="true" />
          {t('communities.memberCount', { count: community.member_count })}
        </span>
        <span className="rw-badge border border-cyan-400/25 bg-cyan-500/10 text-cyan-200">
          <ShieldCheck className="h-2.5 w-2.5" aria-hidden="true" />
          {community.age_label || ageBandLabel(community.age_group, t)}
        </span>
        {community.host ? (
          <span className="text-[11px] text-slate-400">{t('communities.hostedBy')} {community.host.display_name}</span>
        ) : null}
        {community.host && community.host.id !== currentUser?.id ? (
          <button
            type="button"
            onClick={toggleFollowHost}
            disabled={busy === 'follow-host'}
            className="rw-btn rw-btn-quiet min-h-8 px-2.5 text-[11px]"
          >
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            {community.host_followed ? t('communities.unfollowHost') : t('communities.followHost')}
          </button>
        ) : null}
        {currentUser ? (
          <button
            type="button"
            onClick={() => setReportTarget({
              entityType: 'community',
              entityId: community.id,
              label: community.name,
              previewText: community.description
            })}
            className="rw-btn rw-btn-ghost min-h-8 px-2.5 text-[11px] text-rose-300"
          >
            <Flag className="h-3.5 w-3.5" aria-hidden="true" />
            {t('communities.reportCommunity')}
          </button>
        ) : null}

        <span className="ml-auto flex flex-wrap items-center gap-2">
          {community.membership_status === 'active' ? (
            <>
              {community.membership_role === 'host' ? (
                <span className="rw-badge border border-amber-400/25 bg-amber-500/10 text-amber-200">{t('communities.roleHost')}</span>
              ) : community.membership_role === 'moderator' ? (
                <span className="rw-badge border border-emerald-400/25 bg-emerald-500/10 text-emerald-200">{t('communities.roleModerator')}</span>
              ) : null}
              {community.membership_role !== 'host' ? (
                <button type="button" onClick={handleLeave} disabled={busy === 'leave'} className="rw-btn rw-btn-ghost min-h-9 px-3 text-[11px] text-rose-300">
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('communities.leave')}
                </button>
              ) : null}
            </>
          ) : community.membership_status === 'pending' ? (
            <span className="rw-badge border border-amber-400/25 bg-amber-500/10 text-amber-200">{t('communities.requestPending')}</span>
          ) : (
            <button type="button" onClick={handleJoin} disabled={busy === 'join'} className="rw-btn rw-btn-primary min-h-10 px-4 text-xs">
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              {community.visibility === 'private' ? t('communities.requestJoin') : t('communities.join')}
            </button>
          )}
        </span>
      </div>

      {data.locked ? (
        <div className="rw-glass flex flex-col items-center gap-3 rounded-3xl px-5 py-10 text-center">
          <Lock className="h-6 w-6 text-fuchsia-200" aria-hidden="true" />
          <h3 className="rw-display text-[1.4rem] text-ivory">{t('communities.lockedTitle')}</h3>
          <p className="max-w-sm text-[13px] leading-relaxed text-slate-300">{t('communities.lockedBody')}</p>
          <button type="button" onClick={handleJoin} disabled={busy === 'join'} className="rw-btn rw-btn-primary min-h-11 px-5 text-xs">
            {t('communities.requestJoin')}
          </button>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1.2fr_0.8fr] lg:items-start">
          <div className="space-y-5">
            {community.rules ? (
              <section className="rw-card space-y-2 p-5">
                <h2 className="text-sm font-bold text-ivory">{t('communities.rulesTitle')}</h2>
                <p className="whitespace-pre-line text-[13px] leading-relaxed text-slate-300">{community.rules}</p>
              </section>
            ) : null}

            {isMember ? (
              <section className="rw-card overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 p-4">
                  <h2 className="flex items-center gap-2 text-sm font-bold text-ivory">
                    <MessageSquare className="h-4 w-4 text-fuchsia-300" aria-hidden="true" />
                    {t('communities.chatTitle')}
                  </h2>
                  <span className="text-[10px] text-slate-400">{t('communities.chatSubtitle')}</span>
                </div>

                <div className="max-h-80 space-y-2 overflow-y-auto p-4">
                  {chatMessages.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-400">{t('communities.chatEmpty')}</p>
                  ) : (
                    chatMessages.map((message) => (
                      <div
                        key={message.id}
                        className={`flex items-start gap-2 ${message.sender_user_id === currentUser?.id ? 'flex-row-reverse text-right' : ''}`}
                      >
                        <img
                          src={resolveMediaUrl(message.sender_avatar_snapshot)}
                          alt=""
                          className="mt-0.5 h-7 w-7 shrink-0 rounded-full bg-slate-800 object-cover ring-1 ring-white/15"
                        />
                        <div className="min-w-0 max-w-[85%] rounded-2xl border border-white/[0.07] bg-white/[0.03] px-3 py-2">
                          <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-fuchsia-300">
                            {message.sender_name_snapshot}
                          </div>
                          <p className="mt-0.5 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-slate-200">
                            {message.masked_content}
                          </p>
                        </div>
                        {message.sender_user_id !== currentUser?.id ? (
                          <button
                            type="button"
                            onClick={() => setReportTarget({
                              entityType: 'community_message',
                              entityId: message.id,
                              label: message.sender_name_snapshot,
                              previewText: message.masked_content
                            })}
                            aria-label={t('communities.reportMessage')}
                            title={t('communities.reportMessage')}
                            className="mt-1 shrink-0 rounded-full p-1.5 text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-300"
                          >
                            <Flag className="h-3 w-3" aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                    ))
                  )}
                </div>

                <form onSubmit={handleChatSend} className="flex items-center gap-2 border-t border-line/70 p-3">
                  <label className="min-w-0 flex-1">
                    <span className="sr-only">{t('communities.chatPlaceholder')}</span>
                    <input
                      value={chatDraft}
                      onChange={(e) => setChatDraft(e.target.value)}
                      maxLength={500}
                      placeholder={t('communities.chatPlaceholder')}
                      className="rw-field min-h-11 w-full rounded-full px-4 text-[13px]"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={chatSending || !chatDraft.trim()}
                    className="rw-btn rw-btn-primary min-h-11 min-w-11 shrink-0 p-0"
                    aria-label={t('communities.send')}
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                  </button>
                </form>
              </section>
            ) : null}

            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="rw-display text-[1.5rem] text-ivory">{t('communities.sessionsTitle')}</h2>
                <span className="text-[11px] text-slate-400">{t('communities.sessionsCount', { count: data.sessions.length })}</span>
              </div>
              {(data.sessions || []).length === 0 ? (
                <p className="rw-card-inset p-6 text-center text-xs text-slate-300">{t('communities.noSessions')}</p>
              ) : (
                <div className="space-y-2.5">
                  {data.sessions.map((session) => (
                    <SessionCard
                      key={session.id}
                      session={session}
                      disabledReason={!isMember ? t('communities.joinToChat') : ''}
                      onOpen={() => {
                        if (!isMember) { onToast?.(t('communities.joinToChat')); return; }
                        setActiveSessionId(session.id);
                        setMessages([]);
                      }}
                    />
                  ))}
                </div>
              )}
            </section>

            {activeSession && isMember ? (
              <section className="rw-card overflow-hidden">
                <div className="flex items-center justify-between gap-2 border-b border-line/70 p-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-200">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                      {t('communities.sessionLive')}
                    </div>
                    <h2 className="rw-display mt-1 truncate text-[1.25rem] text-ivory">{activeSession.title}</h2>
                  </div>
                  <button type="button" onClick={() => { setActiveSessionId(null); setActivity(null); }} aria-label={t('common.close')} className="rw-btn rw-btn-ghost min-h-9 px-2">
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {activity ? (
                  <div className="space-y-3 border-b border-line/70 bg-fuchsia-500/[0.05] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-fuchsia-200">
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        {t('communities.activityRound', { current: activity.round_index + 1, total: activity.total_rounds })}
                      </span>
                      {canManage ? (
                        <button
                          type="button"
                          onClick={() => runAction('next', async () => {
                            const res = await apiFetch(`/api/activities/sessions/${activeSession.id}/next`, { method: 'POST' });
                            setActivity(res.activity || null);
                          })}
                          disabled={busy === 'next'}
                          className="rw-btn rw-btn-quiet min-h-8 px-3 text-[11px]"
                        >
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                          {t('communities.activityNext')}
                        </button>
                      ) : null}
                    </div>
                    <p className="text-sm font-semibold text-ivory">{activity.prompt || t('communities.activityFinished')}</p>
                    {activity.options?.length ? (
                      <div className="grid gap-2 sm:grid-cols-2">
                        {activity.options.map((option, index) => (
                          <button
                            key={`${index}-${option}`}
                            type="button"
                            onClick={() => runAction(`answer-${index}`, async () => {
                              const res = await apiFetch(`/api/activities/sessions/${activeSession.id}/answer`, {
                                method: 'POST',
                                body: JSON.stringify({ option_index: index })
                              });
                              onToast?.(res.correct ? t('communities.answerCorrect') : t('communities.answerWrong'));
                            })}
                            disabled={Boolean(busy)}
                            className="rw-btn rw-btn-quiet min-h-10 justify-start px-3 text-[12px]"
                          >
                            {option}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    {activity.leaderboard?.length ? (
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
                          <Trophy className="h-3 w-3" aria-hidden="true" />
                          {t('communities.activityLeaderboard')}
                        </div>
                        {activity.leaderboard.slice(0, 5).map((row, index) => (
                          <div key={row.user_id} className="flex items-center justify-between text-[11px] text-slate-300">
                            <span className="truncate">{index + 1}. {row.name}</span>
                            <span className="font-semibold text-fuchsia-200">{row.correct}</span>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : canManage ? (
                  <div className="space-y-2 border-b border-line/70 bg-white/[0.02] p-4">
                    <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400">
                      {t('communities.activityStartTitle')}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {templates.map((template) => (
                        <button
                          key={template.id}
                          type="button"
                          onClick={() => runAction(`start-${template.id}`, async () => {
                            const res = await apiFetch(`/api/activities/sessions/${activeSession.id}/start`, {
                              method: 'POST',
                              body: JSON.stringify({ template_id: template.id })
                            });
                            setActivity(res.activity || null);
                          })}
                          disabled={Boolean(busy)}
                          className="rw-btn rw-btn-quiet min-h-9 px-3 text-[11px]"
                        >
                          <Play className="h-3 w-3" aria-hidden="true" />
                          {template.title}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="max-h-80 space-y-2 overflow-y-auto p-4">
                  {messages.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-400">{t('communities.noMessages')}</p>
                  ) : (
                    messages.map((message) => (
                      <div key={message.id} className={`flex items-start gap-2 ${message.sender_user_id === currentUser?.id ? 'flex-row-reverse text-right' : ''}`}>
                        <img
                          src={resolveMediaUrl(message.sender_avatar_snapshot)}
                          alt=""
                          className="mt-0.5 h-7 w-7 shrink-0 rounded-full bg-slate-800 object-cover ring-1 ring-white/15"
                        />
                        <div className="min-w-0 max-w-[85%] rounded-2xl border border-white/[0.07] bg-white/[0.03] px-3 py-2">
                          <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-fuchsia-300">{message.sender_name_snapshot}</div>
                          <p className="mt-0.5 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-slate-200">{message.masked_content}</p>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <form onSubmit={handleSend} className="flex items-center gap-2 border-t border-line/70 p-3">
                  <label className="min-w-0 flex-1">
                    <span className="sr-only">{t('communities.messagePlaceholder')}</span>
                    <input
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      maxLength={500}
                      placeholder={t('communities.messagePlaceholder')}
                      className="rw-field min-h-11 w-full rounded-full px-4 text-[13px]"
                    />
                  </label>
                  <button type="submit" disabled={sending || !draft.trim()} className="rw-btn rw-btn-primary min-h-11 min-w-11 shrink-0 p-0" aria-label={t('communities.send')}>
                    <Send className="h-4 w-4" aria-hidden="true" />
                  </button>
                </form>
              </section>
            ) : null}
          </div>

          <div className="space-y-5">
            {canManage ? (
              <section className="rw-card space-y-3 p-5">
                <h2 className="flex items-center gap-2 text-sm font-bold text-ivory">
                  <Radio className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                  {t('communities.scheduleTitle')}
                </h2>
                <form onSubmit={handleSchedule} className="space-y-2">
                  <input
                    value={schedule.title}
                    onChange={(e) => setSchedule({ ...schedule, title: e.target.value })}
                    required
                    minLength={3}
                    maxLength={80}
                    placeholder={t('communities.sessionTitlePlaceholder')}
                    aria-label={t('communities.sessionTitlePlaceholder')}
                    className="rw-field"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={schedule.format}
                      onChange={(e) => setSchedule({ ...schedule, format: e.target.value })}
                      aria-label={t('communities.formatLabel')}
                      className="rw-field"
                    >
                      {SESSION_FORMATS.map((format) => (
                        <option key={format} value={format}>{t(FORMAT_LABELS[format])}</option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={5}
                      max={240}
                      value={schedule.duration_minutes}
                      onChange={(e) => setSchedule({ ...schedule, duration_minutes: e.target.value })}
                      aria-label={t('communities.durationLabel')}
                      className="rw-field"
                    />
                  </div>
                  <input
                    type="datetime-local"
                    value={schedule.scheduled_for}
                    onChange={(e) => setSchedule({ ...schedule, scheduled_for: e.target.value })}
                    aria-label={t('communities.scheduleForLabel')}
                    className="rw-field"
                  />
                  <button type="submit" disabled={busy === 'schedule'} className="rw-btn rw-btn-primary w-full min-h-10 text-xs">
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('communities.scheduleBtn')}
                  </button>
                  <p className="text-[10px] leading-relaxed text-slate-500">{t('communities.scheduleHint')}</p>
                </form>
              </section>
            ) : null}

            {canManage ? (
              <section className="rw-card space-y-3 p-5">
                <h2 className="flex items-center gap-2 text-sm font-bold text-ivory">
                  <UserPlus className="h-4 w-4 text-fuchsia-300" aria-hidden="true" />
                  {t('communities.requestsTitle')}
                </h2>
                {requests.length === 0 ? (
                  <p className="text-[11px] text-slate-400">{t('communities.noRequests')}</p>
                ) : (
                  requests.map((request) => (
                    <div key={request.membership_id} className="rw-card-inset flex items-center justify-between gap-2 p-2.5">
                      <span className="min-w-0 truncate text-[12px] text-slate-200">@{request.username}</span>
                      <span className="flex shrink-0 gap-1.5">
                        <button
                          type="button"
                          onClick={() => runAction(`approve-${request.id}`, async () => {
                            await apiFetch(`/api/communities/${communityId}/requests/${request.id}/approve`, { method: 'POST' });
                            await load();
                          })}
                          className="rw-btn rw-btn-primary min-h-8 px-2.5 text-[11px]"
                          aria-label={t('communities.approve')}
                        >
                          <Check className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => runAction(`reject-${request.id}`, async () => {
                            await apiFetch(`/api/communities/${communityId}/requests/${request.id}/reject`, { method: 'POST' });
                            await load();
                          })}
                          className="rw-btn rw-btn-quiet min-h-8 px-2.5 text-[11px]"
                          aria-label={t('communities.reject')}
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </span>
                    </div>
                  ))
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    runAction('invite', async () => {
                      await apiFetch(`/api/communities/${communityId}/invitations`, {
                        method: 'POST',
                        body: JSON.stringify({ username: inviteName })
                      });
                      setInviteName('');
                      onToast?.(t('communities.inviteSentToast'));
                    });
                  }}
                  className="flex gap-2 border-t border-line/70 pt-3"
                >
                  <input
                    value={inviteName}
                    onChange={(e) => setInviteName(e.target.value)}
                    placeholder={t('communities.invitePlaceholder')}
                    aria-label={t('communities.invitePlaceholder')}
                    className="rw-field min-h-9 min-w-0 flex-1 px-3 text-[12px]"
                  />
                  <button type="submit" disabled={busy === 'invite' || !inviteName.trim()} className="rw-btn rw-btn-quiet min-h-9 shrink-0 px-3 text-[11px]">
                    {t('communities.inviteBtn')}
                  </button>
                </form>
              </section>
            ) : null}

            <section className="rw-card space-y-3 p-5">
              <h2 className="flex items-center gap-2 text-sm font-bold text-ivory">
                <Users className="h-4 w-4 text-cyan-300" aria-hidden="true" />
                {t('communities.membersTitle')}
              </h2>
              <div className="space-y-1.5">
                {(data.members || []).slice(0, 20).map((member) => (
                  <div key={member.id} className="flex items-center gap-2">
                    <img src={resolveMediaUrl(member.avatar_url)} alt="" className="h-7 w-7 rounded-full bg-slate-800 object-cover ring-1 ring-white/15" />
                    <span className="min-w-0 flex-1 truncate text-[12px] text-slate-200">{member.display_name}</span>
                    <span className="shrink-0 text-[9px] font-bold uppercase tracking-[0.1em] text-fuchsia-300">{member.role}</span>
                    {canManage && member.role !== 'host' && member.id !== currentUser?.id ? (
                      <span className="flex shrink-0 gap-1">
                        {community.membership_role === 'host' ? (
                          <button
                            type="button"
                            onClick={() => runAction(`role-${member.id}`, async () => {
                              await apiFetch(`/api/communities/${communityId}/members/${member.id}/role`, {
                                method: 'POST',
                                body: JSON.stringify({ role: member.role === 'moderator' ? 'member' : 'moderator' })
                              });
                              await load();
                            })}
                            className="rw-btn rw-btn-ghost min-h-7 px-2 text-[10px]"
                          >
                            {member.role === 'moderator' ? t('communities.demote') : t('communities.makeModerator')}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => runAction(`remove-${member.id}`, async () => {
                            await apiFetch(`/api/communities/${communityId}/members/${member.id}/remove`, { method: 'POST' });
                            await load();
                          })}
                          className="rw-btn rw-btn-ghost min-h-7 px-2 text-[10px] text-rose-300"
                          aria-label={t('communities.removeMember')}
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </span>
                    ) : null}
                  </div>
                ))}
              </div>
              <p className="text-[10px] leading-relaxed text-slate-500">{t('communities.membersPrivacyNote')}</p>
            </section>

            {canManage ? (
              <section className="rw-card space-y-3 p-5">
                <h2 className="flex items-center gap-2 text-sm font-bold text-ivory">
                  <Flag className="h-4 w-4 text-rose-300" aria-hidden="true" />
                  {t('communities.moderationTitle')}
                </h2>
                {moderation.length === 0 ? (
                  <p className="text-[11px] text-slate-400">{t('communities.moderationEmpty')}</p>
                ) : (
                  moderation.map((report) => (
                    <div key={report.id} className="rw-card-inset space-y-2 p-3">
                      <div className="flex items-center justify-between gap-2 text-[10px] uppercase tracking-[0.12em]">
                        <span className="font-bold text-rose-300">{report.report_category.replaceAll('_', ' ')}</span>
                        <span className="text-slate-500">{report.status.replaceAll('_', ' ')}</span>
                      </div>
                      <p className="text-[12px] leading-relaxed text-slate-200">
                        <span className="font-semibold text-fuchsia-300">{report.message_author}: </span>
                        {report.message_excerpt}
                      </p>
                      <p className="text-[10px] text-slate-500">
                        {report.report_number} · @{report.reporter_username || 'unknown'}
                      </p>
                      {['received', 'under_review'].includes(report.status) ? (
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => runAction(`resolve-${report.id}`, async () => {
                              await apiFetch(`/api/communities/${communityId}/moderation/${report.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ status: 'action_taken' })
                              });
                              setModeration((current) => current.map((row) => (
                                row.id === report.id ? { ...row, status: 'action_taken' } : row
                              )));
                              onToast?.(t('communities.moderationUpdated'));
                            })}
                            className="rw-btn rw-btn-primary min-h-8 px-2.5 text-[11px]"
                          >
                            {t('communities.markHandled')}
                          </button>
                          <button
                            type="button"
                            onClick={() => runAction(`dismiss-${report.id}`, async () => {
                              await apiFetch(`/api/communities/${communityId}/moderation/${report.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ status: 'no_violation' })
                              });
                              setModeration((current) => current.map((row) => (
                                row.id === report.id ? { ...row, status: 'no_violation' } : row
                              )));
                              onToast?.(t('communities.moderationUpdated'));
                            })}
                            className="rw-btn rw-btn-quiet min-h-8 px-2.5 text-[11px]"
                          >
                            {t('communities.noViolation')}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ))
                )}
              </section>
            ) : null}

            <section className="rw-card space-y-2 p-5">
              <h2 className="flex items-center gap-2 text-sm font-bold text-ivory">
                <MessageSquare className="h-4 w-4 text-fuchsia-300" aria-hidden="true" />
                {t('communities.safetyTitle')}
              </h2>
              <p className="text-[11px] leading-relaxed text-slate-300">{t('communities.safetyBody')}</p>
            </section>
          </div>
        </div>
      )}

      <ReportModal
        target={reportTarget}
        onClose={() => setReportTarget(null)}
      />
    </div>
  );
}
