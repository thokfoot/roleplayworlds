import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight, Bell, Bot, ChevronDown, ChevronLeft, ChevronRight, Clock, Globe,
  Compass, Crown, Eye, Flag, Headphones, Home, LayoutGrid, LogOut, MoreHorizontal, Play, Plus, Shield,
  ShieldCheck, Sparkles, Theater, User, Users, Wallet
} from 'lucide-react';
import { apiFetch, getStoredToken, resolveMediaUrl, setStoredToken } from './api';
import { useI18n } from './i18n/I18nProvider.jsx';
import { AuthModal } from './components/AuthModal';
import { OnboardingModal, isOnboarded } from './components/OnboardingModal';
import { LegalModal } from './components/LegalModal';
import { RoomView } from './components/RoomView';
import { ReportModal } from './components/ReportModal';
import { AdminPanel } from './components/AdminPanel';
import { NotificationPreferences } from './components/NotificationPreferences';
import { ReferralAffiliate } from './components/ReferralAffiliate';
import { ThemePreviewModal } from './components/ThemePreviewModal';
import { STORY_LANGUAGES } from './lib/discoveryFilters';
import { ProfileView } from './components/ProfileView';
import { FlowView } from './components/FlowView';
import { HomeView } from './components/HomeView';
import { ExploreView } from './components/ExploreView';
import { CommunitiesView } from './components/CommunitiesView';
import { CommunityView } from './components/CommunityView';
import { GamesView } from './components/GamesView';
import { MySpaceView } from './components/MySpaceView';
import { PageHeader } from './components/ui';
import { DesktopTopNav, MobileTopBar } from './components/AppChrome';
import { getWorldArtUrl } from './lib/art';

