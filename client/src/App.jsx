import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight, Bell, Bot, ChevronDown, ChevronLeft, ChevronRight, Clock, Globe,
  Compass, Crown, Eye, Flag, Headphones, Home, LayoutGrid, LogOut, MessageCircle,
  MoreHorizontal, Plus, Search, Shield, ShieldCheck, Sparkles, Theater, UserRound,
  Users, Wallet
} from 'lucide-react';
import { apiFetch, getStoredToken, resolveMediaUrl, setStoredToken } from './api';
import { useI18n } from './i18n/I18nProvider.jsx';
import { AuthModal } from './components/AuthModal';
import { RoomView } from './components/RoomView';
import { ReportModal } from './components/ReportModal';
import { AdminPanel } from './components/AdminPanel';
import { NotificationPreferences } from './components/NotificationPreferences';
import { ReferralAffiliate } from './components/ReferralAffiliate';
import { ThemePreviewModal } from './components/ThemePreviewModal';
import { ProfileView } from './components/ProfileView';

const AI_WORLD_SLUGS = new Set([
  'midnight-train', 'late-night-cab', 'office-overtime', 'wedding-guest',
  'monsoon-cafe', 'haunted-haveli', 'hotel-reception', 'college-reunion',
  'airport-encounter', 'mountain-resort', 'rainy-bus-stop', 'rooftop-party',
  'film-set-backstage', 'bookstore-crush', 'cruise-deck', 'cozy-homestay'
]);
export function getWorldArtUrl(slug) {
  if (!slug) return '';
  return `/worlds/${slug}.${AI_WORLD_SLUGS.has(slug) ? 'jpg' : 'svg'}?v=7`;
}

