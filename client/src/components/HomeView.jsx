import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight, Clock, Compass, Flag, Languages, Play, Plus, Search, Sparkles,
  Shield, ShieldCheck
} from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { storyCopy } from '../i18n/storyCopy.js';
import { bookText } from '../i18n/catalogUi.js';
import { getWorldArtUrl } from '../lib/art';
import { genreLabel } from '../lib/genres.js';
import { ALL_LANGUAGES, availableLanguages, filterWorlds, languageLabel } from '../lib/discoveryFilters';
import { SectionHeading } from './ui';

const STEPS = [
  { src: '/steps/step-1-role.jpg?v=6', n: '01', titleKey: 'landing.how1Title', descKey: 'landing.how1Desc' },
  { src: '/steps/step-2-watch.jpg?v=6', n: '02', titleKey: 'landing.how2Title', descKey: null },
  { src: '/steps/step-3-story.jpg?v=3', n: '03', titleKey: 'landing.how3Title', descKey: 'landing.how3Desc' }
];

const POPULAR_GENRES = 4;

function CategoryChips({ categories, active, onSelect, expanded, onToggle, allLabel }) {
  const { t } = useI18n();
  const visible = expanded ? categories : categories.slice(0, POPULAR_GENRES + 1);
  const hasMore = categories.length > POPULAR_GENRES + 1;
  return (
    <>
      {visible.map((cat) => (
        <button
          key={cat}
          type="button"
          aria-pressed={active === cat}
          onClick={() => onSelect(cat)}
          className="rw-chip shrink-0"
        >
          {cat === 'All' ? (allLabel || t('rooms.filterAll')) : cat}
        </button>
      ))}
      {hasMore ? (
        <button type="button" aria-expanded={expanded} onClick={onToggle} className="rw-chip shrink-0">
          {expanded ? t('nav.less') : t('nav.more')}
        </button>
      ) : null}
    </>
  );
}

// A five-page story book: cover, setting, cast, before-you-enter and ready.
// Picking a story riffles through the five pages quickly, stops on the story
// page, and one more tap starts the chat room.
const STORY_PAGES = 5;
const STORY_FLIP_MS = 220;

