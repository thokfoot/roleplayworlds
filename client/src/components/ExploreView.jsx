import { useMemo, useState } from 'react';
import { ArrowRight, Clock, Languages, Plus, Search, SlidersHorizontal, Sparkles, Users } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { genreLabel } from '../lib/genres.js';
import {
  ALL_LANGUAGES, availableLanguages, filterWorlds, languageLabel
} from '../lib/discoveryFilters';
import { EmptyState, PageHeader } from './ui';

export function ExploreView({ rooms = [], themes = [], publicStatus = 'ready', onOpenWorld, onOpenRoom, onOpenStudio }) {
  const { t, appLanguage } = useI18n();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All');
  const [language, setLanguage] = useState(ALL_LANGUAGES);
  const [liveOnly, setLiveOnly] = useState(false);

  const liveBySlug = useMemo(() => {
    const map = new Map();
    for (const room of rooms) {
      const slug = room.theme?.slug;
      if (!slug) continue;
      const entry = map.get(slug) || { count: 0, roomId: room.id };
      entry.count += 1;
      map.set(slug, entry);
    }
    return map;
  }, [rooms]);

  const genresInUse = useMemo(() => {
    const counts = new Map();
    for (const theme of themes) {
      const slug = theme.genre || 'general';
      counts.set(slug, (counts.get(slug) || 0) + 1);
    }
    return [...counts.entries()]
      .map(([slug, count]) => ({ slug, label: genreLabel(slug, appLanguage), count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [themes, appLanguage]);
  const languages = useMemo(() => availableLanguages(themes, (theme) => theme.language_code), [themes]);

  const filtered = useMemo(
    () => filterWorlds(themes, { query, category: 'All', language })
      .filter((theme) => category === 'All' || (theme.genre || 'general') === category)
      .filter((theme) => !liveOnly || liveBySlug.has(theme.slug)),
    [themes, category, query, language, liveOnly, liveBySlug]
  );

  const searchField = (
    <label className="relative block">
      <span className="sr-only">{t('worlds.search')}</span>
      <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t('worlds.search')}
        className="rw-field min-h-12 rounded-full bg-black/30 pl-11 pr-3 text-[13px]"
      />
    </label>
  );

  const languageList = (
    <div className="space-y-1">
      <button
        type="button"
        aria-pressed={language === ALL_LANGUAGES}
        onClick={() => setLanguage(ALL_LANGUAGES)}
        className={`flex min-h-10 w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[13px] font-semibold transition ${
          language === ALL_LANGUAGES ? 'bg-white/[0.07] text-ivory shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]' : 'text-slate-300 hover:bg-white/[0.035] hover:text-slate-200'
        }`}
      >
        <span className="truncate">{t('rooms.languageAll')}</span>
        <span className={`text-[11px] font-bold ${language === ALL_LANGUAGES ? 'text-fuchsia-300' : 'text-slate-500'}`}>
          {themes.length}
        </span>
      </button>
      {languages.map((code) => {
        const active = language === code;
        return (
          <button
            key={code}
            type="button"
            aria-pressed={active}
            onClick={() => setLanguage(code)}
            className={`flex min-h-10 w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[13px] font-semibold transition ${
              active ? 'bg-white/[0.07] text-ivory shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]' : 'text-slate-300 hover:bg-white/[0.035] hover:text-slate-200'
            }`}
          >
            <span className="truncate">{languageLabel(code)}</span>
            <span className={`text-[11px] font-bold ${active ? 'text-fuchsia-300' : 'text-slate-500'}`}>
              {themes.filter((theme) => theme.language_code === code).length}
            </span>
          </button>
        );
      })}
    </div>
  );

  const categoryList = (
    <div className="space-y-1">
      <button
        type="button"
        aria-pressed={category === 'All'}
        onClick={() => setCategory('All')}
        className={`flex min-h-10 w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[13px] font-semibold transition ${
          category === 'All' ? 'bg-white/[0.07] text-ivory shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]' : 'text-slate-300 hover:bg-white/[0.035] hover:text-slate-200'
        }`}
      >
        <span className="truncate">{t('rooms.filterAll')}</span>
        <span className={`text-[11px] font-bold ${category === 'All' ? 'text-fuchsia-300' : 'text-slate-500'}`}>{themes.length}</span>
      </button>
      {genresInUse.map(({ slug, label, count }) => {
        const active = category === slug;
        return (
          <button
            key={slug}
            type="button"
            aria-pressed={active}
            onClick={() => setCategory(slug)}
            className={`flex min-h-10 w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[13px] font-semibold transition ${
              active ? 'bg-white/[0.07] text-ivory shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]' : 'text-slate-300 hover:bg-white/[0.035] hover:text-slate-200'
            }`}
          >
            <span className="truncate">{label}</span>
            <span className={`text-[11px] font-bold ${active ? 'text-fuchsia-300' : 'text-slate-500'}`}>{count}</span>
          </button>
        );
      })}
    </div>
  );

  const liveToggle = (
    <button
      type="button"
      aria-pressed={liveOnly}
      onClick={() => setLiveOnly((v) => !v)}
      className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-emerald-400/25 bg-emerald-500/[0.07] px-3 py-2.5 text-left text-[13px] font-semibold text-emerald-100"
    >
      <span className="inline-flex items-center gap-2">
        <span className={`h-1.5 w-1.5 rounded-full ${liveOnly ? 'bg-emerald-300' : 'bg-emerald-500/50'}`} aria-hidden="true" />
        {t('explore.liveOnly')}
      </span>
      <span className={`grid h-5 w-8 place-items-center rounded-full transition ${liveOnly ? 'bg-emerald-400' : 'bg-white/10'}`}>
        <span className={`h-3.5 w-3.5 rounded-full transition ${liveOnly ? 'translate-x-1.5 bg-emerald-950' : '-translate-x-1.5 bg-white/70'}`} />
      </span>
    </button>
  );

  return (
    <div className="mx-auto w-full max-w-6xl">
      <PageHeader
        eyebrow={t('explore.eyebrow')}
        title={t('explore.title')}
        subtitle={t('explore.subtitle')}
        action={(
          <button type="button" onClick={onOpenStudio} className="rw-btn rw-btn-primary min-h-11 px-5 text-xs">
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('home.createRoom')}
          </button>
        )}
      />

      {/* Phone controls */}
      <div className="mb-5 space-y-3 lg:hidden">
        {searchField}
        <div className="no-scrollbar -mr-4 flex items-center gap-2 overflow-x-auto pb-1 pr-4">
          <button type="button" aria-pressed={category === 'All'} onClick={() => setCategory('All')} className="rw-chip">
            {t('rooms.filterAll')}
          </button>
          {genresInUse.map(({ slug, label }) => (
            <button key={slug} type="button" aria-pressed={category === slug} onClick={() => setCategory(slug)} className="rw-chip">
              {label}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={liveOnly}
            onClick={() => setLiveOnly((v) => !v)}
            className="rw-chip border-emerald-400/30 text-emerald-200"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
            {t('explore.liveTag')}
          </button>
        </div>
        {languages.length > 0 ? (
          <div className="no-scrollbar -mr-4 flex items-center gap-2 overflow-x-auto pb-1 pr-4">
            <span className="shrink-0 text-[9px] font-bold uppercase tracking-[0.2em] text-slate-400">
              {t('worlds.languageFilter')}
            </span>
            <button
              type="button"
              aria-pressed={language === ALL_LANGUAGES}
              onClick={() => setLanguage(ALL_LANGUAGES)}
              className="rw-chip"
            >
              {t('rooms.languageAll')}
            </button>
            {languages.map((code) => (
              <button
                key={code}
                type="button"
                aria-pressed={language === code}
                onClick={() => setLanguage(code)}
                className="rw-chip"
              >
                {languageLabel(code)}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div className="grid gap-7 lg:grid-cols-[15.5rem_1fr] lg:items-start">
        {/* Laptop filter rail */}
        <aside className="hidden lg:sticky lg:top-24 lg:block">
          <div className="rw-glass space-y-4 p-4">
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-slate-400">
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              {t('common.filter')}
            </div>
            {searchField}
            {liveToggle}
            <div className="rw-divider" />
            {categoryList}
            <div className="rw-divider" />
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-slate-400">
              <Languages className="h-3.5 w-3.5" aria-hidden="true" />
              {t('worlds.languageFilter')}
            </div>
            {languageList}
            <div className="rw-divider" />
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">
              {t('explore.worldsCount', { count: filtered.length })}
            </p>
          </div>
        </aside>

        <div>
          <div className="mb-4 flex items-center justify-between gap-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-400 lg:hidden">
            <span>{t('explore.worldsCount', { count: filtered.length })}</span>
            {publicStatus === 'loading' ? <span>{t('common.loading')}</span> : null}
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              title={t('explore.noMatch')}
              description={t('worlds.subtitle')}
              action={(
                <button
                  type="button"
                  onClick={() => { setQuery(''); setCategory('All'); setLanguage(ALL_LANGUAGES); setLiveOnly(false); }}
                  className="rw-btn rw-btn-quiet min-h-11 px-5 text-xs"
                >
                  {t('explore.clear')}
                </button>
              )}
            />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {filtered.map((theme) => {
                const live = liveBySlug.get(theme.slug);
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => onOpenWorld(theme.id)}
                    className="rw-card rw-card-lift group flex w-full flex-col overflow-hidden text-left"
                  >
                    <span className="rw-sheen relative block aspect-[16/10] w-full overflow-hidden" style={{ background: theme.backdrop_gradient }}>
                      {theme.slug ? (
                        <img
                          src={theme.thumbnail_url || '/worlds/fallback.svg'}
                          alt=""
                          loading="lazy"
                          onError={(e) => { e.currentTarget.style.display = 'none'; }}
                          className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.04]"
                        />
                      ) : null}
                      <span className="absolute inset-0 bg-gradient-to-t from-[#0f0b1a] via-transparent to-transparent" />
                      <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-fuchsia-100 backdrop-blur-md">
                        <Sparkles className="h-3 w-3" aria-hidden="true" />
                        {genreLabel(theme.genre || 'general', appLanguage)}
                      </span>
                      {live ? (
                        <span className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-300/45 bg-emerald-600/35 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-white backdrop-blur-md">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-200" aria-hidden="true" />
                          {t('explore.liveTag')}
                        </span>
                      ) : null}
                    </span>

                    <span className="flex flex-1 flex-col gap-2 p-4">
                      <span className="rw-display block text-[1.3rem] leading-tight text-ivory line-clamp-2">{theme.title}</span>
                      {theme.description ? (
                        <span className="block text-[13px] leading-relaxed text-slate-300 line-clamp-2">{theme.description}</span>
                      ) : null}

                      <span className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-2">
                        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-medium text-slate-300">
                          <span className="inline-flex items-center gap-1 whitespace-nowrap">
                            <Clock className="h-3.5 w-3.5 shrink-0 text-ember" aria-hidden="true" />
                            {t('hero.h0')}
                          </span>
                          <span className="inline-flex items-center gap-1 whitespace-nowrap">
                            <Users className="h-3.5 w-3.5 shrink-0 text-fuchsia-300" aria-hidden="true" />
                            {t('worlds.castRoles', { count: (theme.roles || []).length || 5 })}
                          </span>
                          {theme.language_code ? (
                            <span className="inline-flex items-center gap-1 whitespace-nowrap">
                              <Languages className="h-3.5 w-3.5 shrink-0 text-cyan-300" aria-hidden="true" />
                              {languageLabel(theme.language_code)}
                            </span>
                          ) : null}
                        </span>
                        <span className="ml-auto inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-white/20 bg-white/[0.07] px-3 py-1.5 text-[11px] font-semibold text-ivory transition group-hover:border-fuchsia-400/50 group-hover:bg-fuchsia-500/25">
                          {t('worlds.exploreStory')}
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {rooms.length > 0 && liveOnly ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-400/25 bg-emerald-500/[0.07] px-4 py-3">
              <p className="text-[13px] font-semibold text-emerald-100">
                {t('home.liveRooms', { count: rooms.length })}
              </p>
              <button
                type="button"
                onClick={() => onOpenRoom(rooms[0].id)}
                className="rw-btn rw-btn-quiet min-h-10 px-4 text-xs"
              >
                {t('rooms.previewBtn')}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