export default function App() {
  const [nav, setNav] = useState('lobby'); // lobby | characters | studio | safety | admin | notifications | referrals | theme-detail
  const [selectedThemeIdRoute, setSelectedThemeIdRoute] = useState(null);
  const [roomSearchQuery, setRoomSearchQuery] = useState('');
  const {
    t, appLanguage, setAppLanguage, isComplete, registry, messages,
    formatCurrency, formatNumber, formatDateTime
  } = useI18n();
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  const [characters, setCharacters] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [endedRooms, setEndedRooms] = useState([]);
  const [themes, setThemes] = useState([]);
  const [publicStatus, setPublicStatus] = useState('loading');
  const [activeRoomId, setActiveRoomId] = useState(null);
  const roomReturnScrollYRef = useRef(0);
  const roomReturnPendingRef = useRef(false);
  const previousRoomIdRef = useRef(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState(null);
  const [previewTheme, setPreviewTheme] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [myReports, setMyReports] = useState([]);
  const [ledger, setLedger] = useState(null);
  const [systemStatus, setSystemStatus] = useState({ payment_mode: 'disabled', media_uploads_enabled: false });
  const [toast, setToast] = useState('');

  // Discovery controls
  const [activeLobbySection, setActiveLobbySection] = useState('rooms');
  const [roomCategoryFilter, setRoomCategoryFilter] = useState('All');
  const [worldCategoryFilter, setWorldCategoryFilter] = useState('All');
  const [showAllThemesGrid, setShowAllThemesGrid] = useState(false);
  const [showAllMobileRooms, setShowAllMobileRooms] = useState(false);
  const [focusMobileSearchAfterNavigation, setFocusMobileSearchAfterNavigation] = useState(false);
  const worldsCarouselRef = useRef(null);

  useEffect(() => {
    if (activeRoomId && !previousRoomIdRef.current) {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    } else if (!activeRoomId && previousRoomIdRef.current) {
      roomReturnPendingRef.current = true;
    }
    previousRoomIdRef.current = activeRoomId;
  }, [activeRoomId]);

  useEffect(() => {
    if (!activeRoomId && roomReturnPendingRef.current && publicStatus !== 'loading') {
      window.scrollTo({ top: roomReturnScrollYRef.current, left: 0, behavior: 'instant' });
      roomReturnPendingRef.current = false;
    }
  }, [activeRoomId, publicStatus]);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [nav]);

  // Character form
  const [newCharName, setNewCharName] = useState('');
  const [newCharBio, setNewCharBio] = useState('');
  const [newCharPersonality, setNewCharPersonality] = useState('');

  // Room creation form
  const [selectedThemeId, setSelectedThemeId] = useState('');
  const [masterCharName, setMasterCharName] = useState('');
  const [roomTitle, setRoomTitle] = useState('');
  const [roomDuration, setRoomDuration] = useState(30);
  const [castPrice, setCastPrice] = useState(49);
  const [spectatorPrice, setSpectatorPrice] = useState(19);
  const [spectatorAccess, setSpectatorAccess] = useState('open_preview');

  // Custom theme form
  const [showThemeCreator, setShowThemeCreator] = useState(false);
  const [customThemeTitle, setCustomThemeTitle] = useState('');
  const [customThemeCategory, setCustomThemeCategory] = useState(() => t('studio.defaultThemeCategory'));
  const [customThemeDesc, setCustomThemeDesc] = useState('');
  const [customThemePrompt, setCustomThemePrompt] = useState('');
  const [customRolesCsv, setCustomRolesCsv] = useState(() => t('studio.defaultThemeRoles'));

  // Master KYC form
  const [kycPan, setKycPan] = useState('');
  const [kycBank, setKycBank] = useState('');
  const [kycIfsc, setKycIfsc] = useState('');

  function flash(msg) {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  }

  const paymentsEnabled = systemStatus.payment_mode !== 'disabled';
  const mediaUploadsEnabled = Boolean(systemStatus.media_uploads_enabled);
  const mobileBottomNavVisible = !activeRoomId && nav === 'lobby';
  const mobileLanguages = registry.filter((language) => Boolean(messages[language.code]?._meta?.complete));
  const languageFlags = {
    en: '🇬🇧', hi: '🇮🇳', bn: '🇧🇩', de: '🇩🇪', es: '🇪🇸', fr: '🇫🇷',
    id: '🇮🇩', ja: '🇯🇵', ko: '🇰🇷', 'pt-BR': '🇧🇷', ar: '🇸🇦', ta: '🇮🇳'
  };

  const loadPublic = useCallback(async () => {
    setPublicStatus('loading');
    try {
      const [liveRes, endedRes, themesRes, healthRes] = await Promise.all([
        apiFetch('/api/rooms?status=live'),
        apiFetch('/api/rooms?status=ended'),
        apiFetch('/api/themes'),
        apiFetch('/api/health').catch(() => null)
      ]);
      setRooms(liveRes.rooms || []);
      setEndedRooms(endedRes.rooms || []);
      setThemes(themesRes.themes || []);
      if (healthRes) setSystemStatus(healthRes);
      setSelectedThemeId((current) => current || (themesRes.themes?.length ? String(themesRes.themes[0].id) : ''));
      setPublicStatus('ready');
    } catch (error) {
      console.error('Failed to load public rooms and themes.', error);
      setPublicStatus('error');
    }
  }, []);

  useEffect(() => {
    const updateActiveLobbySection = () => {
      const worldsSection = document.getElementById(
        window.innerWidth < 640 ? 'mobile-story-worlds' : 'story-worlds'
      );
      const nextSection = worldsSection && worldsSection.getBoundingClientRect().top <= 140 ? 'worlds' : 'rooms';
      setActiveLobbySection((current) => current === nextSection ? current : nextSection);
    };
    window.addEventListener('scroll', updateActiveLobbySection, { passive: true });
    window.addEventListener('resize', updateActiveLobbySection);
    updateActiveLobbySection();
    return () => {
      window.removeEventListener('scroll', updateActiveLobbySection);
      window.removeEventListener('resize', updateActiveLobbySection);
    };
  }, []);

  useEffect(() => {
    if (!focusMobileSearchAfterNavigation || activeRoomId || nav !== 'lobby') return;
    document.getElementById('mobile-room-search')?.focus();
    setFocusMobileSearchAfterNavigation(false);
  }, [focusMobileSearchAfterNavigation, activeRoomId, nav]);

  const loadAccount = useCallback(async () => {
    if (!getStoredToken()) {
      setCurrentUser(null);
      setCharacters([]);
      return;
    }
    try {
      const meRes = await apiFetch('/api/auth/me');
      setCurrentUser(meRes.user);
      const [charRes, notifRes, rptRes] = await Promise.all([
        apiFetch('/api/characters'),
        apiFetch('/api/auth/notifications'),
        apiFetch('/api/reports/my-reports')
      ]);
      setCharacters(charRes.characters || []);
      setNotifications(notifRes.notifications || []);
      setMyReports(rptRes.reports || []);

      if (meRes.user.role === 'master' || meRes.user.role === 'admin') {
        const ledRes = await apiFetch('/api/payments/creator-ledger');
        setLedger(ledRes);
      }
    } catch {
      setStoredToken('');
      setCurrentUser(null);
    }
  }, []);

  useEffect(() => {
    loadPublic();
    const params = new URLSearchParams(window.location.search);
    const bypassToken = params.get('bypass_token');
    if (bypassToken) {
      params.delete('bypass_token');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
      apiFetch('/api/auth/bypass-login', {
        method: 'POST',
        body: JSON.stringify({ bypass_token: bypassToken })
      })
        .then((res) => {
          setStoredToken(res.token);
          flash(res.bypass_label ? `Signed in: ${res.bypass_label}` : 'Signed in via bypass link');
          return loadAccount();
        })
        .catch((err) => {
          flash(err.message || 'Bypass login failed');
          loadAccount();
        });
    } else {
      loadAccount();
    }
  }, [loadPublic, loadAccount]);

  const roomCategories = useMemo(() => {
    const cats = new Set(rooms.map((r) => r.theme?.category).filter(Boolean));
    return ['All', ...cats];
  }, [rooms]);

  const filteredRooms = useMemo(() => {
    const q = roomSearchQuery.trim().toLowerCase();
    return rooms.filter((r) => {
      const matchesCategory = roomCategoryFilter === 'All' || r.theme?.category === roomCategoryFilter;
      if (!matchesCategory) return false;
      if (!q) return true;
      const haystack = [
        r.title, r.code, r.description, r.theme?.title, r.theme?.category, r.master?.display_name, r.master?.username
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }, [rooms, roomCategoryFilter, roomSearchQuery]);

  const selectedThemeRoute = useMemo(
    () => themes.find((th) => String(th.id) === String(selectedThemeIdRoute)) || null,
    [themes, selectedThemeIdRoute]
  );

  const worldCategories = useMemo(() => {
    const cats = new Set(themes.map((th) => th.category).filter(Boolean));
    return ['All', ...cats];
  }, [themes]);

  const filteredThemes = useMemo(() => {
    if (worldCategoryFilter === 'All') return themes;
    return themes.filter((th) => th.category === worldCategoryFilter);
  }, [themes, worldCategoryFilter]);

  const liveThemeSlugs = useMemo(
    () => new Set(rooms.map((r) => r.theme?.slug).filter(Boolean)),
    [rooms]
  );

  const visibleThemes = useMemo(() => {
    if (showAllThemesGrid) return filteredThemes;
    if (worldCategoryFilter === 'All' && liveThemeSlugs.size > 0) {
      const nonLive = filteredThemes.filter((th) => !liveThemeSlugs.has(th.slug));
      const live = filteredThemes.filter((th) => liveThemeSlugs.has(th.slug));
      return [...nonLive, ...live].slice(0, 6);
    }
    return filteredThemes.slice(0, 6);
  }, [filteredThemes, showAllThemesGrid, worldCategoryFilter, liveThemeSlugs]);

  const featuredMasters = useMemo(() => {
    const map = new Map();
    for (const r of rooms) {
      if (r.master && !map.has(r.master.id)) {
        map.set(r.master.id, { ...r.master, activeRoom: r });
      }
    }
    return [...map.values()];
  }, [rooms]);

  const spotlightRoom = rooms[0] || null;

  const liveGridRooms = useMemo(() => {
    if (!roomSearchQuery.trim() && roomCategoryFilter === 'All' && spotlightRoom) {
      return filteredRooms.filter((r) => r.id !== spotlightRoom.id);
    }
    return filteredRooms;
  }, [filteredRooms, spotlightRoom, roomSearchQuery, roomCategoryFilter]);

  const uniqueEndedRooms = useMemo(() => {
    const seen = new Set();
    const deduped = [];
    for (const r of endedRooms) {
      const key = r.theme?.slug || (r.title || '').trim().toLowerCase() || String(r.id);
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push(r);
      }
    }
    const nonLive = deduped.filter((r) => !liveThemeSlugs.has(r.theme?.slug));
    const live = deduped.filter((r) => liveThemeSlugs.has(r.theme?.slug));
    return [...nonLive, ...live].slice(0, 6);
  }, [endedRooms, liveThemeSlugs]);

  function scrollToSection(sectionId) {
    setActiveRoomId(null);
    setNav('lobby');
    setActiveLobbySection(sectionId === 'story-worlds' ? 'worlds' : 'rooms');
    const targetId = window.innerWidth < 640
      ? sectionId === 'story-worlds' ? 'mobile-story-worlds' : 'mobile-live-rooms'
      : sectionId;
    setTimeout(() => {
      document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }

  function openRoom(roomId) {
    roomReturnScrollYRef.current = window.scrollY;
    roomReturnPendingRef.current = false;
    setActiveRoomId(roomId);
  }

  function scrollCarousel(direction) {
    const el = worldsCarouselRef.current;
    if (!el) return;
    const step = Math.max(300, el.clientWidth * 0.78);
    el.scrollBy({ left: direction === 'next' ? step : -step, behavior: 'smooth' });
  }

  async function handleCreateCharacter(e) {
    e.preventDefault();
    try {
      await apiFetch('/api/characters', {
        method: 'POST',
        body: JSON.stringify({ name: newCharName, bio: newCharBio, personality: newCharPersonality })
      });
      setNewCharName('');
      setNewCharBio('');
      setNewCharPersonality('');
      flash(t('chars.createdToast'));
      loadAccount();
    } catch (err) {
      flash(err.message);
    }
  }

  async function handleCreateRoom(e) {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({
          theme_id: Number(selectedThemeId),
          master_character_name: masterCharName.trim() || undefined,
          title: roomTitle || undefined,
          duration_minutes: Number(roomDuration),
          cast_price_inr: Number(castPrice),
          spectator_price_inr: Number(spectatorPrice),
          spectator_access: spectatorAccess
        })
      });
      flash(t('studio.roomStartedToast'));
      setRoomTitle('');
      await loadPublic();
      openRoom(res.room.id);
    } catch (err) {
      flash(err.message);
    }
  }

  async function handleCreateCustomTheme(e) {
    e.preventDefault();
    try {
      const roles = customRolesCsv.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 5);
      const res = await apiFetch('/api/themes', {
        method: 'POST',
        body: JSON.stringify({
          title: customThemeTitle,
          category: customThemeCategory,
          description: customThemeDesc,
          opening_prompt: customThemePrompt,
          roles
        })
      });
      setShowThemeCreator(false);
      setCustomThemeTitle('');
      setCustomThemeDesc('');
      setCustomThemePrompt('');
      await loadPublic();
      setSelectedThemeId(String(res.theme.id));
      flash(t('studio.themeAddedToast'));
    } catch (err) {
      flash(err.message);
    }
  }

  async function handleSubmitKyc(e) {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/auth/master-kyc', {
        method: 'POST',
        body: JSON.stringify({ pan: kycPan, bank_account: kycBank, ifsc: kycIfsc })
      });
      setCurrentUser(res.user);
      flash(t('studio.kycSubmittedToast'));
      loadAccount();
    } catch (err) {
      flash(err.message);
    }
  }

  function logout() {
    setStoredToken('');
    setCurrentUser(null);
    setCharacters([]);
    setLedger(null);
    setActiveRoomId(null);
    setNav('lobby');
  }

  return (
    <div className={`min-h-screen overflow-x-clip text-slate-100 ${mobileBottomNavVisible ? 'pb-[calc(9rem+env(safe-area-inset-bottom))] md:pb-0' : 'pb-0'}`}>
      {/* Polished Glassmorphic Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#07040f]/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8 py-3.5">
          <button
            onClick={() => { setActiveRoomId(null); setNav('lobby'); setActiveLobbySection('rooms'); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
            className="flex items-center gap-3 text-left group"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-fuchsia-600 via-purple-600 to-indigo-600 shadow-lg shadow-fuchsia-600/25 ring-1 ring-white/20 transition group-hover:scale-105">
              <Theater className="h-5 w-5 text-white" />
            </div>
            <div className="text-base font-extrabold tracking-tight text-white">{t('app.name')}</div>
          </button>

          {/* Desktop Navigation */}
          <nav className="hidden md:flex items-center gap-1 rounded-full border border-white/[0.08] bg-white/[0.03] p-1 text-xs">
            <button
              onClick={() => { setActiveRoomId(null); setNav('lobby'); scrollToSection('live-rooms'); }}
              aria-current={nav === 'lobby' && !activeRoomId && activeLobbySection === 'rooms' ? 'location' : undefined}
              className={`rounded-full px-3.5 py-1.5 font-semibold transition ${nav === 'lobby' && !activeRoomId && activeLobbySection === 'rooms' ? 'bg-gradient-to-r from-fuchsia-600 to-indigo-600 text-white shadow-sm' : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'}`}
            >
              {t('nav.liveRooms')}
            </button>
            <button
              onClick={() => { setActiveRoomId(null); setNav('lobby'); scrollToSection('story-worlds'); }}
              aria-current={nav === 'lobby' && !activeRoomId && activeLobbySection === 'worlds' ? 'location' : undefined}
              className={`rounded-full px-3.5 py-1.5 font-semibold transition ${nav === 'lobby' && !activeRoomId && activeLobbySection === 'worlds' ? 'bg-gradient-to-r from-fuchsia-600 to-indigo-600 text-white shadow-sm' : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'}`}
            >
              {t('nav.exploreWorlds')}
            </button>
            <label
              className="ml-1 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.02] px-2.5 py-1 text-slate-300"
              title={!isComplete ? t('lang.incomplete') : t('lang.complete')}
            >
              <Globe className="h-3.5 w-3.5 text-fuchsia-300" />
              <select
                aria-label={t('nav.language')}
                value={appLanguage}
                onChange={(e) => setAppLanguage(e.target.value)}
                className="bg-transparent text-xs text-slate-200 outline-none max-w-[10.5rem]"
              >
                {registry.map((l) => {
                  const complete = Boolean(messages[l.code]?._meta?.complete);
                  return (
                    <option
                      key={l.code}
                      value={l.code}
                      disabled={!complete}
                      className="bg-slate-900 text-slate-200 disabled:text-slate-500"
                    >
                      {complete ? l.label : `${l.label} (${t('lang.comingSoonShort')})`}
                    </option>
                  );
                })}
              </select>
            </label>
          </nav>

          {/* Right Auth Action / Profile */}
          <div className="flex items-center gap-2.5 relative">
            <button
              type="button"
              onClick={() => {
                setFocusMobileSearchAfterNavigation(true);
                scrollToSection('live-rooms');
              }}
              aria-label={t('rooms.search')}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-slate-300 sm:hidden"
            >
              <Search className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (!currentUser) {
                  setAuthOpen(true);
                  return;
                }
                setActiveRoomId(null);
                setNav('notifications');
              }}
              aria-label={t('menu.notifications')}
              className="relative flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-fuchsia-200 sm:hidden"
            >
              <Bell className="h-4 w-4" />
              {notifications.length > 0 && <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-fuchsia-400" />}
            </button>
            {currentUser ? (
              <div className="relative">
                <button
                  onClick={() => setProfileMenuOpen((v) => !v)}
                  className="flex items-center gap-2.5 rounded-full border border-white/10 bg-white/[0.04] pl-3 pr-2 py-1 hover:bg-white/[0.08] transition"
                >
                  <div className="hidden lg:block text-right">
                    <div className="text-xs font-semibold text-white">@{currentUser.username}</div>
                    <div className="text-[10px] font-medium uppercase tracking-wider text-fuchsia-300">{currentUser.role}</div>
                  </div>
                  <img src={resolveMediaUrl(currentUser.avatar_url)} alt="" className="h-8 w-8 rounded-full object-cover bg-slate-800 ring-1 ring-white/20" />
                  <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                </button>
                {profileMenuOpen && (
                  <div className="absolute right-0 mt-2 w-64 rounded-2xl border border-white/10 bg-[#120a20]/95 backdrop-blur-xl shadow-2xl p-2 z-50 text-xs">
                    <div className="px-3 py-2 border-b border-white/10 mb-1">
                      <div className="font-semibold text-white">@{currentUser.username}</div>
                      <div className="text-[11px] text-slate-400 capitalize">{t('menu.account', { role: currentUser.role })}</div>
                    </div>
                    <button onClick={() => { setActiveRoomId(null); setNav('profile'); setProfileMenuOpen(false); }} className="min-h-10 w-full text-left rounded-lg px-3 py-2 font-medium text-fuchsia-200 hover:bg-fuchsia-500/10">My Profile & Photo</button>
                    <button onClick={() => { setActiveRoomId(null); setNav('characters'); setProfileMenuOpen(false); }} className="min-h-10 w-full text-left rounded-lg px-3 py-2 text-slate-200 hover:bg-white/[0.06]">{t('menu.characters')}</button>
                    <button onClick={() => { setActiveRoomId(null); setNav('studio'); setProfileMenuOpen(false); }} className="min-h-10 w-full text-left rounded-lg px-3 py-2 text-slate-200 hover:bg-white/[0.06]">{t('menu.masterStudio')}</button>
                    {currentUser.role === 'admin' && (
                      <button onClick={() => { setActiveRoomId(null); setNav('admin'); setProfileMenuOpen(false); }} className="min-h-10 w-full text-left rounded-lg px-3 py-2 text-amber-200 hover:bg-amber-500/10">{t('menu.adminPanel')}</button>
                    )}
                    <button onClick={() => { setActiveRoomId(null); setNav('notifications'); setProfileMenuOpen(false); }} className="min-h-10 w-full text-left rounded-lg px-3 py-2 text-slate-200 hover:bg-white/[0.06]">{t('menu.notifications')}</button>
                    <button onClick={() => { setActiveRoomId(null); setNav('referrals'); setProfileMenuOpen(false); }} className="min-h-10 w-full text-left rounded-lg px-3 py-2 text-slate-200 hover:bg-white/[0.06]">{t('menu.referrals')}</button>
                    <button onClick={() => { setActiveRoomId(null); setNav('safety'); setProfileMenuOpen(false); }} className="min-h-10 w-full text-left rounded-lg px-3 py-2 text-slate-200 hover:bg-white/[0.06]">{t('menu.safety')}</button>
                    <button onClick={() => { setProfileMenuOpen(false); logout(); }} className="min-h-10 w-full text-left rounded-lg px-3 py-2 text-rose-300 hover:bg-rose-500/10 mt-1">{t('menu.signOut')}</button>
                  </div>
                )}
              </div>
            ) : (
              <button
                onClick={() => setAuthOpen(true)}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-gradient-to-r from-fuchsia-600 to-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-fuchsia-600/25 ring-1 ring-white/15 transition hover:brightness-110 active:scale-[0.98]"
              >
                {t('nav.loginJoin')}
              </button>
            )}
          </div>
        </div>
        {!isComplete && (
          <div className="border-t border-white/[0.06] bg-amber-500/10 px-4 py-1 text-center text-[11px] text-amber-200">
            {t('lang.incomplete')}
          </div>
        )}
      </header>

      {toast && (
        <div className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] md:bottom-6 right-4 z-50 rounded-xl border border-fuchsia-500/40 bg-slate-900/95 px-4 py-2.5 text-xs font-medium text-white shadow-2xl backdrop-blur-md">
          {toast}
        </div>
      )}

      {/* Main Container */}
      <main className={`mx-auto w-full max-w-7xl min-w-0 px-4 sm:px-6 lg:px-8 ${activeRoomId ? 'pt-2 pb-0' : 'pt-6 sm:pt-8 pb-12'}`}>
        {activeRoomId ? (
          <RoomView
            roomId={activeRoomId}
            currentUser={currentUser}
            characters={characters}
            paymentsEnabled={paymentsEnabled}
            mediaUploadsEnabled={mediaUploadsEnabled}
            onBack={() => {
              setActiveRoomId(null);
              loadPublic();
            }}
            onOpenReport={(target) => setReportTarget(target)}
            onRequireAuth={() => setAuthOpen(true)}
          />
        ) : nav === 'lobby' ? (
          <div className="min-w-0">
            {/* Focused phone layout; the full desktop lobby stays intact below. */}
            <div className="sm:hidden -mx-4 -mt-2 min-h-[calc(100dvh-4rem)] overflow-hidden bg-[#0b0715] pb-5">
              <section id="mobile-live-rooms" className="scroll-mt-20 px-4 pb-6 pt-3">
                <div className="mb-4 flex items-end justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-fuchsia-300">
                      {t('rooms.onAirEyebrow')}
                    </p>
                    <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-white">
                      {t('rooms.headingLiveNow')}
                    </h1>
                  </div>
                  <span className="mb-1 inline-flex shrink-0 items-center gap-1.5 rounded-full border border-fuchsia-400/20 bg-fuchsia-500/10 px-2.5 py-1 text-[11px] font-semibold text-fuchsia-200">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-fuchsia-400" />
                    {rooms.length} {t('common.live')}
                  </span>
                </div>

                <label className="mb-3 flex min-h-11 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-slate-400 focus-within:border-fuchsia-400/50">
                  <Search className="h-4 w-4 shrink-0" />
                  <input
                    id="mobile-room-search"
                    aria-label={t('rooms.search')}
                    value={roomSearchQuery}
                    onChange={(event) => setRoomSearchQuery(event.target.value)}
                    placeholder={t('rooms.search')}
                    className="min-w-0 flex-1 bg-transparent text-xs text-white outline-none placeholder:text-slate-500"
                  />
                </label>

                <div className="no-scrollbar -mx-4 mb-3 flex gap-1.5 overflow-x-auto px-4 pb-1">
                  {roomCategories.map((category) => (
                    <button
                      key={category}
                      type="button"
                      onClick={() => setRoomCategoryFilter(category)}
                      aria-pressed={roomCategoryFilter === category}
                      className={`min-h-8 shrink-0 rounded-full border px-3 text-[10px] font-semibold ${
                        roomCategoryFilter === category
                          ? 'border-fuchsia-400/40 bg-fuchsia-500/20 text-fuchsia-100'
                          : 'border-white/10 bg-white/[0.03] text-slate-400'
                      }`}
                    >
                      {category === 'All' ? t('rooms.filterAll') : category}
                    </button>
                  ))}
                </div>

                {publicStatus === 'loading' && rooms.length === 0 ? (
                  <div role="status" className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 text-center text-xs text-slate-400">
                    {t('landing.loadingFeatured')}
                  </div>
                ) : publicStatus === 'error' ? (
                  <div role="alert" className="rounded-2xl border border-rose-400/20 bg-rose-950/20 p-5 text-center text-xs text-rose-100">
                    <p>{t('landing.loadError')}</p>
                    <button onClick={loadPublic} className="mt-3 font-semibold text-fuchsia-300">{t('common.refresh')}</button>
                  </div>
                ) : filteredRooms.length ? (
                  <div className="space-y-3">
                    {(showAllMobileRooms ? filteredRooms : filteredRooms.slice(0, 3)).map((room, index) => {
                      const participants = (room.seats || []).filter((seat) => seat.occupant_type !== 'empty');
                      const openSeats = Math.max(0, 5 - Number(room.occupied_participant_seats || 0));
                      return (
                        <button
                          key={room.id}
                          type="button"
                          onClick={() => openRoom(room.id)}
                          className={`group flex w-full items-center gap-3 rounded-2xl border bg-[#110d1d] p-2.5 text-left shadow-lg transition active:scale-[0.99] ${
                            index === 0 ? 'border-fuchsia-500/70 shadow-fuchsia-950/20' : 'border-indigo-500/40'
                          }`}
                        >
                          <div
                            className="relative h-[5.25rem] w-[5.25rem] shrink-0 overflow-hidden rounded-xl bg-slate-800"
                            style={{ background: room.theme?.backdrop_gradient }}
                          >
                            {room.theme?.slug && (
                              <img
                                src={getWorldArtUrl(room.theme.slug)}
                                alt=""
                                onError={(event) => { event.currentTarget.style.display = 'none'; }}
                                className="h-full w-full object-cover"
                              />
                            )}
                            <span className="absolute left-1.5 top-1.5 rounded-full bg-fuchsia-600 px-1.5 py-0.5 text-[8px] font-extrabold uppercase tracking-wide text-white">
                              {t('common.live')}
                            </span>
                          </div>
                          <div className="min-w-0 flex-1">
                            <h2 className="truncate text-sm font-bold text-white">{room.title}</h2>
                            <p className="mt-1 truncate text-[10px] font-medium text-fuchsia-300">
                              {room.theme?.category || t('rooms.storyMasterPill')} · {openSeats}/5
                            </p>
                            <div className="mt-2 flex items-center justify-between gap-2">
                              <div className="flex items-center -space-x-2">
                                {participants.slice(0, 5).map((seat) => (
                                  <img
                                    key={seat.id}
                                    src={seat.character_avatar_snapshot || seat.role_avatar}
                                    alt=""
                                    className="h-7 w-7 rounded-full border-2 border-[#110d1d] bg-slate-800 object-cover"
                                  />
                                ))}
                                {participants.length === 0 && (
                                  <img src={room.master?.avatar_url} alt="" className="h-7 w-7 rounded-full border-2 border-[#110d1d] bg-slate-800 object-cover" />
                                )}
                              </div>
                              <ArrowRight className="h-4 w-4 shrink-0 text-fuchsia-300 transition group-hover:translate-x-0.5" />
                            </div>
                          </div>
                        </button>
                      );
                    })}
                    {filteredRooms.length > 3 && (
                      <button
                        onClick={() => setShowAllMobileRooms((showAll) => !showAll)}
                        className="w-full py-1 text-center text-xs font-semibold text-fuchsia-300"
                      >
                        {showAllMobileRooms ? t('worlds.carouselView') : `${t('worlds.viewAllShort')} · ${filteredRooms.length}`}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 text-center text-xs text-slate-400">
                    {roomSearchQuery.trim() ? t('rooms.noMatch') : t('rooms.noLiveRooms')}
                    <button onClick={() => scrollToSection('story-worlds')} className="mt-2 block w-full font-semibold text-fuchsia-300">
                      {t('hero.explore')}
                    </button>
                  </div>
                )}
              </section>

              <section id="mobile-story-worlds" className="scroll-mt-20 border-t border-white/[0.06] px-4 py-5">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-lg font-extrabold text-white">{t('worlds.title')}</h2>
                  <button
                    onClick={() => setShowAllThemesGrid((showAll) => !showAll)}
                    className="text-xs font-semibold text-fuchsia-300"
                  >
                    {showAllThemesGrid ? t('worlds.carouselView') : t('worlds.viewAllShort')}
                  </button>
                </div>
                {themes.length ? (
                  <div className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1">
                    {(showAllThemesGrid ? themes : themes.slice(0, 8)).map((theme) => (
                      <button
                        key={theme.id}
                        type="button"
                        onClick={() => { setSelectedThemeIdRoute(theme.id); setNav('theme-detail'); setActiveRoomId(null); }}
                        className="relative h-32 w-[8.75rem] shrink-0 snap-start overflow-hidden rounded-2xl border border-white/15 bg-slate-900 text-left shadow-lg"
                        style={{ background: theme.backdrop_gradient }}
                      >
                        {theme.slug && (
                          <img
                            src={getWorldArtUrl(theme.slug)}
                            alt=""
                            onError={(event) => { event.currentTarget.style.display = 'none'; }}
                            className="absolute inset-0 h-full w-full object-cover"
                          />
                        )}
                        <span className="absolute inset-0 bg-gradient-to-t from-[#090613] via-black/10 to-transparent" />
                        <span className="absolute inset-x-2 bottom-2">
                          <span className="block truncate text-xs font-bold text-white">{theme.title}</span>
                          <span className="mt-0.5 block truncate text-[9px] text-fuchsia-200">{theme.category}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="rounded-xl border border-white/10 bg-white/[0.03] p-4 text-xs text-slate-400">{t('landing.loadingFeatured')}</p>
                )}
              </section>

              <section className="border-t border-white/[0.06] px-4 py-5">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-lg font-extrabold text-white">{t('nav.language')}</h2>
                  <Globe className="h-4 w-4 text-fuchsia-300" />
                </div>
                <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
                  {mobileLanguages.map((language) => (
                    <button
                      key={language.code}
                      type="button"
                      aria-pressed={appLanguage === language.code}
                      onClick={() => setAppLanguage(language.code)}
                      className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold ${
                        appLanguage === language.code
                          ? 'border-fuchsia-400/70 bg-fuchsia-500/15 text-white'
                          : 'border-white/10 bg-white/[0.04] text-slate-300'
                      }`}
                    >
                      <span aria-hidden="true">{languageFlags[language.code] || '🌐'}</span>
                      <span>{language.code.split('-')[0].toUpperCase()}</span>
                    </button>
                  ))}
                </div>
              </section>

              <div className="mx-4 flex items-center justify-center gap-2 rounded-xl border border-indigo-400/20 bg-indigo-500/[0.07] px-3 py-2.5 text-center text-[10px] text-slate-300">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-fuchsia-300" />
                {t('footer.disclaimer')}
              </div>
            </div>

            <div className="hidden sm:block">
            {/* 1. OPEN CINEMATIC STAGE HERO + FEATURED LIVE ROOM */}
            <section className="relative isolate -mx-4 sm:-mx-6 lg:-mx-8 -mt-6 sm:-mt-8 px-4 sm:px-6 lg:px-8 pt-10 pb-14 sm:pt-14 sm:pb-16 overflow-hidden border-b border-white/[0.08] bg-[#090514]">
              <div className="absolute inset-0 -z-10">
                <img
                  src={getWorldArtUrl(spotlightRoom?.theme?.slug || 'midnight-train')}
                  alt=""
                  onError={(e) => { e.currentTarget.style.display = 'none'; }}
                  className="h-full w-full object-cover opacity-[0.28] scale-[1.03]"
                />
                <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,_rgba(192,38,211,0.28),_transparent_48%),radial-gradient(ellipse_at_bottom_right,_rgba(79,70,229,0.34),_transparent_52%)]" />
                <div className="absolute inset-0 bg-gradient-to-r from-[#07040f]/95 via-[#07040f]/72 to-[#07040f]/55" />
                <div className="absolute inset-0 bg-gradient-to-t from-[#07040f] via-transparent to-[#07040f]/35" />
              </div>
              <div className="relative mx-auto grid max-w-7xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
                {/* Hero Copy */}
                <div className="min-w-0 lg:col-span-6 space-y-6">
                  <div className="inline-flex items-center gap-2 rounded-full border border-fuchsia-400/30 bg-fuchsia-500/15 px-3.5 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-fuchsia-200">
                    <span className="h-1.5 w-1.5 rounded-full bg-fuchsia-400 animate-pulse" />
                    {t('landing.liveTag')}
                  </div>

                  <div className="space-y-4">
                    <h1 className="max-w-3xl text-4xl sm:text-5xl lg:text-[4rem] font-extrabold tracking-tight text-white leading-[1.02] [text-shadow:0_8px_30px_rgba(0,0,0,0.45)]">
                      {t('hero.title1')}
                    </h1>
                    <p className="max-w-xl text-base sm:text-lg text-slate-200/90 leading-relaxed">
                      {t('hero.desc')}
                    </p>
                    <div className="inline-flex flex-wrap items-center gap-2.5 rounded-2xl border border-emerald-400/30 bg-emerald-500/10 px-3.5 py-2 backdrop-blur-sm">
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-950 shadow-sm">
                        <Clock className="h-3 w-3 shrink-0" />
                        {t('hero.freeBadge')}
                      </span>
                      <span className="text-xs sm:text-sm font-semibold text-emerald-100">
                        {t('hero.freePreviewBanner')}
                      </span>
                    </div>
                  </div>

                  {/* Primary + Secondary CTAs */}
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      onClick={() => {
                        if (!currentUser) {
                          setAuthOpen(true);
                        } else if (spotlightRoom) {
                          openRoom(spotlightRoom.id);
                        } else {
                          scrollToSection('live-rooms');
                        }
                      }}
                      className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-fuchsia-600 to-indigo-600 px-6 py-3.5 text-sm font-bold text-white shadow-xl shadow-fuchsia-600/30 ring-1 ring-white/25 transition hover:brightness-110 active:scale-[0.98]"
                    >
                      {t('hero.start')}
                      <ArrowRight className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => scrollToSection('story-worlds')}
                      className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.05] px-5 py-3.5 text-sm font-semibold text-slate-100 transition hover:bg-white/[0.1] hover:border-white/25"
                    >
                      <Compass className="h-4 w-4 text-fuchsia-300" />
                      {t('hero.explore')}
                    </button>
                  </div>

                  {/* Clean Inline Feature Strip */}
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 pt-5 mt-1 border-t border-white/15 text-xs font-medium text-slate-200">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 text-amber-300 shrink-0" /> {t('hero.h0')}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Users className="h-3.5 w-3.5 text-fuchsia-300 shrink-0" /> {t('hero.h1')}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-300 shrink-0" /> {t('hero.h3')}
                    </span>
                  </div>
                </div>

                {/* Right Spotlight Stage Card (Distinct Elevated Frame) */}
                <div className="min-w-0 lg:col-span-6">
                  {publicStatus === 'error' ? (
                    <div role="alert" className="rounded-2xl border border-rose-400/25 bg-rose-950/30 p-6 text-center">
                      <p className="text-sm font-semibold text-rose-100">{t('landing.loadError')}</p>
                      <button
                        onClick={loadPublic}
                        className="mt-4 rounded-lg border border-white/15 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/10"
                      >
                        {t('common.refresh')}
                      </button>
                    </div>
                  ) : spotlightRoom ? (
                    <div className="cinematic-surface overflow-hidden rounded-[1.75rem] border border-fuchsia-300/30 bg-[#120b21]/90 backdrop-blur-sm ring-1 ring-white/10">
                      <div
                        className="relative h-64 sm:h-72 overflow-hidden border-b border-white/10"
                        style={{ background: spotlightRoom.theme?.backdrop_gradient }}
                      >
                        {spotlightRoom.theme?.slug && (
                          <img
                            src={getWorldArtUrl(spotlightRoom.theme.slug)}
                            alt=""
                            onError={(e) => { e.currentTarget.style.display = 'none'; }}
                            className="h-full w-full object-cover scale-[1.01]"
                          />
                        )}
                        <div className="absolute inset-0 cinematic-vignette" />
                        <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[#120b21] via-[#120b21]/55 to-transparent" />

                        <div className="absolute inset-x-0 top-0 flex items-center justify-between p-4 sm:p-5 text-[11px]">
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 border border-emerald-300/40 px-3 py-1 font-semibold text-emerald-50 backdrop-blur-md shadow-lg shadow-emerald-950/30">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-300 animate-pulse" />
                            {t('landing.featured')}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-full bg-black/45 border border-white/20 px-3 py-1 font-mono text-white backdrop-blur-md">
                            <Clock className="h-3 w-3 text-amber-300" />
                            {t('rooms.durationMinUpper', { mins: spotlightRoom.duration_minutes })}
                          </span>
                        </div>

                        <div className="absolute inset-x-0 bottom-0 p-5 sm:p-6">
                          <h3 className="max-w-lg text-xl sm:text-2xl font-extrabold text-white leading-snug [text-shadow:0_6px_24px_rgba(0,0,0,0.5)]">
                            {spotlightRoom.title}
                          </h3>
                          <p className="mt-1 text-xs sm:text-sm text-slate-100/90">
                            {t('landing.featuredTagline')}
                          </p>
                        </div>
                      </div>

                      <div className="p-5 space-y-4 bg-gradient-to-b from-[#120b21] to-[#0d0919]">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2 sm:gap-2.5 py-0.5">
                            {spotlightRoom.seats?.map((s) => {
                              const isEmpty = s.occupant_type === 'empty';
                              const isAi = s.occupant_type === 'ai_npc';
                              const avatar = s.character_avatar_snapshot || s.role_avatar;
                              return (
                                <div key={s.id} className="relative shrink-0" title={isAi ? `${s.character_name_snapshot || 'Sumit'} (*${s.role_name})` : `${s.character_name_snapshot ? `${s.character_name_snapshot} (${s.role_name})` : `${s.role_name}${isEmpty ? ` (${t('common.open')})` : ''}`}`}>
                                  <img
                                    src={avatar}
                                    alt=""
                                    className={`h-10 w-10 sm:h-11 sm:w-11 rounded-full bg-slate-800 ring-2 object-cover ${
                                      isEmpty
                                        ? 'ring-emerald-400/60'
                                        : s.occupant_type === 'master'
                                        ? 'ring-amber-300 portrait-frame'
                                        : isAi
                                        ? 'ring-cyan-400'
                                        : 'ring-fuchsia-400'
                                    }`}
                                  />
                                  {isEmpty && (
                                    <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-[#120b21]" />
                                  )}
                                  {s.occupant_type === 'master' && (
                                    <span className="absolute -right-0.5 -top-0.5 rounded-full bg-amber-400 p-0.5 text-black shadow-md">
                                      <Crown className="h-2.5 w-2.5" />
                                    </span>
                                  )}
                                  {isAi && (
                                    <span
                                      title={`${s.role_name} *`}
                                      className="absolute -right-1 -top-1 inline-flex h-4 w-4 items-center justify-center rounded-full bg-cyan-400 text-[11px] font-black leading-none text-black shadow-md"
                                    >
                                      *
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                          <span className="shrink-0 inline-flex items-center gap-1.5 rounded-full bg-fuchsia-500/15 border border-fuchsia-400/30 px-3 py-1.5 text-[11px] font-semibold text-fuchsia-100">
                            <Users className="h-3 w-3 text-fuchsia-300" />
                            {t('landing.rolesOpenOf5', { count: 5 - spotlightRoom.occupied_participant_seats })}
                          </span>
                        </div>

                        <div className="flex items-center justify-between border-t border-white/10 pt-4 text-xs">
                          <div className="flex items-center gap-3 min-w-0">
                            <img
                              src={spotlightRoom.master?.avatar_url}
                              alt=""
                              className="h-10 w-10 shrink-0 rounded-full bg-slate-800 ring-2 ring-amber-300 portrait-frame object-cover"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-white truncate">{spotlightRoom.master?.display_name}</div>
                              <div className="text-[11px] text-amber-300/90 font-medium truncate">
                                {t('rooms.storyMasterPill')}
                              </div>
                            </div>
                          </div>

                          <button
                            onClick={() => openRoom(spotlightRoom.id)}
                            className="min-h-11 shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-white text-slate-950 px-5 py-2.5 text-xs font-bold shadow-lg shadow-fuchsia-950/20 transition hover:bg-fuchsia-100 active:scale-[0.98]"
                          >
                            {t('rooms.joinBtn')} <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : publicStatus === 'loading' ? (
                    <div role="status" aria-live="polite" className="rounded-2xl border border-white/10 bg-slate-950/60 p-6 text-center text-xs text-slate-400">
                      {t('landing.loadingFeatured')}
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-white/10 bg-slate-950/60 p-6 text-center">
                      <p className="text-sm font-semibold text-white">{t('landing.noFeatured')}</p>
                      <p className="mt-2 text-xs text-slate-400">{t('landing.noFeaturedDesc')}</p>
                      <button
                        onClick={() => scrollToSection('story-worlds')}
                        className="mt-4 rounded-lg border border-fuchsia-400/30 bg-fuchsia-500/10 px-3.5 py-2 text-xs font-semibold text-fuchsia-100 hover:bg-fuchsia-500/20"
                      >
                        {t('hero.explore')}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* 2. LIVE NOW (Distinct dark-obsidian band with visual seat indicators) */}
            <section
              id="live-rooms"
              className="relative scroll-mt-24 -mx-4 sm:-mx-6 lg:-mx-8 px-4 sm:px-6 lg:px-8 py-12 sm:py-14 border-b border-white/[0.08] bg-[#090713] overflow-hidden"
            >
              <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_at_top,_rgba(88,28,135,0.18),_transparent_55%),linear-gradient(180deg,rgba(255,255,255,0.02),transparent_30%)]" />
              <div className="relative mx-auto max-w-7xl space-y-7">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 animate-pulse" />
                    <h2 className="text-2xl font-extrabold tracking-tight text-white">
                      {t('rooms.headingLiveNow')}
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      aria-label={t('rooms.search')}
                      value={roomSearchQuery}
                      onChange={(e) => setRoomSearchQuery(e.target.value)}
                      placeholder={t('rooms.search')}
                      className="min-h-11 w-full sm:w-52 rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-xs text-white placeholder-slate-400 focus:border-fuchsia-400/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-400/70"
                    />
                    {roomCategories.map((cat) => (
                      <button
                        key={cat}
                        onClick={() => setRoomCategoryFilter(cat)}
                        className={`min-h-10 rounded-full px-3 py-2 text-[11px] font-semibold transition ${
                          roomCategoryFilter === cat
                            ? 'bg-fuchsia-600 text-white shadow-sm'
                            : 'border border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.08]'
                        }`}
                      >
                        {cat === 'All' ? t('rooms.filterAll') : cat}
                      </button>
                    ))}
                    <button
                      onClick={loadPublic}
                      disabled={publicStatus === 'loading'}
                      className="min-h-10 rounded-full border border-white/10 px-3 py-2 text-[11px] font-medium text-fuchsia-300 hover:bg-white/[0.06] disabled:cursor-wait disabled:opacity-50"
                    >
                      {t('common.refresh')}
                    </button>
                  </div>
                </div>

                {publicStatus === 'loading' && rooms.length === 0 ? (
                  <div role="status" aria-live="polite" className="rounded-2xl border border-white/10 bg-[#0e091b]/90 p-8 text-center text-xs text-slate-400">
                    {t('landing.loadingFeatured')}
                  </div>
                ) : publicStatus === 'error' ? (
                  <div role="alert" className="rounded-2xl border border-rose-400/25 bg-rose-950/30 p-8 text-center text-sm text-rose-100 space-y-3">
                    <p>{t('landing.loadError')}</p>
                    <button
                      onClick={loadPublic}
                      className="rounded-lg border border-white/15 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/10"
                    >
                      {t('common.refresh')}
                    </button>
                  </div>
                ) : liveGridRooms.length === 0 ? (
                  <div className="rounded-2xl border border-white/10 bg-[#0e091b]/90 p-8 text-center text-xs text-slate-400 space-y-2">
                    <div>
                      {roomCategoryFilter !== 'All' || roomSearchQuery.trim()
                        ? t('rooms.noMatch')
                        : t('rooms.noLiveRooms')}
                    </div>
                    {(roomCategoryFilter !== 'All' || roomSearchQuery.trim()) ? (
                      <button
                        onClick={() => { setRoomCategoryFilter('All'); setRoomSearchQuery(''); }}
                        className="text-fuchsia-300 hover:underline font-semibold"
                      >
                        {t('rooms.clearFilters')}
                      </button>
                    ) : (
                      <button
                        onClick={() => scrollToSection('story-worlds')}
                        className="text-fuchsia-300 hover:underline font-semibold"
                      >
                        {t('hero.explore')}
                      </button>
                    )}
                  </div>
                ) : liveGridRooms.length === 1 ? (
                  (() => {
                    const r = liveGridRooms[0];
                    const openSeats = 5 - r.occupied_participant_seats;
                    const participantSeats = (r.seats || []).filter((s) => s.seat_number > 1);
                    return (
                      <article className="group grid md:grid-cols-12 overflow-hidden rounded-3xl border border-white/10 bg-[#120d22]/95 cinematic-surface transition duration-300 hover:border-fuchsia-500/45 hover:-translate-y-0.5">
                        <div
                          className="relative md:col-span-5 min-h-[260px] overflow-hidden"
                          style={{ background: r.theme?.backdrop_gradient }}
                        >
                          {r.theme?.slug && (
                            <img
                              src={getWorldArtUrl(r.theme.slug)}
                              alt=""
                              onError={(e) => { e.currentTarget.style.display = 'none'; }}
                              className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.04]"
                            />
                          )}
                          <div className="absolute inset-0 cinematic-vignette" />
                          <div className="absolute inset-x-0 top-0 flex items-center justify-between gap-2 p-4 text-[11px]">
                            <span className="rounded-full bg-black/55 px-3 py-0.5 font-semibold text-fuchsia-200 border border-white/15 backdrop-blur-md">
                              {r.theme?.category}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 rounded-full bg-black/55 px-2.5 py-0.5 text-slate-100 backdrop-blur-md">
                                <Clock className="h-3 w-3 text-amber-300" /> {t('rooms.durationShort', { mins: r.duration_minutes })}
                              </span>
                              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/25 border border-emerald-400/40 px-2.5 py-0.5 font-bold text-emerald-100 backdrop-blur-md">
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                {t('common.live')}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="md:col-span-7 p-5 sm:p-7 flex flex-col justify-between gap-5">
                          <div className="space-y-4">
                            <div className="flex items-start justify-between gap-3">
                              <h3 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
                                {r.title}
                              </h3>
                              <div className="shrink-0 flex items-center gap-2 rounded-full bg-emerald-500/10 border border-emerald-400/25 px-3 py-1">
                                <div className="flex items-center gap-1" aria-hidden="true">
                                  {participantSeats.map((s) => (
                                    <span
                                      key={s.id}
                                      className={`h-2 w-2 rounded-full ${
                                        s.occupant_type === 'empty'
                                          ? 'bg-emerald-400'
                                          : 'bg-white/25'
                                      }`}
                                    />
                                  ))}
                                </div>
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-200">
                                  <Users className="h-3.5 w-3.5" />
                                  {t('rooms.openCount', { count: openSeats })}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 sm:gap-2 py-0.5">
                              {r.seats?.map((s) => {
                                const empty = s.occupant_type === 'empty';
                                const isAi = s.occupant_type === 'ai_npc';
                                const avatar = s.character_avatar_snapshot || s.role_avatar;
                                return (
                                  <div key={s.id} className="relative shrink-0" title={isAi ? `${s.character_name_snapshot || 'Sumit'} (*${s.role_name})` : `${s.character_name_snapshot ? `${s.character_name_snapshot} (${s.role_name})` : `${s.role_name}${empty ? ` (${t('common.open')})` : ''}`}`}>
                                    <img
                                      src={avatar}
                                      alt=""
                                      className={`h-9 w-9 sm:h-10 sm:w-10 rounded-full bg-slate-800 ring-2 ${
                                        empty
                                          ? 'ring-emerald-400/55'
                                          : s.occupant_type === 'master'
                                          ? 'ring-amber-400'
                                          : isAi
                                          ? 'ring-cyan-400'
                                          : 'ring-fuchsia-400'
                                      }`}
                                    />
                                    {empty && (
                                      <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-[#120d22]" />
                                    )}
                                    {s.occupant_type === 'master' && (
                                      <span className="absolute -right-0.5 -top-0.5 rounded-full bg-amber-400 p-0.5 text-black">
                                        <Crown className="h-2.5 w-2.5" />
                                      </span>
                                    )}
                                    {isAi && (
                                      <span
                                        title={`${s.role_name} *`}
                                        className="absolute -right-1 -top-1 inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-cyan-400 text-[10px] font-black leading-none text-black"
                                      >
                                        *
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.08] pt-4">
                            <div className="flex items-center gap-3 min-w-0">
                              <img
                                src={r.master?.avatar_url}
                                alt=""
                                className="h-11 w-11 shrink-0 rounded-full bg-slate-800 ring-2 ring-amber-400/65"
                              />
                              <div className="min-w-0">
                                <div className="text-sm font-bold text-white truncate">{r.master?.display_name}</div>
                                <div className="text-xs text-amber-300/90 font-medium truncate">
                                  {t('rooms.storyMasterPill')}
                                </div>
                              </div>
                            </div>

                            <button
                              onClick={() => openRoom(r.id)}
                              className="min-h-11 shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-600 to-indigo-600 px-5 py-2.5 text-xs font-bold text-white shadow-lg shadow-fuchsia-600/25 transition hover:brightness-110 active:scale-[0.98]"
                            >
                              {t('rooms.joinBtn')}
                              <ArrowRight className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })()
                ) : (
                  <div className="grid gap-6 md:grid-cols-2">
                    {liveGridRooms.map((r) => {
                      const openSeats = 5 - r.occupied_participant_seats;
                      const participantSeats = (r.seats || []).filter((s) => s.seat_number > 1);
                      return (
                        <article
                          key={r.id}
                          className="group overflow-hidden rounded-2xl border border-white/10 bg-[#120d22]/95 cinematic-surface transition duration-300 hover:-translate-y-1 hover:border-fuchsia-500/45"
                        >
                          <div
                            className="relative h-48 overflow-hidden border-b border-white/10"
                            style={{ background: r.theme?.backdrop_gradient }}
                          >
                            {r.theme?.slug && (
                              <img
                                src={getWorldArtUrl(r.theme.slug)}
                                alt=""
                                onError={(e) => { e.currentTarget.style.display = 'none'; }}
                                className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.04]"
                              />
                            )}
                            <div className="absolute inset-0 cinematic-vignette" />
                            <div className="absolute inset-x-0 top-0 flex items-center justify-between gap-2 p-3.5 text-[11px]">
                              <span className="rounded-full bg-black/55 px-3 py-0.5 font-semibold text-fuchsia-200 border border-white/15 backdrop-blur-md">
                                {r.theme?.category}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <span className="inline-flex items-center gap-1 rounded-full bg-black/55 px-2.5 py-0.5 text-slate-100 backdrop-blur-md">
                                  <Clock className="h-3 w-3 text-amber-300" /> {t('rooms.durationShort', { mins: r.duration_minutes })}
                                </span>
                                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/25 border border-emerald-400/40 px-2.5 py-0.5 font-bold text-emerald-100 backdrop-blur-md">
                                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                  {t('common.live')}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="p-5 space-y-4">
                            <div className="flex items-start justify-between gap-3">
                              <h3 className="text-lg font-bold text-white leading-snug">
                                {r.title}
                              </h3>
                              <div className="shrink-0 flex items-center gap-1.5 rounded-full bg-emerald-500/10 border border-emerald-400/25 px-2.5 py-1">
                                <div className="flex items-center gap-1" aria-hidden="true">
                                  {participantSeats.map((s) => (
                                    <span
                                      key={s.id}
                                      className={`h-1.5 w-1.5 rounded-full ${
                                        s.occupant_type === 'empty' ? 'bg-emerald-400' : 'bg-white/25'
                                      }`}
                                    />
                                  ))}
                                </div>
                                <span className="text-[11px] font-semibold text-emerald-200">
                                  {t('rooms.openCount', { count: openSeats })}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
                              {r.seats?.map((s) => {
                                const empty = s.occupant_type === 'empty';
                                const avatar = s.character_avatar_snapshot || s.role_avatar;
                                return (
                                  <div key={s.id} className="relative shrink-0" title={s.role_name}>
                                    <img
                                      src={avatar}
                                      alt=""
                                      className={`h-9 w-9 rounded-full bg-slate-800 ring-2 ${
                                        empty ? 'ring-emerald-400/55' : 'ring-fuchsia-400/75'
                                      }`}
                                    />
                                    {empty && (
                                      <span className="absolute bottom-0 right-0 h-2 w-2 rounded-full bg-emerald-400 ring-2 ring-[#120d22]" />
                                    )}
                                  </div>
                                );
                              })}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.08]">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <img
                                  src={r.master?.avatar_url}
                                  alt=""
                                  className="h-9 w-9 shrink-0 rounded-full bg-slate-800 ring-2 ring-amber-400/60"
                                />
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-white truncate">{r.master?.display_name}</div>
                                  <div className="text-[11px] text-amber-300/90 font-medium truncate">
                                    {t('rooms.storyMasterPill')}
                                  </div>
                                </div>
                              </div>

                              <button
                                onClick={() => openRoom(r.id)}
                                className="min-h-11 shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-600 to-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-md transition hover:brightness-110 active:scale-[0.98]"
                              >
                                {t('rooms.joinBtn')}
                                <ArrowRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            {/* 3. DISCOVER WORLDS (Full-bleed indigo atmospheric band, 6 cinematic cards in balanced 3x2 grid) */}
            <section
              id="story-worlds"
              className="relative scroll-mt-24 -mx-4 sm:-mx-6 lg:-mx-8 px-4 sm:px-6 lg:px-8 py-12 sm:py-14 border-b border-white/[0.08] bg-[#080b19] overflow-hidden"
            >
              <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_at_top_right,_rgba(79,70,229,0.22),_transparent_48%),radial-gradient(ellipse_at_bottom_left,_rgba(192,38,211,0.12),_transparent_45%)]" />
              <div className="relative mx-auto max-w-7xl space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <h2 className="text-2xl font-extrabold tracking-tight text-white">
                    {t('worlds.title')}
                  </h2>

                  <button
                    onClick={() => setShowAllThemesGrid((v) => !v)}
                    className="self-start sm:self-auto inline-flex min-h-11 items-center gap-1.5 rounded-full border border-fuchsia-400/30 bg-fuchsia-500/15 px-4 py-1.5 text-xs font-semibold text-fuchsia-200 transition hover:bg-fuchsia-500/25"
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                    {showAllThemesGrid ? t('worlds.carouselView') : t('worlds.viewAllShort')}
                  </button>
                </div>

                {/* Compact category filters */}
                <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-1">
                  {worldCategories.map((cat) => (
                    <button
                      key={cat}
                      onClick={() => setWorldCategoryFilter(cat)}
                      className={`min-h-10 shrink-0 rounded-full px-3 py-2 text-[11px] font-semibold transition ${
                        worldCategoryFilter === cat
                          ? 'bg-indigo-600 text-white shadow-sm'
                          : 'border border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.09]'
                      }`}
                    >
                      {cat === 'All' ? t('rooms.filterAll') : cat}
                    </button>
                  ))}
                </div>

                <div
                  ref={worldsCarouselRef}
                  className={
                    showAllThemesGrid
                      ? 'grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'
                      : 'grid gap-5 sm:grid-cols-2 lg:grid-cols-3'
                  }
                >
                  {visibleThemes.map((themeItem) => (
                    <div
                      key={themeItem.id}
                      className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-white/10 bg-[#0f0b1d]/95 cinematic-surface transition duration-300 hover:-translate-y-1 hover:border-fuchsia-400/55"
                    >
                      <div
                        className="relative aspect-[16/10] overflow-hidden border-b border-white/10"
                        style={{ background: themeItem.backdrop_gradient }}
                      >
                        {themeItem.slug && (
                          <img
                            src={getWorldArtUrl(themeItem.slug)}
                            alt=""
                            onError={(e) => { e.currentTarget.style.display = 'none'; }}
                            className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.05]"
                          />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-[#0f0b1d]/85 via-[#0f0b1d]/10 to-black/15" />
                        <span className="absolute left-3.5 top-3 rounded-full bg-black/55 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-fuchsia-100 border border-white/15 backdrop-blur-md">
                          {themeItem.category}
                        </span>
                      </div>

                      <div className="p-4 flex flex-col justify-between flex-1 gap-3.5">
                        <h3 className="text-base font-bold text-white leading-snug line-clamp-1">
                          {themeItem.title}
                        </h3>

                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center -space-x-2">
                            {(themeItem.roles || []).slice(0, 3).map((r, idx) => (
                              <img
                                key={idx}
                                src={r.avatar}
                                alt=""
                                title={r.role}
                                className="h-7 w-7 rounded-full bg-slate-800 ring-2 ring-[#0e0a1d]"
                              />
                            ))}
                          </div>
                          {(themeItem.roles || []).length > 3 && (
                            <span className="rounded-full bg-fuchsia-500/15 border border-fuchsia-400/20 px-2.5 py-0.5 text-[11px] font-medium text-fuchsia-200">
                              {t('worlds.moreRoles', { count: themeItem.roles.length - 3 })}
                            </span>
                          )}
                        </div>

                        <button
                          onClick={() => { setSelectedThemeIdRoute(themeItem.id); setNav('theme-detail'); setActiveRoomId(null); }}
                          className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] py-2 text-xs font-semibold text-white transition group-hover:border-fuchsia-500/50 group-hover:bg-fuchsia-600/25"
                        >
                          {t('worlds.exploreShort')} <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* 4. FEATURED MASTERS (Distinct warm-obsidian section with prominent portraits) */}
            {featuredMasters.length > 0 && (
              <section className="relative -mx-4 sm:-mx-6 lg:-mx-8 px-4 sm:px-6 lg:px-8 py-12 sm:py-14 border-b border-white/[0.08] bg-[#100a18] overflow-hidden">
                <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_at_top_left,_rgba(245,158,11,0.12),_transparent_45%),radial-gradient(ellipse_at_bottom_right,_rgba(192,38,211,0.12),_transparent_45%)]" />
                <div className="relative mx-auto max-w-7xl space-y-6">
                  <h2 className="text-2xl font-extrabold tracking-tight text-white">
                    {t('landing.featuredMastersTitle')}
                  </h2>

                  <div className={`grid gap-5 ${featuredMasters.length === 1 ? 'sm:grid-cols-1 max-w-xl' : featuredMasters.length === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-3'}`}>
                    {featuredMasters.map((m) => (
                      <div
                        key={m.id}
                        className="cinematic-surface flex items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/[0.04] p-5 transition duration-300 hover:-translate-y-0.5 hover:border-amber-400/45 hover:bg-white/[0.06]"
                      >
                        <div className="flex items-center gap-4 min-w-0 flex-1">
                          <div className="relative shrink-0">
                            <img
                              src={m.avatar_url}
                              alt=""
                              className="h-16 w-16 sm:h-[4.75rem] sm:w-[4.75rem] rounded-full bg-slate-800 portrait-frame object-cover"
                            />
                            <span className="absolute bottom-0.5 right-0.5 h-3.5 w-3.5 rounded-full bg-emerald-400 ring-2 ring-[#100a18]" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-base font-bold text-white truncate">{m.display_name}</div>
                            <div className="text-xs text-slate-400 truncate mt-0.5">
                              {m.activeRoom.theme?.category
                                ? `${m.activeRoom.theme.category} • ${t('rooms.storyMasterPill')}`
                                : t('rooms.storyMasterPill')}
                            </div>
                          </div>
                        </div>
                        <button
                          onClick={() => openRoom(m.activeRoom.id)}
                          className="shrink-0 inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.07] px-4 py-2.5 text-xs font-semibold text-white hover:bg-fuchsia-600 hover:border-fuchsia-500 transition"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          {t('landing.watchBtn')}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            )}

            {/* 5. THREE STEPS. ONE STORY. (Illustrated triptych band) */}
            <section className="pt-12 sm:pt-14 pb-8">
              <div className="cinematic-surface rounded-3xl border border-white/10 bg-[radial-gradient(ellipse_at_top,_rgba(192,38,211,0.12),_transparent_45%),linear-gradient(135deg,#170b2b_0%,#110e24_45%,#091726_100%)] p-6 sm:p-8 lg:p-10 space-y-7">
                <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                  {t('landing.howSubtitle')}
                </h2>

                <div className="grid gap-5 sm:grid-cols-3">
                  <div className="group flex flex-col items-center text-center rounded-2xl border border-white/10 bg-[#0b091d]/70 p-5 sm:p-6 space-y-4 transition duration-300 hover:border-fuchsia-400/35 hover:bg-[#120a24]/80">
                    <div className="relative">
                      <div className="absolute inset-0 rounded-3xl bg-fuchsia-500/20 blur-2xl opacity-60" />
                      <img
                        src="/steps/step-1-role.jpg?v=6"
                        alt=""
                        className="relative h-28 w-28 sm:h-32 sm:w-32 rounded-2xl object-cover ring-1 ring-fuchsia-400/35 shadow-2xl shadow-fuchsia-950/40"
                      />
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-fuchsia-300">01</div>
                      <h3 className="mt-1 text-sm sm:text-base font-bold text-white">{t('landing.how1Title')}</h3>
                    </div>
                  </div>

                  <div className="group flex flex-col items-center text-center rounded-2xl border border-white/10 bg-[#0b091d]/70 p-5 sm:p-6 space-y-4 transition duration-300 hover:border-indigo-400/35 hover:bg-[#120a24]/80">
                    <div className="relative">
                      <div className="absolute inset-0 rounded-3xl bg-indigo-500/20 blur-2xl opacity-60" />
                      <img
                        src="/steps/step-2-watch.jpg?v=6"
                        alt=""
                        className="relative h-28 w-28 sm:h-32 sm:w-32 rounded-2xl object-cover ring-1 ring-indigo-400/35 shadow-2xl shadow-indigo-950/40"
                      />
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-indigo-300">02</div>
                      <h3 className="mt-1 text-sm sm:text-base font-bold text-white">{t('landing.how2Title')}</h3>
                    </div>
                  </div>

                  <div className="group flex flex-col items-center text-center rounded-2xl border border-white/10 bg-[#0b091d]/70 p-5 sm:p-6 space-y-4 transition duration-300 hover:border-emerald-400/35 hover:bg-[#120a24]/80">
                    <div className="relative">
                      <div className="absolute inset-0 rounded-3xl bg-emerald-500/20 blur-2xl opacity-60" />
                      <img
                        src="/steps/step-3-story.jpg?v=3"
                        alt=""
                        className="relative h-28 w-28 sm:h-32 sm:w-32 rounded-2xl object-cover ring-1 ring-emerald-400/35 shadow-2xl shadow-emerald-950/40"
                      />
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-300">03</div>
                      <h3 className="mt-1 text-sm sm:text-base font-bold text-white">{t('landing.how3Title')}</h3>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* 6. RECENT COMPLETED EPISODES */}
            {uniqueEndedRooms.length > 0 && (
              <section className="py-8 sm:py-10 space-y-5">
                <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-white">{t('landing.recentEpisodes')}</h2>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {uniqueEndedRooms.map((r) => (
                    <div
                      key={r.id}
                      onClick={() => openRoom(r.id)}
                      className="group cursor-pointer overflow-hidden rounded-2xl border border-white/10 bg-[#0e091b]/95 cinematic-surface transition duration-300 hover:-translate-y-0.5 hover:border-fuchsia-500/45"
                    >
                      <div className="relative h-28 overflow-hidden border-b border-white/10" style={{ background: r.theme?.backdrop_gradient }}>
                        {r.theme?.slug && (
                          <img
                            src={getWorldArtUrl(r.theme.slug)}
                            alt=""
                            onError={(e) => { e.currentTarget.style.display = 'none'; }}
                            className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.04]"
                          />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-[#0e091b] via-[#0e091b]/20 to-transparent" />
                        <div className="absolute left-3 top-3 text-[10px] font-semibold uppercase tracking-wider text-fuchsia-200 bg-black/40 border border-white/10 rounded-full px-2.5 py-1 backdrop-blur-md">
                          {r.theme?.category} • {t('landing.recapTag')}
                        </div>
                      </div>
                      <div className="p-4 space-y-1.5">
                        <div className="font-bold text-sm text-white leading-snug">{r.title}</div>
                        <div className="text-xs text-slate-400 line-clamp-2">{r.cliffhanger_text}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* 7. SAFETY TRUST STRIP + FOOTER */}
            <footer className="border-t border-white/[0.08] pt-7 pb-4 space-y-6">
              <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-2.5 rounded-2xl border border-emerald-500/20 bg-emerald-950/20 px-5 py-3.5 text-xs font-semibold text-emerald-100">
                <span className="inline-flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-400" /> {t('trust.nonExplicit')}
                </span>
                <span className="inline-flex items-center gap-2">
                  <Flag className="h-4 w-4 text-amber-300" /> {t('trust.reportBlock')}
                </span>
                <span className="inline-flex items-center gap-2">
                  <Shield className="h-4 w-4 text-cyan-300" /> {t('trust.moderated')}
                </span>
              </div>

              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-400">
                <div>
                  <div className="font-bold text-white">{t('app.name')}</div>
                  <p className="mt-0.5 text-[11px] text-slate-500">{t('footer.disclaimer')}</p>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <button onClick={() => scrollToSection('live-rooms')} className="hover:text-white">{t('nav.liveRooms')}</button>
                  <button onClick={() => scrollToSection('story-worlds')} className="hover:text-white">{t('worlds.title')}</button>
                  <button
                    onClick={() => currentUser ? setNav('safety') : setAuthOpen(true)}
                    className="hover:text-white"
                  >
                    {t('footer.safetyGuidelines')}
                  </button>
                </div>
              </div>
            </footer>
            </div>
          </div>
        ) : nav === 'profile' && currentUser ? (
          <ProfileView
            currentUser={currentUser}
            onUserUpdated={(updatedUser) => {
              setCurrentUser(updatedUser);
              loadPublic();
            }}
            onBack={() => setNav('lobby')}
            onToast={(msg) => flash(msg)}
          />
        ) : nav === 'characters' && currentUser ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-white">
                {t('chars.headingWithLimit', { count: characters.length })}
              </h2>
              <button
                onClick={() => setNav('profile')}
                className="min-h-11 rounded-xl border border-white/15 bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-fuchsia-200 hover:bg-white/[0.1]"
              >
                Edit Profile Photo
              </button>
            </div>
            <p className="text-xs text-slate-400">Each passport has its own name, portrait, and bio. Your personal profile stays private in rooms.</p>
            <div className="grid gap-3 sm:grid-cols-3">
              {characters.map((c) => (
                <div key={c.id} className="rounded-2xl border border-white/10 bg-slate-900 p-4 space-y-2">
                  <div className="flex items-center gap-3">
                    <img src={c.avatar_url} alt={c.name} className="h-12 w-12 rounded-full object-cover bg-slate-800" />
                    <div>
                      <div className="font-bold text-white text-sm">{c.name}</div>
                      <div className="text-[11px] text-fuchsia-300">
                        {t('chars.episodesPlayed', { count: c.episodes_played })}
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-slate-300">{c.bio || t('chars.noBio')}</p>
                  <div className="flex flex-wrap gap-1">
                    {c.badges?.map((b, i) => (
                      <span key={i} className="rounded bg-white/10 px-2 py-0.5 text-[10px] text-amber-200">{b}</span>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {characters.length < 3 && (
              <form onSubmit={handleCreateCharacter} className="rounded-2xl border border-white/10 bg-slate-900 p-4 space-y-3 max-w-md text-xs">
                <div className="font-semibold text-white text-sm">{t('chars.createNewTitle')}</div>
                <input
                  value={newCharName}
                  onChange={(e) => setNewCharName(e.target.value)}
                  placeholder={t('chars.namePlaceholder')}
                  required
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white"
                />
                <input
                  value={newCharPersonality}
                  onChange={(e) => setNewCharPersonality(e.target.value)}
                  placeholder={t('chars.personalityPlaceholder')}
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white"
                />
                <textarea
                  rows={2}
                  value={newCharBio}
                  onChange={(e) => setNewCharBio(e.target.value)}
                  placeholder={t('chars.bioPlaceholder')}
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white"
                />
                <button type="submit" className="rounded-xl bg-fuchsia-600 px-4 py-2 font-semibold text-white">
                  {t('chars.saveBtn')}
                </button>
              </form>
            )}
          </div>
        ) : nav === 'studio' && currentUser ? (
          <div className="space-y-6">
            {currentUser.role === 'participant' ? (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 space-y-3">
                <div className="flex items-center gap-2 text-amber-300 font-bold">
                  <Crown className="h-5 w-5" /> {t('studio.becomeTitle')}
                </div>
                <p className="text-xs text-slate-200">{t('studio.becomeDesc')}</p>
                <button
                  onClick={() => apiFetch('/api/auth/become-master', { method: 'POST' }).then(() => { loadAccount(); flash(t('studio.unlockedToast')); })}
                  className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-black"
                >
                  {t('studio.upgradeBtn')}
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-bold text-white">{t('menu.masterStudio')}</h2>
                  <button
                    onClick={() => setNav('profile')}
                    className="rounded-xl border border-white/15 bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-fuchsia-200 hover:bg-white/[0.1]"
                  >
                    Edit Profile Photo
                  </button>
                </div>
                <div className="grid gap-6 lg:grid-cols-2">
                <form onSubmit={handleCreateRoom} className="rounded-2xl border border-white/10 bg-slate-900 p-4 space-y-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="min-w-0 text-base font-bold text-white">{t('studio.startRoomTitle')}</h2>
                    <button type="button" onClick={() => setShowThemeCreator((v) => !v)} className="min-h-11 shrink-0 whitespace-nowrap rounded-lg px-2 text-xs text-fuchsia-400 hover:underline">
                      {t('studio.addCustomThemeBtn')}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-400">{t('studio.oneRoomRule')}</p>

                  <div>
                    <label className="mb-1 block text-slate-300">{t('studio.storyThemeLabel')}</label>
                    <select value={selectedThemeId} onChange={(e) => setSelectedThemeId(e.target.value)} className="min-h-11 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white">
                      {themes.map((th) => (
                        <option key={th.id} value={th.id}>{th.title} ({th.category})</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-slate-300">Your Roleplay Name in this Story</label>
                    <input
                      value={masterCharName}
                      onChange={(e) => setMasterCharName(e.target.value)}
                      maxLength={40}
                      placeholder={characters[0]?.name || currentUser.display_name || 'e.g. Neha'}
                      className="min-h-11 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white"
                    />
                  </div>

                  <input
                    value={roomTitle}
                    onChange={(e) => setRoomTitle(e.target.value)}
                    placeholder={t('studio.roomTitlePlaceholder')}
                    className="min-h-11 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white"
                  />

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-slate-400">{t('studio.durationLabel')}</label>
                      <select value={roomDuration} onChange={(e) => setRoomDuration(e.target.value)} className="min-h-11 w-full rounded-xl border border-white/10 bg-slate-950 px-2 py-2 text-white">
                        <option value={20}>{t('studio.minutesOpt', { mins: 20 })}</option>
                        <option value={30}>{t('studio.minutesOpt', { mins: 30 })}</option>
                        <option value={40}>{t('studio.minutesOpt', { mins: 40 })}</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-400">{t('studio.castPriceField')}</label>
                      <input type="number" min={0} max={999} value={castPrice} onChange={(e) => setCastPrice(e.target.value)} className="min-h-11 w-full rounded-xl border border-white/10 bg-slate-950 px-2 py-2 text-white" />
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-400">{t('studio.spectatorPriceField')}</label>
                      <input type="number" min={0} max={499} value={spectatorPrice} onChange={(e) => setSpectatorPrice(e.target.value)} className="min-h-11 w-full rounded-xl border border-white/10 bg-slate-950 px-2 py-2 text-white" />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-slate-400">{t('studio.spectatorAccessLabel')}</label>
                    <select value={spectatorAccess} onChange={(e) => setSpectatorAccess(e.target.value)} className="min-h-11 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white">
                      <option value="open_preview">{t('studio.accessOpenPreview')}</option>
                      <option value="approval_only">{t('studio.accessApprovalOnly')}</option>
                    </select>
                  </div>

                  <button type="submit" className="min-h-11 w-full rounded-xl bg-fuchsia-600 py-2.5 font-semibold text-white hover:bg-fuchsia-500">
                    {t('studio.launchRoomBtn')}
                  </button>
                </form>

                {/* Creator Earnings Ledger & KYC */}
                <div className="space-y-4 text-xs">
                  {ledger && (
                    <div className="rounded-2xl border border-white/10 bg-slate-900 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="flex items-center gap-1.5 text-sm font-bold text-white">
                          <Wallet className="h-4 w-4 text-emerald-400" /> {t('studio.ledgerTitle')}
                        </h3>
                        <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] uppercase text-cyan-300">
                          {t('studio.kycBadge', { status: ledger.payout_kyc_status })}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <div className="rounded-xl bg-slate-950 p-2.5">
                          <div className="text-slate-400">{t('common.pending')}</div>
                          <div className="text-sm font-bold text-amber-300">{formatCurrency(ledger.summary.pending_inr, 'INR', 2)}</div>
                        </div>
                        <div className="rounded-xl bg-slate-950 p-2.5">
                          <div className="text-slate-400">{t('studio.available')}</div>
                          <div className="text-sm font-bold text-emerald-300">{formatCurrency(ledger.summary.available_inr, 'INR', 2)}</div>
                        </div>
                        <div className="rounded-xl bg-slate-950 p-2.5">
                          <div className="text-slate-400">{t('studio.paidOut')}</div>
                          <div className="text-sm font-bold text-white">{formatCurrency(ledger.summary.paid_out_inr, 'INR', 2)}</div>
                        </div>
                      </div>
                      {paymentsEnabled ? (
                        <button
                          onClick={() => apiFetch('/api/payments/payout-request', { method: 'POST' }).then((r) => { flash(t('studio.settledToast', { amount: formatCurrency(r.settled_inr, 'INR', 2) })); loadAccount(); }).catch((e) => flash(e.message))}
                          className="w-full rounded-xl bg-emerald-600 py-2 font-semibold text-white hover:bg-emerald-500"
                        >
                          {t('studio.requestPayoutBtn', { min: formatCurrency(100) })}
                        </button>
                      ) : (
                        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 text-center">
                          Closed Beta: Payments and payouts are disabled until live bank transfer integration is enabled.
                        </div>
                      )}
                    </div>
                  )}

                  {currentUser.payout_kyc_status !== 'approved' && (
                    <form onSubmit={handleSubmitKyc} className="rounded-2xl border border-white/10 bg-slate-900 p-4 space-y-2.5">
                      <div className="font-bold text-white">{t('studio.kycFormTitle')}</div>
                      <input value={kycPan} onChange={(e) => setKycPan(e.target.value)} placeholder={t('studio.panPlaceholder')} required className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
                      <div className="grid grid-cols-2 gap-2">
                        <input value={kycBank} onChange={(e) => setKycBank(e.target.value)} placeholder={t('studio.bankPlaceholder')} required className="rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
                        <input value={kycIfsc} onChange={(e) => setKycIfsc(e.target.value)} placeholder={t('studio.ifscPlaceholder')} required className="rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
                      </div>
                      <button type="submit" className="w-full rounded-xl bg-indigo-600 py-2 font-semibold text-white">
                        {t('studio.submitKycBtn')}
                      </button>
                    </form>
                  )}

                  {showThemeCreator && (
                    <form onSubmit={handleCreateCustomTheme} className="rounded-2xl border border-fuchsia-500/30 bg-slate-900 p-4 space-y-2.5">
                      <div className="font-bold text-fuchsia-300">{t('studio.customThemeTitle')}</div>
                      <input value={customThemeTitle} onChange={(e) => setCustomThemeTitle(e.target.value)} placeholder={t('studio.themeTitlePlaceholder')} required className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
                      <input value={customThemeCategory} onChange={(e) => setCustomThemeCategory(e.target.value)} placeholder={t('studio.themeCategoryPlaceholder')} required className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
                      <input value={customThemeDesc} onChange={(e) => setCustomThemeDesc(e.target.value)} placeholder={t('studio.themeDescPlaceholder')} required className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
                      <textarea rows={2} value={customThemePrompt} onChange={(e) => setCustomThemePrompt(e.target.value)} placeholder={t('studio.themePromptPlaceholder')} required className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
                      <input value={customRolesCsv} onChange={(e) => setCustomRolesCsv(e.target.value)} placeholder={t('studio.themeRolesPlaceholder')} required className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white" />
                      <button type="submit" className="w-full rounded-xl bg-fuchsia-600 py-2 font-semibold text-white">{t('studio.saveThemeBtn')}</button>
                    </form>
                  )}
                </div>
                </div>
              </div>
            )}
          </div>
        ) : nav === 'safety' && currentUser ? (
          <div className="mx-auto max-w-3xl space-y-4">
            <h1 className="text-xl font-bold text-white">{t('menu.safety')}</h1>
            <section className="rounded-2xl border border-white/10 bg-slate-900 p-4 space-y-3 text-xs">
              <h2 className="flex items-center gap-2 text-sm font-bold text-white">
                <Flag className="h-4 w-4 text-rose-400" /> {t('safety.myReportsTitle')}
              </h2>
              {myReports.length === 0 ? (
                <p className="text-slate-400">{t('safety.noReports')}</p>
              ) : (
                <div className="space-y-2">
                  {myReports.map((r) => (
                    <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/5 bg-slate-950 p-3">
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-white">{r.report_number}</div>
                        <div className="text-slate-400">{r.report_category} ({r.reported_entity_type})</div>
                      </div>
                      <span className="shrink-0 uppercase font-semibold text-amber-300">{r.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
            <section className="rounded-2xl border border-white/10 bg-slate-900 p-4 text-xs text-slate-300">
              <h2 className="font-semibold text-white">{t('safety.guidelinesAppealsTitle')}</h2>
              <p className="mt-1 leading-relaxed">{t('safety.guidelinesAppealsBody')}</p>
            </section>
          </div>
        ) : nav === 'notifications' && currentUser ? (
          <div className="mx-auto max-w-3xl space-y-4">
            <button onClick={() => setNav('safety')} className="inline-flex min-h-11 items-center rounded-lg px-2 text-xs text-fuchsia-300 hover:underline">← {t('safety.backToSafety')}</button>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="text-xl font-bold text-white">{t('menu.notifications')}</h1>
              {notifications.some((n) => !n.is_read) && (
                <button
                  onClick={() => apiFetch('/api/auth/notifications/read-all', { method: 'POST' }).then(loadAccount).catch((err) => flash(err.message))}
                  className="min-h-11 rounded-lg px-3 text-xs font-medium text-fuchsia-300 hover:bg-white/[0.06]"
                >
                  {t('safety.markAllRead')}
                </button>
              )}
            </div>
            <section className="rounded-2xl border border-white/10 bg-slate-900 p-4 space-y-2 text-xs">
              {notifications.length === 0 ? (
                <p className="rounded-xl border border-dashed border-white/10 bg-slate-950/60 p-6 text-center text-slate-400">{t('safety.noNotifications')}</p>
              ) : (
                notifications.map((n) => (
                  <article key={n.id} className={`rounded-xl border p-3 ${n.is_read ? 'border-white/5 bg-slate-950/60 text-slate-400' : 'border-fuchsia-500/30 bg-fuchsia-500/10 text-white'}`}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h2 className="font-semibold">{n.title}</h2>
                      {n.created_at && <time className="text-[10px] text-slate-500">{formatDateTime(n.created_at)}</time>}
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed">{n.body}</p>
                  </article>
                ))
              )}
            </section>
            <NotificationPreferences asPage onSave={() => flash(t('notif.savedToast'))} />
          </div>
        ) : nav === 'referrals' && currentUser ? (
          <div className="mx-auto max-w-3xl space-y-4">
            <button onClick={() => setNav('safety')} className="inline-flex min-h-11 items-center rounded-lg px-2 text-xs text-fuchsia-300 hover:underline">← {t('safety.backToSafety')}</button>
            <ReferralAffiliate asPage user={currentUser} />
          </div>
        ) : nav === 'theme-detail' && selectedThemeRoute ? (
          <div className="max-w-4xl mx-auto space-y-5">
            <div className="flex items-center justify-between gap-3">
              <button onClick={() => { setNav('lobby'); scrollToSection('story-worlds'); }} className="inline-flex min-h-11 items-center rounded-lg px-2 text-xs text-fuchsia-300 hover:underline">
                ← {t('theme.backToWorlds')}
              </button>
              <span className="rounded-full bg-fuchsia-500/15 border border-fuchsia-500/30 px-3 py-1 text-[11px] text-fuchsia-200">
                {selectedThemeRoute.category}
              </span>
            </div>
            <div className="overflow-hidden rounded-3xl border border-white/10 bg-slate-900 shadow-2xl">
              <div
                className="relative overflow-hidden p-6 sm:p-8 border-b border-white/10"
                style={{ background: selectedThemeRoute.backdrop_gradient }}
              >
                {selectedThemeRoute.slug && (
                  <>
                    <img
                      src={getWorldArtUrl(selectedThemeRoute.slug)}
                      alt={selectedThemeRoute.title}
                      onError={(e) => { e.currentTarget.style.display = 'none'; }}
                      className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-55"
                    />
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-black/25" />
                  </>
                )}
                <div className="relative">
                  <h1 className="text-2xl sm:text-4xl font-extrabold text-white">{selectedThemeRoute.title}</h1>
                  <div className="mt-2 inline-flex items-center gap-1.5 text-xs text-white/80">
                    <Headphones className="h-3.5 w-3.5" /> {selectedThemeRoute.ambient_label}
                  </div>
                </div>
              </div>
              <div className="p-5 sm:p-7 space-y-5">
                <p className="text-slate-300 leading-relaxed">{selectedThemeRoute.description}</p>
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">{t('theme.openingScene')}</div>
                  <p className="rounded-2xl border border-white/10 bg-slate-950 p-4 text-sm text-slate-200 italic">
                    "{selectedThemeRoute.opening_prompt}"
                  </p>
                </div>
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">{t('theme.rolesTitle')}</div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {(selectedThemeRoute.roles || []).map((r, i) => (
                      <div key={`${r.role}-${i}`} className="flex flex-col items-center rounded-xl border border-fuchsia-500/20 bg-fuchsia-500/5 p-3 text-center">
                        <img src={r.avatar} alt={r.role} className="h-10 w-10 rounded-full bg-slate-800" />
                        <span className="mt-1.5 text-xs font-medium text-fuchsia-100">{r.role}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    onClick={() => {
                      if (!currentUser) { setAuthOpen(true); return; }
                      setSelectedThemeId(String(selectedThemeRoute.id));
                      setNav('studio');
                    }}
                    className="min-h-11 rounded-xl bg-fuchsia-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-fuchsia-500"
                  >
                    {t('theme.hostWithTheme')}
                  </button>
                  <button
                    onClick={() => setPreviewTheme(selectedThemeRoute)}
                    className="min-h-11 rounded-xl border border-white/10 px-4 py-2.5 text-sm text-slate-200 hover:bg-white/[0.06]"
                  >
                    {t('theme.quickPreview')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : nav === 'admin' && currentUser?.role === 'admin' ? (
          <AdminPanel />
        ) : null}
      </main>

      {/* Mobile Bottom Nav */}
      {mobileBottomNavVisible && (
        <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-[#100b1b]/95 px-4 pt-2 backdrop-blur-xl md:hidden">
          <button
            type="button"
            onClick={() => currentUser ? setNav('studio') : setAuthOpen(true)}
            className="mx-auto flex min-h-10 w-full max-w-xs items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-fuchsia-600 to-pink-500 px-4 text-sm font-bold text-white shadow-lg shadow-fuchsia-950/30"
          >
            <Plus className="h-4 w-4" />
            {t('mobile.createRoom')}
          </button>
          <div className="mx-auto flex max-w-md items-center justify-around pt-1.5 pb-[calc(0.35rem+env(safe-area-inset-bottom))]">
            <button
              onClick={() => { setNav('lobby'); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
              aria-current={activeLobbySection === 'rooms' ? 'page' : undefined}
              className={`flex min-w-[3.5rem] flex-col items-center gap-0.5 py-1 text-[10px] ${activeLobbySection === 'rooms' ? 'text-fuchsia-400' : 'text-slate-400'}`}
            >
              <Home className="h-[18px] w-[18px]" />{t('mobile.home')}
            </button>
            <button
              onClick={() => scrollToSection('story-worlds')}
              aria-current={activeLobbySection === 'worlds' ? 'location' : undefined}
              className={`flex min-w-[3.5rem] flex-col items-center gap-0.5 py-1 text-[10px] ${activeLobbySection === 'worlds' ? 'text-fuchsia-400' : 'text-slate-400'}`}
            >
              <Compass className="h-[18px] w-[18px]" />{t('mobile.explore')}
            </button>
            <button
              onClick={() => scrollToSection('live-rooms')}
              className="flex min-w-[3.5rem] flex-col items-center gap-0.5 py-1 text-[10px] text-slate-400"
            >
              <MessageCircle className="h-[18px] w-[18px]" />{t('mobile.rooms')}
            </button>
            <button
              onClick={() => currentUser ? setNav('profile') : setAuthOpen(true)}
              className={`flex min-w-[3.5rem] flex-col items-center gap-0.5 py-1 text-[10px] ${nav === 'profile' ? 'text-fuchsia-400' : 'text-slate-400'}`}
            >
              <UserRound className="h-[18px] w-[18px]" />{t('mobile.profile')}
            </button>
          </div>
        </nav>
      )}

      <AuthModal
        open={authOpen}
        inviteOnly={Boolean(systemStatus.invite_only)}
        demoOtpMode={Boolean(systemStatus.demo_otp_mode)}
        onClose={() => setAuthOpen(false)}
        onSuccess={(user) => {
          setCurrentUser(user);
          loadAccount();
          loadPublic();
        }}
      />

      <ReportModal
        target={reportTarget}
        onClose={() => setReportTarget(null)}
      />

      <ThemePreviewModal
        theme={previewTheme}
        currentUser={currentUser}
        onClose={() => setPreviewTheme(null)}
        onRequireAuth={() => setAuthOpen(true)}
        onViewDetail={(th) => { setPreviewTheme(null); setSelectedThemeIdRoute(th.id); setNav('theme-detail'); setActiveRoomId(null); }}
        onHostWithTheme={(th) => {
          setPreviewTheme(null);
          setSelectedThemeId(String(th.id));
          setNav('studio');
        }}
      />
    </div>
  );
}
