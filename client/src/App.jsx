import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight, Bell, Bot, ChevronDown, ChevronLeft, ChevronRight, Clock, Globe,
  Compass, Crown, Eye, Flag, Home, LayoutGrid, LogOut, MoreHorizontal, Play, Plus, Radio, Shield,
  ShieldCheck, Sparkles, Theater, Trophy, User, Users, Wallet
} from 'lucide-react';
import { apiFetch, getStoredToken, resolveMediaUrl, setStoredToken } from './api';
import { useI18n } from './i18n/I18nProvider.jsx';
import { OnboardingModal, isOnboarded } from './components/OnboardingModal';
import { DiscussionHome } from './components/DiscussionHome';
import { ExperienceGate } from './components/ExperienceGate';
import { LanguageWelcome, isWelcomeDone } from './components/LanguageWelcome';
import { getExperience, saveExperience, isDiscussion } from './lib/experience';
import { STORY_LANGUAGES } from './lib/discoveryFilters';
import { HomeView } from './components/HomeView';
import { PageHeader } from './components/ui';
import { DesktopTopNav, MobileTopBar } from './components/AppChrome';
import { getWorldArtUrl } from './lib/art';
import { startVisitTracking } from './lib/visitTracking';
import { GENRES, genreLabel } from './lib/genres.js';
import { storyCopy } from './i18n/storyCopy.js';
import { defaultRoleGender, fixedRoleGender, roleGenderLabel } from './lib/roleGender.js';
import { roomDisplayTitle } from './lib/roomTitle.js';
import { AmbientSoundBadge } from './components/AmbientSound.jsx';

// Deep screens are not needed for the first paint. Each one is its own file,
// so the first page stays small and quick on slow mobile networks.
const lazyNamed = (load, name) => lazy(() => load().then((m) => ({ default: m[name] })));
const AuthModal = lazyNamed(() => import('./components/AuthModal'), 'AuthModal');
const LegalModal = lazyNamed(() => import('./components/LegalModal'), 'LegalModal');
const RoomView = lazyNamed(() => import('./components/RoomView'), 'RoomView');
const ReportModal = lazyNamed(() => import('./components/ReportModal'), 'ReportModal');
const AdminPanel = lazyNamed(() => import('./components/AdminPanel'), 'AdminPanel');
const NotificationPreferences = lazyNamed(() => import('./components/NotificationPreferences'), 'NotificationPreferences');
const ReferralAffiliate = lazyNamed(() => import('./components/ReferralAffiliate'), 'ReferralAffiliate');
const ThemePreviewModal = lazyNamed(() => import('./components/ThemePreviewModal'), 'ThemePreviewModal');
const ProfileView = lazyNamed(() => import('./components/ProfileView'), 'ProfileView');
const FlowView = lazyNamed(() => import('./components/FlowView'), 'FlowView');
const ExploreView = lazyNamed(() => import('./components/ExploreView'), 'ExploreView');
const CommunitiesView = lazyNamed(() => import('./components/CommunitiesView'), 'CommunitiesView');
const CommunityView = lazyNamed(() => import('./components/CommunityView'), 'CommunityView');
const MyCommunitiesView = lazyNamed(() => import('./components/MyCommunitiesView'), 'MyCommunitiesView');
const OwnerDashboardView = lazyNamed(() => import('./components/OwnerDashboardView'), 'OwnerDashboardView');
const GamesView = lazyNamed(() => import('./components/GamesView'), 'GamesView');
const MySpaceView = lazyNamed(() => import('./components/MySpaceView'), 'MySpaceView');
const RoomsView = lazyNamed(() => import('./components/RoomsView'), 'RoomsView');
const GenresView = lazyNamed(() => import('./components/GenresView'), 'GenresView');
const AvatarStudioModal = lazyNamed(() => import('./components/AvatarStudioModal'), 'AvatarStudioModal');

// Sentinel in the story-theme picker that opens the theme creator instead.
const NEW_THEME_OPTION = '__new_theme__';

// The server answers these paths with the app shell, so a bookmark or a shared
// link must open the section the path names. Without this map the URL was
// ignored and the page kept on the device won, so /safety could show Home.
const PATH_SECTIONS = {
  '/genres': 'genres',
  '/rooms': 'rooms',
  '/explore': 'explore',
  '/worlds': 'explore',
  '/stories': 'explore',
  '/story': 'explore',
  '/communities': 'communities',
  '/community': 'communities',
  '/how-it-works': 'flow',
  '/safety': 'safety',
  '/my-space': 'myspace',
  '/admin': 'admin'
};

// The address to show for a section, so a refresh lands on the same page.
const SECTION_PATHS = {
  genres: '/genres',
  rooms: '/rooms',
  explore: '/explore',
  communities: '/communities',
  flow: '/how-it-works',
  safety: '/safety',
  myspace: '/my-space',
  admin: '/admin'
};

function sectionFromPath(pathname) {
  const parts = String(pathname || '').split('/').filter(Boolean);
  if (!parts.length) return null;
  const clean = '/' + parts.join('/').toLowerCase();
  if (PATH_SECTIONS[clean]) return PATH_SECTIONS[clean];
  return PATH_SECTIONS['/' + parts[0].toLowerCase()] || null;
}

function legalDocFromPath(pathname) {
  const parts = String(pathname || '').split('/').filter(Boolean);
  const clean = '/' + parts.join('/').toLowerCase();
  if (clean === '/privacy') return 'privacy';
  if (clean === '/terms') return 'terms';
  return null;
}

// One browser history entry for each page inside the app. Without this the
// browser Back button left the site instead of going to the previous page.
function historySnapshotKey(snap) {
  return JSON.stringify([
    snap.nav, snap.activeRoomId, snap.themeBackTo, snap.selectedThemeIdRoute,
    snap.selectedCommunityId, snap.selectedOwnerCommunityId, snap.legalDoc, snap.previewThemeId
  ]);
}

// The address to store for a history entry, so Back and refresh land on the
// same page. The ?room= parameter follows the open room.
function urlForSnapshot(snap) {
  let path = window.location.pathname;
  if (snap.legalDoc === 'privacy') path = '/privacy';
  else if (snap.legalDoc === 'terms') path = '/terms';
  else if (SECTION_PATHS[snap.nav]) path = SECTION_PATHS[snap.nav];
  else if (snap.nav === 'lobby') path = '/';
  const params = new URLSearchParams(window.location.search);
  if (snap.activeRoomId) params.set('room', String(snap.activeRoomId));
  else params.delete('room');
  const query = params.toString();
  return `${path}${query ? `?${query}` : ''}${window.location.hash}`;
}


