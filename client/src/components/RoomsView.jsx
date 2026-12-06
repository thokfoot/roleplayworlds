import { useMemo, useState } from 'react';
import { ArrowRight, Clock, Languages, MessageSquareText, Plus, Radio, Search, Theater, Users } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { subgenreLabel } from '../lib/genres.js';
import { languageLabel } from '../lib/discoveryFilters.js';
import { EmptyState, PageHeader } from './ui';

const PRIMARY_TABS = [
  { id: 'all', label: 'All rooms' },
  { id: 'discussion', label: 'Discussion' },
  { id: 'roleplay', label: 'Roleplay' }
];

function roomGenre(room) {
  return room?.primary_genre === 'discussion' ? 'discussion' : 'roleplay';
}

export function RoomsView({ rooms = [], publicStatus = 'ready', onOpenRoom, onOpenStudio, onExploreThemes }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [primaryGenre, setPrimaryGenre] = useState('all');

  const counts = useMemo(() => {
    const map = { all: rooms.length, discussion: 0, roleplay: 0 };
    for (const room of rooms) map[roomGenre(room)] += 1;
    return map;
  }, [rooms]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return rooms.filter((room) => {
      const matchesGenre = primaryGenre === 'all' || roomGenre(room) === primaryGenre;
      const haystack = [
        room.title,
        room.topic,
        room.theme?.title,
        room.description,
        room.master?.display_name
      ].filter(Boolean).join(' ').toLowerCase();
      return matchesGenre && (!term || haystack.includes(term));
    });
  }, [rooms, primaryGenre, query]);

  return (
    <div className="mx-auto w-full max-w-6xl">
      <PageHeader
        eyebrow="Live chat rooms"
        title="Explore rooms"
        subtitle="Two kinds of rooms: open discussions led by a Master's topic, and roleplay inside a curated story world. Both open, run for a while, and close."
        action={(
          <button type="button" onClick={onOpenStudio} className="rw-btn rw-btn-primary min-h-11 px-5 text-xs">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Create a Room
          </button>
        )}
      />

      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="relative block flex-1">
          <span className="sr-only">Search rooms</span>
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search rooms, topics or hosts"
            className="rw-field min-h-12 w-full rounded-full pl-11 pr-4 text-[14px]"
          />
        </label>
        <span className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-emerald-200">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
          {rooms.length} live
        </span>
      </div>

      <div className="no-scrollbar -mr-4 mb-6 flex items-center gap-2 overflow-x-auto pb-1 pr-4">
        {PRIMARY_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-pressed={primaryGenre === tab.id}
            onClick={() => setPrimaryGenre(tab.id)}
            className="rw-chip"
          >
            {tab.label} <span className="ml-1 text-[10px] opacity-70">{counts[tab.id] || 0}</span>
          </button>
        ))}
      </div>

      {publicStatus === 'loading' ? (
        <p className="text-sm text-slate-300">{t('common.loading')}</p>
      ) : filtered.length === 0 ? (
        <EmptyState
          title={rooms.length === 0 ? 'No live rooms right now' : 'No rooms match those filters'}
          description="Rooms are temporary. Open a discussion on any topic, or host a roleplay room inside one of the story worlds."
          action={(
            <div className="flex flex-col gap-2 sm:flex-row">
              <button type="button" onClick={onExploreThemes} className="rw-btn rw-btn-primary min-h-11 px-5 text-xs">
                Explore roleplay themes
              </button>
              <button type="button" onClick={onOpenStudio} className="rw-btn rw-btn-quiet min-h-11 px-5 text-xs">
                Host a room
              </button>
            </div>
          )}
        />
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((room) => {
            const discussion = roomGenre(room) === 'discussion';
            const occupied = Number(room.occupied_participant_seats || 0);
            const spectators = Number(room.spectator_count || 0);
            return (
              <article key={room.id} className="rw-card rw-card-lift group flex flex-col overflow-hidden">
                <button
                  type="button"
                  onClick={() => onOpenRoom(room.id)}
                  className="relative block aspect-[16/10] w-full overflow-hidden text-left"
                  style={{ background: discussion ? 'linear-gradient(135deg, #111318 0%, #232936 60%, #0b0d12 100%)' : (room.theme?.backdrop_gradient || '#151022') }}
                  aria-label={`Preview ${room.title}`}
                >
                  {!discussion && room.theme?.thumbnail_url ? (
                    <img
                      src={room.theme.thumbnail_url}
                      alt=""
                      loading="lazy"
                      onError={(event) => { event.currentTarget.style.display = 'none'; }}
                      className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.04]"
                    />
                  ) : null}
                  {discussion ? (
                    <span className="absolute inset-0 grid place-items-center text-slate-500/70">
                      <MessageSquareText className="h-14 w-14" aria-hidden="true" />
                    </span>
                  ) : null}
                  <span className="absolute inset-0 bg-gradient-to-t from-[#0f0b1a] via-transparent to-transparent" />
                  <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-300/40 bg-emerald-600/35 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-white backdrop-blur-md">
                    <Radio className="h-3 w-3" aria-hidden="true" /> {room.room_type === 'scheduled' && room.has_started === false ? 'Scheduled' : 'Live'}
                  </span>
                  <span className="absolute right-3 top-3 rounded-full border border-white/20 bg-black/50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-fuchsia-100 backdrop-blur-md">
                    {discussion ? 'Discussion' : subgenreLabel(room.theme?.subgenre || room.theme?.genre)}
                  </span>
                </button>

                <div className="flex flex-1 flex-col gap-2 p-4">
                  <h3 className="rw-display line-clamp-2 text-[1.25rem] leading-tight text-ivory">{room.title}</h3>
                  <p className="line-clamp-2 text-[13px] leading-relaxed text-slate-300">{room.topic || room.description}</p>
                  <div className="mt-auto flex flex-wrap items-center gap-3 pt-2 text-[11px] text-slate-300">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 text-ember" aria-hidden="true" />
                      {room.duration_minutes} min
                    </span>
                    <span className="inline-flex items-center gap-1">
                      {discussion ? <MessageSquareText className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" /> : <Theater className="h-3.5 w-3.5 text-fuchsia-300" aria-hidden="true" />}
                      {occupied}/{room.cast_capacity || 5} {discussion ? 'guest seats' : 'cast seats'}
                    </span>
                    {room.room_type === 'scheduled' && room.has_started === false ? (
                      <span className="inline-flex items-center gap-1 text-amber-200">
                        Opens {new Date(room.scheduled_start_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    ) : null}
                    {spectators > 0 ? <span>{spectators} watching</span> : null}
                    {room.language_code ? (
                      <span className="inline-flex items-center gap-1">
                        <Languages className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
                        {languageLabel(room.language_code)}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="truncate text-[11px] text-slate-400">
                      Host: {room.master?.display_name || room.master?.username || 'Story Master'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenRoom(room.id)}
                      className="rw-btn rw-btn-quiet min-h-9 shrink-0 px-3 text-[11px]"
                    >
                      Preview Room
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
