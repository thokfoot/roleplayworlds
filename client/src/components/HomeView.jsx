import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight, Clock, Compass, Flag, Languages, Play, Plus, Radio, RefreshCw, Search, Sparkles,
  Shield, ShieldCheck, Theater, Trophy, Users
} from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { storyCopy } from '../i18n/storyCopy.js';
import { bookText } from '../i18n/catalogUi.js';
import { getWorldArtUrl } from '../lib/art';
import { genreLabel } from '../lib/genres.js';
import {
  ALL_LANGUAGES, DURATION_BANDS, availableLanguages, categoryOptions,
  filterLiveRooms, filterWorlds, languageLabel, languageShort
} from '../lib/discoveryFilters';
import { SectionHeading } from './ui';
import { categoryLabel } from '../lib/social';
import { COVER_STYLES } from './CommunitiesView';

const ACTIVITY_KIND_KEYS = {
  quiz: 'games.kindQuiz',
  trivia: 'games.kindQuiz',
  word_game: 'games.kindWordGame',
  guess_song: 'games.kindGuessSong',
  prompt: 'games.kindPrompt'
};

const STEPS = [
  { src: '/steps/step-1-role.jpg?v=6', n: '01', titleKey: 'landing.how1Title', descKey: 'landing.how1Desc' },
  { src: '/steps/step-2-watch.jpg?v=6', n: '02', titleKey: 'landing.how2Title', descKey: null },
  { src: '/steps/step-3-story.jpg?v=3', n: '03', titleKey: 'landing.how3Title', descKey: 'landing.how3Desc' }
];

const seatsTaken = (room) => Math.min(5, room?.occupied_participant_seats || 0);

const POPULAR_GENRES = 4;

const GENERIC_RECAP_LINES = new Set([
  'Episode time concluded automatically. Thanks for watching and playing!',
  'Story concluded as scheduled. Stay tuned for the next episode!'
]);

function recapLine(room) {
  const text = String(room?.recap_summary || '').trim();
  return text && !GENERIC_RECAP_LINES.has(text) ? text : '';
}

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

function RoomCard({ room, onOpen }) {
  const { t } = useI18n();
  const taken = seatsTaken(room);

  return (
    <article className="rw-card rw-card-lift group flex flex-col overflow-hidden">
      <button
        type="button"
        onClick={() => onOpen(room.id)}
        className="rw-sheen relative block aspect-[16/10] w-full overflow-hidden text-left"
      >
        <span className="absolute inset-0" style={{ background: room.theme?.backdrop_gradient }} />
        {room.theme?.slug ? (
          <img
            src={room.theme.thumbnail_url || getWorldArtUrl(room.theme.slug)}
            alt=""
            loading="lazy"
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
            className="relative h-full w-full object-cover transition duration-700 group-hover:scale-[1.04]"
          />
        ) : null}
        <span className="absolute inset-0 cinematic-vignette" />

        <span className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-3.5">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-300/45 bg-rose-600/35 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-white backdrop-blur-md">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-200" aria-hidden="true" />
            {t('common.live')}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-black/50 px-2 py-1 text-[10px] font-semibold text-slate-100 backdrop-blur-md">
            <Users className="h-3 w-3" aria-hidden="true" />
            {t('rooms.seatsTaken', { count: taken })}
          </span>
        </span>

        <span className="absolute inset-x-0 bottom-0 block p-3.5">
          <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-fuchsia-200">
            {room.theme?.category}
          </span>
          <span className="rw-display mt-1 block text-[1.4rem] leading-[1.05] text-white line-clamp-2">
            {room.title}
          </span>
        </span>
      </button>

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <img
              src={room.master?.avatar_url}
              alt=""
              className="h-8 w-8 shrink-0 rounded-full bg-slate-800 object-cover ring-2 ring-ember/50"
            />
            <div className="min-w-0">
              <div className="truncate text-[12px] font-bold text-ivory">{room.master?.display_name}</div>
              <div className="truncate text-[9px] font-semibold uppercase tracking-[0.14em] text-ember/90">
                {t('rooms.storyMasterPill')}
              </div>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-slate-300">
            <Clock className="h-3.5 w-3.5 text-ember" aria-hidden="true" />
            {t('rooms.durationShort', { mins: room.duration_minutes })}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onOpen(room.id)}
          className="rw-btn rw-btn-primary mt-auto min-h-11 w-full text-[13px]"
        >
          <Play className="h-3.5 w-3.5" aria-hidden="true" />
          {t('rooms.previewBtn')}
        </button>
      </div>
    </article>
  );
}

