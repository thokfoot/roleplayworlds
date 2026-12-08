import { useMemo, useState } from 'react';
import { ArrowRight, Clock, Languages, Plus, Radio, Search, Users } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { genreLabel } from '../lib/genres.js';
import { languageLabel } from '../lib/discoveryFilters.js';
import { EmptyState, PageHeader } from './ui';

export function RoomsView({ rooms = [], publicStatus = 'ready', onOpenRoom, onOpenStudio, onExploreThemes }) {
  const { t, appLanguage } = useI18n();
  const [query, setQuery] = useState('');
  const [genre, setGenre] = useState('All');

  const genres = useMemo(() => {
    const seen = new Map();
    for (const room of rooms) {
      const key = room.theme?.genre || 'general';
      seen.set(key, (seen.get(key) || 0) + 1);
    }
    return [...seen.entries()].sort((a, b) => b[1] - a[1]);
  }, [rooms]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    return rooms.filter((room) => {
      const matchesGenre = genre === 'All' || (room.theme?.genre || 'general') === genre;
      const haystack = `${room.title} ${room.theme?.title || ''} ${room.description} ${room.master?.display_name || ''}`.toLowerCase();
      return matchesGenre && (!term || haystack.includes(term));
    });
  }, [rooms, genre, query]);

  return (
    <div className="mx-auto w-full max-w-6xl">
      <PageHeader
        eyebrow="Live chat rooms"
        title="Explore rooms"
        subtitle="Topic-based rooms that open, run for a while, and close. Pick a theme you like and join the conversation."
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
            placeholder="Search rooms, themes or hosts"
            className="rw-field min-h-12 w-full rounded-full pl-11 pr-4 text-[14px]"
          />
        </label>
        <span className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-emerald-200">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
          {rooms.length} live
        </span>
      </div>

      <div className="no-scrollbar -mr-4 mb-6 flex items-center gap-2 overflow-x-auto pb-1 pr-4">
        <button type="button" aria-pressed={genre === 'All'} onClick={() => setGenre('All')} className="rw-chip">
          All genres
        </button>
        {genres.map(([slug, count]) => (
          <button key={slug} type="button" aria-pressed={genre === slug} onClick={() => setGenre(slug)} className="rw-chip">
            {genreLabel(slug, appLanguage)} <span className="ml-1 text-[10px] opacity-70">{count}</span>
          </button>
        ))}
      </div>

      {publicStatus === 'loading' ? (
        <p className="text-sm text-slate-300">{t('common.loading')}</p>
      ) : filtered.length === 0 ? (
        <EmptyState
          title={rooms.length === 0 ? 'No live rooms right now' : 'No rooms match those filters'}
          description="Rooms are temporary. Explore a theme, then host the next one — the same theme can open a new room later."
          action={(
            <div className="flex flex-col gap-2 sm:flex-row">
              <button type="button" onClick={onExploreThemes} className="rw-btn rw-btn-primary min-h-11 px-5 text-xs">
                Explore themes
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
            const occupied = Number(room.occupied_participant_seats || 0);
            const spectators = Number(room.spectator_count || 0);
            return (
              <article key={room.id} className="rw-card rw-card-lift group flex flex-col overflow-hidden">
                <button
                  type="button"
                  onClick={() => onOpenRoom(room.id)}
                  className="relative block aspect-[16/10] w-full overflow-hidden text-left"
                  style={{ background: room.theme?.backdrop_gradient || '#151022' }}
                  aria-label={`Preview ${room.title}`}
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
                    <Radio className="h-3 w-3" aria-hidden="true" /> {room.room_type === 'scheduled' && room.has_started === false ? 'Scheduled' : 'Live'}
                  </span>
                  <span className="absolute right-3 top-3 rounded-full border border-white/20 bg-black/50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-fuchsia-100 backdrop-blur-md">
                    {genreLabel(room.theme?.genre || 'general', appLanguage)}
                  </span>
                </button>

                <div className="flex flex-1 flex-col gap-2 p-4">
                  <h3 className="rw-display line-clamp-2 text-[1.25rem] leading-tight text-ivory">{room.title}</h3>
                  <p className="line-clamp-2 text-[13px] leading-relaxed text-slate-300">{room.description}</p>
                  <div className="mt-auto flex flex-wrap items-center gap-3 pt-2 text-[11px] text-slate-300">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 text-ember" aria-hidden="true" />
                      {room.duration_minutes} min
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3.5 w-3.5 text-fuchsia-300" aria-hidden="true" />
                      {occupied}/{room.cast_capacity || 5} cast seats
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
