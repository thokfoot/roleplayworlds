import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Clock, Languages, Plus, Radio, Search, Users } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { DISCUSSION_TOPICS, roomMatchesTopic } from '../lib/experience.js';
import { genreLabel } from '../lib/genres.js';
import { languageLabel } from '../lib/discoveryFilters.js';
import { roomDisplayTitle } from '../lib/roomTitle.js';
import { ChipRow, EmptyState, PageHeader } from './ui';

export function RoomsView({ rooms = [], mode = 'roleplay', publicStatus = 'ready', onOpenRoom, onOpenStudio, onExploreThemes, onStartGroup, resetNonce = 0, currentUser = null }) {
  const discussing = mode === 'discussion';
  // The discussion side sits on the light social shell, so this page follows
  // a light look there and keeps the dark stage look on the role-play side.
  const light = discussing;
  const { t, appLanguage } = useI18n();
  const [query, setQuery] = useState('');
  const [genre, setGenre] = useState('All');

  // "Live now" in the top bar always lands on the whole live list, so it clears
  // any filter left over from an earlier visit.
  useEffect(() => {
    if (!resetNonce) return;
    setQuery('');
    setGenre('All');
  }, [resetNonce]);

  const genres = useMemo(() => {
    const seen = new Map();
    for (const room of rooms) {
      const key = room.theme?.genre || 'general';
      seen.set(key, (seen.get(key) || 0) + 1);
    }
    return [...seen.entries()].sort((a, b) => b[1] - a[1]);
  }, [rooms]);

  // On the discussion side the chips are topics, not genres.
  const topicCounts = useMemo(() => {
    if (!discussing) return [];
    return DISCUSSION_TOPICS.map((topic) => ({
      id: topic.id,
      label: t(topic.labelKey),
      count: rooms.filter((room) => roomMatchesTopic(room, t(topic.labelKey))).length
    })).filter((topic) => topic.count > 0);
  }, [discussing, rooms, t]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    const pickedTopic = discussing ? DISCUSSION_TOPICS.find((item) => item.id === genre) : null;
    return rooms.filter((room) => {
      const matchesGenre = genre === 'All'
        || (discussing
          ? roomMatchesTopic(room, pickedTopic ? t(pickedTopic.labelKey) : '')
          : (room.theme?.genre || 'general') === genre);
      // The card shows the localized story title, so a search for that title
      // must find the room too.
      const shownTitle = roomDisplayTitle(room, appLanguage);
      const haystack = `${shownTitle} ${room.title} ${room.theme?.title || ''} ${room.description} ${room.master?.display_name || ''}`.toLowerCase();
      return matchesGenre && (!term || haystack.includes(term));
    });
  }, [rooms, genre, query, appLanguage, discussing, t]);

  const chipClass = light
    ? 'min-h-10 shrink-0 rounded-full border px-4 text-[12px] font-semibold transition'
    : 'rw-chip';

  return (
    <div className="mx-auto w-full max-w-6xl">
      <PageHeader
        light={light}
        title={discussing ? t('discuss.liveTitle') : t('nav.exploreRooms')}
        subtitle={discussing ? t('discuss.roomsSubtitle') : t('roomsPage.subtitle')}
        action={(
          <button
            type="button"
            onClick={discussing ? onStartGroup : onOpenStudio}
            className="rw-btn rw-btn-primary min-h-11 px-5 text-xs"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {discussing ? t('discuss.startGroup') : t('rooms.hostRoom')}
          </button>
        )}
      />

      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="relative block flex-1">
          <span className="sr-only">{t('roomsPage.searchAria')}</span>
          <Search className={`pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 ${light ? 'text-violet-400' : 'text-slate-400'}`} aria-hidden="true" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={discussing ? t('discuss.searchPlaceholder') : t('rooms.searchPlaceholder')}
            className={light
              ? 'min-h-12 w-full rounded-full border border-slate-200 bg-white pl-11 pr-4 text-[14px] text-[#221B3A] shadow-[0_8px_24px_-20px_rgba(49,26,94,0.4)] outline-none transition placeholder:text-slate-400 focus:border-violet-400 focus:ring-2 focus:ring-violet-200'
              : 'rw-field min-h-12 w-full rounded-full pl-11 pr-4 text-[14px]'}
          />
        </label>
        <span className={`inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] ${light ? 'text-emerald-700' : 'text-emerald-200'}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${light ? 'bg-emerald-500' : 'bg-emerald-400'}`} aria-hidden="true" />
          {t('roomsPage.liveCount', { count: rooms.length })}
        </span>
      </div>

      <ChipRow className="mb-6">
        <button
          type="button"
          aria-pressed={genre === 'All'}
          onClick={() => setGenre('All')}
          className={light
            ? `${chipClass} ${genre === 'All' ? 'border-violet-300 bg-violet-100 text-violet-700' : 'border-slate-200 bg-white text-slate-600 hover:border-violet-200 hover:text-violet-700'}`
            : chipClass}
        >
          {discussing ? t('discuss.topicAll') : t('common.allGenres')}
        </button>
        {discussing
          ? topicCounts.map((topic) => {
              const active = genre === topic.id;
              return (
                <button
                  key={topic.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setGenre(topic.id)}
                  className={`${chipClass} ${light
                    ? (active ? 'border-violet-300 bg-violet-100 text-violet-700' : 'border-slate-200 bg-white text-slate-600 hover:border-violet-200 hover:text-violet-700')
                    : ''}`}
                >
                  {topic.label} <span className="ml-1 text-[10px] opacity-70">{topic.count}</span>
                </button>
              );
            })
          : genres.map(([slug, count]) => (
              <button key={slug} type="button" aria-pressed={genre === slug} onClick={() => setGenre(slug)} className="rw-chip">
                {genreLabel(slug, appLanguage)} <span className="ml-1 text-[10px] opacity-70">{count}</span>
              </button>
            ))}
      </ChipRow>

      {publicStatus === 'loading' ? (
        <p className={`text-sm ${light ? 'text-slate-500' : 'text-slate-300'}`}>{t('common.loading')}</p>
      ) : filtered.length === 0 ? (
        <div className="mx-auto max-w-xl">
        <EmptyState
          light={light}
          title={discussing
            ? (rooms.length === 0 ? t('discuss.emptyTitle') : t('discuss.emptyFilteredTitle'))
            : (rooms.length === 0 ? t('rooms.emptyTitle') : t('rooms.emptyFilteredTitle'))}
          description={discussing
            ? (rooms.length === 0 ? t('discuss.emptyBody') : t('discuss.emptyFilteredBody'))
            : (rooms.length === 0 ? t('rooms.emptyBody') : t('rooms.emptyFilteredBody'))}
          action={(
            <button
              type="button"
              onClick={discussing ? onStartGroup : onExploreThemes}
              className="rw-btn rw-btn-primary min-h-11 px-5 text-xs"
            >
              {discussing ? t('discuss.startGroup') : t('roomsPage.exploreThemes')}
            </button>
          )}
        />
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((room) => {
            const occupied = Number(room.occupied_participant_seats || 0);
            const spectators = Number(room.spectator_count || 0);
            const shownTitle = roomDisplayTitle(room, appLanguage);
            // The Master's own room opens with full controls, so "Preview Room"
            // would misdescribe the action.
            const isOwnRoom = Boolean(currentUser?.id) && Number(room.master_user_id) === Number(currentUser.id);
            return (
              <article
                key={room.id}
                className={light
                  ? 'group flex flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_10px_30px_-24px_rgba(49,26,94,0.45)] transition hover:-translate-y-0.5 hover:shadow-[0_18px_40px_-24px_rgba(49,26,94,0.45)]'
                  : 'rw-card rw-card-lift group flex flex-col overflow-hidden'}
              >
                <button
                  type="button"
                  onClick={() => onOpenRoom(room.id)}
                  className="relative block aspect-[16/10] w-full overflow-hidden text-left"
                  style={{ background: room.theme?.backdrop_gradient || '#151022' }}
                  aria-label={t('roomsPage.previewAria', { title: shownTitle })}
                >
                  {room.theme?.thumbnail_url ? (
                    <img
                      src={room.theme.thumbnail_url}
                      alt=""
                      loading="lazy"
                      onError={(event) => { event.currentTarget.style.display = 'none'; }}
                      className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.04]"
                    />
                  ) : null}
                  <span className="absolute inset-0 bg-gradient-to-t from-[#0f0b1a] via-transparent to-transparent" />
                  <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-300/40 bg-emerald-600/35 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-white backdrop-blur-md">
                    <Radio className="h-3 w-3" aria-hidden="true" /> {room.room_type === 'scheduled' && room.has_started === false ? t('roomsPage.scheduled') : t('common.live')}
                  </span>
                  <span className="absolute right-3 top-3 rounded-full border border-white/20 bg-black/50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-fuchsia-100 backdrop-blur-md">
                    {(room.primary_genre || 'roleplay') === 'discussion'
                      ? t('discuss.roomLabel')
                      : genreLabel(room.theme?.genre || 'general', appLanguage)}
                  </span>
                </button>

                <div className="flex flex-1 flex-col gap-2 p-4">
                  <h3 className={`rw-display line-clamp-2 text-[1.25rem] leading-tight ${light ? 'font-bold text-[#221B3A]' : 'text-ivory'}`}>{shownTitle}</h3>
                  {room.description && room.description.trim() !== shownTitle.trim() ? (
                    <p className={`line-clamp-2 text-[13px] leading-relaxed ${light ? 'text-slate-500' : 'text-slate-300'}`}>{room.description}</p>
                  ) : null}
                  <div className={`mt-auto flex flex-wrap items-center gap-3 pt-2 text-[11px] ${light ? 'text-slate-600' : 'text-slate-300'}`}>
                    <span className="inline-flex items-center gap-1">
                      <Clock className={`h-3.5 w-3.5 ${light ? 'text-violet-500' : 'text-ember'}`} aria-hidden="true" />
                      {t('rooms.durationShort', { mins: room.duration_minutes })}
                    </span>
                    <span className={`inline-flex items-center gap-1 ${light && discussing && occupied >= (room.cast_capacity || 5) ? 'text-slate-400' : ''}`}>
                      <Users className={`h-3.5 w-3.5 ${light ? 'text-violet-500' : 'text-fuchsia-300'}`} aria-hidden="true" />
                      {discussing && occupied >= (room.cast_capacity || 5)
                        ? t('discuss.full')
                        : t('roomsPage.castSeats', { occupied, capacity: room.cast_capacity || 5 })}
                    </span>
                    {room.room_type === 'scheduled' && room.has_started === false ? (
                      <span className={`inline-flex items-center gap-1 ${light ? 'text-amber-700' : 'text-amber-200'}`}>
                        {t('roomsPage.opensAt', { time: new Date(room.scheduled_start_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })}
                      </span>
                    ) : null}
                    {spectators > 0 ? <span>{t('room.watchingCount', { count: spectators })}</span> : null}
                    {room.language_code ? (
                      <span className="inline-flex items-center gap-1">
                        <Languages className={`h-3.5 w-3.5 ${light ? 'text-cyan-600' : 'text-cyan-300'}`} aria-hidden="true" />
                        {languageLabel(room.language_code)}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className={`truncate text-[11px] ${light ? 'text-slate-500' : 'text-slate-400'}`}>
                      {t('roomsPage.host', { name: room.master?.display_name || room.master?.username || t('rooms.storyMasterPill') })}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenRoom(room.id)}
                      className={light
                        ? 'inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl bg-violet-600 px-3 text-[11px] font-semibold text-white transition hover:bg-violet-700'
                        : 'rw-btn rw-btn-quiet min-h-9 shrink-0 px-3 text-[11px]'}
                    >
                      {isOwnRoom ? t('theme.enterRoom') : discussing ? t('discuss.join') : t('rooms.previewBtn')}
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
