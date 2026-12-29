import { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Clock, Languages, Search, Sparkles, Users } from 'lucide-react';
import { genreLabel, GENRES } from '../lib/genres.js';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { ALL_LANGUAGES, availableLanguages, languageLabel } from '../lib/discoveryFilters';
import { getWorldArtUrl, imgUrl } from '../lib/art';
import { EmptyState } from './ui';

function themeArt(theme, width = 480) {
  return imgUrl(theme?.thumbnail_url || getWorldArtUrl(theme?.slug), width);
}

function ThemeCard({ theme, live, onOpen, lang }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={() => onOpen(theme.id)}
      className="rw-card rw-card-lift group flex w-full flex-col overflow-hidden text-left"
    >
      <span className="rw-sheen relative block aspect-[16/10] w-full overflow-hidden" style={{ background: theme.backdrop_gradient || 'linear-gradient(135deg,#3b1c63,#0f0b1a)' }}>
        <img
          src={themeArt(theme)}
          alt=""
          decoding="async"
          onError={(event) => { const img = event.currentTarget; if (img.dataset.fb) return; img.dataset.fb = '1'; img.src = '/worlds/fallback.svg'; }}
          className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.04]"
        />
        <span className="absolute inset-0 bg-gradient-to-t from-[#0f0b1a] via-transparent to-transparent" />
        <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/55 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-fuchsia-100 backdrop-blur-md">
          <Sparkles className="h-3 w-3" aria-hidden="true" />
          {genreLabel(theme.genre || 'general', lang)}
        </span>
        {theme.is_ai_generated ? (
          <span className="absolute right-3 top-3 rounded-full border border-cyan-300/40 bg-cyan-600/35 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-white backdrop-blur-md">
            {t('genresPage.aiWorld')}
          </span>
        ) : null}
        {live ? (
          <span className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-300/45 bg-emerald-600/40 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-white backdrop-blur-md">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-200" aria-hidden="true" />
            {t('genresPage.liveNow')}
          </span>
        ) : null}
      </span>
      <span className="flex flex-1 flex-col gap-2 p-4">
        <span className="rw-display block text-[1.3rem] leading-tight text-ivory line-clamp-2">{theme.title}</span>
        <span className="block text-[13px] leading-relaxed text-slate-300 line-clamp-2">{theme.description}</span>
        <span className="mt-auto flex flex-wrap items-center gap-3 pt-2 text-[11px] font-medium text-slate-300">
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3.5 w-3.5 text-ember" aria-hidden="true" />
            {t('genresPage.duration')}
          </span>
          <span className="inline-flex items-center gap-1">
            <Users className="h-3.5 w-3.5 text-fuchsia-300" aria-hidden="true" />
            {t('worlds.castRoles', { count: (theme.roles || []).length || 5 })}
          </span>
          <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-white/20 bg-white/[0.07] px-3 py-1.5 font-semibold text-ivory transition group-hover:border-fuchsia-400/50 group-hover:bg-fuchsia-500/25">
            {t('genresPage.viewTheme')}
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </span>
        </span>
      </span>
    </button>
  );
}

export function GenresView({ themes = [], rooms = [], onOpenWorld, onOpenStudio, onOpenRoom }) {
  const { t, appLanguage } = useI18n();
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
          {t('common.allGenres')}
        </button>

        <section className="relative mb-6 overflow-hidden rounded-[1.75rem] border border-white/10">
          <div className="absolute inset-0" style={{ background: heroTheme?.backdrop_gradient || '#151022' }} />
          {heroTheme ? (
            <img src={themeArt(heroTheme, 960)} alt="" onError={(event) => { const img = event.currentTarget; if (img.dataset.fb) return; img.dataset.fb = '1'; img.src = '/worlds/fallback.svg'; }} className="absolute inset-0 h-full w-full object-cover opacity-55" />
          ) : null}
          <div className="absolute inset-0 bg-gradient-to-t from-[#0b0814] via-[#0b0814]/70 to-[#0b0814]/20" />
          <div className="relative p-6 sm:p-9">
            <p className="rw-eyebrow">
              <span className="rw-eyebrow-rule" aria-hidden="true" />
              {t('genresPage.singleEyebrow')}
            </p>
            <h1 className="rw-display mt-2 text-[clamp(2.2rem,5vw,3.4rem)] leading-[0.95] text-ivory">{label}</h1>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-200">
              {t('genresPage.countInGenre', { count: allGenreThemes.length })}
              {liveCount > 0 ? t('genresPage.liveRightNow', { count: liveCount }) : ''}. {t('genresPage.themeHint')}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={onOpenStudio} className="rw-btn rw-btn-primary min-h-10 px-4 text-xs">
                {t('genresPage.hostInGenre')}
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
                  {t('genresPage.jumpLive')}
                </button>
              ) : null}
            </div>
          </div>
        </section>

        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="relative block flex-1">
            <span className="sr-only">{t('genresPage.searchPlaceholder', { label })}</span>
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('genresPage.searchPlaceholder', { label })}
              className="rw-field min-h-12 w-full rounded-full pl-11 pr-4 text-[14px]"
            />
          </label>
          {languages.length > 1 ? (
            <label className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
              <Languages className="h-3.5 w-3.5" aria-hidden="true" />
              <select
                value={language}
                onChange={(event) => setLanguage(event.target.value)}
                className="rw-field h-11 w-auto shrink-0 rounded-full px-3 text-[13px] font-semibold normal-case tracking-normal text-ivory"
              >
                <option value={ALL_LANGUAGES}>{t('rooms.languageAll')}</option>
                {languages.map((code) => (
                  <option key={code} value={code}>{languageLabel(code)}</option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        {activeThemes.length === 0 ? (
          <EmptyState
            title={t('worlds.noMatch')}
            description={t('genresPage.emptyBody')}
            action={(
              <button
                type="button"
                onClick={() => { setQuery(''); setLanguage(ALL_LANGUAGES); }}
                className="rw-btn rw-btn-quiet min-h-11 px-5 text-xs"
              >
                {t('rooms.clearFilters')}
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
            {t('genresPage.eyebrow')}
          </p>
          <h1 className="rw-display mt-2 text-[clamp(2.3rem,5vw,3.5rem)] leading-[0.95] text-ivory">{t('genresPage.title')}</h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-300">
            {t('genresPage.subtitle')}
          </p>
        </div>
        <button type="button" onClick={onOpenStudio} className="rw-btn rw-btn-primary min-h-11 px-5 text-xs">
          {t('rooms.hostRoom')}
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {GENRES.filter((genre) => (grouped.get(genre.slug) || []).length > 0).map((genre) => {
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
                  decoding="async"
                  onError={(event) => { const img = event.currentTarget; if (img.dataset.fb) return; img.dataset.fb = '1'; img.src = '/worlds/fallback.svg'; }}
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
                  {t('genresPage.themeCount', { count: genreThemes.length })}
                  {liveCount > 0 ? t('genresPage.liveSuffix', { count: liveCount }) : ''}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