export default function App() {
  // lobby | flow | explore | communities | community | games | myspace | profile |
  // characters | studio | safety | admin | notifications | referrals | theme-detail
  const [nav, setNav] = useState(() => sectionFromPath(window.location.pathname) || sessionStorage.getItem('rw_nav') || 'lobby');
  // Two ways into the site: a story room (role play) or a talk room (group
  // discussion). The pick is stored on the device and can change at any time.
  const [experience, setExperienceState] = useState(() => getExperience() || 'roleplay');
  // A first visit asks for a way in, but only on the home address. A deep link
  // to a page or a legal document must open what the link names.
  const [experienceGateOpen, setExperienceGateOpen] = useState(() => {
    if (getExperience()) return false;
    const path = window.location.pathname;
    const section = sectionFromPath(path);
    return (section === null || section === 'lobby') && !legalDocFromPath(path);
  });
  // A new visitor picks a language and sees two short tips first.
  const [welcomeDone, setWelcomeDone] = useState(() => isWelcomeDone());
  const [homeNonce, setHomeNonce] = useState(0);
  const [roomsNonce, setRoomsNonce] = useState(0);
  const [selectedThemeIdRoute, setSelectedThemeIdRoute] = useState(() => {
    const saved = sessionStorage.getItem('rw_themeRoute');
    return saved ? saved : null;
  });
  // The page a story detail was opened from, so its back link returns there.
  const [themeBackTo, setThemeBackTo] = useState(() => sessionStorage.getItem('rw_themeBack') || 'explore');
  const {
    t, appLanguage, setAppLanguage, isComplete, registry, messages,
    formatCurrency, formatNumber, formatDateTime
  } = useI18n();
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  // True once the saved sign-in has been checked (found, missing or expired).
  const [accountChecked, setAccountChecked] = useState(false);
  const [characters, setCharacters] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [endedRooms, setEndedRooms] = useState([]);

  const involvedStories = useMemo(() => {
    if (!currentUser?.id) return [];
    const uid = Number(currentUser.id);
    const seen = new Set();
    const out = [];
    for (const room of rooms || []) {
      if (room.status && room.status !== 'live') continue;
      const isMaster = Number(room.master_user_id ?? room.master?.id) === uid;
      const isParticipant = Array.isArray(room.seats) && room.seats.some((s) => Number(s.user_id) === uid);
      if (!isMaster && !isParticipant) continue;
      if (seen.has(room.id)) continue;
      seen.add(room.id);
      const name = roomDisplayTitle(room, appLanguage);
      if (!name) continue;
      out.push({ id: room.id, name });
    }
    return out;
  }, [rooms, currentUser, appLanguage]);
  const [themes, setThemes] = useState([]);
  // A master's own themes stay out of the public catalogue but must be hostable.
  const [myThemes, setMyThemes] = useState([]);
  const [communities, setCommunities] = useState([]);
  const [myCommunities, setMyCommunities] = useState([]);
  const [upcomingEvents, setUpcomingEvents] = useState([]);
  const [activityTemplates, setActivityTemplates] = useState([]);
  const [selectedCommunityId, setSelectedCommunityId] = useState(null);
  const [selectedOwnerCommunityId, setSelectedOwnerCommunityId] = useState(null);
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
  const [legalDoc, setLegalDoc] = useState(() => legalDocFromPath(window.location.pathname));
  const [reportTarget, setReportTarget] = useState(null);
  const [communitiesCreateOpen, setCommunitiesCreateOpen] = useState(false);
  const [previewTheme, setPreviewTheme] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [myReports, setMyReports] = useState([]);
  const [ledger, setLedger] = useState(null);
  const [systemStatus, setSystemStatus] = useState({ payment_mode: 'disabled', media_uploads_enabled: false });
  const [toast, setToast] = useState('');

  useEffect(() => startVisitTracking(), []);

  const routeSnapshot = useMemo(() => ({
    nav,
    activeRoomId,
    themeBackTo,
    selectedThemeIdRoute,
    selectedCommunityId,
    selectedOwnerCommunityId,
    legalDoc,
    previewThemeId: previewTheme?.id ?? null
  }), [nav, activeRoomId, themeBackTo, selectedThemeIdRoute, selectedCommunityId, selectedOwnerCommunityId, legalDoc, previewTheme]);
  const routeKey = historySnapshotKey(routeSnapshot);
  const lastHistoryKeyRef = useRef(null);
  const lastHistorySnapRef = useRef(null);
  const historyIdxRef = useRef(0);
  const historyReplaceRef = useRef(false);
  const themesRef = useRef([]);
  themesRef.current = themes;

  // The first history entry is the page that is open now.
  useEffect(() => {
    lastHistoryKeyRef.current = historySnapshotKey(routeSnapshot);
    lastHistorySnapRef.current = routeSnapshot;
    window.history.replaceState(
      { __rwHistory: true, __rwIdx: 0, ...routeSnapshot },
      '',
      window.location.href
    );
    const onPopState = (event) => {
      const state = event.state;
      if (!state || !state.__rwHistory) return;
      const resolvedPreview = state.previewThemeId != null
        ? (themesRef.current.find((th) => String(th.id) === String(state.previewThemeId)) || null)
        : null;
      const next = {
        nav: state.nav || 'lobby',
        activeRoomId: state.activeRoomId ?? null,
        themeBackTo: state.themeBackTo || 'explore',
        selectedThemeIdRoute: state.selectedThemeIdRoute ?? null,
        selectedCommunityId: state.selectedCommunityId ?? null,
        selectedOwnerCommunityId: state.selectedOwnerCommunityId ?? null,
        legalDoc: state.legalDoc ?? null,
        previewThemeId: resolvedPreview ? resolvedPreview.id : null
      };
      lastHistoryKeyRef.current = historySnapshotKey(next);
      lastHistorySnapRef.current = next;
      historyIdxRef.current = Number(state.__rwIdx) || 0;
      setLegalDoc(next.legalDoc);
      setPreviewTheme(resolvedPreview);
      setSelectedCommunityId(next.selectedCommunityId);
      setSelectedOwnerCommunityId(next.selectedOwnerCommunityId);
      setThemeBackTo(next.themeBackTo);
      setSelectedThemeIdRoute(next.selectedThemeIdRoute);
      setActiveRoomId(next.activeRoomId);
      setNav(next.nav);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
    // The listener reads refs and setters only, so one mount is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Each move to a new page adds one history entry, so Back returns to the
  // page before. A redirect or a closed overlay replaces the current entry.
  useEffect(() => {
    if (lastHistoryKeyRef.current === routeKey) return;
    const prev = lastHistorySnapRef.current;
    const samePage = Boolean(prev
      && prev.nav === routeSnapshot.nav
      && prev.activeRoomId === routeSnapshot.activeRoomId
      && prev.themeBackTo === routeSnapshot.themeBackTo
      && prev.selectedThemeIdRoute === routeSnapshot.selectedThemeIdRoute
      && prev.selectedCommunityId === routeSnapshot.selectedCommunityId
      && prev.selectedOwnerCommunityId === routeSnapshot.selectedOwnerCommunityId);
    const closingOverlay = samePage && Boolean(prev && (
      (prev.previewThemeId != null && routeSnapshot.previewThemeId == null)
      || (prev.legalDoc != null && routeSnapshot.legalDoc == null)
    ));
    const replace = historyReplaceRef.current || closingOverlay;
    historyReplaceRef.current = false;
    const idx = replace ? historyIdxRef.current : historyIdxRef.current + 1;
    historyIdxRef.current = idx;
    lastHistoryKeyRef.current = routeKey;
    lastHistorySnapRef.current = routeSnapshot;
    const url = urlForSnapshot(routeSnapshot);
    const state = { __rwHistory: true, __rwIdx: idx, ...routeSnapshot };
    if (replace) window.history.replaceState(state, '', url);
    else window.history.pushState(state, '', url);
  }, [routeKey, routeSnapshot]);

  // Keep the current page across a hard refresh so a reload on a story detail
  // page does not bounce the user back to the home page.
  useEffect(() => { sessionStorage.setItem('rw_nav', nav); }, [nav]);

  // Pages that need a signed-in user render nothing without one. Send a
  // visitor who is not signed in home and open the sign-in form instead. Waits
  // for the stored sign-in check, so a signed-in user who reloads one of these
  // pages is not sent away.
  useEffect(() => {
    const accountOnly = ['myspace', 'profile', 'characters', 'studio', 'admin', 'notifications', 'referrals', 'community'];
    if (!accountOnly.includes(nav)) return;
    // Some of these pages also need a chosen item or the admin role.
    const needsPick = nav === 'community' && selectedCommunityId == null;
    const allowed = nav === 'admin' ? currentUser?.role === 'admin' : !!currentUser;
    if (allowed && !needsPick) return;
    // Signed in but not allowed here (a normal user opening the admin page):
    // go home, no sign-in prompt needed.
    if (currentUser) { historyReplaceRef.current = true; setNav('lobby'); return; }
    const goHome = () => { historyReplaceRef.current = true; setNav('lobby'); setAuthOpen(true); };
    // No saved sign-in at all: nothing can appear here, so leave at once.
    if (!getStoredToken() || accountChecked) { goHome(); return; }
    // Saved sign-in still being checked: give it a moment, then leave anyway so
    // a slow account call cannot leave a blank page.
    const timer = setTimeout(goHome, 4000);
    return () => clearTimeout(timer);
  }, [nav, currentUser, accountChecked, selectedCommunityId]);
  useEffect(() => {
    if (selectedThemeIdRoute != null) sessionStorage.setItem('rw_themeRoute', String(selectedThemeIdRoute));
    else sessionStorage.removeItem('rw_themeRoute');
  }, [selectedThemeIdRoute]);
  useEffect(() => { sessionStorage.setItem('rw_themeBack', themeBackTo); }, [themeBackTo]);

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

  // A hard refresh always lands at the top of the page.
  useEffect(() => {
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, []);

  // Apply saved accessibility and language preferences for signed-in users.
  // Text scaling is rem-based, and the locale provider owns text direction.
  useEffect(() => {
    const root = document.documentElement;
    const scale = preferences?.text_scale === 'xlarge' ? '20px'
      : preferences?.text_scale === 'large' ? '18px' : '16px';
    root.style.fontSize = scale;
    const language = preferences?.interface_language;
    if (language) setAppLanguage(language);
  }, [preferences, messages, setAppLanguage]);

  // Character form
  const [newCharName, setNewCharName] = useState('');
  const [newCharBio, setNewCharBio] = useState('');
  const [newCharPersonality, setNewCharPersonality] = useState('');

  // Room creation form
  const [selectedThemeId, setSelectedThemeId] = useState('');
  const [masterCharName, setMasterCharName] = useState('');
  const [roomDuration, setRoomDuration] = useState(30);
  // Two top-level categories: 1) Role plays 2) Discussion groups.
  const [roomCategory, setRoomCategory] = useState('roleplay');
  // Set before the story starts: normal story chat, or intimate/romantic chat.
  const [roomChatMode, setRoomChatMode] = useState('story');
  // The setup form stays short. Extra controls sit behind this switch.
  const [showAdvancedForm, setShowAdvancedForm] = useState(false);
  const [castPrice, setCastPrice] = useState(49);
  // The role the Master plays. Empty means the Story Master, who narrates.
  // AI seats are picked inside the live room, not in this form.
  const [masterRoleChoice, setMasterRoleChoice] = useState('');
  const [spectatorPrice, setSpectatorPrice] = useState(19);
  const [spectatorAccess, setSpectatorAccess] = useState('open_preview');
  const [roomTopic, setRoomTopic] = useState('');
  const [roomType, setRoomType] = useState('live');
  const [roomCapacity, setRoomCapacity] = useState(6);
  const [roleGenders, setRoleGenders] = useState([]);
  const [scheduledStart, setScheduledStart] = useState('');
  const [avatarStudioChar, setAvatarStudioChar] = useState(null);

  // Custom theme form
  const [showThemeCreator, setShowThemeCreator] = useState(false);
  const [customThemeTitle, setCustomThemeTitle] = useState('');
  // New rooms open in the language the Master is reading the studio in, not in
  // the story's authored language. The story language stays one choice away.
  const [roomLanguage, setRoomLanguage] = useState(() => {
    const codes = STORY_LANGUAGES.map((lang) => lang.code);
    return codes.includes(appLanguage) ? appLanguage : 'en';
  });
  const [customThemeCategory, setCustomThemeCategory] = useState(() => t('studio.defaultThemeCategory'));
  const [customThemeGenre, setCustomThemeGenre] = useState('fantasy');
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
  // The discussion side wears a light, social shell; role play keeps the stage.
  const socialChrome = isDiscussion(experience);

  // A slow or stalled public call must not keep the lobby on its loading cards:
  // after 6 s, switch to the normal empty/error text. A later success still
  // switches the page to the loaded content.
  useEffect(() => {
    if (publicStatus !== 'loading') return undefined;
    const timer = setTimeout(() => setPublicStatus((s) => (s === 'loading' ? 'error' : s)), 6000);
    return () => clearTimeout(timer);
  }, [publicStatus]);

  const loadPublic = useCallback(async () => {
    const fetchPublic = () => Promise.all([
      apiFetch('/api/rooms?status=live'),
      apiFetch('/api/rooms?status=ended'),
      apiFetch('/api/themes'),
      apiFetch('/api/communities?limit=6').catch(() => ({ communities: [] })),
      apiFetch('/api/activities').catch(() => ({ templates: [] })),
      apiFetch('/api/health').catch(() => null)
    ]);
    try {
      // One quiet retry: a phone on a weak link often fails the first attempt
      // and succeeds on the second.
      let results;
      try {
        results = await fetchPublic();
      } catch {
        results = await fetchPublic();
      }
      const [liveRes, endedRes, themesRes, communitiesRes, activitiesRes, healthRes] = results;
      setRooms(liveRes.rooms || []);
      setEndedRooms(endedRes.rooms || []);
      setThemes(themesRes.themes || []);
      setMyThemes(themesRes.my_themes || []);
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
      setAccountChecked(true);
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

      const [mineRes, eventsRes] = await Promise.all([
        apiFetch('/api/communities/mine').catch(() => ({ communities: [] })),
        apiFetch('/api/communities/events/upcoming').catch(() => ({ events: [] }))
      ]);
      setMyCommunities(mineRes.communities || []);
      setUpcomingEvents(eventsRes.events || []);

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
      setAccountChecked(true);
    } catch {
      setStoredToken('');
      setCurrentUser(null);
      setAccountChecked(true);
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
      window.history.replaceState(window.history.state, '', nextUrl);
      flash('Access codes are not accepted from links. Paste your code in the Admin login modal.');
    }
    // A shared link can point at one room: open it straight away.
    const linkedRoom = params.get('room');
    if (linkedRoom && /^\d+$/.test(linkedRoom)) {
      historyReplaceRef.current = true;
      setActiveRoomId(Number(linkedRoom));
    }
    loadAccount();
  }, [loadPublic, loadAccount]);

  const selectedThemeRoute = useMemo(
    () => themes.find((th) => String(th.id) === String(selectedThemeIdRoute)) || null,
    [themes, selectedThemeIdRoute]
  );

  // If a persisted theme-detail page can no longer be resolved (e.g. the
  // theme was removed), fall back to home instead of hanging on the loader.
  // A failed public load counts too: there is nothing left to resolve.
  useEffect(() => {
    if (nav === 'theme-detail' && publicStatus !== 'loading' && !selectedThemeRoute) {
      historyReplaceRef.current = true;
      setNav('lobby');
      setSelectedThemeIdRoute(null);
      sessionStorage.removeItem('rw_nav');
      sessionStorage.removeItem('rw_themeRoute');
    }
  }, [nav, publicStatus, selectedThemeRoute]);


  // The Studio hosts with the catalogue plus the master's own unlisted themes.
  const studioThemes = useMemo(() => {
    const seen = new Set(themes.map((th) => String(th.id)));
    return [...themes, ...myThemes.filter((th) => !seen.has(String(th.id)))];
  }, [themes, myThemes]);

  const selectedThemeForCast = useMemo(
    () => studioThemes.find((th) => String(th.id) === String(selectedThemeId)) || null,
    [studioThemes, selectedThemeId]
  );

  useEffect(() => {
    const roles = selectedThemeForCast?.roles || [];
    setRoleGenders(roles.map((role, index) => defaultRoleGender(role, index)));
    // A story room has no narrator: its owner plays one of the story characters.
    const firstRole = roles[0]?.name || '';
    setMasterRoleChoice(firstRole);
    setMasterCharName(firstRole);
  }, [selectedThemeForCast?.id]);

  // The lobby, the room list and the studio follow the chosen experience, so a
  // discussion visitor never sees story indexes or books.
  const discussionRooms = useMemo(
    () => rooms.filter((room) => (room.primary_genre || 'roleplay') === 'discussion'),
    [rooms]
  );
  const roleplayRooms = useMemo(
    () => rooms.filter((room) => (room.primary_genre || 'roleplay') !== 'discussion'),
    [rooms]
  );

  useEffect(() => {
    if (nav === 'studio' && isDiscussion(experience)) setRoomCategory('discussion');
  }, [nav, experience]);

  // Talking is free by default: a discussion group opens at zero, and the Master
  // can still set a price. Story rooms keep the usual ticket defaults.
  useEffect(() => {
    if (roomCategory === 'discussion') {
      setCastPrice(0);
      setSpectatorPrice(0);
    } else {
      setCastPrice(49);
      setSpectatorPrice(19);
    }
  }, [roomCategory]);

  const effectiveRoleGenders = useMemo(
    () => (selectedThemeForCast?.roles || []).map((role, index) => roleGenders[index] || defaultRoleGender(role, index)),
    [selectedThemeForCast, roleGenders]
  );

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
    // A group is its topic: the server refuses a discussion room without one.
    if (roomCategory === 'discussion' && !roomTopic.trim()) {
      flash(t('studio.topicRequiredDiscussion'));
      return;
    }
    try {
      const res = await apiFetch('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({
          primary_genre: roomCategory,
          theme_id: roomCategory === 'roleplay' ? Number(selectedThemeId) : undefined,
          master_character_name: masterCharName.trim() || undefined,
          topic: roomTopic.trim() || undefined,
          duration_minutes: Number(roomDuration),
          cast_price_inr: Number(castPrice),
          master_role: roomCategory === 'roleplay' && masterRoleChoice ? masterRoleChoice : undefined,
          // Every cast seat opens with an AI character, so the full cast is in
          // the story from the first line. A discussion group gets one AI co-host.
          ai_seat_numbers: roomCategory === 'roleplay' ? [2, 3, 4, 5, 6] : [2],
          spectator_price_inr: Number(spectatorPrice),
          spectator_access: spectatorAccess,
          room_type: roomType,
          capacity: Number(roomCapacity),
          role_genders: effectiveRoleGenders,
          scheduled_start_at: roomType === 'scheduled' ? new Date(scheduledStart).toISOString() : undefined,
          language_code: roomLanguage || undefined
        })
      });
      flash(t('studio.roomStartedToast'));
      setRoomTopic('');
      await loadPublic();
      openRoom(res.room.id);
    } catch (err) {
      flash(err.message);
    }
  }

  async function handleRegenerateThemeVisuals(themeId) {
    try {
      flash('Generating AI visuals…');
      const res = await apiFetch(`/api/themes/${themeId}/visuals`, {
        method: 'POST',
        body: JSON.stringify({ regenerate: true })
      });
      await loadPublic();
      flash(`Visuals regenerated with ${res.provider} in ${Math.round((res.duration_ms || 0) / 1000)}s`);
    } catch (err) {
      flash(err.message);
    }
  }

  // The theme creator opens from the theme picker as well as the header button.
  function openThemeCreator() {
    setShowThemeCreator(true);
    requestAnimationFrame(() => {
      document.getElementById('studio-theme-creator')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
  }

  async function handleCreateCustomTheme(e) {
    e.preventDefault();
    try {
      const roles = customRolesCsv.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 6);
      const res = await apiFetch('/api/themes', {
        method: 'POST',
        body: JSON.stringify({
          title: customThemeTitle,
          category: customThemeCategory,
          genre: customThemeGenre,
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
      requestAnimationFrame(() => {
        document.getElementById('studio-theme')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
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
    setSelectedOwnerCommunityId(null);
    setMyCommunities([]);
    setUpcomingEvents([]);
    setActiveRoomId(null);
    historyReplaceRef.current = true;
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
    setNav(mode === 'owner' ? 'owner-dashboard' : 'communities');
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

  // Role play and group discussion are two homes over the same account. A switch
  // lands on the lobby of the chosen side and closes any open room.
  const switchExperience = useCallback((next) => {
    const picked = next === 'discussion' ? 'discussion' : 'roleplay';
    setExperienceState(picked);
    saveExperience(picked);
    setExperienceGateOpen(false);
    setActiveRoomId(null);
    setNav('lobby');
    setHomeNonce((n) => n + 1);
    flash(t(picked === 'discussion' ? 'experience.nowDiscussion' : 'experience.nowRoleplay'));
  }, [t]);

  // "Start a group" from the discussion home opens the Studio already set to a
  // discussion room, with the picked topic filled in.
  function startDiscussionGroup(topic = '') {
    if (!currentUser) {
      setAuthOpen(true);
      return;
    }
    setRoomCategory('discussion');
    setRoomTopic(topic);
    setActiveRoomId(null);
    setNav('studio');
  }

  return (
    <div className={`min-h-screen overflow-x-clip text-ivory ${socialChrome && !activeRoomId ? 'rw-social' : ''} ${mobileBottomNavVisible ? 'pb-[calc(96px+env(safe-area-inset-bottom))] lg:pb-0' : 'pb-0'}`}>
      <DesktopTopNav
        nav={nav}
        onNavigate={(id) => { setActiveRoomId(null); setNav(id); if (id === 'lobby') setHomeNonce((n) => n + 1); }}
        onGoLive={() => {
          setActiveRoomId(null);
          setNav('rooms');
          setRoomsNonce((n) => n + 1);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        involvedStories={involvedStories}
        onOpenRoom={openRoom}
        currentUser={currentUser}
        rooms={rooms}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={logout}
        onSwitchMode={switchMode}
        primaryMode={preferences?.primary_mode || 'audience'}
        experience={experience}
        onSwitchExperience={switchExperience}
      />

      <div>
        <MobileTopBar
          currentUser={currentUser}
          onNavigate={(id) => { setActiveRoomId(null); setNav(id); if (id === 'lobby') setHomeNonce((n) => n + 1); }}
          onOpenAuth={() => setAuthOpen(true)}
          involvedStories={activeRoomId ? [] : involvedStories}
          onOpenRoom={openRoom}
          experience={experience}
          onSwitchExperience={switchExperience}
        />


      {toast && (
        <div role="status" className="fixed bottom-[calc(6rem+env(safe-area-inset-bottom))] right-4 z-50 rounded-xl border border-fuchsia-500/40 bg-[#0f0b1a]/95 px-4 py-2.5 text-xs font-medium text-ivory shadow-2xl backdrop-blur-md md:bottom-6">
          {toast}
        </div>
      )}

      {/* Main Container */}
      <main className={`mx-auto w-full min-w-0 max-w-[1280px] px-4 sm:px-6 lg:px-8 ${activeRoomId ? 'pt-2 pb-0' : 'pb-28 pt-3 lg:pb-12 lg:pt-8'}`}>
        <Suspense fallback={<div className="flex min-h-[45vh] items-center justify-center"><span className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-fuchsia-400" /></div>}>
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
            onBackHome={() => { setActiveRoomId(null); setNav('lobby'); }}
            onOpenRooms={() => { setActiveRoomId(null); setNav('rooms'); }}
          />
        ) : nav === 'lobby' && isDiscussion(experience) ? (
          <DiscussionHome
            currentUser={currentUser}
            rooms={discussionRooms}
            roleplayRooms={roleplayRooms}
            loading={publicStatus === 'loading'}
            onOpenRoom={openRoom}
            onStartGroup={startDiscussionGroup}
            onBrowseAll={() => { setActiveRoomId(null); setNav('rooms'); }}
            onRequireAuth={() => setAuthOpen(true)}
          />
        ) : nav === 'lobby' ? (
          <HomeView
            currentUser={currentUser}
            rooms={roleplayRooms}
            discussionRooms={discussionRooms}
            themes={themes}
            onOpenRooms={() => { setActiveRoomId(null); setNav('rooms'); }}
            onOpenRoom={openRoom}
            onOpenStudio={() => {
              if (!currentUser) { setAuthOpen(true); return; }
              setActiveRoomId(null);
              setNav('studio');
            }}
            onNotice={flash}
            onExploreAll={() => { setActiveRoomId(null); setNav('explore'); }}
            onOpenWorld={(id) => { setActiveRoomId(null); setThemeBackTo('lobby'); setSelectedThemeIdRoute(id); setNav('theme-detail'); }}
            onOpenLegal={setLegalDoc}
            onOpenSafety={() => {
              if (!currentUser) { setAuthOpen(true); return; }
              setActiveRoomId(null);
              setNav('safety');
            }}
            onOpenHowItWorks={() => { setActiveRoomId(null); setNav('flow'); }}
            homeNonce={homeNonce}
            loading={publicStatus === 'loading'}
            loadFailed={publicStatus === 'error'}
            onRetryLoad={loadPublic}
          />
        ) : nav === 'genres' ? (
          <GenresView
            themes={themes}
            rooms={roleplayRooms}
            onOpenWorld={(id) => { setActiveRoomId(null); setThemeBackTo('genres'); setSelectedThemeIdRoute(id); setNav('theme-detail'); }}
            onOpenRoom={openRoom}
            onOpenStudio={() => {
              if (!currentUser) { setAuthOpen(true); return; }
              setActiveRoomId(null);
              setNav('studio');
            }}
          />
        ) : nav === 'rooms' ? (
          <RoomsView
            rooms={isDiscussion(experience) ? discussionRooms : roleplayRooms}
            mode={experience}
            publicStatus={publicStatus}
            currentUser={currentUser}
            onStartGroup={() => startDiscussionGroup('')}
            resetNonce={roomsNonce}
            onOpenRoom={openRoom}
            onOpenStudio={() => {
              if (!currentUser) { setAuthOpen(true); return; }
              setActiveRoomId(null);
              setNav('studio');
            }}
            onExploreThemes={() => { setActiveRoomId(null); setNav('explore'); }}
          />
        ) : nav === 'explore' ? (
          <ExploreView
            rooms={roleplayRooms}
            themes={themes}
            publicStatus={publicStatus}
            onOpenRoom={openRoom}
            onOpenWorld={(id) => { setActiveRoomId(null); setThemeBackTo('explore'); setSelectedThemeIdRoute(id); setNav('theme-detail'); }}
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
        ) : nav === 'my-communities' ? (
          <MyCommunitiesView
            currentUser={currentUser}
            onOpenCommunity={(id) => { setActiveRoomId(null); setSelectedCommunityId(id); setNav('community'); }}
            onOpenDashboard={(id) => { setActiveRoomId(null); setSelectedOwnerCommunityId(id); setNav('owner-dashboard'); }}
            onOpenDiscover={() => { setActiveRoomId(null); setNav('communities'); }}
            onOpenCreate={() => {
              if (!currentUser) { setAuthOpen(true); return; }
              setActiveRoomId(null);
              setCommunitiesCreateOpen(true);
              setNav('communities');
            }}
            onRequireAuth={() => setAuthOpen(true)}
            onToast={(msg) => flash(msg)}
          />
        ) : nav === 'owner-dashboard' ? (
          <OwnerDashboardView
            currentUser={currentUser}
            initialCommunityId={selectedOwnerCommunityId}
            onOpenCommunity={(id) => {
              if (!id) return;
              setActiveRoomId(null);
              setSelectedCommunityId(id);
              setNav('community');
            }}
            onRequireAuth={() => setAuthOpen(true)}
            onToast={(msg) => flash(msg)}
          />
        ) : nav === 'community' && selectedCommunityId ? (
          <CommunityView
            communityId={selectedCommunityId}
            currentUser={currentUser}
            onBack={() => { setSelectedCommunityId(null); setNav('communities'); }}
            onRequireAuth={() => setAuthOpen(true)}
            onToast={(msg) => flash(msg)}
            onManageCommunity={(id) => {
              setActiveRoomId(null);
              setSelectedOwnerCommunityId(id);
              setNav('owner-dashboard');
            }}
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
              eyebrow={t('chars.eyebrow')}
              title={t('chars.headingWithLimit', { count: characters.length })}
              subtitle={t('chars.subtitle')}
              action={(
                <button
                  onClick={() => setNav('profile')}
                  className="rw-btn rw-btn-quiet text-xs"
                >
                  {t('profilePage.changePhoto')}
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
                        <div className="flex flex-wrap items-center gap-1.5">
                          <div className="truncate text-sm font-bold text-ivory">{c.name}</div>
                          {c.avatar_ai_generated ? (
                            <span className="rw-badge border border-cyan-300/30 bg-cyan-500/10 text-cyan-200">{t('chars.aiPortraitBadge')}</span>
                          ) : null}
                        </div>
                        <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-fuchsia-300">
                          {t('chars.episodesPlayed', { count: c.episodes_played })}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAvatarStudioChar(c)}
                      className="rw-btn rw-btn-quiet min-h-9 justify-center px-3 text-[11px]"
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('chars.chooseImageBtn')}
                    </button>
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
                      {t('chars.newPassport')}
                    </p>
                    <h2 className="rw-display mt-1.5 text-2xl text-ivory">{t('chars.createNewTitle')}</h2>
                  </div>
                  <div>
                    <label className="rw-label" htmlFor="char-name">{t('chars.nameLabel')}</label>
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
                    <label className="rw-label" htmlFor="char-personality">{t('chars.personalityLabel')}</label>
                    <input
                      id="char-personality"
                      value={newCharPersonality}
                      onChange={(e) => setNewCharPersonality(e.target.value)}
                      placeholder={t('chars.personalityPlaceholder')}
                      className="rw-field"
                    />
                  </div>
                  <div>
                    <label className="rw-label" htmlFor="char-bio">{t('chars.backstoryLabel')}</label>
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
              eyebrow={t('studio.eyebrow')}
              title={t('menu.masterStudio')}
              subtitle={t('studio.oneRoomRule')}
              action={currentUser.role !== 'participant' ? (
                <button onClick={() => setNav('profile')} className="rw-btn rw-btn-quiet text-xs">
                  {t('profilePage.changePhoto')}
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
                        {t('studio.episodeSetup')}
                      </p>
                      <h2 className="rw-display mt-1.5 text-2xl text-ivory">{t('studio.startRoomTitle')}</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => (showThemeCreator ? setShowThemeCreator(false) : openThemeCreator())}
                      className="rw-btn rw-btn-ghost min-h-9 px-3 text-xs text-fuchsia-300"
                    >
                      {t('studio.addCustomThemeBtn')}
                    </button>
                  </div>

                  <div>
                    <p className="rw-label">{t('studio.categoryLabel')}</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {[
                        { slug: 'roleplay', title: t('studio.catRoleplayTitle'), hint: t('studio.catRoleplayHint') },
                        { slug: 'discussion', title: t('studio.catDiscussionTitle'), hint: t('studio.catDiscussionHint') }
                      ].map((category) => (
                        <button
                          key={category.slug}
                          type="button"
                          onClick={() => setRoomCategory(category.slug)}
                          aria-pressed={roomCategory === category.slug}
                          className={`rounded-xl border px-3 py-2 text-left transition ${
                            roomCategory === category.slug
                              ? 'border-fuchsia-400/60 bg-fuchsia-500/15'
                              : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'
                          }`}
                        >
                          <span className="block text-xs font-bold text-white">{category.title}</span>
                          <span className="block text-[10px] leading-snug text-slate-400">{category.hint}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* The normal or intimate choice is gone: the room mood is
                      switched inside the chat, at any time, for every mood. */}
                  {roomCategory === 'roleplay' && showAdvancedForm ? (
                    <p className="text-[10px] leading-relaxed text-slate-400">
                      {t('studio.moodAfterStartHint')}
                    </p>
                  ) : null}

                  <div className={`grid gap-4 ${roomCategory === 'discussion' ? 'hidden' : ''}`}>
                    <div>
                      <label className="rw-label" htmlFor="studio-theme">{t('studio.storyThemeLabel')}</label>
                      <select
                        id="studio-theme"
                        value={selectedThemeId}
                        onChange={(e) => {
                          // A master can write a new story theme without leaving the form.
                          if (e.target.value === NEW_THEME_OPTION) {
                            openThemeCreator();
                            return;
                          }
                          setSelectedThemeId(e.target.value);
                        }}
                        className="rw-field"
                      >
                        {studioThemes.map((th) => (
                            <option key={th.id} value={th.id}>{storyCopy(th.slug, appLanguage)?.title || th.title}</option>
                          ))}
                        <option value={NEW_THEME_OPTION}>{t('studio.newThemeOption')}</option>
                      </select>
                      {showThemeCreator ? (
                        <p className="mt-1.5 text-[10px] leading-relaxed text-fuchsia-300">{t('studio.newThemeHint')}</p>
                      ) : null}
                    </div>
                  </div>

                  {roomCategory === 'roleplay' && selectedThemeForCast?.roles?.length ? (
                    <div className={`rounded-xl border border-white/10 bg-white/[0.03] p-3 ${showAdvancedForm ? '' : 'hidden'}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="rw-label mb-0">{t('studio.castBalanceLabel')}</p>
                        <span className="text-[10px] font-semibold text-cyan-200">
                          {t('studio.girls', { count: effectiveRoleGenders.filter((gender) => gender === 'female').length })} · {t('studio.boys', { count: effectiveRoleGenders.filter((gender) => gender === 'male').length })}
                        </span>
                      </div>
                      <p className="mt-1 text-[10px] leading-relaxed text-slate-400">
                        {t('studio.castBalanceHint')}
                      </p>
                      <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                        {selectedThemeForCast.roles.map((role, index) => {
                          const selectedGender = effectiveRoleGenders[index];
                          // A role whose own words fix the gender (bride, driver,
                          // pandit) is not neutral: the switch is hidden for it.
                          const fixedGender = fixedRoleGender(role);
                          return (
                            <div key={`${role.role || role.name}-${index}`} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/30 px-2 py-1.5">
                              <span className="min-w-0 truncate text-[11px] font-medium text-slate-200">{role.role || role.name}</span>
                              {fixedGender ? (
                                <span
                                  className="shrink-0 rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] font-semibold text-slate-300"
                                  title={t('studio.castGenderFixed') || 'This role has a fixed gender, so it cannot switch.'}
                                >
                                  {t(`studio.gender_${fixedGender}`)}
                                </span>
                              ) : (
                              <div className="flex shrink-0 overflow-hidden rounded-md border border-white/10">
                                {['female', 'male'].map((gender) => (
                                  <button
                                    key={gender}
                                    type="button"
                                    onClick={() => setRoleGenders((previous) => {
                                      const next = (selectedThemeForCast?.roles || []).map((item, i) => previous[i] || defaultRoleGender(item, i));
                                      next[index] = gender;
                                      return next;
                                    })}
                                    className={`min-h-8 px-2.5 py-1 text-[10px] font-semibold transition ${
                                      selectedGender === gender
                                        ? 'bg-fuchsia-600 text-white'
                                        : 'bg-white/[0.04] text-slate-300 hover:bg-white/10'
                                    }`}
                                  >
                                    {t(`studio.gender_${gender}`)}
                                  </button>
                                ))}
                              </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {roomCategory === 'roleplay' && selectedThemeForCast?.roles?.length ? (
                    <div>
                      <label className="rw-label" htmlFor="studio-master-role">{t('studio.masterRoleLabel')}</label>
                      <select
                        id="studio-master-role"
                        required
                        value={masterRoleChoice}
                        onChange={(e) => {
                          const nextRole = e.target.value;
                          setMasterRoleChoice(nextRole);
                          // The seat name is the character's name in this story, not
                          // the role label. The player may still edit it below.
                          setMasterCharName(nextRole);
                        }}
                        className="rw-field"
                      >
                        {selectedThemeForCast.roles.map((role, index) => {
                          const roleName = role.name || role.role || `Role ${index + 1}`;
                          const roleTitle = role.role || role.name || '';
                          const label = roleTitle && roleTitle !== roleName
                            ? `${roleName} — ${roleTitle}`
                            : roleName;
                          return (
                            <option key={`master-role-${roleName}-${index}`} value={roleName}>{label}</option>
                          );
                        })}
                      </select>
                      <p className="mt-1 text-[10px] leading-relaxed text-slate-400">
                        {t('studio.masterRoleHint')}
                      </p>
                    </div>
                  ) : null}

                  <div className={showAdvancedForm && roomCategory !== 'discussion' ? '' : 'hidden'}>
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
                    <label className="rw-label" htmlFor="studio-name">{t('studio.masterNameLabel')}</label>
                    <input
                      id="studio-name"
                      value={masterCharName}
                      onChange={(e) => setMasterCharName(e.target.value)}
                      maxLength={40}
                      placeholder={t('studio.masterNamePlaceholder')}
                      className="rw-field"
                    />
                  </div>

                  <div className={showAdvancedForm || roomCategory === 'discussion' ? '' : 'hidden'}>
                    <label className="rw-label" htmlFor="studio-topic">{t('studio.topicLabel')}</label>
                    <textarea
                      id="studio-topic"
                      rows={2}
                      value={roomTopic}
                      onChange={(e) => setRoomTopic(e.target.value)}
                      maxLength={250}
                      placeholder={roomCategory === 'discussion'
                        ? t('studio.topicPlaceholderDiscussion')
                        : t('studio.topicPlaceholderRoleplay')}
                      className="rw-field resize-none"
                    />
                  </div>

                  <div className={`grid grid-cols-2 gap-3 sm:grid-cols-3 ${showAdvancedForm ? '' : 'hidden'}`}>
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
                      <p className="mt-1 text-[9px] leading-tight text-emerald-200/90">
                        {t('studio.verifiedGirlPriceHint', { price: formatCurrency(Math.round(Number(castPrice || 0) / 2)) })}
                      </p>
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

                  <div className={`grid gap-3 sm:grid-cols-3 ${showAdvancedForm ? '' : 'hidden'}`}>
                    <div>
                      <label className="rw-label" htmlFor="studio-room-type">{t('studio.roomTypeLabel')}</label>
                      <select
                        id="studio-room-type"
                        value={roomType}
                        onChange={(e) => setRoomType(e.target.value)}
                        className="rw-field px-2"
                      >
                        <option value="live">{t('studio.roomTypeLive')}</option>
                        <option value="scheduled">{t('studio.roomTypeScheduled')}</option>
                      </select>
                    </div>
                    {roomCategory === 'discussion' ? (
                      <div>
                        <label className="rw-label" htmlFor="studio-capacity">{t('studio.capacityLabel')}</label>
                        <select
                          id="studio-capacity"
                          value={roomCapacity}
                          onChange={(e) => setRoomCapacity(Number(e.target.value))}
                          className="rw-field px-2"
                        >
                          {[2, 3, 4, 5, 6].map((size) => (
                            <option key={size} value={size}>{t('studio.capacityOption', { seats: size, cast: size - 1 })}</option>
                          ))}
                        </select>
                      </div>
                    ) : null}
                    <div>
                      <label className="rw-label" htmlFor="studio-start">{t('studio.startTimeLabel')}</label>
                      <input
                        id="studio-start"
                        type="datetime-local"
                        value={scheduledStart}
                        onChange={(e) => setScheduledStart(e.target.value)}
                        disabled={roomType !== 'scheduled'}
                        className="rw-field px-2 disabled:opacity-40"
                      />
                    </div>
                  </div>
                  <p className={`text-[11px] leading-relaxed text-slate-400 ${showAdvancedForm ? '' : 'hidden'}`}>
                    {t('studio.capacityHint')}
                  </p>

                  <div className={showAdvancedForm ? '' : 'hidden'}>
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

                  <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
                    <button
                      type="button"
                      onClick={() => setShowAdvancedForm((value) => !value)}
                      aria-expanded={showAdvancedForm}
                      className="rw-btn rw-btn-quiet w-full text-xs"
                    >
                      {showAdvancedForm ? t('studio.advancedHide') : t('studio.advancedShow')}
                    </button>
                    <p className="mt-1.5 text-center text-[10px] leading-relaxed text-slate-400">
                      {t('studio.advancedHint')}
                    </p>
                  </div>

                  <button type="submit" className="rw-btn rw-btn-primary w-full">
                    {t('studio.launchRoomBtn')}
                  </button>
                </form>

                <div className="space-y-4 lg:sticky lg:top-24">
                  {ledger ? (
                    <div className="rw-card space-y-4 p-5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="flex items-center gap-2 text-sm font-bold text-ivory">
                          <Wallet className="h-4 w-4 text-emerald-400" aria-hidden="true" /> {t('studio.ledgerTitle')}
                        </h3>
                        <span className="rw-badge border border-cyan-400/25 bg-cyan-500/10 text-cyan-200">
                          {t('studio.kycBadge', {
                            status: t(`admin.kycStatus.${ledger.payout_kyc_status || 'not_started'}`)
                          })}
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
                          {t('studio.closedBetaPayments')}
                        </div>
                      )}
                    </div>
                  ) : null}

                  {currentUser.payout_kyc_status !== 'approved' ? (
                    <form onSubmit={handleSubmitKyc} className="rw-card space-y-3 p-5">
                      <h3 className="text-sm font-bold text-ivory">{t('studio.kycFormTitle')}</h3>
                      <div>
                        <label className="rw-label" htmlFor="kyc-pan">{t('studio.panLabel')}</label>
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
              <form id="studio-theme-creator" onSubmit={handleCreateCustomTheme} className="rw-card mt-5 space-y-3 scroll-mt-24 p-5">
                <div>
                  <p className="rw-eyebrow">
                    <span className="rw-eyebrow-rule" aria-hidden="true" />
                    {t('studio.templateEyebrow')}
                  </p>
                  <h3 className="rw-display mt-1.5 text-2xl text-ivory">{t('studio.customThemeTitle')}</h3>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <input value={customThemeTitle} onChange={(e) => setCustomThemeTitle(e.target.value)} placeholder={t('studio.themeTitlePlaceholder')} required aria-label={t('studio.themeTitlePlaceholder')} className="rw-field" />
                  <input value={customThemeCategory} onChange={(e) => setCustomThemeCategory(e.target.value)} placeholder={t('studio.themeCategoryPlaceholder')} required aria-label={t('studio.themeCategoryPlaceholder')} className="rw-field" />
                  <label className="block text-[11px] font-bold uppercase tracking-[0.16em] text-slate-400">
                    {t('studio.genreLabel')}
                    <select value={customThemeGenre} onChange={(e) => setCustomThemeGenre(e.target.value)} className="rw-field mt-1.5 min-h-11 w-full text-[14px] font-semibold normal-case tracking-normal text-ivory">
                      {GENRES.map((genre) => (
                        <option key={genre.slug} value={genre.slug}>{genre.label}</option>
                      ))}
                    </select>
                  </label>
                  <p className="text-[11px] leading-relaxed text-slate-400">
                    {t('studio.themeVisualNote')}
                  </p>
                </div>
                <input value={customThemeDesc} onChange={(e) => setCustomThemeDesc(e.target.value)} placeholder={t('studio.themeDescPlaceholder')} required aria-label={t('studio.themeDescPlaceholder')} className="rw-field" />
                <textarea rows={2} value={customThemePrompt} onChange={(e) => setCustomThemePrompt(e.target.value)} placeholder={t('studio.themePromptPlaceholder')} required aria-label={t('studio.themePromptPlaceholder')} className="rw-field resize-none" />
                <input value={customRolesCsv} onChange={(e) => setCustomRolesCsv(e.target.value)} placeholder={t('studio.themeRolesPlaceholder')} required aria-label={t('studio.themeRolesPlaceholder')} className="rw-field" />
                <button type="submit" className="rw-btn rw-btn-primary w-full text-xs">{t('studio.saveThemeBtn')}</button>
              </form>
            ) : null}
          </div>
        ) : nav === 'safety' ? (
          <div className="mx-auto max-w-4xl">
            <PageHeader
              eyebrow={t('safety.eyebrow')}
              title={t('menu.safety')}
              subtitle={t('safety.subtitle')}
              backLabel={t('nav.home')}
              onBack={() => setNav('lobby')}
            />
            <div className="grid gap-5 md:grid-cols-[1.15fr_0.85fr] md:items-start">
              <section className="rw-card space-y-4 p-5">
                <h2 className="flex items-center gap-2 text-sm font-bold text-ivory">
                  <Flag className="h-4 w-4 text-rose-400" aria-hidden="true" /> {t('safety.myReportsTitle')}
                </h2>
                {!currentUser ? (
                  <div className="rw-card-inset space-y-3 p-6 text-center">
                    <button type="button" onClick={() => setAuthOpen(true)} className="rw-btn rw-btn-quiet min-h-10 px-4 text-xs">
                      {t('nav.loginJoin')}
                    </button>
                  </div>
                ) : myReports.length === 0 ? (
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
                {currentUser ? (
                  <button
                    onClick={() => setNav('notifications')}
                    className="rw-card rw-card-lift flex w-full items-center justify-between gap-3 p-5 text-left"
                  >
                    <span className="text-sm font-semibold text-ivory">{t('menu.notifications')}</span>
                    <ArrowRight className="h-4 w-4 text-fuchsia-300" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : nav === 'notifications' && currentUser ? (
          <div className="mx-auto max-w-3xl">
            <PageHeader
              eyebrow={t('notif.eyebrow')}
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
              eyebrow={t('ref.eyebrow')}
              title={t('menu.referrals')}
              backLabel={t('safety.backToSafety')}
              onBack={() => setNav('safety')}
            />
            <ReferralAffiliate asPage user={currentUser} />
          </div>
        ) : nav === 'theme-detail' && !selectedThemeRoute ? (
          <div className="mx-auto max-w-5xl py-20 text-center text-sm text-slate-300">
            {t('room.entering')}
          </div>
        ) : nav === 'theme-detail' && selectedThemeRoute ? (
          <div className="mx-auto max-w-5xl">
            <PageHeader
              eyebrow={genreLabel(selectedThemeRoute.genre || selectedThemeRoute.subgenre || 'general', appLanguage)}
              title={storyCopy(selectedThemeRoute.slug, appLanguage)?.title || selectedThemeRoute.title}
              subtitle={storyCopy(selectedThemeRoute.slug, appLanguage)?.tagline || selectedThemeRoute.description}
              backLabel={themeBackTo === 'lobby'
                ? t('theme.backToHome')
                : (themeBackTo === 'genres' ? t('nav.genresShort') : t('theme.backToWorlds'))}
              onBack={() => setNav(themeBackTo === 'lobby' ? 'lobby' : (themeBackTo === 'genres' ? 'genres' : 'explore'))}
            />

            <div className="rw-card overflow-hidden">
              <div
                className="relative min-h-[170px] overflow-hidden border-b border-line/70 p-5 sm:min-h-[230px] sm:p-7"
                style={{ background: selectedThemeRoute.backdrop_gradient }}
              >
                {selectedThemeRoute.slug ? (
                  <>
                    <img
                      src={selectedThemeRoute.thumbnail_url || getWorldArtUrl(selectedThemeRoute.slug)}
                      alt=""
                      onError={(e) => { e.currentTarget.style.display = 'none'; }}
                      className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-70"
                    />
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0f0b1a] via-[#0f0b1a]/45 to-transparent" />
                  </>
                ) : null}
                <div className="relative flex h-full flex-wrap items-end gap-2">
                  <AmbientSoundBadge
                    label={selectedThemeRoute.ambient_label}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/40 px-3 py-1.5 text-[11px] font-medium text-white backdrop-blur-md hover:bg-black/60"
                  />
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/40 px-3 py-1.5 text-[11px] font-medium text-white backdrop-blur-md">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" /> {t('theme.durationNote')}
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-500/20 px-3 py-1.5 text-[11px] font-semibold text-amber-100 backdrop-blur-md">
                    {t('hero.freePreview')}
                  </span>
                  {selectedThemeRoute.is_ai_generated ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300/40 bg-cyan-600/35 px-3 py-1.5 text-[11px] font-semibold text-white backdrop-blur-md">
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      AI-generated world · {selectedThemeRoute.visual_provider || 'provider'}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="space-y-5 p-5 sm:p-6">
                <div>
                  <h2 className="mb-3 text-[12px] font-bold uppercase tracking-[0.1em] text-slate-300">{t('theme.rolesTitle', { count: (selectedThemeRoute.roles || []).length })}</h2>
                  <div className="flex flex-wrap justify-center gap-2.5">
                    {(selectedThemeRoute.roles || []).map((r, i) => (
                      <div key={`${r.role}-${i}`} className="rw-card-inset flex w-[calc(33.333%-7px)] min-w-[88px] flex-col items-center justify-center p-2.5 text-center sm:w-auto sm:flex-1">
                        <img src={r.avatar} alt="" loading="lazy" className="h-10 w-10 rounded-full bg-slate-800 object-cover ring-2 ring-fuchsia-400/25" />
                        <span className="mt-2 text-[12px] font-semibold text-ivory">{r.role}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 border-t border-line/70 pt-5">
                  {currentUser?.role === 'admin' ? (
                    <button
                      type="button"
                      onClick={() => handleRegenerateThemeVisuals(selectedThemeRoute.id)}
                      className="rw-btn rw-btn-ghost min-h-11 px-4 text-[13px] text-cyan-200"
                    >
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                      Regenerate AI visuals
                    </button>
                  ) : null}
                  {(() => {
                    const liveRoom = rooms.find((r) => r.theme?.slug && r.theme.slug === selectedThemeRoute.slug);
                    return liveRoom ? (
                      <>
                        <button onClick={() => openRoom(liveRoom.id)} className="rw-btn rw-btn-primary min-h-11 flex-1 justify-center px-5 text-[13px] sm:flex-none">
                          <Play className="h-4 w-4" aria-hidden="true" />
                          {t('rooms.previewBtn')}
                        </button>
                        <button
                          onClick={() => {
                            if (!currentUser) { setAuthOpen(true); return; }
                            setSelectedThemeId(String(selectedThemeRoute.id));
                            setNav('studio');
                          }}
                          className="rw-btn rw-btn-quiet min-h-11 flex-1 justify-center px-4 text-[13px] sm:flex-none"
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
                          className="rw-btn rw-btn-primary min-h-11 flex-1 justify-center px-5 text-[13px] sm:flex-none"
                        >
                          {t('theme.hostWithTheme')}
                        </button>
                        <button
                          onClick={() => setPreviewTheme(selectedThemeRoute)}
                          className="rw-btn rw-btn-quiet min-h-11 flex-1 justify-center px-4 text-[13px] sm:flex-none"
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
        </Suspense>
      </main>
      </div>

      {mobileBottomNavVisible && (
        <nav aria-label={t('nav.home')} className="fixed inset-x-0 bottom-0 z-30 lg:hidden">
          <div className="mx-auto max-w-md px-3 pb-[calc(20px+env(safe-area-inset-bottom))]">
            <div className={`relative flex h-[72px] items-center justify-between overflow-visible rounded-[1.4rem] border px-1.5 backdrop-blur-xl ${socialChrome
              ? 'border-slate-200 bg-white/95 shadow-[0_-10px_40px_-18px_rgba(49,26,94,0.35)]'
              : 'border-white/10 bg-[#0c0916]/85 shadow-[0_-10px_40px_-14px_rgba(0,0,0,0.95)]'}`}>
              {(socialChrome
                ? [
                  { id: 'lobby', label: t('nav.home'), Icon: Home },
                  { id: 'rooms', label: t('nav.discover'), Icon: Compass },
                  { id: 'studio', label: t('nav.startGroupShort'), Icon: Plus, center: true, auth: true },
                  { id: 'live', label: t('nav.liveGroupsShort'), Icon: Radio },
                  { id: 'myspace', label: t('nav.mySpace'), Icon: User, auth: true }
                ]
                : [
                  { id: 'lobby', label: t('nav.home'), Icon: Home },
                  { id: 'genres', label: t('nav.genresShort'), Icon: LayoutGrid },
                  { id: 'rooms', label: t('nav.rooms'), Icon: Compass },
                  { id: 'explore', label: t('nav.storyWorlds'), Icon: Sparkles },
                  { id: 'games', label: t('nav.games'), Icon: Trophy },
                  { id: 'myspace', label: t('nav.mySpace'), Icon: User, auth: true }
                ]).map((item) => (
                <button
                  key={item.id}
                  onClick={() => {
                    if (item.auth && !currentUser) { setAuthOpen(true); return; }
                    setActiveRoomId(null);
                    if (item.id === 'live') {
                      // Jump to the live talk strip on the discussion home.
                      setNav('lobby');
                      setHomeNonce((n) => n + 1);
                      requestAnimationFrame(() => {
                        document.getElementById('live-groups')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
                      });
                      return;
                    }
                    setNav(item.id);
                  }}
                  aria-current={nav === item.id && !item.center ? 'page' : undefined}
                  className={`flex h-full flex-1 flex-col items-center justify-center gap-1 rounded-xl text-[10px] font-medium transition ${item.center
                    ? '-mt-5 h-12 w-12 flex-none rounded-full bg-violet-600 text-white shadow-[0_10px_20px_-8px_rgba(124,58,237,0.9)]'
                    : socialChrome
                      ? (nav === item.id ? 'text-violet-700' : 'text-slate-500')
                      : (nav === item.id ? 'bg-white/[0.06] text-fuchsia-300' : 'text-slate-300')}`}
                >
                  <item.Icon className={item.center ? 'h-5 w-5' : 'h-[22px] w-[22px]'} aria-hidden="true" />
                  {item.center ? <span className="sr-only">{item.label}</span> : item.label}
                </button>
              ))}
            </div>
          </div>
        </nav>
      )}

      <Suspense fallback={null}>
      <LegalModal doc={legalDoc} onClose={() => setLegalDoc(null)} />
      <OnboardingModal
        open={onboardingOpen && Boolean(currentUser)}
        user={currentUser}
        interests={interests}
        initialExperience={getExperience() || ''}
        onClose={() => setOnboardingOpen(false)}
        onComplete={({ primary_mode, experience: chosen }) => {
          if (chosen) {
            setExperienceState(chosen);
            saveExperience(chosen);
            setExperienceGateOpen(false);
          }
          setActiveRoomId(null);
          setNav(chosen === 'discussion' ? 'lobby' : (primary_mode === 'owner' ? 'studio' : 'communities'));
          loadAccount();
        }}
      />

      {/* A first visit asks for a language, but a link to a legal document must
          show that document. The picker waits for the next page. */}
      <LanguageWelcome open={!welcomeDone && !legalDoc} onDone={() => setWelcomeDone(true)} />

      <ExperienceGate
        open={experienceGateOpen && !currentUser && !onboardingOpen && welcomeDone && !legalDoc}
        onPick={(picked) => {
          setExperienceState(picked);
          saveExperience(picked);
          setExperienceGateOpen(false);
          setNav('lobby');
        }}
        onClose={() => setExperienceGateOpen(false)}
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

      <AvatarStudioModal
        character={avatarStudioChar}
        themes={themes}
        onClose={() => setAvatarStudioChar(null)}
        onApplied={() => {
          loadAccount();
          flash('AI portrait applied to your character. Your profile photo is unchanged.');
        }}
      />

      <ThemePreviewModal
        theme={previewTheme}
        currentUser={currentUser}
        onClose={() => setPreviewTheme(null)}
        onRequireAuth={() => setAuthOpen(true)}
        onViewDetail={(th) => {
          setPreviewTheme(null);
          setThemeBackTo(nav === 'lobby' ? 'lobby' : (nav === 'genres' ? 'genres' : 'explore'));
          setSelectedThemeIdRoute(th.id);
          setNav('theme-detail');
          setActiveRoomId(null);
        }}
        onHostWithTheme={(th) => {
          setPreviewTheme(null);
          setSelectedThemeId(String(th.id));
          setNav('studio');
        }}
      />
      </Suspense>
    </div>
  );
}