function StoryBook({ theme, liveRoom, onOpen, onOpenRoom, onClose }) {
  const { t, appLanguage } = useI18n();
  const copy = storyCopy(theme.slug, appLanguage);
  const title = copy?.title || theme.title;
  const tagline = copy?.tagline || theme.description;
  const art = theme.thumbnail_url || getWorldArtUrl(theme.slug);
  const roles = (theme.roles || []).slice(0, 5);
  const total = STORY_PAGES;
  const [page, setPage] = useState(0);
  const [dir, setDir] = useState('next');
  const [flipping, setFlipping] = useState(true);

  useEffect(() => {
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setPage(STORY_PAGES - 1);
      setFlipping(false);
      return undefined;
    }
    let current = 0;
    const timer = setInterval(() => {
      current += 1;
      setDir('next');
      setPage(current);
      if (current >= STORY_PAGES - 1) {
        clearInterval(timer);
        setFlipping(false);
      }
    }, STORY_FLIP_MS);
    return () => clearInterval(timer);
  }, []);

  const finishFlip = () => {
    setFlipping(false);
    setDir('next');
    setPage(STORY_PAGES - 1);
  };

  const go = (next) => {
    setFlipping(false);
    if (next < 0 || next > total - 1 || next === page) return;
    setDir(next > page ? 'next' : 'prev');
    setPage(next);
  };

  // A live story enters its room; otherwise the story page opens the world
  // detail where the chat starts.
  const enter = () => {
    if (liveRoom) onOpenRoom(liveRoom.id);
    else onOpen(theme.id);
  };

  const advance = () => {
    if (flipping) finishFlip();
    else if (page < total - 1) go(page + 1);
    else enter();
  };

  const genreBadge = (
    <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-white/20 bg-black/50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-fuchsia-100 backdrop-blur-md">
      <Sparkles className="h-3 w-3" aria-hidden="true" />
      {genreLabel(theme.genre || theme.subgenre || 'general', appLanguage)}
    </span>
  );

  const pages = [
    <div key="cover" className="relative flex h-full flex-col justify-end overflow-hidden p-6 sm:p-8">
      <img
        src={art}
        alt=""
        onError={(e) => { e.currentTarget.style.display = 'none'; }}
        className="absolute inset-0 h-full w-full object-cover"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-[#0f0b1a] via-[#0f0b1a]/45 to-transparent" />
      <div className="relative z-10 space-y-3">
        {genreBadge}
        <h3 className="rw-display text-[clamp(1.8rem,5vw,2.4rem)] leading-[1.02] text-ivory">{title}</h3>
        <p className="max-w-lg text-[13.5px] leading-relaxed text-slate-200">{tagline}</p>
      </div>
    </div>,
    <div key="setting" className="flex h-full flex-col overflow-y-auto">
      <div className="relative h-36 shrink-0 overflow-hidden sm:h-44">
        <img
          src={art}
          alt=""
          onError={(e) => { e.currentTarget.style.display = 'none'; }}
          className="h-full w-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#100b1c] via-[#100b1c]/30 to-transparent" />
      </div>
      <div className="flex flex-col gap-3 p-5 sm:p-6">
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">{bookText(appLanguage, 'setting')}</p>
        <h4 className="rw-display text-[1.55rem] leading-tight text-ivory">{title}</h4>
        <p className="text-[13.5px] leading-relaxed text-slate-200">{tagline}</p>
        {genreBadge}
      </div>
    </div>,
    <div key="cast" className="flex h-full flex-col gap-4 overflow-y-auto p-5 sm:p-6">
      <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">{bookText(appLanguage, 'cast')}</p>
      <h4 className="rw-display text-[1.55rem] leading-tight text-ivory">
        {t('worlds.castRoles', { count: roles.length || 5 })}
      </h4>
      <ul className="grid grid-cols-2 gap-2">
        {roles.map((role) => (
          <li key={role.name} className="flex items-center gap-2.5 rounded-xl border border-line/60 bg-black/25 p-2">
            <img
              src={role.avatar}
              alt=""
              loading="lazy"
              onError={(e) => { e.currentTarget.style.display = 'none'; }}
              className="h-10 w-10 shrink-0 rounded-full bg-slate-800 object-cover ring-1 ring-white/15"
            />
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-semibold text-ivory">{role.name}</span>
              <span className="block truncate text-[11px] text-slate-400">{role.role}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>,
    <div key="before" className="flex h-full flex-col overflow-y-auto">
      <div className="relative h-28 shrink-0 overflow-hidden">
        <img
          src={art}
          alt=""
          onError={(e) => { e.currentTarget.style.display = 'none'; }}
          className="h-full w-full object-cover opacity-80"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#100b1c] via-[#100b1c]/40 to-transparent" />
      </div>
      <div className="flex flex-col gap-3 p-5 sm:p-6">
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">{bookText(appLanguage, 'before')}</p>
        <ol className="space-y-2.5">
          {['point1', 'point2', 'point3'].map((key, index) => (
            <li key={key} className="flex items-start gap-2.5 text-[13px] leading-relaxed text-slate-200">
              <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md bg-fuchsia-500/20 text-[10px] font-extrabold text-fuchsia-200">
                {index + 1}
              </span>
              {bookText(appLanguage, key)}
            </li>
          ))}
        </ol>
      </div>
    </div>,
    <div key="ready" className="relative flex h-full flex-col justify-end overflow-hidden p-6 text-center sm:p-8">
      <img
        src={art}
        alt=""
        onError={(e) => { e.currentTarget.style.display = 'none'; }}
        className="absolute inset-0 h-full w-full object-cover"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-[#0f0b1a] via-[#0f0b1a]/50 to-transparent" />
      <div className="relative z-10 space-y-3">
        {liveRoom ? (
          <span className="mx-auto inline-flex w-fit items-center gap-1.5 rounded-full border border-emerald-300/40 bg-emerald-600/30 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-50 backdrop-blur-md">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-300" aria-hidden="true" />
            {t('events.live')}
          </span>
        ) : null}
        <h4 className="rw-display text-[1.9rem] leading-tight text-ivory">{bookText(appLanguage, 'ready')}</h4>
        <p className="mx-auto max-w-sm text-[13px] leading-relaxed text-slate-200">{tagline}</p>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); enter(); }}
          className="rw-btn rw-btn-primary mx-auto min-h-12 w-full max-w-xs px-6 text-[14px]"
        >
          {liveRoom ? t('rooms.previewBtn') : t('worlds.exploreStory')}
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  ];

  return (
    <div className="rw-book relative overflow-hidden" style={{ background: theme.backdrop_gradient }}>
      <div className="relative z-20 flex items-center justify-between gap-2 border-b border-white/10 bg-[#0c0814]/75 px-3 py-2.5 backdrop-blur">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/40 px-3 py-1.5 text-[11px] font-semibold text-slate-100 transition hover:bg-black/60"
        >
          ← {bookText(appLanguage, 'index')}
        </button>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={t('worlds.prevAria')}
            disabled={page === 0}
            onClick={() => go(page - 1)}
            className="rw-btn rw-btn-quiet h-8 w-8 p-0 disabled:opacity-30"
          >
            <ArrowRight className="h-3.5 w-3.5 rotate-180" aria-hidden="true" />
          </button>
          <span className="w-10 text-center text-[11px] font-semibold tabular-nums text-slate-300">{page + 1} / {total}</span>
          <button
            type="button"
            aria-label={t('worlds.nextAria')}
            disabled={page === total - 1}
            onClick={() => go(page + 1)}
            className="rw-btn rw-btn-quiet h-8 w-8 p-0 disabled:opacity-30"
          >
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="rw-book-stage relative min-h-[360px] bg-[#100b1c] sm:min-h-[480px]">
        <div
          key={page}
          role="button"
          tabIndex={0}
          aria-label={page < total - 1 ? bookText(appLanguage, 'turn') : (liveRoom ? t('rooms.previewBtn') : t('worlds.exploreStory'))}
          onClick={advance}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); advance(); }
            if (e.key === 'ArrowRight') { e.preventDefault(); go(page + 1); }
            if (e.key === 'ArrowLeft') { e.preventDefault(); go(page - 1); }
          }}
          className={`rw-book-page ${dir === 'next' ? 'rw-book-page-next' : 'rw-book-page-prev'}`}
          style={flipping ? { animationDuration: '0.24s' } : undefined}
        >
          {pages[page]}
        </div>
      </div>

    </div>
  );
}

