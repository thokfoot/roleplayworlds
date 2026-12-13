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

  return (
    <div className="mx-auto w-full max-w-6xl">
      <PageHeader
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
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={discussing ? t('discuss.searchPlaceholder') : t('rooms.searchPlaceholder')}
            className="rw-field min-h-12 w-full rounded-full pl-11 pr-4 text-[14px]"
          />
        </label>
        <span className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-emerald-200">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
          {t('roomsPage.liveCount', { count: rooms.length })}
        </span>
      </div>

      <ChipRow className="mb-6">
        <button type="button" aria-pressed={genre === 'All'} onClick={() => setGenre('All')} className="rw-chip">
          {discussing ? t('discuss.topicAll') : t('common.allGenres')}
        </button>
        {discussing
          ? topicCounts.map((topic) => (
              <button key={topic.id} type="button" aria-pressed={genre === topic.id} onClick={() => setGenre(topic.id)} className="rw-chip">
                {topic.label} <span className="ml-1 text-[10px] opacity-70">{topic.count}</span>
              </button>
            ))
          : genres.map(([slug, count]) => (
              <button key={slug} type="button" aria-pressed={genre === slug} onClick={() => setGenre(slug)} className="rw-chip">
                {genreLabel(slug, appLanguage)} <span className="ml-1 text-[10px] opacity-70">{count}</span>
              </button>
            ))}
      </ChipRow>

      {publicStatus === 'loading' ? (
        <p className="text-sm text-slate-300">{t('common.loading')}</p>
      ) : filtered.length === 0 ? (
        <div className="mx-auto max-w-xl">
        <EmptyState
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
              <article key={room.id} className="rw-card rw-card-lift group flex flex-col overflow-hidden">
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
                  <h3 className="rw-display line-clamp-2 text-[1.25rem] leading-tight text-ivory">{shownTitle}</h3>
                  {room.description && room.description.trim() !== shownTitle.trim() ? (
                    <p className="line-clamp-2 text-[13px] leading-relaxed text-slate-300">{room.description}</p>
                  ) : null}
                  <div className="mt-auto flex flex-wrap items-center gap-3 pt-2 text-[11px] text-slate-300">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 text-ember" aria-hidden="true" />
                      {t('rooms.durationShort', { mins: room.duration_minutes })}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3.5 w-3.5 text-fuchsia-300" aria-hidden="true" />
                      {discussing && occupied >= (room.cast_capacity || 5)
                        ? t('discuss.full')
                        : t('roomsPage.castSeats', { occupied, capacity: room.cast_capacity || 5 })}
                    </span>
                    {room.room_type === 'scheduled' && room.has_started === false ? (
                      <span className="inline-flex items-center gap-1 text-amber-200">
                        {t('roomsPage.opensAt', { time: new Date(room.scheduled_start_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })}
                      </span>
                    ) : null}
                    {spectators > 0 ? <span>{t('room.watchingCount', { count: spectators })}</span> : null}
                    {room.language_code ? (
                      <span className="inline-flex items-center gap-1">
                        <Languages className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
                        {languageLabel(room.language_code)}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="truncate text-[11px] text-slate-400">
                      {t('roomsPage.host', { name: room.master?.display_name || room.master?.username || t('rooms.storyMasterPill') })}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenRoom(room.id)}
                      className="rw-btn rw-btn-quiet min-h-9 shrink-0 px-3 text-[11px]"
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
