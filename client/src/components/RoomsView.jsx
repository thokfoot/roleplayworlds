import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Clock, Eye, Languages, Plus, Radio, Search, Users } from 'lucide-react';
import { apiFetch } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { DISCUSSION_TOPICS, roomMatchesTopic } from '../lib/experience.js';
import { genreLabel } from '../lib/genres.js';
import { languageLabel } from '../lib/discoveryFilters.js';
import { roomDisplayTitle } from '../lib/roomTitle.js';
import { ChipRow, EmptyState, PageHeader } from './ui';
import { GroupCard } from './DiscussionHome';
import { LiveRoomRow, RoomFullNotice, isRoomFull, useSampleLiveRooms } from './LiveRoomRow.jsx';

// Finished episodes stay open to every viewer, so the room list also shows
// them. Opening one shows the full chat, translated to the reader's language.
// A date range (From / To) keeps the list short when many chats have ended.
function localDayKey(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function EndedChatsSection({ rooms = [], mode = 'roleplay', onOpenRoom, t, appLanguage, formatDate, light = false }) {
  // By default every finished chat shows. The user can search by title or host,
  // pick a From / To date range to narrow the list, and Clear removes it again.
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [fetched, setFetched] = useState(null);
  const [loading, setLoading] = useState(false);
  const filtered = Boolean(from || to);

  // The date filter is applied on the server, because the plain list only
  // loads the latest 40 chats. The server returns every ended chat in range.
  useEffect(() => {
    if (!filtered) {
      setFetched(null);
      setLoading(false);
      return undefined;
    }
    let alive = true;
    setLoading(true);
    const params = new URLSearchParams({ status: 'ended', primary_genre: mode });
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    apiFetch(`/api/rooms?${params.toString()}`)
      .then((res) => {
        if (!alive) return;
        const list = (res.rooms || []).filter((room) => (mode === 'discussion'
          ? (room.primary_genre || 'roleplay') === 'discussion'
          : (room.primary_genre || 'roleplay') !== 'discussion'));
        setFetched(list);
      })
      .catch(() => { if (alive) setFetched(null); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [from, to, mode, filtered]);

  const shown = (fetched !== null
    ? fetched
    : rooms.filter((room) => {
      if (!filtered) return true;
      const day = localDayKey(room.ended_at || room.started_at);
      if (!day) return false;
      if (from && day < from) return false;
      if (to && day > to) return false;
      return true;
    })).filter((room) => {
    const term = search.trim().toLowerCase();
    if (!term) return true;
    const title = roomDisplayTitle(room, appLanguage).toLowerCase();
    const host = `${room.master?.display_name || ''} ${room.master?.username || ''}`.toLowerCase();
    return title.includes(term) || host.includes(term);
  });

  if (!rooms.length && !filtered) return null;

  const inputClass = `h-9 rounded-lg border px-2 text-xs ${light ? 'border-slate-300 bg-white text-[#221B3A]' : 'border-white/15 bg-white/5 text-ivory'}`;
  return (
    <section className="mt-8 space-y-3" aria-label={t('rooms.endedTitle')}>
      <div>
        <h2 className={`rw-display text-xl ${light ? 'text-[#221B3A]' : 'text-ivory'}`}>{t('rooms.endedTitle')}</h2>
        <p className={`text-xs ${light ? 'text-[#4B4563]' : 'text-slate-300'}`}>{t('rooms.endedSubtitle')}</p>
      </div>
      <div className="flex flex-wrap items-end gap-2" role="group" aria-label={t('rooms.endedFilterAria')}>
        <label className="flex flex-col gap-1">
          <span className={`text-[11px] font-medium ${light ? 'text-[#4B4563]' : 'text-slate-300'}`}>{t('common.search')}</span>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('roomsPage.searchAria')}
            className={inputClass}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className={`text-[11px] font-medium ${light ? 'text-[#4B4563]' : 'text-slate-300'}`}>{t('rooms.endedFrom')}</span>
          <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={inputClass} />
        </label>
        <label className="flex flex-col gap-1">
          <span className={`text-[11px] font-medium ${light ? 'text-[#4B4563]' : 'text-slate-300'}`}>{t('rooms.endedTo')}</span>
          <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={inputClass} />
        </label>
        {filtered ? (
          <button
            type="button"
            onClick={() => { setFrom(''); setTo(''); }}
            className={`h-9 rounded-lg border px-3 text-xs font-semibold ${light ? 'border-slate-300 bg-white text-violet-700' : 'border-white/15 bg-white/5 text-fuchsia-200'}`}
          >
            {t('rooms.endedClear')}
          </button>
        ) : null}
      </div>
      {loading ? (
        <p className={`text-xs ${light ? 'text-slate-500' : 'text-slate-400'}`}>…</p>
      ) : shown.length ? (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((room) => {
            const title = roomDisplayTitle(room, appLanguage);
            const day = room.ended_at || room.started_at;
            return (
              <button
                key={room.id}
                type="button"
                onClick={() => onOpenRoom(room.id)}
                className={`flex items-center justify-between gap-3 px-3 py-2.5 text-left transition ${light ? 'rounded-2xl border border-slate-200 bg-white hover:border-violet-300' : 'rw-card rw-card-lift'}`}
              >
                <span className="min-w-0">
                  <span className={`block truncate text-sm font-semibold ${light ? 'text-[#221B3A]' : 'text-ivory'}`}>{title}</span>
                  <span className={`mt-0.5 block truncate text-[11px] ${light ? 'text-slate-500' : 'text-slate-400'}`}>
                    {room.master?.display_name || room.master?.username || ''} · {day ? formatDate(day) : t('room.endedBadge')}
                  </span>
                </span>
                <span className={`shrink-0 text-[11px] font-semibold ${light ? 'text-violet-700' : 'text-fuchsia-200'}`}>{t('rooms.endedRead')}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <p className={`text-xs ${light ? 'text-slate-500' : 'text-slate-400'}`}>{t('rooms.endedEmpty')}</p>
      )}
    </section>
  );
}

export function RoomsView({ rooms = [], endedRooms = [], mode = 'roleplay', publicStatus = 'ready', onOpenRoom, onOpenStudio, onExploreThemes, onStartGroup, resetNonce = 0, currentUser = null }) {
  const discussing = mode === 'discussion';
  const { t, appLanguage, formatNumber, formatDate } = useI18n();
  const [query, setQuery] = useState('');
  const [genre, setGenre] = useState('All');
  // The same two stand-in rooms as the home live list, with the same names.
  const sampleRooms = useSampleLiveRooms();
  const [fullRoom, setFullRoom] = useState(null);

  // The room-full message goes away on its own after a short pause.
  useEffect(() => {
    if (!fullRoom) return undefined;
    const timer = setTimeout(() => setFullRoom(null), 6000);
    return () => clearTimeout(timer);
  }, [fullRoom]);
  const openLiveRoom = (room, full) => {
    if (full) {
      setFullRoom(room);
      return;
    }
    onOpenRoom(room.id);
  };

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

  // While a search or a genre chip is active the stand-in rooms are hidden:
  // they are not real matches, so they must not sit next to the results.
  const filtering = Boolean(query.trim()) || genre !== 'All';

  // The discussion side sits on the light social shell and wears the same
  // lounge look as the discussion home: a soft welcome card, one topic row,
  // and light group cards.
  if (discussing) {
    const topicChip = (active) => `inline-flex min-h-10 shrink-0 items-center rounded-full border px-4 text-[12px] font-semibold transition ${
      active
        ? 'border-violet-300 bg-violet-100 text-violet-700'
        : 'border-slate-200 bg-white text-slate-600 hover:border-violet-200 hover:text-violet-700'
    }`;

    return (
      <div className="mx-auto w-full max-w-5xl space-y-4 pb-2">
        <section className="relative overflow-hidden rounded-[1.75rem] border border-white/70 bg-white px-5 py-5 shadow-[0_20px_60px_-40px_rgba(49,26,94,0.5)] sm:px-8 sm:py-7">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'radial-gradient(90% 120% at 88% -10%, rgba(196,181,253,0.5) 0%, transparent 60%), radial-gradient(80% 110% at 0% 110%, rgba(253,186,196,0.35) 0%, transparent 62%)'
            }}
          />
          <div className="relative flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-xl rounded-2xl bg-white/90 p-4 sm:p-5">
              <p className="inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-white px-3 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-violet-700">
                <span className="h-1.5 w-1.5 rounded-full bg-violet-500" aria-hidden="true" />
                {t('discuss.eyebrow')}
              </p>
              <h1 className="mt-3 text-[1.7rem] font-extrabold leading-[1.14] tracking-[-0.01em] text-[#221B3A] sm:text-[2.45rem]">
                {t('discuss.liveTitle')}
              </h1>
              <p className="mt-2 text-[13.5px] leading-relaxed text-[#4B4563] sm:text-[15px]">
                {t('discuss.roomsSubtitle')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl px-4 text-[12px] font-bold ${
                rooms.length > 0 ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-slate-100 text-slate-600'
              }`}>
                <span className={`h-2 w-2 rounded-full ${rooms.length > 0 ? 'bg-emerald-500' : 'bg-slate-400'}`} aria-hidden="true" />
                {t('discuss.liveCount', { count: formatNumber(rooms.length) })}
              </span>
              <button
                type="button"
                onClick={onStartGroup}
                className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-5 text-[13px] font-semibold text-white shadow-[0_12px_24px_-14px_rgba(124,58,237,0.9)] transition hover:bg-violet-700"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                {t('discuss.startGroup')}
              </button>
            </div>
          </div>
        </section>

        <section className="rounded-[1.5rem] border border-slate-200/70 bg-white/80 p-4 sm:p-5">
          <label className="relative block">
            <span className="sr-only">{t('roomsPage.searchAria')}</span>
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-violet-400" aria-hidden="true" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('discuss.searchPlaceholder')}
              className="min-h-12 w-full rounded-full border border-slate-200 bg-white pl-11 pr-4 text-[14px] text-[#221B3A] shadow-[0_8px_24px_-20px_rgba(49,26,94,0.4)] outline-none transition placeholder:text-slate-400 focus:border-violet-400 focus:ring-2 focus:ring-violet-200"
            />
          </label>
          <ChipRow className="mt-3">
            <button type="button" aria-pressed={genre === 'All'} onClick={() => setGenre('All')} className={topicChip(genre === 'All')}>
              {t('discuss.topicAll')}
            </button>
            {topicCounts.map((topic) => (
              <button
                key={topic.id}
                type="button"
                aria-pressed={genre === topic.id}
                onClick={() => setGenre(topic.id)}
                className={topicChip(genre === topic.id)}
              >
                {topic.label}
                <span className={`ml-1.5 rounded-full px-1.5 text-[10px] font-bold ${
                  genre === topic.id ? 'bg-white/70 text-violet-700' : 'bg-violet-100 text-violet-700'
                }`}>
                  {topic.count}
                </span>
              </button>
            ))}
          </ChipRow>
        </section>

        {publicStatus === 'loading' ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <p className="sr-only" role="status">{t('common.loading')}</p>
            {[0, 1, 2].map((n) => (
              <div key={n} className="h-44 animate-pulse rounded-2xl border border-slate-200/70 bg-white" aria-hidden="true" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="mx-auto max-w-xl">
            <EmptyState
              light
              title={rooms.length === 0 ? t('discuss.emptyTitle') : t('discuss.emptyFilteredTitle')}
              description={rooms.length === 0 ? t('discuss.emptyBody') : t('discuss.emptyFilteredBody')}
              action={(
                <button
                  type="button"
                  onClick={onStartGroup}
                  className="rw-btn rw-btn-primary min-h-11 px-5 text-xs"
                >
                  {t('discuss.startGroup')}
                </button>
              )}
            />
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((room) => (
              <GroupCard key={room.id} room={room} onOpenRoom={onOpenRoom} />
            ))}
          </div>
        )}
        <EndedChatsSection rooms={endedRooms} mode={mode} onOpenRoom={onOpenRoom} t={t} appLanguage={appLanguage} formatDate={formatDate} light />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl">
      <PageHeader
        title={t('nav.exploreRooms')}
        subtitle={t('roomsPage.subtitle')}
        action={(
          <button
            type="button"
            onClick={onOpenStudio}
            className="rw-btn rw-btn-primary min-h-11 px-5 text-xs"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('rooms.hostRoom')}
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
            placeholder={t('rooms.searchPlaceholder')}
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
          {t('common.allGenres')}
        </button>
        {genres.map(([slug, count]) => (
          <button key={slug} type="button" aria-pressed={genre === slug} onClick={() => setGenre(slug)} className="rw-chip">
            {genreLabel(slug, appLanguage)} <span className="ml-1 text-[10px] opacity-70">{count}</span>
          </button>
        ))}
      </ChipRow>

      {!filtering && rooms.length === 0 ? (
        <section className="mb-5 grid gap-2 sm:grid-cols-2" aria-label={t('liveNow.storyRooms')}>
          {sampleRooms.map((room) => (
            <LiveRoomRow
              key={room.id}
              room={room}
              isSample
              appLanguage={appLanguage}
              onOpen={openLiveRoom}
            />
          ))}
        </section>
      ) : null}

      {publicStatus === 'loading' ? (
        <p className="text-sm text-slate-300">{t('common.loading')}</p>
      ) : filtered.length === 0 ? (
        rooms.length === 0 ? null : (
        <div className="mx-auto max-w-xl">
        <EmptyState
          title={t('rooms.emptyFilteredTitle')}
          description={t('rooms.emptyFilteredBody')}
          action={(
            <div className="flex flex-wrap justify-center gap-2">
              {filtering ? (
                <button
                  type="button"
                  onClick={() => { setQuery(''); setGenre('All'); }}
                  className="rw-btn rw-btn-primary min-h-11 px-5 text-xs"
                >
                  {t('rooms.clearFilters')}
                </button>
              ) : null}
              <button
                type="button"
                onClick={onExploreThemes}
                className={`rw-btn min-h-11 px-5 text-xs ${filtering ? 'rw-btn-quiet' : 'rw-btn-primary'}`}
              >
                {t('roomsPage.exploreThemes')}
              </button>
            </div>
          )}
        />
        </div>
        )
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((room) => {
            const occupied = Number(room.occupied_participant_seats || 0);
            const spectators = Number(room.spectator_count || 0);
            const shownTitle = roomDisplayTitle(room, appLanguage);
            // The Master's own room opens with full controls, so "Preview Room"
            // would misdescribe the action.
            const isOwnRoom = Boolean(currentUser?.id) && Number(room.master_user_id) === Number(currentUser.id);
            const isFullLive = room.room_type !== 'scheduled' && room.has_started !== false && isRoomFull(room);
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
                      onError={(event) => { const img = event.currentTarget; if (img.dataset.fb) return; img.dataset.fb = '1'; img.src = '/worlds/fallback.svg'; }}
                      className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.04]"
                    />
                  ) : null}
                  <span className="absolute inset-0 bg-gradient-to-t from-[#0f0b1a] via-transparent to-transparent" />
                  <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-300/40 bg-emerald-600/35 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-white backdrop-blur-md">
                    <Radio className="h-3 w-3" aria-hidden="true" /> {room.room_type === 'scheduled' && room.has_started === false ? t('roomsPage.scheduled') : t('common.live')}
                  </span>
                  <span className="absolute right-3 top-3 rounded-full border border-white/20 bg-black/50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-fuchsia-100 backdrop-blur-md">
                    {genreLabel(room.theme?.genre || 'general', appLanguage)}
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
                      {t('roomsPage.castSeats', { occupied, capacity: room.cast_capacity || 5 })}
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
                      {isOwnRoom ? t('room.openRoom') : isFullLive ? t('room.watchFullRoom') : t('rooms.previewBtn')}
                      {isFullLive && !isOwnRoom ? <Eye className="h-3 w-3" aria-hidden="true" /> : <ArrowRight className="h-3 w-3" aria-hidden="true" />}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <EndedChatsSection rooms={endedRooms} mode={mode} onOpenRoom={onOpenRoom} t={t} appLanguage={appLanguage} formatDate={formatDate} />

      {fullRoom ? (
        <RoomFullNotice
          onClose={() => setFullRoom(null)}
          onOpenStudio={onOpenStudio}
          onWatch={!String(fullRoom.id).startsWith('sample-') ? () => { const id = fullRoom.id; setFullRoom(null); onOpenRoom(id); } : undefined}
        />
      ) : null}
    </div>
  );
}