export function HomeView({
  onOpenRooms,
  rooms = [],
  themes = [],
  onOpenRoom,
  onOpenStudio,
  onExploreAll,
  onOpenWorld,
  onOpenSafety,
  onOpenLegal = () => {},
  onOpenHowItWorks
}) {
  const { t, appLanguage } = useI18n();
  const [worldQuery, setWorldQuery] = useState('');
  const [worldFilter, setWorldFilter] = useState('All');
  const [worldLanguage, setWorldLanguage] = useState(ALL_LANGUAGES);
  const [heroIndex, setHeroIndex] = useState(0);
  const [allWorldGenres, setAllWorldGenres] = useState(false);
  const [storyPageIndex, setStoryPageIndex] = useState(null);

  const heroSlides = useMemo(() => {
    const arts = themes.map((th) => th.slug).filter(Boolean).slice(0, 3).map(getWorldArtUrl);
    return arts.length ? arts : [getWorldArtUrl(rooms[0]?.theme?.slug || 'midnight-train')];
  }, [themes, rooms]);
  const heroArt = heroSlides[Math.min(heroIndex, heroSlides.length - 1)] || heroSlides[0];

  const goLive = () => (onOpenRooms || onExploreAll)();

  const worldCategories = useMemo(() => {
    const seen = new Set();
    for (const theme of themes) {
      seen.add(genreLabel(theme.genre || 'general', appLanguage));
    }
    return ['All', ...seen];
  }, [themes, appLanguage]);
  const worldLanguages = useMemo(() => availableLanguages(themes, (theme) => theme.language_code), [themes]);

  const filteredThemes = useMemo(() => {
    const query = worldQuery.trim().toLowerCase();
    return filterWorlds(themes, { category: 'All', language: worldLanguage }).filter((theme) => {
      if (worldFilter !== 'All' && genreLabel(theme.genre || 'general', appLanguage) !== worldFilter) return false;
      if (!query) return true;
      // Search matches the reader's language first, then the authored record.
      const copy = storyCopy(theme.slug, appLanguage);
      const localized = `${copy?.title || ''} ${copy?.tagline || ''}`.toLowerCase();
      if (localized.includes(query)) return true;
      return filterWorlds([theme], { query: worldQuery, category: 'All', language: worldLanguage }).length > 0;
    });
  }, [themes, worldFilter, worldQuery, worldLanguage, appLanguage]);

  useEffect(() => { if (storyPageIndex !== null && (storyPageIndex < 0 || storyPageIndex >= filteredThemes.length)) setStoryPageIndex(null); }, [filteredThemes, storyPageIndex]);

  // Stories with a room on air get a green dot in the index.
  const liveSlugs = useMemo(
    () => new Set(rooms.map((room) => room.theme?.slug).filter(Boolean)),
    [rooms]
  );
  const liveRoomForPage = storyPageIndex === null
    ? null
    : rooms.find((room) => room.theme?.slug === filteredThemes[storyPageIndex]?.slug) || null;

  const steps = useMemo(
    () => STEPS.map((step) => ({ ...step, title: t(step.titleKey), desc: step.descKey ? t(step.descKey) : '' })),
    [t]
  );

  const isWorldFiltered = Boolean(worldQuery.trim()) || worldFilter !== 'All' || worldLanguage !== ALL_LANGUAGES;

  const clearWorldFilters = () => {
    setWorldQuery('');
    setWorldFilter('All');
    setWorldLanguage(ALL_LANGUAGES);
  };

  return (
    <div className="min-w-0">
      {/* ── Hero · phone ─────────────────────────────────────── */}
      <section className="lg:hidden">
        <div className="relative overflow-hidden rounded-[1.6rem] border border-white/[0.1] shadow-[0_30px_80px_-52px_rgba(0,0,0,0.95)]">
          <img
            src={heroArt}
            alt=""
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
            className="absolute inset-0 h-full w-full object-cover"
          />
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_rgba(192,38,211,0.35),_transparent_55%)]" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#08060d] via-[#08060d]/88 to-[#08060d]/25" />

          <div className="relative mx-auto w-full max-w-md px-5 pb-5 pt-24 sm:pt-28">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-300/45 bg-rose-600/25 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.18em] text-rose-50 backdrop-blur-md">
              <span className="h-1.5 w-1.5 rounded-full bg-rose-300" aria-hidden="true" />
              {t('landing.liveTag')}
            </span>

            <h1 className="rw-display mt-3 text-[2.6rem] font-semibold leading-[0.92] tracking-[-0.02em] text-ivory">
              <span className="rw-display-italic block py-[0.16em] -my-[0.16em] bg-gradient-to-r from-fuchsia-200 via-fuchsia-300 to-indigo-200 bg-clip-text text-transparent">
                {t('hero.title2')}
              </span>
            </h1>

            <p className="mt-3 max-w-[19rem] text-[15px] font-medium leading-snug text-slate-100">
              {t('hero.desc')}
            </p>

            <button
              type="button"
              onClick={goLive}
              className="rw-btn rw-glow mt-5 h-14 w-full bg-gradient-to-r from-fuchsia-500 via-fuchsia-600 to-indigo-600 text-[16px] font-semibold shadow-[0_20px_50px_-16px_rgba(217,70,239,0.9)]"
            >
              <Play className="h-[18px] w-[18px]" aria-hidden="true" />
              {t('hero.exploreLiveRooms')}
            </button>
            <button
              type="button"
              onClick={onExploreAll}
              className="mt-2 flex h-[52px] w-full items-center justify-center gap-2 rounded-full border border-white/25 bg-white/[0.06] text-[15px] font-semibold text-ivory backdrop-blur-md active:scale-[0.99]"
            >
              <Compass className="h-[18px] w-[18px] text-fuchsia-200" aria-hidden="true" />
              {t('hero.exploreWorlds')}
            </button>

            <span className="mx-auto mt-3.5 inline-flex w-fit items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-[11.5px] font-semibold text-slate-100 backdrop-blur-md">
              <Clock className="h-3.5 w-3.5 text-ember" aria-hidden="true" />
              {t('hero.freePreview')}
            </span>

            {heroSlides.length > 1 ? (
              <div className="mt-4 flex items-center justify-center gap-1.5">
                {heroSlides.map((art, index) => (
                  <button
                    key={art}
                    type="button"
                    aria-label={t('hero.showSlide', { n: index + 1 })}
                    aria-current={index === heroIndex ? 'true' : undefined}
                    onClick={() => setHeroIndex(index)}
                    className={`h-1.5 rounded-full transition-all ${
                      index === heroIndex ? 'w-5 bg-fuchsia-300' : 'w-1.5 bg-white/30'
                    }`}
                  />
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </section>

      {/* ── Hero · desktop ───────────────────────────────────── */}
      <section className="relative hidden overflow-hidden rounded-[2rem] border border-white/[0.08] bg-[#0b0814] lg:block">
        <div className="grid min-h-[460px] grid-cols-[1.02fr_0.98fr]">
          <div className="relative z-10 flex flex-col justify-center p-10 xl:p-14">
            <span className="inline-flex w-fit items-center gap-2 rounded-full border border-rose-300/40 bg-rose-600/20 px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.2em] text-rose-50 backdrop-blur-md">
              <span className="h-1.5 w-1.5 rounded-full bg-rose-300" aria-hidden="true" />
              {t('landing.liveTag')}
            </span>

            <h1 className="rw-display mt-6 text-[clamp(3rem,4.4vw,4.3rem)] text-ivory">
              <span className="rw-display-italic block py-[0.16em] -my-[0.16em] bg-gradient-to-r from-fuchsia-200 via-fuchsia-300 to-indigo-200 bg-clip-text text-transparent">
                {t('hero.title2')}
              </span>
            </h1>

            <p className="mt-5 max-w-md text-[17px] leading-snug text-slate-200">
              {t('hero.desc')}
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <button type="button" onClick={goLive} className="rw-btn rw-btn-primary h-12 px-6 text-[14px]">
                <Play className="h-4 w-4" aria-hidden="true" />
                {t('hero.exploreLiveRooms')}
              </button>
              <button type="button" onClick={onExploreAll} className="rw-btn rw-btn-quiet h-12 px-5 text-[14px]">
                <Compass className="h-4 w-4 text-fuchsia-300" aria-hidden="true" />
                {t('hero.exploreWorlds')}
              </button>
            </div>

            <span className="mt-5 inline-flex w-fit items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-3.5 py-1.5 text-[12px] font-semibold text-slate-200">
              <Clock className="h-3.5 w-3.5 text-ember" aria-hidden="true" />
              {t('hero.freePreview')}
            </span>
          </div>

          <div className="relative">
            <img
              src={heroArt}
              alt=""
              onError={(e) => { e.currentTarget.style.display = 'none'; }}
              className="absolute inset-0 h-full w-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#0b0814] via-[#0b0814]/45 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0b0814]/70 via-transparent to-transparent" />
          </div>
        </div>
      </section>

      {/* ── 01 Worlds ────────────────────────────────────────── */}
      <section id="story-worlds" className="scroll-mt-24 border-b border-line/60 py-9 lg:py-14">
        <div className="space-y-5">
          <SectionHeading
            index="01"
            eyebrow={t('worlds.eyebrow')}
            title={t('worlds.homeTitle')}
            action={(
              <button type="button" onClick={onExploreAll} className="rw-btn rw-btn-quiet min-h-10 px-4 text-xs">
                {t('worlds.viewAllShort')}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          />

          <label className="relative block">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              aria-label={t('worlds.searchPlaceholder')}
              value={worldQuery}
              onChange={(e) => setWorldQuery(e.target.value)}
              placeholder={t('worlds.searchPlaceholder')}
              className="rw-field min-h-12 w-full rounded-full pl-11 pr-4 text-[14px]"
            />
          </label>

          <div className="rw-mask-fade no-scrollbar -mr-4 flex items-center gap-2 overflow-x-auto pb-1 pr-4">
            <CategoryChips
              categories={worldCategories}
              active={worldFilter}
              onSelect={setWorldFilter}
              expanded={allWorldGenres}
              onToggle={() => setAllWorldGenres((value) => !value)}
            />
          </div>

          {worldLanguages.length > 0 ? (
            <label className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
              <Languages className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="shrink-0">{t('worlds.languageFilter')}</span>
              <select
                value={worldLanguage}
                onChange={(e) => setWorldLanguage(e.target.value)}
                className="rw-field h-10 min-w-0 rounded-full px-3 text-[13px] font-semibold normal-case tracking-normal text-ivory"
              >
                <option value={ALL_LANGUAGES}>{t('rooms.languageAll')}</option>
                {worldLanguages.map((code) => (
                  <option key={code} value={code}>{languageLabel(code)}</option>
                ))}
              </select>
            </label>
          ) : null}

          {filteredThemes.length === 0 ? (
            <div className="rw-card-inset px-6 py-10 text-center text-sm text-slate-300">
              {isWorldFiltered ? t('worlds.noMatch') : t('worlds.empty')}
              {isWorldFiltered ? (
                <button
                  type="button"
                  onClick={clearWorldFilters}
                  className="rw-btn rw-btn-quiet mx-auto mt-4 min-h-10 px-4 text-xs"
                >
                  {t('explore.clear')}
                </button>
              ) : null}
            </div>
          ) : (
            <div className="rw-card-inset overflow-hidden">
              {storyPageIndex === null ? (
                <div className="p-4 sm:p-6">
                  <p className="mb-4 text-[11px] font-bold uppercase tracking-[0.18em] text-slate-400">{bookText(appLanguage, 'index')}</p>
                  <ul className="space-y-0.5">
                    {filteredThemes.map((themeItem, idx) => (
                      <li key={themeItem.id}>
                        <button
                          type="button"
                          onClick={() => setStoryPageIndex(idx)}
                          className="group flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition hover:bg-white/[0.04]"
                        >
                          <span className="w-6 shrink-0 text-[11px] tabular-nums text-slate-500">{String(idx + 1).padStart(2, '0')}</span>
                          {liveSlugs.has(themeItem.slug) ? (
                            <span className="relative flex h-3.5 w-3.5 shrink-0" title={t('events.live')}>
                              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" aria-hidden="true" />
                              <span className="relative inline-flex h-3.5 w-3.5 rounded-full bg-emerald-400 shadow-[0_0_12px_3px_rgba(52,211,153,0.55)]" aria-hidden="true" />
                              <span className="sr-only">{t('events.live')}</span>
                            </span>
                          ) : null}
                          <span className="min-w-0 flex-1 truncate rw-display text-[15px] text-ivory group-hover:text-white">
                            {storyCopy(themeItem.slug, appLanguage)?.title || themeItem.title}
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-500 transition group-hover:translate-x-0.5 group-hover:text-fuchsia-300" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <StoryBook
                  key={`${filteredThemes[storyPageIndex]?.slug}-${appLanguage}`}
                  theme={filteredThemes[storyPageIndex]}
                  liveRoom={liveRoomForPage}
                  onOpen={onOpenWorld}
                  onOpenRoom={onOpenRoom}
                  onClose={() => setStoryPageIndex(null)}
                />
              )}
            </div>
          )}
        </div>
      </section>

      {/* ── 02 How it works ─────────────────────────────────── */}
      <section id="how" className="scroll-mt-24 border-b border-line/60 py-9 lg:py-14">
        <div className="space-y-5">
          <SectionHeading
            index="02"
            eyebrow={t('section.how')}
            title={t('landing.howSubtitle')}
          />

          <ol className="space-y-3 md:hidden">
            {steps.map((step) => (
              <li key={step.n} className="rw-card flex items-start gap-3 p-3.5">
                <span className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl ring-1 ring-white/15">
                  <img src={step.src} alt="" loading="lazy" className="h-full w-full object-cover" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="grid h-5 w-5 shrink-0 place-items-center rounded-md bg-fuchsia-500/20 text-[10px] font-extrabold text-fuchsia-200">
                      {step.n}
                    </span>
                    <h3 className="text-[15px] font-bold leading-5 text-ivory">{step.title}</h3>
                  </div>
                  {step.desc ? <p className="mt-1 text-[13.5px] leading-[1.45] text-slate-300">{step.desc}</p> : null}
                </div>
              </li>
            ))}
          </ol>

          <div className="hidden gap-5 md:grid md:grid-cols-3">
            {steps.map((step) => (
              <article key={step.n} className="rw-card rw-card-lift flex flex-col gap-4 p-5">
                <div className="flex items-start justify-between gap-4">
                  <img
                    src={step.src}
                    alt=""
                    loading="lazy"
                    className="h-20 w-20 rounded-2xl object-cover ring-1 ring-white/15"
                  />
                  <span className="rw-numeral text-4xl lg:text-5xl">{step.n}</span>
                </div>
                <h3 className="text-[15px] font-bold text-ivory">{step.title}</h3>
                {step.desc ? <p className="text-[14px] leading-relaxed text-slate-300">{step.desc}</p> : null}
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* ── 03 Safety ───────────────────────────────────────── */}
      <section className="border-b border-line/60 py-9 lg:py-12">
        <div className="space-y-5">
          <SectionHeading
            index="03"
            eyebrow={t('home.safetyEyebrow')}
            title={t('home.safetyTitle')}
            subtitle={t('home.safetyBody')}
            action={(
              <button type="button" onClick={onOpenSafety} className="rw-btn rw-btn-quiet min-h-10 px-4 text-xs">
                <ShieldCheck className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                {t('home.readGuidelines')}
              </button>
            )}
          />
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              { icon: Flag, text: t('home.safetyReports'), tone: 'text-ember' },
              { icon: Shield, text: t('home.safetyAdults'), tone: 'text-cyan-300' },
              { icon: ShieldCheck, text: t('home.safetyModerated'), tone: 'text-emerald-300' }
            ].map((item) => (
              <div key={item.text} className="rw-card flex items-start gap-3 p-4">
                <item.icon className={`mt-0.5 h-5 w-5 shrink-0 ${item.tone}`} aria-hidden="true" />
                <p className="text-[13px] leading-relaxed text-slate-200">{item.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── 04 Host CTA ─────────────────────────────────────── */}
      <section className="py-8 lg:py-12">
        <div className="rw-panel flex flex-col items-start justify-between gap-5 p-5 sm:flex-row sm:items-center sm:p-8">
          <div className="min-w-0">
            <p className="rw-eyebrow">
              <span className="rw-eyebrow-rule" aria-hidden="true" />
              {t('landing.hostingToday')}
            </p>
            <h2 className="rw-display mt-2 text-[clamp(1.6rem,3vw,2.3rem)] text-ivory">{t('landing.hostTitle')}</h2>
            <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-slate-300">{t('landing.hostBody')}</p>
          </div>
          <button type="button" onClick={onOpenStudio} className="rw-btn rw-btn-primary min-h-12 w-full shrink-0 px-6 text-[14px] sm:w-auto">
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('landing.hostCta')}
          </button>
        </div>
      </section>

      {/* ── Footer ──────────────────────────────────────────── */}
      <footer className="space-y-7 border-t border-line/60 pb-4 pt-8">
        <div className="grid grid-cols-2 gap-x-6 gap-y-7 lg:grid-cols-[1.5fr_1fr_1fr]">
          <div className="col-span-2 lg:col-span-1">
            <div className="rw-display text-xl text-ivory">{t('app.name')}</div>
            <p className="mt-2 max-w-xs text-[13.5px] leading-relaxed text-slate-400">{t('footer.disclaimer')}</p>
          </div>

          <div>
            <p className="rw-label">{t('footer.product')}</p>
            <ul className="mt-2 space-y-1 text-[14px] text-slate-300">
              <li><button type="button" onClick={onExploreAll} className="inline-flex min-h-9 items-center text-left transition hover:text-white">{t('worlds.title')}</button></li>
              <li><button type="button" onClick={goLive} className="inline-flex min-h-9 items-center text-left transition hover:text-white">{t('nav.liveRooms')}</button></li>
              <li><a href="#how" className="inline-flex min-h-9 items-center transition hover:text-white">{t('nav.howItWorks')}</a></li>
            </ul>
          </div>

          <div>
            <p className="rw-label">{t('footer.safetyHelp')}</p>
            <ul className="mt-2 space-y-1.5 text-[14px] text-slate-300">
              <li><button type="button" onClick={onOpenSafety} className="inline-flex min-h-9 items-center text-left transition hover:text-white">{t('footer.safetyGuidelines')}</button></li>
              <li><button type="button" onClick={() => onOpenLegal('privacy')} className="inline-flex min-h-9 items-center text-left transition hover:text-white">Privacy Policy</button></li>
              <li><button type="button" onClick={() => onOpenLegal('terms')} className="inline-flex min-h-9 items-center text-left transition hover:text-white">Terms of Service</button></li>
              <li className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                {t('trust.nonExplicit')}
              </li>
              <li className="flex items-center gap-2">
                <Shield className="h-4 w-4 shrink-0 text-cyan-300" aria-hidden="true" />
                {t('trust.moderated')}
              </li>
              <li className="flex items-center gap-2">
                <Flag className="h-4 w-4 shrink-0 text-ember" aria-hidden="true" />
                {t('trust.reportBlock')}
              </li>
            </ul>
          </div>
        </div>

        <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">
          © {new Date().getFullYear()} {t('app.name')}
        </p>
      </footer>
    </div>
  );
}