function WorldCard({ themeItem, onOpenWorld }) {
  const { t, appLanguage } = useI18n();
  const roles = themeItem.roles?.length || 5;
  const copy = storyCopy(themeItem.slug, appLanguage);
  const title = copy?.title || themeItem.title;
  const tagline = copy?.tagline || themeItem.description;

  return (
    <button
      type="button"
      onClick={() => onOpenWorld(themeItem.id)}
      className="rw-card rw-card-lift group flex h-full w-full flex-col overflow-hidden text-left"
    >
      <span className="rw-sheen relative block aspect-[16/10] w-full overflow-hidden border-b border-line/70" style={{ background: themeItem.backdrop_gradient }}>
        {themeItem.slug ? (
          <img
            src={themeItem.thumbnail_url || getWorldArtUrl(themeItem.slug)}
            alt=""
            loading="lazy"
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
            className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.04]"
          />
        ) : null}
        <span className="absolute inset-0 bg-gradient-to-t from-[#0f0b1a] via-transparent to-transparent" />
        <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-fuchsia-100 backdrop-blur-md">
          <Sparkles className="h-3 w-3" aria-hidden="true" />
          {genreLabel(themeItem.genre || 'general', appLanguage)}
        </span>
      </span>

      <span className="flex flex-1 flex-col gap-2 p-4">
        <span className="rw-display block text-[1.3rem] leading-tight text-ivory line-clamp-1">{title}</span>
        <span className="block text-[13px] leading-relaxed text-slate-300 line-clamp-2">
          {tagline}
        </span>

        <span className="mt-auto flex items-center justify-between gap-2 pt-2">
          <span className="flex min-w-0 items-center gap-3 text-[11px] font-medium text-slate-300">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5 text-ember" aria-hidden="true" />
              {t('hero.h0')}
            </span>
            <span className="inline-flex items-center gap-1">
              <Users className="h-3.5 w-3.5 text-fuchsia-300" aria-hidden="true" />
              {t('worlds.castRoles', { count: roles })}
            </span>
            {themeItem.language_code ? (
              <span className="inline-flex items-center gap-1">
                <Languages className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
                {languageLabel(themeItem.language_code)}
              </span>
            ) : null}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/20 bg-white/[0.07] px-3 py-1.5 text-[11px] font-semibold text-ivory transition group-hover:border-fuchsia-400/50 group-hover:bg-fuchsia-500/25">
            {t('worlds.exploreStory')}
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </span>
        </span>
      </span>
    </button>
  );
}

function HomeCommunityCard({ community, onOpen }) {
  const { t } = useI18n();
  const cover = COVER_STYLES[community.cover_key] || COVER_STYLES.starlight;

  return (
    <button
      type="button"
      onClick={() => onOpen(community.id)}
      className="rw-card rw-card-lift group flex h-full w-full flex-col overflow-hidden text-left"
    >
      <span className={`relative block h-20 bg-gradient-to-br ${cover}`}>
        <span className="absolute left-3 top-3 rounded-full bg-black/35 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-ivory backdrop-blur">
          {categoryLabel(community.category_slug)}
        </span>
        {community.live_session_count > 0 ? (
          <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-emerald-600/40 px-2 py-1 text-[10px] font-semibold text-emerald-50 backdrop-blur">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-300" aria-hidden="true" />
            {t('communities.liveNow', { count: community.live_session_count })}
          </span>
        ) : null}
      </span>

      <span className="flex flex-1 flex-col gap-2 p-4">
        <span className="rw-display block text-[1.2rem] leading-tight text-ivory line-clamp-2">{community.name}</span>
        {community.description ? (
          <span className="block text-[13px] leading-relaxed text-slate-300 line-clamp-2">{community.description}</span>
        ) : null}
        <span className="mt-auto flex items-center justify-between gap-2 pt-2 text-[11px] font-medium text-slate-300">
          <span className="inline-flex items-center gap-1">
            <Users className="h-3.5 w-3.5 text-fuchsia-300" aria-hidden="true" />
            {t('communities.memberCount', { count: community.member_count })}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/20 bg-white/[0.07] px-3 py-1.5 text-[11px] font-semibold text-ivory transition group-hover:border-fuchsia-400/50 group-hover:bg-fuchsia-500/25">
            {t('home.openCommunity')}
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </span>
        </span>
      </span>
    </button>
  );
}

