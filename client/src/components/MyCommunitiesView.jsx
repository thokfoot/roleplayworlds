import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight, CalendarDays, Compass, Hash, MessageSquare, Plus, Shield, Users
} from 'lucide-react';
import { apiFetch } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { categoryLabel } from '../lib/social';
import { PageHeader } from './ui';

function roleLabel(role, t) {
  if (role === 'host') return t('communities.roleHost');
  if (role === 'moderator') return t('communities.roleModerator');
  return t('myCommunities.roleMember');
}

export function MyCommunitiesView({
  currentUser,
  onOpenCommunity,
  onOpenDashboard,
  onOpenDiscover,
  onOpenCreate,
  onRequireAuth,
  onToast
}) {
  const { t, formatDateTime } = useI18n();
  const [communities, setCommunities] = useState([]);
  const [events, setEvents] = useState([]);
  const [status, setStatus] = useState('loading');
  const [busy, setBusy] = useState('');
  const [filter, setFilter] = useState('all');

  const load = useCallback(async () => {
    if (!currentUser) { onRequireAuth(); return; }
    setStatus('loading');
    try {
      const [mineRes, eventsRes] = await Promise.all([
        apiFetch('/api/communities/mine'),
        apiFetch('/api/communities/events/upcoming').catch(() => ({ events: [] }))
      ]);
      setCommunities(mineRes.communities || []);
      setEvents(eventsRes.events || []);
      setStatus('ready');
    } catch (err) {
      onToast?.(err.message);
      setStatus('error');
    }
  }, [currentUser, onRequireAuth, onToast]);

  useEffect(() => { load(); }, [load]);

  async function leave(community) {
    setBusy(`leave-${community.id}`);
    try {
      await apiFetch(`/api/communities/${community.id}/leave`, { method: 'POST' });
      onToast?.(t('communities.leftToast'));
      await load();
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setBusy('');
    }
  }

  const visible = communities.filter((row) => {
    if (filter === 'all') return true;
    if (filter === 'pending') return row.membership_status !== 'active';
    return row.membership_role === filter && row.membership_status === 'active';
  });

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        eyebrow={t('myCommunities.eyebrow')}
        title={t('myCommunities.title')}
        subtitle={t('myCommunities.subtitle')}
        action={(
          <button type="button" onClick={onOpenCreate} className="rw-btn rw-btn-primary min-h-10 px-4 text-xs">
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('communitiesPage.createCta')}
          </button>
        )}
      />

      {!currentUser ? (
        <div className="rw-glass rounded-3xl p-8 text-center">
          <h2 className="rw-display text-xl text-ivory">{t('myCommunities.signedOutTitle')}</h2>
          <p className="mx-auto mt-2 max-w-md text-[13px] text-slate-300">{t('myCommunities.signedOutBody')}</p>
          <button type="button" onClick={onRequireAuth} className="rw-btn rw-btn-primary mx-auto mt-4 min-h-11 px-5 text-xs">
            {t('nav.loginJoin')}
          </button>
        </div>
      ) : status === 'loading' ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {[0, 1].map((index) => <div key={index} className="rw-skeleton h-40 w-full rounded-2xl" />)}
        </div>
      ) : communities.length === 0 ? (
        <div className="rw-glass rounded-3xl p-8 text-center">
          <Users className="mx-auto h-7 w-7 text-fuchsia-200" aria-hidden="true" />
          <h2 className="rw-display mt-2 text-xl text-ivory">{t('myCommunities.emptyTitle')}</h2>
          <p className="mx-auto mt-2 max-w-md text-[13px] text-slate-300">{t('myCommunities.emptyBody')}</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button type="button" onClick={onOpenDiscover} className="rw-btn rw-btn-primary min-h-10 px-4 text-xs">
              <Compass className="h-4 w-4" aria-hidden="true" />
              {t('myCommunities.discover')}
            </button>
            <button type="button" onClick={onOpenCreate} className="rw-btn rw-btn-quiet min-h-10 px-4 text-xs">
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('communitiesPage.createCta')}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_20rem] lg:items-start">
          <div className="space-y-4">
            <div className="flex flex-wrap gap-1.5">
              {['all', 'host', 'moderator', 'member', 'pending'].map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={filter === item}
                  onClick={() => setFilter(item)}
                  className="rw-chip"
                >
                  {t(`myCommunities.filter_${item}`)}
                </button>
              ))}
            </div>

            {visible.length === 0 ? (
              <p className="rw-card-inset p-6 text-center text-xs text-slate-400">{t('myCommunities.filterEmpty')}</p>
            ) : (
              <div className="space-y-3">
                {visible.map((community) => (
                  <article key={community.id} className="rw-card flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rw-badge border border-fuchsia-400/25 bg-fuchsia-500/10 text-fuchsia-200">
                          {roleLabel(community.membership_role, t)}
                        </span>
                        {community.membership_status !== 'active' ? (
                          <span className="rw-badge border border-amber-400/25 bg-amber-500/10 text-amber-200">
                            {community.membership_status === 'invited' ? t('communities.invited') : t('communities.requestPending')}
                          </span>
                        ) : null}
                        <span className="text-[10px] uppercase tracking-[0.12em] text-slate-500">{categoryLabel(community.category_slug)}</span>
                      </div>
                      <button type="button" onClick={() => onOpenCommunity(community.id)} className="mt-1 block w-full text-left">
                        <h3 className="rw-display text-[1.25rem] leading-tight text-ivory">{community.name}</h3>
                      </button>
                      <p className="mt-1 line-clamp-1 text-[12px] text-slate-400">
                        {community.last_message
                          ? `${community.last_message.sender_name_snapshot}: ${community.last_message.masked_content}`
                          : t('myCommunities.noMessagesYet')}
                      </p>
                      {community.next_event ? (
                        <p className="mt-1 flex items-center gap-1 text-[11px] text-cyan-200">
                          <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                          {community.next_event.title} · {formatDateTime(community.next_event.starts_at)}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {community.unread_count > 0 ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-fuchsia-500 px-2 py-1 text-[10px] font-bold text-white">
                          <MessageSquare className="h-3 w-3" aria-hidden="true" />
                          {community.unread_count > 99 ? '99+' : community.unread_count}
                        </span>
                      ) : null}
                      <button type="button" onClick={() => onOpenCommunity(community.id)} className="rw-btn rw-btn-primary min-h-9 px-3 text-[11px]">
                        {t('myCommunities.open')}
                        <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </button>
                      {(community.membership_role === 'host' || community.membership_role === 'moderator') ? (
                        <button type="button" onClick={() => onOpenDashboard(community.id)} className="rw-btn rw-btn-quiet min-h-9 px-3 text-[11px]">
                          <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                          {t('myCommunities.manage')}
                        </button>
                      ) : null}
                      {community.membership_status === 'active' && community.membership_role !== 'host' ? (
                        <button
                          type="button"
                          onClick={() => leave(community)}
                          disabled={busy === `leave-${community.id}`}
                          className="rw-btn rw-btn-ghost min-h-9 px-2.5 text-[11px] text-rose-300"
                        >
                          {t('communities.leave')}
                        </button>
                      ) : null}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>

          <aside className="space-y-3">
            <section className="rw-card p-4">
              <h2 className="flex items-center gap-2 text-sm font-bold text-ivory">
                <CalendarDays className="h-4 w-4 text-cyan-300" aria-hidden="true" />
                {t('myCommunities.upcoming')}
              </h2>
              {events.length === 0 ? (
                <p className="mt-2 text-[11px] text-slate-400">{t('myCommunities.noEvents')}</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {events.slice(0, 6).map((event) => (
                    <li key={event.id} className="rw-card-inset space-y-0.5 p-2.5">
                      <p className="truncate text-[12px] font-semibold text-slate-100">{event.title}</p>
                      <p className="text-[10px] text-slate-400">{event.community_name}</p>
                      <p className="text-[10px] text-cyan-200">{formatDateTime(event.starts_at)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rw-card p-4">
              <h2 className="flex items-center gap-2 text-sm font-bold text-ivory">
                <Hash className="h-4 w-4 text-fuchsia-300" aria-hidden="true" />
                {t('myCommunities.tipTitle')}
              </h2>
              <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">{t('myCommunities.tipBody')}</p>
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
