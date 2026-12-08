import { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Clock, Languages, Search, Sparkles, Users } from 'lucide-react';
import { genreLabel, GENRES } from '../lib/genres.js';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { ALL_LANGUAGES, availableLanguages, languageLabel } from '../lib/discoveryFilters';
import { EmptyState } from './ui';

function themeArt(theme) {
  return theme?.thumbnail_url || '/worlds/fallback.svg';
}

function ThemeCard({ theme, live, onOpen, lang }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(theme.id)}
      className="rw-card rw-card-lift group flex w-full flex-col overflow-hidden text-left"
    >
      <span className="rw-sheen relative block aspect-[16/10] w-full overflow-hidden" style={{ background: theme.backdrop_gradient }}>
        <img
          src={themeArt(theme)}
          alt=""
          loading="lazy"
          onError={(event) => { event.currentTarget.style.display = 'none'; }}
          className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.04]"
        />
        <span className="absolute inset-0 bg-gradient-to-t from-[#0f0b1a] via-transparent to-transparent" />
        <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/55 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-fuchsia-100 backdrop-blur-md">
          <Sparkles className="h-3 w-3" aria-hidden="true" />
          {genreLabel(theme.genre || 'general', lang)}
        </span>
        {theme.is_ai_generated ? (
          <span className="absolute right-3 top-3 rounded-full border border-cyan-300/40 bg-cyan-600/35 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-white backdrop-blur-md">
            AI world
          </span>
        ) : null}
        {live ? (
          <span className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-300/45 bg-emerald-600/40 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-white backdrop-blur-md">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-200" aria-hidden="true" />
            Live now
          </span>
        ) : null}
      </span>
      <span className="flex flex-1 flex-col gap-2 p-4">
        <span className="rw-display block text-[1.3rem] leading-tight text-ivory line-clamp-2">{theme.title}</span>
        <span className="block text-[13px] leading-relaxed text-slate-300 line-clamp-2">{theme.description}</span>
        <span className="mt-auto flex flex-wrap items-center gap-3 pt-2 text-[11px] font-medium text-slate-300">
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3.5 w-3.5 text-ember" aria-hidden="true" />
            20 min
          </span>
          <span className="inline-flex items-center gap-1">
            <Users className="h-3.5 w-3.5 text-fuchsia-300" aria-hidden="true" />
            {(theme.roles || []).length || 5} roles
          </span>
          {theme.language_code ? (
            <span className="inline-flex items-center gap-1">
              <Languages className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
              {languageLabel(theme.language_code)}
            </span>
          ) : null}
          <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-white/20 bg-white/[0.07] px-3 py-1.5 font-semibold text-ivory transition group-hover:border-fuchsia-400/50 group-hover:bg-fuchsia-500/25">
            View theme
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </span>
        </span>
      </span>
    </button>
  );
}