// A five-page story book: cover, setting, cast, before-you-enter and ready.
// Selecting a story opens the cover and the pages turn by themselves once; any
// tap or arrow switches to manual turning. The last page is the only one that
// starts the chat.
function StoryBook({ theme, onOpen, onClose }) {
  const { t, appLanguage } = useI18n();
  const copy = storyCopy(theme.slug, appLanguage);
  const title = copy?.title || theme.title;
  const tagline = copy?.tagline || theme.description;
  const art = theme.thumbnail_url || getWorldArtUrl(theme.slug);
  const roles = (theme.roles || []).slice(0, 5);
  const total = 5;
  const [page, setPage] = useState(0);
  const [dir, setDir] = useState('next');
  const [auto, setAuto] = useState(true);

  useEffect(() => {
    if (!auto || page >= total - 1) return undefined;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    const timer = setTimeout(() => {
      setDir('next');
      setPage((current) => Math.min(total - 1, current + 1));
    }, 1900);
    return () => clearTimeout(timer);
  }, [auto, page]);

  const go = (next) => {
    setAuto(false);
    if (next < 0 || next > total - 1 || next === page) return;
    setDir(next > page ? 'next' : 'prev');
    setPage(next);
  };

  const advance = () => {
    if (page < total - 1) go(page + 1);
    else onOpen(theme.id);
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
        <h4 className="rw-display text-[1.9rem] leading-tight text-ivory">{bookText(appLanguage, 'ready')}</h4>
        <p className="mx-auto max-w-sm text-[13px] leading-relaxed text-slate-200">{tagline}</p>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onOpen(theme.id); }}
          className="rw-btn rw-btn-primary mx-auto min-h-12 w-full max-w-xs px-6 text-[14px]"
        >
          {t('worlds.exploreStory')}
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
          aria-label={page < total - 1 ? bookText(appLanguage, 'turn') : t('worlds.exploreStory')}
          onClick={advance}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); advance(); }
            if (e.key === 'ArrowRight') { e.preventDefault(); go(page + 1); }
            if (e.key === 'ArrowLeft') { e.preventDefault(); go(page - 1); }
          }}
          className={`rw-book-page ${dir === 'next' ? 'rw-book-page-next' : 'rw-book-page-prev'}`}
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
  endedRooms = [],
  themes = [],
  communities = [],
  myCommunities = [],
  upcomingEvents = [],
  activities = [],
  publicStatus = 'loading',
  onRefresh,
  onOpenCommunities = () => {},
  onOpenMyCommunities = () => {},
  onOpenCommunity = () => {},
  onOpenGames = () => {},
  onCreateCommunity = () => {},
  onOpenRoom,
  onRequireAuth,
  onOpenStudio,
  onExploreAll,
  onOpenWorld,
  onOpenSafety,
  onOpenLegal = () => {},
  onOpenHowItWorks
}) {
  const { t, appLanguage, formatDateTime } = useI18n();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All');
  const [duration, setDuration] = useState('any');
  const [roomLanguage, setRoomLanguage] = useState(ALL_LANGUAGES);
  const [worldQuery, setWorldQuery] = useState('');
  const [worldFilter, setWorldFilter] = useState('All');
  const [worldLanguage, setWorldLanguage] = useState(ALL_LANGUAGES);
  const [heroIndex, setHeroIndex] = useState(0);
  const [allRoomGenres, setAllRoomGenres] = useState(false);
  const [allWorldGenres, setAllWorldGenres] = useState(false);
  const [storyPageIndex, setStoryPageIndex] = useState(null);

  const heroSlides = useMemo(() => {
    const arts = themes.map((th) => th.slug).filter(Boolean).slice(0, 3).map(getWorldArtUrl);
    return arts.length ? arts : [getWorldArtUrl(rooms[0]?.theme?.slug || 'midnight-train')];
  }, [themes, rooms]);
  const heroArt = heroSlides[Math.min(heroIndex, heroSlides.length - 1)] || heroSlides[0];

  const goLive = () => {
    document.getElementById('live-rooms')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const roomCategories = useMemo(() => categoryOptions(rooms, (room) => room.theme?.category), [rooms]);
  const roomLanguages = useMemo(() => availableLanguages(rooms, (room) => room.language_code), [rooms]);

  const filteredRooms = useMemo(
    () => filterLiveRooms(rooms, { query, category, duration, language: roomLanguage }),
    [rooms, category, duration, query, roomLanguage]
  );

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

  const joinedCommunities = myCommunities.slice(0, 3);
  const recommendedCommunities = communities
    .filter((community) => community.membership_status !== 'active')
    .slice(0, 3);

  const steps = useMemo(
    () => STEPS.map((step) => ({ ...step, title: t(step.titleKey), desc: step.descKey ? t(step.descKey) : '' })),
    [t]
  );

  const recaps = useMemo(() => {
    const seen = new Set();
    const unique = [];
    for (const room of endedRooms) {
      const key = room.theme?.slug || (room.title || '').trim().toLowerCase() || String(room.id);
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(room);
      }
    }
    return unique.slice(0, 4);
  }, [endedRooms]);

  const isFiltered = Boolean(query.trim()) || category !== 'All' || duration !== 'any' || roomLanguage !== ALL_LANGUAGES;

  const clearFilters = () => {
    setQuery('');
    setCategory('All');
    setDuration('any');
    setRoomLanguage(ALL_LANGUAGES);
  };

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
              {t('hero.title1')}
              <span className="rw-display-italic mt-1 block bg-gradient-to-r from-fuchsia-200 via-fuchsia-300 to-indigo-200 bg-clip-text text-transparent">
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
              {t('hero.title1')}
              <span className="rw-display-italic mt-1 block bg-gradient-to-r from-fuchsia-200 via-fuchsia-300 to-indigo-200 bg-clip-text text-transparent">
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

      <section id="live-rooms" className="scroll-mt-24 border-b border-line/60 py-9 lg:py-14">
        <div className="space-y-5">
          <SectionHeading
            index="01"
            eyebrow={t('rooms.onAirEyebrow')}
            title={t('nav.liveRooms')}
            subtitle={t('rooms.liveSubtitle')}
            action={rooms.length > 0 ? (
              <button type="button" onClick={onOpenRooms || onExploreAll} className="rw-btn rw-btn-quiet min-h-10 px-4 text-xs">
                {t('rooms.seeAll')}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          />

          <div className="flex items-center gap-2">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">{t('rooms.search')}</span>
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('rooms.searchLive')}
                className="rw-field min-h-12 w-full rounded-full pl-11 pr-4 text-[14px]"
              />
            </label>
            <button
              type="button"
              onClick={onRefresh}
              disabled={publicStatus === 'loading'}
              aria-label={t('common.refresh')}
              title={t('common.refresh')}
              className="rw-btn rw-btn-quiet min-h-12 min-w-12 shrink-0 p-0"
            >
              <RefreshCw className={`h-4 w-4 ${publicStatus === 'loading' ? 'animate-spin' : ''}`} aria-hidden="true" />
            </button>
          </div>

          <div className="rw-mask-fade no-scrollbar -mr-4 flex items-center gap-2 overflow-x-auto pb-1 pr-4">
            <span className="inline-flex shrink-0 items-center text-[9px] font-bold uppercase tracking-[0.2em] text-slate-400">
              {t('rooms.filterCategory')}
            </span>
            <CategoryChips
              categories={roomCategories}
              active={category}
              onSelect={setCategory}
              expanded={allRoomGenres}
              onToggle={() => setAllRoomGenres((value) => !value)}
              allLabel={t('rooms.filterAllCategories')}
            />
            <span className="mx-1 h-5 w-px shrink-0 bg-white/15" aria-hidden="true" />
            <span className="inline-flex shrink-0 items-center text-[9px] font-bold uppercase tracking-[0.2em] text-slate-400">
              {t('rooms.filterDuration')}
            </span>
            {DURATION_BANDS.map((band) => (
              <button
                key={band.id}
                type="button"
                aria-pressed={duration === band.id}
                onClick={() => setDuration(band.id)}
                className="rw-chip shrink-0"
              >
                {t(band.labelKey)}
              </button>
            ))}
            <span className="mx-1 h-5 w-px shrink-0 bg-white/15" aria-hidden="true" />
            <span className="inline-flex shrink-0 items-center gap-1 text-[9px] font-bold uppercase tracking-[0.2em] text-slate-400">
              <Languages className="h-3 w-3" aria-hidden="true" />
              {t('rooms.filterLanguage')}
            </span>
                <button
                  type="button"
                  aria-pressed={roomLanguage === ALL_LANGUAGES}
                  onClick={() => setRoomLanguage(ALL_LANGUAGES)}
                  className="rw-chip shrink-0"
                >
                  {t('rooms.languageAll')}
                </button>
                {roomLanguages.map((code) => (
                  <button
                    key={code}
                    type="button"
                    aria-pressed={roomLanguage === code}
                    onClick={() => setRoomLanguage(code)}
                    title={languageLabel(code)}
                    className="rw-chip shrink-0"
                  >
                    {languageShort(code)}
                  </button>
                ))}
          </div>

          {publicStatus === 'loading' && rooms.length === 0 ? (
            <div role="status" aria-live="polite" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <span className="sr-only">{t('common.loading')}</span>
              {[0, 1, 2].map((index) => (
                <div key={index} className="rw-card overflow-hidden">
                  <div className="rw-skeleton aspect-[16/10] w-full" />
                  <div className="space-y-3 p-4">
                    <div className="rw-skeleton h-8 w-2/3 rounded-lg" />
                    <div className="rw-skeleton h-11 w-full rounded-full" />
                  </div>
                </div>
              ))}
            </div>
          ) : publicStatus === 'error' ? (
            <div role="alert" className="rw-card p-8 text-center">
              <p className="text-sm font-semibold text-rose-100">{t('landing.loadError')}</p>
              <button type="button" onClick={onRefresh} className="rw-btn rw-btn-quiet mx-auto mt-4 min-h-11 px-5 text-xs">
                {t('common.refresh')}
              </button>
            </div>
          ) : filteredRooms.length === 0 ? (
            <div className="rw-glass flex flex-col gap-3 rounded-2xl px-4 py-4 sm:flex-row sm:items-center sm:gap-4">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-fuchsia-500/25 to-indigo-600/25 ring-1 ring-white/15">
                {isFiltered
                  ? <Theater className="h-5 w-5 text-fuchsia-200" aria-hidden="true" />
                  : <Radio className="h-5 w-5 text-fuchsia-200" aria-hidden="true" />}
              </span>
              <div className="min-w-0 sm:flex-1">
                <h3 className="rw-display text-[1.15rem] leading-tight text-ivory">
                  {isFiltered ? t('rooms.emptyFilteredTitle') : t('rooms.emptyTitle')}
                </h3>
                {isFiltered ? null : (
                  <p className="mt-1 max-w-md text-[12.5px] leading-relaxed text-slate-300">
                    {t('rooms.emptyBody')}
                  </p>
                )}
              </div>
              {isFiltered ? (
                <button type="button" onClick={clearFilters} className="rw-btn rw-btn-primary min-h-10 shrink-0 px-5 text-xs">
                  {t('rooms.clearFilters')}
                </button>
              ) : (
                <div className="flex gap-2 sm:ml-auto sm:shrink-0">
                  <button type="button" onClick={onExploreAll} className="rw-btn rw-btn-primary min-h-10 flex-1 px-4 text-xs sm:flex-none">
                    <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('rooms.browseWorlds')}
                  </button>
                  <button type="button" onClick={onOpenStudio} className="rw-btn rw-btn-quiet min-h-10 flex-1 px-4 text-xs sm:flex-none">
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('rooms.hostRoom')}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredRooms.map((room) => (
                <RoomCard key={room.id} room={room} onOpen={onOpenRoom} />
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ── 02 Worlds ────────────────────────────────────────── */}
      <section id="story-worlds" className="scroll-mt-24 border-b border-line/60 py-9 lg:py-14">
        <div className="space-y-5">
          <SectionHeading
            index="02"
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
                          className="group flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left transition hover:bg-white/[0.04]"
                        >
                          <span className="w-6 shrink-0 text-[11px] tabular-nums text-slate-500">{String(idx + 1).padStart(2, '0')}</span>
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
                  onOpen={onOpenWorld}
                  onClose={() => setStoryPageIndex(null)}
                />
              )}
            </div>
          )}
        </div>
      </section>

      {/* ── 03 Communities ──────────────────────────────────── */}
      <section id="communities" className="scroll-mt-24 border-b border-line/60 py-9 lg:py-14">
        <div className="space-y-5">
          <SectionHeading
            index="03"
            eyebrow={t('home.communitiesEyebrow')}
            title={t('home.communitiesTitle')}
            subtitle={t('home.communitiesSubtitle')}
            action={(
              <button type="button" onClick={onOpenCommunities} className="rw-btn rw-btn-quiet min-h-10 px-4 text-xs">
                {t('home.viewAllCommunities')}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          />

          {communities.length === 0 && myCommunities.length === 0 ? (
            <div className="rw-glass flex flex-col gap-3 rounded-2xl px-4 py-4 sm:flex-row sm:items-center sm:gap-4">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-fuchsia-500/25 to-indigo-600/25 ring-1 ring-white/15">
                <Users className="h-5 w-5 text-fuchsia-200" aria-hidden="true" />
              </span>
              <div className="min-w-0 sm:flex-1">
                <h3 className="rw-display text-[1.15rem] leading-tight text-ivory">{t('home.communitiesEmptyTitle')}</h3>
                <p className="mt-1 max-w-lg text-[12.5px] leading-relaxed text-slate-300">
                  {t('home.communitiesEmptyBody')}
                </p>
              </div>
              <button type="button" onClick={onCreateCommunity} className="rw-btn rw-btn-primary min-h-10 shrink-0 px-5 text-xs">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {t('home.createCommunity')}
              </button>
            </div>
          ) : null}

          {joinedCommunities.length > 0 ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-300">{t('home.yourCommunities')}</h3>
                <button type="button" onClick={onOpenMyCommunities} className="text-[11px] font-semibold text-fuchsia-200 transition hover:text-fuchsia-100">
                  {t('nav.myCommunities')}
                </button>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {joinedCommunities.map((community) => (
                  <HomeCommunityCard key={community.id} community={community} onOpen={onOpenCommunity} />
                ))}
              </div>
            </div>
          ) : null}

          {recommendedCommunities.length > 0 ? (
            <div className="space-y-3">
              <h3 className="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-300">{t('home.discoverCommunities')}</h3>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {recommendedCommunities.map((community) => (
                  <HomeCommunityCard key={community.id} community={community} onOpen={onOpenCommunity} />
                ))}
              </div>
            </div>
          ) : null}

          {upcomingEvents.length > 0 ? (
            <div className="space-y-2">
              <h3 className="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-300">{t('home.upcomingEvents')}</h3>
              <ul className="grid gap-2 sm:grid-cols-2">
                {upcomingEvents.slice(0, 3).map((event) => (
                  <li key={event.id}>
                    <button
                      type="button"
                      onClick={() => onOpenCommunity(event.community_id)}
                      className="rw-card-inset flex w-full items-center justify-between gap-3 p-3 text-left transition hover:border-fuchsia-400/30"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-semibold text-ivory">{event.title}</span>
                        <span className="block truncate text-[11px] text-slate-400">
                          {event.community_name ? `${event.community_name} · ` : ''}{formatDateTime(event.starts_at)}
                        </span>
                      </span>
                      <span className="rw-badge shrink-0 border border-white/10 bg-white/[0.05] text-slate-200">
                        {event.status === 'live' ? t('events.live') : t('events.scheduled')}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </section>

      {/* ── 04 Games & activities ───────────────────────────── */}
      <section id="games" className="scroll-mt-24 border-b border-line/60 py-9 lg:py-14">
        <div className="space-y-5">
          <SectionHeading
            index="04"
            eyebrow={t('home.gamesEyebrow')}
            title={t('home.gamesTitle')}
            subtitle={t('home.gamesSubtitle')}
            action={(
              <button type="button" onClick={onOpenGames} className="rw-btn rw-btn-quiet min-h-10 px-4 text-xs">
                {t('home.openGames')}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          />

          {activities.length === 0 ? (
            <p className="rw-card-inset px-6 py-8 text-center text-xs text-slate-300">{t('home.gamesEmpty')}</p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {activities.slice(0, 3).map((activity) => (
                <button
                  key={activity.id}
                  type="button"
                  onClick={onOpenGames}
                  className="rw-card rw-card-lift flex h-full flex-col gap-2 p-5 text-left"
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-fuchsia-500/25 to-indigo-600/25 ring-1 ring-white/15">
                      <Trophy className="h-4 w-4 text-fuchsia-200" aria-hidden="true" />
                    </span>
                    <span className="rw-badge border border-white/10 bg-white/[0.04] text-slate-300">
                      {t(ACTIVITY_KIND_KEYS[activity.kind] || 'games.kindQuiz')}
                    </span>
                  </span>
                  <span className="rw-display block text-[1.25rem] leading-tight text-ivory">{activity.title}</span>
                  <span className="block text-[13px] leading-relaxed text-slate-300 line-clamp-2">{activity.description}</span>
                  <span className="mt-auto pt-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                    {t('games.roundCount', { count: activity.round_count })}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ── 05 How it works ─────────────────────────────────── */}
      <section id="how" className="scroll-mt-24 border-b border-line/60 py-9 lg:py-14">
        <div className="space-y-5">
          <SectionHeading
            index="05"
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

      {/* ── 04 Recaps ───────────────────────────────────────── */}
      {recaps.length > 0 ? (
        <section className="border-b border-line/60 py-9 lg:py-14">
          <div className="space-y-5">
            <SectionHeading
              index="06"
              eyebrow={t('landing.recapTag')}
              title={t('landing.recentEpisodes')}
              action={(
                <button type="button" onClick={onExploreAll} className="rw-btn rw-btn-quiet min-h-10 px-4 text-xs">
                  {t('rooms.seeAll')}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            />

            <div className="grid gap-3 lg:grid-cols-2">
              {recaps.map((room) => (
                <button
                  key={room.id}
                  type="button"
                  onClick={() => onOpenRoom(room.id)}
                  className="rw-card rw-card-lift group flex items-stretch gap-3 overflow-hidden p-2.5 text-left"
                >
                  <span className="relative h-[4.5rem] w-[4.5rem] shrink-0 overflow-hidden rounded-xl" style={{ background: room.theme?.backdrop_gradient }}>
                    {room.theme?.slug ? (
                      <img
                        src={getWorldArtUrl(room.theme.slug)}
                        alt=""
                        loading="lazy"
                        onError={(e) => { e.currentTarget.style.display = 'none'; }}
                        className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.05]"
                      />
                    ) : null}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col justify-center gap-1">
                    <span className="block text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400">
                      {room.theme?.category}
                      {room.duration_minutes ? ` · ${t('rooms.durationShort', { mins: room.duration_minutes })}` : ''}
                    </span>
                    <span className="rw-display block text-[1.15rem] leading-tight text-ivory line-clamp-1">{room.title}</span>
                    {recapLine(room) ? (
                      <span className="block truncate text-[13px] text-slate-300">{recapLine(room)}</span>
                    ) : null}
                    <span className="mt-0.5 inline-flex items-center gap-1 text-[12px] font-bold uppercase tracking-[0.1em] text-fuchsia-300">
                      {t('landing.readRecap')}
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {/* ── 07 Safety ───────────────────────────────────────── */}
      <section className="border-b border-line/60 py-9 lg:py-12">
        <div className="space-y-5">
          <SectionHeading
            index="07"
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

      {/* ── 08 Host CTA ─────────────────────────────────────── */}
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
              <li><a href="#live-rooms" className="inline-flex min-h-9 items-center transition hover:text-white">{t('nav.liveRooms')}</a></li>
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