export default function App() {
  // lobby | flow | explore | communities | community | games | myspace | profile |
  // characters | studio | safety | admin | notifications | referrals | theme-detail
  const [nav, setNav] = useState('lobby');
  const [selectedThemeIdRoute, setSelectedThemeIdRoute] = useState(null);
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
  const [communities, setCommunities] = useState([]);
  const [activityTemplates, setActivityTemplates] = useState([]);
  const [selectedCommunityId, setSelectedCommunityId] = useState(null);
  const [preferences, setPreferences] = useState(null);
  const [interests, setInterests] = useState([]);
  const [deletionRequest, setDeletionRequest] = useState(null);
  const [publicStatus, setPublicStatus] = useState('loading');
  const [activeRoomId, setActiveRoomId] = useState(null);
  const roomReturnScrollYRef = useRef(0);
  const roomReturnPendingRef = useRef(false);
  const previousRoomIdRef = useRef(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [legalDoc, setLegalDoc] = useState(null);
  const [reportTarget, setReportTarget] = useState(null);
  const [communitiesCreateOpen, setCommunitiesCreateOpen] = useState(false);
  const [previewTheme, setPreviewTheme] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [myReports, setMyReports] = useState([]);
  const [ledger, setLedger] = useState(null);
  const [systemStatus, setSystemStatus] = useState({ payment_mode: 'disabled', media_uploads_enabled: false });
  const [toast, setToast] = useState('');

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

  // Apply saved accessibility and language preferences for signed-in users.
  // Text scaling is rem-based, and the locale provider owns text direction.
  useEffect(() => {
    const root = document.documentElement;
    const scale = preferences?.text_scale === 'xlarge' ? '20px'
      : preferences?.text_scale === 'large' ? '18px' : '16px';
    root.style.fontSize = scale;
    const language = preferences?.interface_language;
    if (language && messages[language]?._meta?.complete) setAppLanguage(language);
  }, [preferences, messages, setAppLanguage]);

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
  const [roomLanguage, setRoomLanguage] = useState('');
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
  const mobileBottomNavVisible = !activeRoomId;

  const loadPublic = useCallback(async () => {
    setPublicStatus('loading');
    try {
      const [liveRes, endedRes, themesRes, communitiesRes, activitiesRes, healthRes] = await Promise.all([
        apiFetch('/api/rooms?status=live'),
        apiFetch('/api/rooms?status=ended'),
        apiFetch('/api/themes'),
        apiFetch('/api/communities?limit=6').catch(() => ({ communities: [] })),
        apiFetch('/api/activities').catch(() => ({ templates: [] })),
        apiFetch('/api/health').catch(() => null)
      ]);
      setRooms(liveRes.rooms || []);
      setEndedRooms(endedRes.rooms || []);
      setThemes(themesRes.themes || []);
      setCommunities(communitiesRes.communities || []);
      setActivityTemplates(activitiesRes.templates || []);
      if (healthRes) setSystemStatus(healthRes);
      setSelectedThemeId((current) => current || (themesRes.themes?.length ? String(themesRes.themes[0].id) : ''));
      setPublicStatus('ready');
    } catch (error) {
      console.error('Failed to load public rooms and themes.', error);
      setPublicStatus('error');
    }
  }, []);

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

      try {
        const prefRes = await apiFetch('/api/me/preferences');
        setPreferences(prefRes.preferences || null);
        setInterests(prefRes.interests || []);
        setDeletionRequest(prefRes.deletion_request || null);
      } catch {
        // Preferences are optional: keep safe defaults when unavailable.
      }

      if (meRes.user.role === 'master' || meRes.user.role === 'admin') {
        const ledRes = await apiFetch('/api/payments/creator-ledger');
        setLedger(ledRes);
      }
    } catch {
      setStoredToken('');
      setCurrentUser(null);
    }
  }, []);

  // After sign-in (or on a returning session) ask once where the person wants
  // to start, then let them pick a genre. Admins skip it.
  useEffect(() => {
    if (!currentUser) {
      setOnboardingOpen(false);
      return;
    }
    if (currentUser.role === 'admin') return;
    if (!isOnboarded(currentUser)) setOnboardingOpen(true);
  }, [currentUser]);

  useEffect(() => {
    loadPublic();
    // Access codes are never redeemed from a URL query string. Legacy links are stripped
    // from the address bar and the code must be pasted into the Admin login modal.
    const params = new URLSearchParams(window.location.search);
    if (params.has('bypass_token')) {
      params.delete('bypass_token');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
      flash('Access codes are not accepted from links. Paste your code in the Admin login modal.');
    }
    loadAccount();
  }, [loadPublic, loadAccount]);

  const selectedThemeRoute = useMemo(
    () => themes.find((th) => String(th.id) === String(selectedThemeIdRoute)) || null,
    [themes, selectedThemeIdRoute]
  );

  function scrollToSection(sectionId) {
    setActiveRoomId(null);
    setNav('lobby');
    setTimeout(() => {
      document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }

  function openRoom(roomId) {
    roomReturnScrollYRef.current = window.scrollY;
    roomReturnPendingRef.current = false;
    setActiveRoomId(roomId);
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
          spectator_access: spectatorAccess,
          language_code: roomLanguage || undefined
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
    setPreferences(null);
    setInterests([]);
    setDeletionRequest(null);
    setSelectedCommunityId(null);
    setActiveRoomId(null);
    setNav('lobby');
  }

  // Audience and owner are modes, not account types: switching persists the
  // choice and moves the person to the matching surface. Neither is a lock-in.
  const switchMode = useCallback(async (mode) => {
    if (!currentUser) {
      setAuthOpen(true);
      return;
    }
    setActiveRoomId(null);
    setNav(mode === 'owner' ? 'studio' : 'communities');
    flash(mode === 'owner' ? t('menu.modeOwnerToast') : t('menu.modeAudienceToast'));
    try {
      const res = await apiFetch('/api/me/preferences', {
        method: 'PATCH',
        body: JSON.stringify({ primary_mode: mode })
      });
      setPreferences(res.preferences || null);
    } catch (err) {
      flash(err.message);
    }
  }, [currentUser, t]);

  return (
    <div className={`min-h-screen overflow-x-clip text-ivory ${mobileBottomNavVisible ? 'pb-[calc(96px+env(safe-area-inset-bottom))] lg:pb-0' : 'pb-0'}`}>
      <DesktopTopNav
        nav={nav}
        onNavigate={(id) => { setActiveRoomId(null); setNav(id); }}
        onGoLive={() => scrollToSection('live-rooms')}
        currentUser={currentUser}
        rooms={rooms}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={logout}
        onSwitchMode={switchMode}
        primaryMode={preferences?.primary_mode || 'audience'}
      />

      <div>
        <MobileTopBar
          currentUser={currentUser}
          onNavigate={(id) => { setActiveRoomId(null); setNav(id); }}
          onOpenAuth={() => setAuthOpen(true)}
        />


      {toast && (
        <div role="status" className="fixed bottom-[calc(6rem+env(safe-area-inset-bottom))] right-4 z-50 rounded-xl border border-fuchsia-500/40 bg-[#0f0b1a]/95 px-4 py-2.5 text-xs font-medium text-ivory shadow-2xl backdrop-blur-md md:bottom-6">
          {toast}
        </div>
      )}

      {/* Main Container */}
      <main className={`mx-auto w-full min-w-0 max-w-[1280px] px-4 sm:px-6 lg:px-8 ${activeRoomId ? 'pt-2 pb-0' : 'pb-12 pt-5 lg:pt-8'}`}>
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
        ) : nav === 'flow' ? (
          <FlowView
            currentUser={currentUser}
            onRequireAuth={() => setAuthOpen(true)}
            onOpenStudio={() => { setActiveRoomId(null); setNav('studio'); }}
            onBackHome={() => { setActiveRoomId(null); setNav('lobby'); scrollToSection('live-rooms'); }}
          />
        ) : nav === 'lobby' ? (
          <HomeView
            rooms={rooms}
            endedRooms={endedRooms}
            themes={themes}
            communities={communities}
            activities={activityTemplates}
            publicStatus={publicStatus}
            currentUser={currentUser}
            onRefresh={loadPublic}
            onOpenCommunities={() => { setActiveRoomId(null); setNav('communities'); }}
            onOpenCommunity={(id) => { setActiveRoomId(null); setSelectedCommunityId(id); setNav('community'); }}
            onOpenGames={() => { setActiveRoomId(null); setNav('games'); }}
            onCreateCommunity={() => {
              if (!currentUser) { setAuthOpen(true); return; }
              setActiveRoomId(null);
              setCommunitiesCreateOpen(true);
              setNav('communities');
            }}
            onOpenRoom={openRoom}
            onRequireAuth={() => setAuthOpen(true)}
            onOpenStudio={() => {
              if (!currentUser) { setAuthOpen(true); return; }
              setActiveRoomId(null);
              setNav('studio');
            }}
            onExploreAll={() => { setActiveRoomId(null); setNav('explore'); }}
            onOpenWorld={(id) => { setActiveRoomId(null); setSelectedThemeIdRoute(id); setNav('theme-detail'); }}
            onOpenLegal={setLegalDoc}
            onOpenSafety={() => {
              if (!currentUser) { setAuthOpen(true); return; }
              setActiveRoomId(null);
              setNav('safety');
            }}
            onOpenHowItWorks={() => { setActiveRoomId(null); setNav('flow'); }}
          />
        ) : nav === 'explore' ? (
          <ExploreView
            rooms={rooms}
            themes={themes}
            publicStatus={publicStatus}
            onOpenRoom={openRoom}
            onOpenWorld={(id) => { setActiveRoomId(null); setSelectedThemeIdRoute(id); setNav('theme-detail'); }}
            onOpenStudio={() => {
              if (!currentUser) { setAuthOpen(true); return; }
              setActiveRoomId(null);
              setNav('studio');
            }}
          />
        ) : nav === 'communities' ? (
          <CommunitiesView
            currentUser={currentUser}
            onOpenCommunity={(id) => { setActiveRoomId(null); setSelectedCommunityId(id); setNav('community'); }}
            onRequireAuth={() => setAuthOpen(true)}
            onToast={(msg) => flash(msg)}
            openCreate={communitiesCreateOpen}
            onConsumeOpenCreate={() => setCommunitiesCreateOpen(false)}
          />
        ) : nav === 'community' && selectedCommunityId ? (
          <CommunityView
            communityId={selectedCommunityId}
            currentUser={currentUser}
            onBack={() => { setSelectedCommunityId(null); setNav('communities'); }}
            onRequireAuth={() => setAuthOpen(true)}
            onToast={(msg) => flash(msg)}
          />
        ) : nav === 'games' ? (
          <GamesView
            currentUser={currentUser}
            onOpenCommunities={() => { setActiveRoomId(null); setNav('communities'); }}
            onRequireAuth={() => setAuthOpen(true)}
          />
        ) : nav === 'myspace' && currentUser ? (
          <MySpaceView
            currentUser={currentUser}
            preferences={preferences}
            interests={interests}
            deletionRequest={deletionRequest}
            onPreferencesChange={(next) => {
              setPreferences(next.preferences || null);
              setInterests(next.interests || []);
              setDeletionRequest(next.deletion_request || null);
            }}
            onUserUpdated={(updatedUser) => setCurrentUser(updatedUser)}
            onNavigateProfile={() => setNav('profile')}
            onOpenCommunity={(id) => { setActiveRoomId(null); setSelectedCommunityId(id); setNav('community'); }}
            onToast={(msg) => flash(msg)}
            onLogout={logout}
            onBack={() => { setActiveRoomId(null); setNav('lobby'); }}
          />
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
          <div className="mx-auto max-w-6xl">
            <PageHeader
              eyebrow="Cast"
              title={t('chars.headingWithLimit', { count: characters.length })}
              subtitle={t('chars.subtitle')}
              action={(
                <button
                  onClick={() => setNav('profile')}
                  className="rw-btn rw-btn-quiet text-xs"
                >
                  Edit Profile Photo
                </button>
              )}
            />

            <div className="grid gap-5 lg:grid-cols-[1.35fr_1fr] lg:items-start">
              <div className="grid gap-4 sm:grid-cols-2">
                {characters.map((c) => (
                  <article key={c.id} className="rw-card flex flex-col gap-3 p-5">
                    <div className="flex items-center gap-3">
                      <img
                        src={c.avatar_url}
                        alt={c.name}
                        className="h-14 w-14 rounded-full bg-slate-800 object-cover ring-2 ring-fuchsia-400/30"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-ivory">{c.name}</div>
                        <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-fuchsia-300">
                          {t('chars.episodesPlayed', { count: c.episodes_played })}
                        </div>
                      </div>
                    </div>
                    <p className="line-clamp-4 text-xs leading-relaxed text-slate-300">
                      {c.bio || t('chars.noBio')}
                    </p>
                    {c.badges?.length ? (
                      <div className="flex flex-wrap gap-1.5">
                        {c.badges.map((b, i) => (
                          <span key={i} className="rw-badge border border-amber-400/25 bg-amber-500/10 text-amber-200">{b}</span>
                        ))}
                      </div>
                    ) : null}
                  </article>
                ))}

                {characters.length === 0 ? (
                  <div className="rw-card-inset p-8 text-center text-xs text-slate-300 sm:col-span-2">
                    {t('chars.subtitle')}
                  </div>
                ) : null}
              </div>

              {characters.length < 3 ? (
                <form onSubmit={handleCreateCharacter} className="rw-card space-y-4 p-5">
                  <div>
                    <p className="rw-eyebrow">
                      <span className="rw-eyebrow-rule" aria-hidden="true" />
                      New passport
                    </p>
                    <h2 className="rw-display mt-1.5 text-2xl text-ivory">{t('chars.createNewTitle')}</h2>
                  </div>
                  <div>
                    <label className="rw-label" htmlFor="char-name">Name</label>
                    <input
                      id="char-name"
                      value={newCharName}
                      onChange={(e) => setNewCharName(e.target.value)}
                      placeholder={t('chars.namePlaceholder')}
                      required
                      className="rw-field"
                    />
                  </div>
                  <div>
                    <label className="rw-label" htmlFor="char-personality">Personality</label>
                    <input
                      id="char-personality"
                      value={newCharPersonality}
                      onChange={(e) => setNewCharPersonality(e.target.value)}
                      placeholder={t('chars.personalityPlaceholder')}
                      className="rw-field"
                    />
                  </div>
                  <div>
                    <label className="rw-label" htmlFor="char-bio">Backstory</label>
                    <textarea
                      id="char-bio"
                      rows={3}
                      value={newCharBio}
                      onChange={(e) => setNewCharBio(e.target.value)}
                      placeholder={t('chars.bioPlaceholder')}
                      className="rw-field resize-none"
                    />
                  </div>
                  <button type="submit" className="rw-btn rw-btn-primary w-full text-xs">
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    {t('chars.saveBtn')}
                  </button>
                </form>
              ) : (
                <div className="rw-card-inset p-5 text-xs text-slate-300">{t('chars.headingWithLimit', { count: 3 })}</div>
              )}
            </div>
          </div>
        ) : nav === 'studio' && currentUser ? (
          <div className="mx-auto max-w-6xl">
            <PageHeader
              eyebrow="Creator"
              title={t('menu.masterStudio')}
              subtitle={t('studio.oneRoomRule')}
              action={currentUser.role !== 'participant' ? (
                <button onClick={() => setNav('profile')} className="rw-btn rw-btn-quiet text-xs">
                  Edit Profile Photo
                </button>
              ) : null}
            />

            {currentUser.role === 'participant' ? (
              <div className="rw-panel max-w-2xl space-y-4 p-6 sm:p-8">
                <div className="flex items-center gap-2 text-sm font-bold text-amber-300">
                  <Crown className="h-5 w-5" aria-hidden="true" /> {t('studio.becomeTitle')}
                </div>
                <p className="text-sm leading-relaxed text-slate-300">{t('studio.becomeDesc')}</p>
                <button
                  onClick={() => apiFetch('/api/auth/become-master', { method: 'POST' }).then(() => { loadAccount(); flash(t('studio.unlockedToast')); })}
                  className="rw-btn rw-btn-ember text-xs"
                >
                  {t('studio.upgradeBtn')}
                </button>
              </div>
            ) : (
              <div className="grid gap-5 lg:grid-cols-[1.1fr_0.9fr] lg:items-start">
                <form onSubmit={handleCreateRoom} className="rw-card space-y-4 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="rw-eyebrow">
                        <span className="rw-eyebrow-rule" aria-hidden="true" />
                        Episode setup
                      </p>
                      <h2 className="rw-display mt-1.5 text-2xl text-ivory">{t('studio.startRoomTitle')}</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowThemeCreator((v) => !v)}
                      className="rw-btn rw-btn-ghost min-h-9 px-3 text-xs text-fuchsia-300"
                    >
                      {t('studio.addCustomThemeBtn')}
                    </button>
                  </div>

                  <div>
                    <label className="rw-label" htmlFor="studio-theme">{t('studio.storyThemeLabel')}</label>
                    <select
                      id="studio-theme"
                      value={selectedThemeId}
                      onChange={(e) => setSelectedThemeId(e.target.value)}
                      className="rw-field"
                    >
                      {themes.map((th) => (
                        <option key={th.id} value={th.id}>{th.title} ({th.category})</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="rw-label" htmlFor="studio-language">{t('studio.roomLanguageLabel')}</label>
                    <select
                      id="studio-language"
                      value={roomLanguage}
                      onChange={(e) => setRoomLanguage(e.target.value)}
                      className="rw-field"
                    >
                      <option value="">{t('studio.roomLanguageThemeDefault')}</option>
                      {STORY_LANGUAGES.map((lang) => (
                        <option key={lang.code} value={lang.code}>{lang.label}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="rw-label" htmlFor="studio-name">Your roleplay name in this story</label>
                    <input
                      id="studio-name"
                      value={masterCharName}
                      onChange={(e) => setMasterCharName(e.target.value)}
                      maxLength={40}
                      placeholder={characters[0]?.name || currentUser.display_name || 'e.g. Neha'}
                      className="rw-field"
                    />
                  </div>

                  <div>
                    <label className="rw-label" htmlFor="studio-title">Episode title</label>
                    <input
                      id="studio-title"
                      value={roomTitle}
                      onChange={(e) => setRoomTitle(e.target.value)}
                      placeholder={t('studio.roomTitlePlaceholder')}
                      className="rw-field"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="rw-label" htmlFor="studio-duration">{t('studio.durationLabel')}</label>
                      <select
                        id="studio-duration"
                        value={roomDuration}
                        onChange={(e) => setRoomDuration(e.target.value)}
                        className="rw-field px-2"
                      >
                        <option value={20}>{t('studio.minutesOpt', { mins: 20 })}</option>
                        <option value={30}>{t('studio.minutesOpt', { mins: 30 })}</option>
                        <option value={40}>{t('studio.minutesOpt', { mins: 40 })}</option>
                      </select>
                    </div>
                    <div>
                      <label className="rw-label" htmlFor="studio-cast">{t('studio.castPriceField')}</label>
                      <input
                        id="studio-cast"
                        type="number"
                        min={0}
                        max={999}
                        value={castPrice}
                        onChange={(e) => setCastPrice(e.target.value)}
                        className="rw-field px-2"
                      />
                    </div>
                    <div>
                      <label className="rw-label" htmlFor="studio-spec">{t('studio.spectatorPriceField')}</label>
                      <input
                        id="studio-spec"
                        type="number"
                        min={0}
                        max={499}
                        value={spectatorPrice}
                        onChange={(e) => setSpectatorPrice(e.target.value)}
                        className="rw-field px-2"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="rw-label" htmlFor="studio-access">{t('studio.spectatorAccessLabel')}</label>
                    <select
                      id="studio-access"
                      value={spectatorAccess}
                      onChange={(e) => setSpectatorAccess(e.target.value)}
                      className="rw-field"
                    >
                      <option value="open_preview">{t('studio.accessOpenPreview')}</option>
                      <option value="approval_only">{t('studio.accessApprovalOnly')}</option>
                    </select>
                  </div>

                  <button type="submit" className="rw-btn rw-btn-primary w-full">
                    {t('studio.launchRoomBtn')}
                  </button>
                </form>

                <div className="space-y-4">
                  {ledger ? (
                    <div className="rw-card space-y-4 p-5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="flex items-center gap-2 text-sm font-bold text-ivory">
                          <Wallet className="h-4 w-4 text-emerald-400" aria-hidden="true" /> {t('studio.ledgerTitle')}
                        </h3>
                        <span className="rw-badge border border-cyan-400/25 bg-cyan-500/10 text-cyan-200">
                          {t('studio.kycBadge', { status: ledger.payout_kyc_status })}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <div className="rw-card-inset p-3">
                          <div className="text-[10px] uppercase tracking-[0.12em] text-slate-500">{t('common.pending')}</div>
                          <div className="mt-1 text-sm font-bold text-amber-300">{formatCurrency(ledger.summary.pending_inr, 'INR', 2)}</div>
                        </div>
                        <div className="rw-card-inset p-3">
                          <div className="text-[10px] uppercase tracking-[0.12em] text-slate-500">{t('studio.available')}</div>
                          <div className="mt-1 text-sm font-bold text-emerald-300">{formatCurrency(ledger.summary.available_inr, 'INR', 2)}</div>
                        </div>
                        <div className="rw-card-inset p-3">
                          <div className="text-[10px] uppercase tracking-[0.12em] text-slate-500">{t('studio.paidOut')}</div>
                          <div className="mt-1 text-sm font-bold text-ivory">{formatCurrency(ledger.summary.paid_out_inr, 'INR', 2)}</div>
                        </div>
                      </div>
                      {paymentsEnabled ? (
                        <button
                          onClick={() => apiFetch('/api/payments/payout-request', { method: 'POST' }).then((r) => { flash(t('studio.settledToast', { amount: formatCurrency(r.settled_inr, 'INR', 2) })); loadAccount(); }).catch((e) => flash(e.message))}
                          className="rw-btn rw-btn-primary w-full text-xs"
                        >
                          {t('studio.requestPayoutBtn', { min: formatCurrency(100) })}
                        </button>
                      ) : (
                        <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2.5 text-center text-[11px] leading-relaxed text-amber-200">
                          Closed Beta: payments and payouts are disabled until live bank transfer integration is enabled.
                        </div>
                      )}
                    </div>
                  ) : null}

                  {currentUser.payout_kyc_status !== 'approved' ? (
                    <form onSubmit={handleSubmitKyc} className="rw-card space-y-3 p-5">
                      <h3 className="text-sm font-bold text-ivory">{t('studio.kycFormTitle')}</h3>
                      <div>
                        <label className="rw-label" htmlFor="kyc-pan">PAN</label>
                        <input id="kyc-pan" value={kycPan} onChange={(e) => setKycPan(e.target.value)} placeholder={t('studio.panPlaceholder')} required className="rw-field" />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <input value={kycBank} onChange={(e) => setKycBank(e.target.value)} placeholder={t('studio.bankPlaceholder')} required aria-label={t('studio.bankPlaceholder')} className="rw-field px-2" />
                        <input value={kycIfsc} onChange={(e) => setKycIfsc(e.target.value)} placeholder={t('studio.ifscPlaceholder')} required aria-label={t('studio.ifscPlaceholder')} className="rw-field px-2" />
                      </div>
                      <button type="submit" className="rw-btn rw-btn-quiet w-full text-xs">
                        {t('studio.submitKycBtn')}
                      </button>
                    </form>
                  ) : null}
                </div>
              </div>
            )}

            {showThemeCreator && currentUser.role !== 'participant' ? (
              <form onSubmit={handleCreateCustomTheme} className="rw-card mt-5 space-y-3 p-5">
                <div>
                  <p className="rw-eyebrow">
                    <span className="rw-eyebrow-rule" aria-hidden="true" />
                    Template
                  </p>
                  <h3 className="rw-display mt-1.5 text-2xl text-ivory">{t('studio.customThemeTitle')}</h3>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <input value={customThemeTitle} onChange={(e) => setCustomThemeTitle(e.target.value)} placeholder={t('studio.themeTitlePlaceholder')} required aria-label={t('studio.themeTitlePlaceholder')} className="rw-field" />
                  <input value={customThemeCategory} onChange={(e) => setCustomThemeCategory(e.target.value)} placeholder={t('studio.themeCategoryPlaceholder')} required aria-label={t('studio.themeCategoryPlaceholder')} className="rw-field" />
                </div>
                <input value={customThemeDesc} onChange={(e) => setCustomThemeDesc(e.target.value)} placeholder={t('studio.themeDescPlaceholder')} required aria-label={t('studio.themeDescPlaceholder')} className="rw-field" />
                <textarea rows={2} value={customThemePrompt} onChange={(e) => setCustomThemePrompt(e.target.value)} placeholder={t('studio.themePromptPlaceholder')} required aria-label={t('studio.themePromptPlaceholder')} className="rw-field resize-none" />
                <input value={customRolesCsv} onChange={(e) => setCustomRolesCsv(e.target.value)} placeholder={t('studio.themeRolesPlaceholder')} required aria-label={t('studio.themeRolesPlaceholder')} className="rw-field" />
                <button type="submit" className="rw-btn rw-btn-primary w-full text-xs">{t('studio.saveThemeBtn')}</button>
              </form>
            ) : null}
          </div>
        ) : nav === 'safety' && currentUser ? (
          <div className="mx-auto max-w-4xl">
            <PageHeader
              eyebrow="Trust & Safety"
              title={t('menu.safety')}
              subtitle={t('safety.guidelinesAppealsBody')}
              backLabel={t('nav.home')}
              onBack={() => setNav('lobby')}
            />
            <div className="grid gap-5 md:grid-cols-[1.15fr_0.85fr] md:items-start">
              <section className="rw-card space-y-4 p-5">
                <h2 className="flex items-center gap-2 text-sm font-bold text-ivory">
                  <Flag className="h-4 w-4 text-rose-400" aria-hidden="true" /> {t('safety.myReportsTitle')}
                </h2>
                {myReports.length === 0 ? (
                  <p className="rw-card-inset p-6 text-center text-xs text-slate-300">{t('safety.noReports')}</p>
                ) : (
                  <div className="space-y-2">
                    {myReports.map((r) => (
                      <div key={r.id} className="rw-card-inset flex flex-wrap items-center justify-between gap-2 p-3.5">
                        <div className="min-w-0">
                          <div className="font-mono text-xs font-semibold text-ivory">{r.report_number}</div>
                          <div className="text-[11px] text-slate-300">{r.report_category} ({r.reported_entity_type})</div>
                        </div>
                        <span className="rw-badge shrink-0 border border-amber-400/25 bg-amber-500/10 text-amber-200">{r.status}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <div className="space-y-5">
                <section className="rw-card space-y-2 p-5">
                  <h2 className="text-sm font-bold text-ivory">{t('safety.guidelinesAppealsTitle')}</h2>
                  <p className="text-xs leading-relaxed text-slate-300">{t('safety.guidelinesAppealsBody')}</p>
                </section>
                <button
                  onClick={() => setNav('notifications')}
                  className="rw-card rw-card-lift flex w-full items-center justify-between gap-3 p-5 text-left"
                >
                  <span className="text-sm font-semibold text-ivory">{t('menu.notifications')}</span>
                  <ArrowRight className="h-4 w-4 text-fuchsia-300" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        ) : nav === 'notifications' && currentUser ? (
          <div className="mx-auto max-w-3xl">
            <PageHeader
              eyebrow="Inbox"
              title={t('menu.notifications')}
              backLabel={t('safety.backToSafety')}
              onBack={() => setNav('safety')}
              action={notifications.some((n) => !n.is_read) ? (
                <button
                  onClick={() => apiFetch('/api/auth/notifications/read-all', { method: 'POST' }).then(loadAccount).catch((err) => flash(err.message))}
                  className="rw-btn rw-btn-quiet text-xs"
                >
                  {t('safety.markAllRead')}
                </button>
              ) : null}
            />

            <section className="mb-5 space-y-2">
              {notifications.length === 0 ? (
                <p className="rw-card p-8 text-center text-xs text-slate-300">{t('safety.noNotifications')}</p>
              ) : (
                notifications.map((n) => (
                  <article
                    key={n.id}
                    className={`rounded-2xl border p-4 ${n.is_read ? 'border-white/[0.07] bg-white/[0.015] text-slate-300' : 'border-fuchsia-500/25 bg-fuchsia-500/[0.07] text-ivory'}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <h2 className="text-sm font-semibold">{n.title}</h2>
                      {n.created_at ? <time className="text-[10px] uppercase tracking-[0.1em] text-slate-500">{formatDateTime(n.created_at)}</time> : null}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed">{n.body}</p>
                  </article>
                ))
              )}
            </section>

            <NotificationPreferences asPage onSave={() => flash(t('notif.savedToast'))} />
          </div>
        ) : nav === 'referrals' && currentUser ? (
          <div className="mx-auto max-w-3xl">
            <PageHeader
              eyebrow="Invite"
              title={t('menu.referrals')}
              backLabel={t('safety.backToSafety')}
              onBack={() => setNav('safety')}
            />
            <ReferralAffiliate asPage user={currentUser} />
          </div>
        ) : nav === 'theme-detail' && selectedThemeRoute ? (
          <div className="mx-auto max-w-5xl">
            <PageHeader
              eyebrow={selectedThemeRoute.category}
              title={selectedThemeRoute.title}
              subtitle={selectedThemeRoute.description}
              backLabel={t('theme.backToWorlds')}
              onBack={() => setNav('explore')}
            />

            <div className="rw-card overflow-hidden">
              <div
                className="relative min-h-[220px] overflow-hidden border-b border-line/70 p-6 sm:p-8"
                style={{ background: selectedThemeRoute.backdrop_gradient }}
              >
                {selectedThemeRoute.slug ? (
                  <>
                    <img
                      src={getWorldArtUrl(selectedThemeRoute.slug)}
                      alt={selectedThemeRoute.title}
                      onError={(e) => { e.currentTarget.style.display = 'none'; }}
                      className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-55"
                    />
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0f0b1a] via-[#0f0b1a]/45 to-transparent" />
                  </>
                ) : null}
                <div className="relative flex h-full items-end">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/40 px-3 py-1.5 text-[11px] font-medium text-white backdrop-blur-md">
                    <Headphones className="h-3.5 w-3.5" aria-hidden="true" /> {selectedThemeRoute.ambient_label}
                  </span>
                </div>
              </div>

              <div className="space-y-6 p-5 sm:p-7">
                <div>
                  <p className="rw-eyebrow">
                    <span className="rw-eyebrow-rule" aria-hidden="true" />
                    {t('theme.openingScene')}
                  </p>
                  <p className="rw-display-italic mt-2 text-xl leading-snug text-ivory sm:text-2xl">
                    &ldquo;{selectedThemeRoute.opening_prompt}&rdquo;
                  </p>
                </div>

                <div>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h2 className="text-[13px] font-bold uppercase tracking-[0.14em] text-slate-300">{t('theme.rolesTitle')}</h2>
                    <span className="text-[12px] text-slate-400">{t('theme.oneRoleOneChar')}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                    {(selectedThemeRoute.roles || []).map((r, i) => (
                      <div key={`${r.role}-${i}`} className="rw-card-inset flex flex-col items-center p-3 text-center">
                        <img src={r.avatar} alt={r.role} loading="lazy" className="h-11 w-11 rounded-full bg-slate-800 object-cover ring-2 ring-fuchsia-400/25" />
                        <span className="mt-2 text-[12px] font-semibold text-ivory">{r.role}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-slate-300">
                  <span>{t('theme.durationNote')}</span>
                  <span className="text-slate-500">·</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-ember">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('hero.freePreview')}
                  </span>
                </p>

                <div className="flex flex-wrap gap-2 border-t border-line/70 pt-5">
                  {(() => {
                    const liveRoom = rooms.find((r) => r.theme?.slug && r.theme.slug === selectedThemeRoute.slug);
                    return liveRoom ? (
                      <>
                        <button onClick={() => openRoom(liveRoom.id)} className="rw-btn rw-btn-primary min-h-11 px-5 text-[13px]">
                          <Play className="h-4 w-4" aria-hidden="true" />
                          {t('rooms.previewBtn')}
                        </button>
                        <button
                          onClick={() => {
                            if (!currentUser) { setAuthOpen(true); return; }
                            setSelectedThemeId(String(selectedThemeRoute.id));
                            setNav('studio');
                          }}
                          className="rw-btn rw-btn-quiet min-h-11 px-4 text-[13px]"
                        >
                          {t('theme.hostWithTheme')}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          onClick={() => {
                            if (!currentUser) { setAuthOpen(true); return; }
                            setSelectedThemeId(String(selectedThemeRoute.id));
                            setNav('studio');
                          }}
                          className="rw-btn rw-btn-primary min-h-11 px-5 text-[13px]"
                        >
                          {t('theme.hostWithTheme')}
                        </button>
                        <button
                          onClick={() => setPreviewTheme(selectedThemeRoute)}
                          className="rw-btn rw-btn-quiet min-h-11 px-4 text-[13px]"
                        >
                          {t('theme.quickPreview')}
                        </button>
                      </>
                    );
                  })()}
                </div>
              </div>
            </div>
          </div>
        ) : nav === 'admin' && currentUser?.role === 'admin' ? (
          <AdminPanel />
        ) : null}
      </main>
      </div>

      {mobileBottomNavVisible && (
        <nav aria-label={t('nav.home')} className="fixed inset-x-0 bottom-0 z-30 lg:hidden">
          <div className="mx-auto max-w-md px-3 pb-[calc(20px+env(safe-area-inset-bottom))]">
            <div className="relative flex h-[72px] items-center justify-between overflow-visible rounded-[1.4rem] border border-white/10 bg-[#0c0916]/85 px-1.5 shadow-[0_-10px_40px_-14px_rgba(0,0,0,0.95)] backdrop-blur-xl">
              {[
                { id: 'lobby', label: t('nav.home'), Icon: Home },
                { id: 'explore', label: t('nav.explore'), Icon: Compass }
              ].map((item) => (
                <button
                  key={item.id}
                  onClick={() => { setActiveRoomId(null); setNav(item.id); }}
                  aria-current={nav === item.id ? 'page' : undefined}
                  className={`flex h-full flex-1 flex-col items-center justify-center gap-1 rounded-xl text-[10px] font-medium transition ${nav === item.id ? 'bg-white/[0.06] text-fuchsia-300' : 'text-slate-300'}`}
                >
                  <item.Icon className="h-[22px] w-[22px]" aria-hidden="true" />
                  {item.label}
                </button>
              ))}

              <button
                onClick={() => {
                  if (!currentUser) { setAuthOpen(true); return; }
                  setActiveRoomId(null);
                  setNav('studio');
                }}
                aria-label={t('home.createRoom')}
                className="relative -mt-7 grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-fuchsia-500 via-purple-600 to-indigo-600 text-white shadow-[0_12px_28px_-12px_rgba(217,70,239,1)] ring-4 ring-[#08060d] active:scale-95"
              >
                <Plus className="h-6 w-6" aria-hidden="true" />
              </button>

              <button
                onClick={() => { setActiveRoomId(null); setNav('communities'); }}
                aria-current={nav === 'communities' || nav === 'community' ? 'page' : undefined}
                className={`flex h-full flex-1 flex-col items-center justify-center gap-1 rounded-xl text-[10px] font-medium transition ${nav === 'communities' || nav === 'community' ? 'bg-white/[0.06] text-fuchsia-300' : 'text-slate-300'}`}
              >
                <Users className="h-[22px] w-[22px]" aria-hidden="true" />
                {t('nav.communities')}
              </button>
              <button
                onClick={() => {
                  if (!currentUser) { setAuthOpen(true); return; }
                  setActiveRoomId(null);
                  setNav('myspace');
                }}
                aria-current={nav === 'myspace' || nav === 'profile' ? 'page' : undefined}
                className={`flex h-full flex-1 flex-col items-center justify-center gap-1 rounded-xl text-[10px] font-medium transition ${nav === 'myspace' || nav === 'profile' ? 'bg-white/[0.06] text-fuchsia-300' : 'text-slate-300'}`}
              >
                <User className="h-[22px] w-[22px]" aria-hidden="true" />
                {t('nav.mySpace')}
              </button>
            </div>
          </div>
        </nav>
      )}

      <LegalModal doc={legalDoc} onClose={() => setLegalDoc(null)} />
      <OnboardingModal
        open={onboardingOpen && Boolean(currentUser)}
        user={currentUser}
        interests={interests}
        onClose={() => setOnboardingOpen(false)}
        onComplete={({ primary_mode }) => {
          setActiveRoomId(null);
          setNav(primary_mode === 'owner' ? 'studio' : 'communities');
          loadAccount();
        }}
      />

      <AuthModal
        open={authOpen}
        inviteOnly={Boolean(systemStatus.invite_only)}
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