export function GenresView({ themes = [], rooms = [], onOpenWorld, onOpenStudio, onOpenRoom }) {
  const { appLanguage } = useI18n();
  const [activeGenre, setActiveGenre] = useState(null);
  const [query, setQuery] = useState('');
  const [language, setLanguage] = useState(ALL_LANGUAGES);

  const liveBySlug = useMemo(() => {
    const map = new Map();
    for (const room of rooms) {
      if (room.theme?.slug) map.set(room.theme.slug, room);
    }
    return map;
  }, [rooms]);

  const grouped = useMemo(() => {
    const byGenre = new Map(GENRES.map((genre) => [genre.slug, []]));
    for (const theme of themes) {
      const slug = theme.genre || 'general';
      if (!byGenre.has(slug)) byGenre.set(slug, []);
      byGenre.get(slug).push(theme);
    }
    return byGenre;
  }, [themes]);

  const languages = useMemo(
    () => availableLanguages(themes, (theme) => theme.language_code),
    [themes]
  );

  const activeThemes = useMemo(() => {
    if (!activeGenre) return [];
    const term = query.trim().toLowerCase();
    const byGenre = grouped.get(activeGenre) || [];
    return byGenre
      .filter((theme) => language === ALL_LANGUAGES || theme.language_code === language)
      .filter((theme) => !term || `${theme.title} ${theme.description} ${theme.ambient_label}`.toLowerCase().includes(term));
  }, [activeGenre, grouped, query, language]);

  if (activeGenre) {
    const label = genreLabel(activeGenre, appLanguage);
    const allGenreThemes = grouped.get(activeGenre) || [];
    const heroTheme = allGenreThemes.find((theme) => theme.thumbnail_url) || allGenreThemes[0];
    const liveCount = allGenreThemes.filter((theme) => liveBySlug.has(theme.slug)).length;

    return (
      <div className="mx-auto w-full max-w-6xl">
        <button
          type="button"
          onClick={() => { setActiveGenre(null); setQuery(''); setLanguage(ALL_LANGUAGES); }}
          className="mb-4 inline-flex min-h-10 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3.5 text-[12px] font-semibold text-slate-200"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          All genres
        </button>

        <section className="relative mb-6 overflow-hidden rounded-[1.75rem] border border-white/10">
          <div className="absolute inset-0" style={{ background: heroTheme?.backdrop_gradient || '#151022' }} />
          {heroTheme ? (
            <img src={themeArt(heroTheme)} alt="" className="absolute inset-0 h-full w-full object-cover opacity-55" />
          ) : null}
          <div className="absolute inset-0 bg-gradient-to-t from-[#0b0814] via-[#0b0814]/70 to-[#0b0814]/20" />
          <div className="relative p-6 sm:p-9">
            <p className="rw-eyebrow">
              <span className="rw-eyebrow-rule" aria-hidden="true" />
              Genre
            </p>
            <h1 className="rw-display mt-2 text-[clamp(2.2rem,5vw,3.4rem)] leading-[0.95] text-ivory">{label}</h1>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-200">
              {allGenreThemes.length} {allGenreThemes.length === 1 ? 'theme' : 'themes'} in this genre
              {liveCount > 0 ? ` · ${liveCount} live right now` : ''}. Open a theme to meet its cast before you join or host.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={onOpenStudio} className="rw-btn rw-btn-primary min-h-10 px-4 text-xs">
                Host a room in this genre
              </button>
              {liveCount > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    const live = allGenreThemes.find((theme) => liveBySlug.has(theme.slug));
                    if (live) onOpenRoom(liveBySlug.get(live.slug).id);
                  }}
                  className="rw-btn rw-btn-quiet min-h-10 px-4 text-xs"
                >
                  Jump into a live room
                </button>
              ) : null}
            </div>
          </div>
        </section>

        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="relative block flex-1">
            <span className="sr-only">Search themes in {label}</span>
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`Search ${label} themes`}
              className="rw-field min-h-12 w-full rounded-full pl-11 pr-4 text-[14px]"
            />
          </label>
          {languages.length > 0 ? (
            <label className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
              <Languages className="h-3.5 w-3.5" aria-hidden="true" />
              <select
                value={language}
                onChange={(event) => setLanguage(event.target.value)}
                className="rw-field h-11 rounded-full px-3 text-[13px] font-semibold normal-case tracking-normal text-ivory"
              >
                <option value={ALL_LANGUAGES}>All languages</option>
                {languages.map((code) => (
                  <option key={code} value={code}>{languageLabel(code)}</option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        {activeThemes.length === 0 ? (
          <EmptyState
            title="No themes match yet"
            description="Try another search or language, or create a theme in this genre."
            action={(
              <button
                type="button"
                onClick={() => { setQuery(''); setLanguage(ALL_LANGUAGES); }}
                className="rw-btn rw-btn-quiet min-h-11 px-5 text-xs"
              >
                Clear filters
              </button>
            )}
          />
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {activeThemes.map((theme) => (
              <ThemeCard
                key={theme.id}
                theme={theme}
                live={liveBySlug.has(theme.slug)}
                onOpen={onOpenWorld}
                lang={appLanguage}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="rw-eyebrow">
            <span className="rw-eyebrow-rule" aria-hidden="true" />
            Catalogue
          </p>
          <h1 className="rw-display mt-2 text-[clamp(2.3rem,5vw,3.5rem)] leading-[0.95] text-ivory">Genres &amp; themes</h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-300">
            Every genre is a different visual world. Pick a genre, open a theme, then join or host a temporary chat room.
          </p>
        </div>
        <button type="button" onClick={onOpenStudio} className="rw-btn rw-btn-primary min-h-11 px-5 text-xs">
          Create a Room
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {GENRES.map((genre) => {
          const genreThemes = grouped.get(genre.slug) || [];
          const hero = genreThemes.find((theme) => theme.thumbnail_url) || genreThemes[0];
          const liveCount = genreThemes.filter((theme) => liveBySlug.has(theme.slug)).length;
          return (
            <button
              key={genre.slug}
              type="button"
              onClick={() => setActiveGenre(genre.slug)}
              className="rw-card rw-card-lift group relative min-h-[9.5rem] overflow-hidden text-left"
            >
              <span className="absolute inset-0" style={{ background: hero?.backdrop_gradient || 'linear-gradient(135deg,#241238,#0f0b1a)' }} />
              {hero ? (
                <img
                  src={themeArt(hero)}
                  alt=""
                  loading="lazy"
                  onError={(event) => { event.currentTarget.style.display = 'none'; }}
                  className="absolute inset-0 h-full w-full object-cover opacity-55 transition duration-700 group-hover:scale-105 group-hover:opacity-70"
                />
              ) : null}
              <span className="absolute inset-0 bg-gradient-to-t from-[#0b0814] via-[#0b0814]/55 to-transparent" />
              <span className="relative flex h-full min-h-[9.5rem] flex-col justify-end gap-1 p-4">
                <span className="flex items-center justify-between gap-2">
                  <span className="rw-display text-[1.35rem] leading-tight text-ivory">{genreLabel(genre.slug, appLanguage)}</span>
                  <ArrowRight className="h-4 w-4 shrink-0 text-fuchsia-200 transition group-hover:translate-x-0.5" aria-hidden="true" />
                </span>
                <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-300">
                  {genreThemes.length} {genreThemes.length === 1 ? 'theme' : 'themes'}
                  {liveCount > 0 ? ` · ${liveCount} live` : ''}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
