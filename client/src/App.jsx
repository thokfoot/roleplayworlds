import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight, Bell, Bot, Check, ChevronDown, ChevronLeft, ChevronRight, Globe,
  Compass, Crown, Eye, Flag, Home, LayoutGrid, LogOut, MessageSquareText, MoreHorizontal, Play, Plus, Radio, Shield,
  ShieldCheck, Sparkles, Theater, Trophy, User, Users, Wallet
} from 'lucide-react';
import { apiFetch, getStoredToken, resolveMediaUrl, setStoredToken } from './api';
import { useI18n } from './i18n/I18nProvider.jsx';
import { DiscussionHome } from './components/DiscussionHome';
import { ExperienceGate } from './components/ExperienceGate';
import { LanguageWelcome, isWelcomeDone } from './components/LanguageWelcome';
import { getExperience, saveExperience, isDiscussion } from './lib/experience';
import { STORY_LANGUAGES } from './lib/discoveryFilters';
import { HomeView } from './components/HomeView';
import { PageHeader } from './components/ui';
import { DesktopTopNav, MobileTopBar } from './components/AppChrome';
import { getWorldArtUrl, imgUrl } from './lib/art';
import { startVisitTracking } from './lib/visitTracking';
import { GENRES, genreLabel } from './lib/genres.js';
import { storyCopy, storyPlot } from './i18n/storyCopy.js';
import { roomDisplayTitle } from './lib/roomTitle.js';
import { assignedRoleGender } from './lib/roleGender.js';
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

// A seat held by a person. Empty seats and AI characters stay open.
function seatIsHuman(seat) {
  return Boolean(seat) && (seat.occupant_type === 'master' || seat.occupant_type === 'participant');
}

// True when a running room has at least one person in it, so a visitor can
// choose to just watch a real cast play.
function roomHasHuman(room) {
  if (!room) return false;
  const seats = Array.isArray(room.seats) ? room.seats : [];
  if (seats.length) return seats.some(seatIsHuman);
  return Number(room.occupied_participant_seats || 0) > 0 || Boolean(room.master_user_id || room.master?.id);
}

// A story character turns red only when a person plays it. An AI character or
// an empty seat stays green, because a person can still take it.
function roleTakenByHuman(role, index, room) {
  if (!room) return false;
  const seats = Array.isArray(room.seats) ? room.seats : [];
  if (!seats.length) return false;
  const norm = (value) => String(value || '').trim().toLowerCase();
  const roleKeys = [norm(role?.name), norm(role?.role)].filter(Boolean);
  // Seat 1 is the owner's seat and always plays the first role of the cast.
  if (index === 0 && seats.some((seat) => seat.seat_number === 1 && seatIsHuman(seat))) return true;
  return seats.some((seat) => {
    if (!seatIsHuman(seat)) return false;
    return [norm(seat.role_name), norm(seat.role_title), norm(seat.character_name_snapshot)]
      .filter(Boolean)
      .some((key) => roleKeys.includes(key));
  });
}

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
  '/games': 'games',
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
  games: '/games',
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
  // Inside a chat room the top-most app bar auto-hides while the chat scrolls down.
  const [roomTopBarHidden, setRoomTopBarHidden] = useState(false);
  useEffect(() => { setRoomTopBarHidden(false); }, [activeRoomId]);
  const roomReturnScrollYRef = useRef(0);
  const roomReturnPendingRef = useRef(false);
  const previousRoomIdRef = useRef(null);
  const [authOpen, setAuthOpen] = useState(false);
  // A visitor who signs in from a room returns to that same room.
  const pendingAuthRoomRef = useRef(null);
  // A new account picks its gender once after sign-up. The room then offers
  // only the characters that match this choice.
  const [genderPrompt, setGenderPrompt] = useState(null);
  const [legalDoc, setLegalDoc] = useState(() => legalDocFromPath(window.location.pathname));
  const [reportTarget, setReportTarget] = useState(null);
  const [communitiesCreateOpen, setCommunitiesCreateOpen] = useState(false);
  const [createChoiceOpen, setCreateChoiceOpen] = useState(false);
  // 'idle' -> 'pending' -> 'done' when a participant is made a Master on
  // opening the Studio; 'failed' keeps the upgrade card as a fallback.
  const [studioUpgradeState, setStudioUpgradeState] = useState('idle');
  const [previewTheme, setPreviewTheme] = useState(null);
  const [plotOpenId, setPlotOpenId] = useState(null);
  // The role a visitor picked on a story page ("Which role do you want to
  // play?"). The story then starts, or the live room opens, from that seat.
  const [pickedThemeRole, setPickedThemeRole] = useState(null);
  // True while "Host with this Theme" is making the host and starting the room.
  const [hostLaunching, setHostLaunching] = useState(false);
  const [roomJoinRole, setRoomJoinRole] = useState('');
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
  const [roomDuration, setRoomDuration] = useState(30);
  // The room type follows the active section: Role Play or Discussion.
  // The studio does not ask for it, so a discussion group can never start
  // as a story room, or the other way around.
  const roomCategory = isDiscussion(experience) ? 'discussion' : 'roleplay';
  // Set before the story starts: normal story chat, or intimate/romantic chat.
  const [roomChatMode, setRoomChatMode] = useState('story');
  // The setup form stays short. Extra controls sit behind this switch.
  const [showAdvancedForm, setShowAdvancedForm] = useState(false);
  const [castPrice, setCastPrice] = useState(49);
  const [spectatorPrice, setSpectatorPrice] = useState(19);
  const [spectatorAccess, setSpectatorAccess] = useState('open_preview');
  const [spectatorsEnabled, setSpectatorsEnabled] = useState(true);
  const [roomTopic, setRoomTopic] = useState('');
  const [roomType, setRoomType] = useState('live');
  const [roomLaunching, setRoomLaunching] = useState(false);
  const [roomCapacity, setRoomCapacity] = useState(6);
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
  // Keep the studio language in step with the UI language until the Master
  // picks a different language on purpose.
  const prevUiLanguageRef = useRef(appLanguage);
  useEffect(() => {
    const prev = prevUiLanguageRef.current;
    prevUiLanguageRef.current = appLanguage;
    if (prev === appLanguage) return;
    const codes = STORY_LANGUAGES.map((lang) => lang.code);
    const next = codes.includes(appLanguage) ? appLanguage : 'en';
    if (prev === appLanguage) return;
    setRoomLanguage((current) => (current === '' || current === prev || current === 'en' ? next : current));
  }, [appLanguage]);
  const [customThemeGenre, setCustomThemeGenre] = useState('fantasy');
  const [customThemeDesc, setCustomThemeDesc] = useState('');
  const [creatingTheme, setCreatingTheme] = useState(false);

  // Studio draft: the room setup stays for this account in this browser, so a
  // closed tab or a reload does not lose the fields. It clears after launch.
  const studioDraftKey = currentUser?.id ? `rw_studio_draft_v1_${currentUser.id}` : '';
  const studioDraftRestoredRef = useRef(false);
  useEffect(() => {
    if (!studioDraftKey || studioDraftRestoredRef.current) return;
    studioDraftRestoredRef.current = true;
    try {
      const saved = JSON.parse(window.localStorage.getItem(studioDraftKey) || 'null');
      if (!saved) return;
      if (saved.selectedThemeId) setSelectedThemeId(String(saved.selectedThemeId));
      if (saved.roomTopic) setRoomTopic(saved.roomTopic);
      // The room language always starts from the current UI language, so an old
      // draft saved in another language can never silently pick e.g. Español.
      if (saved.roomDuration) setRoomDuration(Number(saved.roomDuration));
      if (saved.roomType) setRoomType(saved.roomType);
      if (saved.roomCapacity) setRoomCapacity(Number(saved.roomCapacity));
      if (saved.scheduledStart) setScheduledStart(saved.scheduledStart);
      if (saved.spectatorAccess) setSpectatorAccess(saved.spectatorAccess);
      if (saved.showAdvancedForm) setShowAdvancedForm(true);
    } catch {
      // A broken draft is ignored and the form keeps its defaults.
    }
  }, [studioDraftKey]);
  useEffect(() => {
    if (!studioDraftKey || !studioDraftRestoredRef.current) return;
    try {
      window.localStorage.setItem(studioDraftKey, JSON.stringify({
        selectedThemeId,
        roomTopic,
        roomDuration,
        roomType,
        roomCapacity,
        scheduledStart,
        spectatorAccess,
        showAdvancedForm
      }));
    } catch {
      // Private mode: the draft is simply not kept.
    }
  }, [studioDraftKey, selectedThemeId, roomTopic, roomDuration, roomType, roomCapacity, scheduledStart, spectatorAccess, showAdvancedForm]);

  // Master KYC form
  const [kycPan, setKycPan] = useState('');
  const [kycBank, setKycBank] = useState('');
  const [kycIfsc, setKycIfsc] = useState('');

  function flash(msg) {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  }

  async function saveGender(gender) {
    if (!genderPrompt) return;
    try {
      const res = await apiFetch('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ gender })
      });
      if (res?.user) setCurrentUser(res.user);
      setGenderPrompt(null);
    } catch (err) {
      flash(err.message);
    }
  }

  // Monetization is off for now, so paid unlocks and tickets are not shown.
  const paymentsEnabled = systemStatus.payment_mode !== 'disabled' && systemStatus.features?.monetization !== false;
  const mediaUploadsEnabled = Boolean(systemStatus.media_uploads_enabled);
  const mobileBottomNavVisible = !activeRoomId;
  // The discussion side wears a light, social shell; role play keeps the stage.
  const socialChrome = isDiscussion(experience);
  // Only the discussion lobby and its room list are light pages. Other pages
  // (communities, My Space, Safety, Studio) use the dark stage, so the light
  // ground must not sit under their pale text.
  const lightSocialShell = socialChrome && !activeRoomId && (nav === 'lobby' || nav === 'rooms');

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
    } catch (err) {
      // Keep the saved sign-in when the error is only the network or server.
      // Clear it only when the server says the token is no longer valid.
      if (err?.status === 401) setStoredToken('');
      setCurrentUser(null);
      setAccountChecked(true);
    }
  }, []);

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

  // Live rooms of the open story. When two rooms run the same story, the one
  // with a person in it wins, so the watch option always has a real cast.
  const themeLiveRooms = useMemo(
    () => (selectedThemeRoute
      ? rooms.filter((room) => room.theme?.slug && room.theme.slug === selectedThemeRoute.slug)
      : []),
    [rooms, selectedThemeRoute]
  );
  const selectedThemeLiveRoom = themeLiveRooms.find(roomHasHuman) || themeLiveRooms[0] || null;

  // The picked role counts only for the story it was picked on.
  const pickedRole = useMemo(() => {
    if (!pickedThemeRole) return null;
    const themeId = selectedThemeRoute ? selectedThemeRoute.id : selectedThemeId;
    return String(pickedThemeRole.themeId) === String(themeId) ? pickedThemeRole : null;
  }, [pickedThemeRole, selectedThemeRoute, selectedThemeId]);

  // Every story character stays visible. When logged out, every open slot
  // gets the green light. After login, only a character that matches the
  // viewer's profile gender gets the green light and can be picked. A
  // wildcard guest stays open to everyone, and an admin can play any role.
  const themeRoleOptions = useMemo(() => {
    const roles = selectedThemeRoute?.roles || [];
    const viewerGender = String(currentUser?.gender || '').toLowerCase();
    const isAdmin = currentUser?.role === 'admin';
    const isLoggedOut = !currentUser;
    return roles.map((role, index) => {
      const gender = assignedRoleGender(role, index);
      const canPlay = isLoggedOut
        || isAdmin
        || !['male', 'female'].includes(gender)
        || (['male', 'female'].includes(viewerGender) && gender === viewerGender);
      return { role, index, canPlay };
    });
  }, [selectedThemeRoute, currentUser]);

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
  // The always-on Open Lounge shows in both experiences, so Role Play lists it too.
  const alwaysOnRooms = useMemo(
    () => rooms.filter((room) => Boolean(room.is_always_on)),
    [rooms]
  );
  const roleplayLiveRooms = useMemo(() => {
    const ids = new Set(roleplayRooms.map((room) => String(room.id)));
    return [...alwaysOnRooms.filter((room) => !ids.has(String(room.id))), ...roleplayRooms];
  }, [roleplayRooms, alwaysOnRooms]);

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

  // Hosting from a story page starts the room at once, with no Studio page in
  // between. A viewer becomes a host first; then the live room is created with
  // the picked story and role, and it opens for the host.
  async function hostThemeRoom(theme) {
    if (!theme) return;
    if (!currentUser) { setAuthOpen(true); return; }
    if (hostLaunching) return;
    setHostLaunching(true);
    try {
      if (currentUser.role === 'participant') {
        const upgraded = await apiFetch('/api/auth/become-master', { method: 'POST' });
        if (upgraded?.user) setCurrentUser(upgraded.user);
      }
      const rolePick = pickedThemeRole && Number(pickedThemeRole.themeId) === Number(theme.id)
        ? pickedThemeRole
        : null;
      const res = await apiFetch('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({
          primary_genre: 'roleplay',
          theme_id: Number(theme.id),
          master_role_name: rolePick ? (rolePick.name || rolePick.title) : undefined,
          master_role_index: rolePick ? rolePick.index : undefined,
          duration_minutes: Number(roomDuration),
          cast_price_inr: Number(castPrice),
          ai_seat_numbers: [2, 3, 4, 5, 6],
          spectator_price_inr: Number(spectatorPrice),
          spectator_access: spectatorAccess,
          spectators_enabled: spectatorsEnabled ? 1 : 0,
          room_type: 'live',
          capacity: Number(roomCapacity),
          language_code: roomLanguage || undefined
        })
      });
      flash(t('studio.roomStartedToast'));
      setPickedThemeRole(null);
      await loadPublic();
      openRoom(res.room.id);
    } catch (err) {
      flash(err.message);
    } finally {
      setHostLaunching(false);
    }
  }

  async function handleCreateRoom(e) {
    e.preventDefault();
    if (roomLaunching) return;
    // A group is its topic: the server refuses a discussion room without one.
    if (roomCategory === 'discussion' && !roomTopic.trim()) {
      flash(t('studio.topicRequiredDiscussion'));
      return;
    }
    // A scheduled room needs a real future start time. Check it here so the
    // Master reads a clear line instead of a browser "Invalid Date" error.
    if (roomType === 'scheduled') {
      const startMs = scheduledStart ? new Date(scheduledStart).getTime() : NaN;
      if (!Number.isFinite(startMs)) {
        flash(t('studio.scheduleTimeRequired'));
        return;
      }
      if (startMs < Date.now() + 60 * 1000) {
        flash(t('studio.scheduleTimeFuture'));
        return;
      }
      if (startMs > Date.now() + 14 * 24 * 60 * 60 * 1000) {
        flash(t('studio.scheduleTimeTooFar'));
        return;
      }
    }
    setRoomLaunching(true);
    try {
      const res = await apiFetch('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({
          primary_genre: roomCategory,
          theme_id: roomCategory === 'roleplay' ? Number(selectedThemeId) : undefined,
          // The owner plays the role picked on the story page, from seat 1.
          master_role_name: roomCategory === 'roleplay' && pickedRole ? (pickedRole.name || pickedRole.title) : undefined,
          master_role_index: roomCategory === 'roleplay' && pickedRole ? pickedRole.index : undefined,
          topic: roomTopic.trim() || undefined,
          duration_minutes: Number(roomDuration),
          cast_price_inr: Number(castPrice),
          // Every cast seat opens with an AI character, so the full cast is in
          // the story from the first line. A discussion group gets one AI co-host.
          ai_seat_numbers: roomCategory === 'roleplay' ? [2, 3, 4, 5, 6] : [2],
          spectator_price_inr: Number(spectatorPrice),
          spectator_access: spectatorAccess,
          spectators_enabled: spectatorsEnabled ? 1 : 0,
          room_type: roomType,
          capacity: Number(roomCapacity),
          scheduled_start_at: roomType === 'scheduled' ? new Date(scheduledStart).toISOString() : undefined,
          language_code: roomLanguage || undefined
        })
      });
      flash(t('studio.roomStartedToast'));
      setPickedThemeRole(null);
      setRoomTopic('');
      setScheduledStart('');
      setRoomType('live');
      setShowAdvancedForm(false);
      try {
        if (studioDraftKey) window.localStorage.removeItem(studioDraftKey);
      } catch {
        // ignore
      }
      await loadPublic();
      openRoom(res.room.id);
    } catch (err) {
      flash(err.message);
    } finally {
      setRoomLaunching(false);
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
    if (creatingTheme) return;
    setCreatingTheme(true);
    try {
      // Only the topic and description are sent. The server asks the AI to
      // build the cast (names, roles) and the opening scene from them.
      const res = await apiFetch('/api/themes', {
        method: 'POST',
        body: JSON.stringify({
          title: customThemeTitle,
          genre: customThemeGenre,
          description: customThemeDesc
        })
      });
      setShowThemeCreator(false);
      setCustomThemeTitle('');
      setCustomThemeDesc('');
      await loadPublic();
      setSelectedThemeId(String(res.theme.id));
      flash(t('studio.themeAddedToast'));
      requestAnimationFrame(() => {
        document.getElementById('studio-theme')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
    } catch (err) {
      flash(err.message);
    } finally {
      setCreatingTheme(false);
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
    // Free any cast seat on live rooms before the token is cleared.
    apiFetch('/api/me/leave-seats', { method: 'POST' }).catch(() => {});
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

  // Hosting starts right away: a signed-in participant who opens the Studio
  // to host a room becomes a Master at once, so no upgrade page stands in the
  // way. If the server refuses (Master Pass required), the upgrade card stays.
  useEffect(() => {
    if (nav !== 'studio' || !currentUser) {
      if (studioUpgradeState !== 'idle') setStudioUpgradeState('idle');
      return;
    }
    if (currentUser.role !== 'participant' || studioUpgradeState !== 'idle') return;
    setStudioUpgradeState('pending');
    apiFetch('/api/auth/become-master', { method: 'POST' })
      .then((res) => {
        if (res?.user) setCurrentUser(res.user);
        setStudioUpgradeState('done');
        loadAccount();
      })
      .catch(() => setStudioUpgradeState('failed'));
  }, [nav, currentUser, studioUpgradeState, loadAccount]);

  // Role play and group discussion are two homes over the same account. A switch
  // lands on the lobby of the chosen side and closes any open room.
  const switchExperience = useCallback((next) => {
    const picked = next === 'discussion' ? 'discussion' : 'roleplay';
    setExperienceState(picked);
    saveExperience(picked);
    setExperienceGateOpen(false);
    setActiveRoomId(null);
    // Keep the Master Studio form open when the switch is made from there.
    if (nav !== 'studio') setNav('lobby');
    setHomeNonce((n) => n + 1);
    flash(t(picked === 'discussion' ? 'experience.nowDiscussion' : 'experience.nowRoleplay'));
  }, [t, nav]);

  // "Start a group" from the discussion home opens the Studio already set to a
  // discussion room, with the picked topic filled in.
  function startDiscussionGroup(topic = '') {
    if (!currentUser) {
      setAuthOpen(true);
      return;
    }
    setRoomTopic(topic);
    setActiveRoomId(null);
    setNav('studio');
  }

  return (
    <div
      className={`min-h-screen overflow-x-clip ${lightSocialShell ? 'rw-social text-[#221B3A]' : 'text-ivory'} ${mobileBottomNavVisible ? 'pb-[calc(132px+env(safe-area-inset-bottom))] lg:pb-0' : 'pb-0'}`}
      style={{
        '--rw-room-top': activeRoomId && roomTopBarHidden ? '0.5rem' : '4.5rem',
        '--rw-room-top-lg': activeRoomId && roomTopBarHidden ? '0.5rem' : '5rem'
      }}
    >
      <DesktopTopNav
        collapsed={Boolean(activeRoomId) && roomTopBarHidden}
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
        authPending={!accountChecked}
        light={lightSocialShell}
      />

      <div>
        <MobileTopBar
          collapsed={Boolean(activeRoomId) && roomTopBarHidden}
          light={lightSocialShell}
          currentUser={currentUser}
          onNavigate={(id) => { setActiveRoomId(null); setNav(id); if (id === 'lobby') setHomeNonce((n) => n + 1); }}
          onOpenAuth={() => setAuthOpen(true)}
          involvedStories={activeRoomId ? [] : involvedStories}
          onOpenRoom={openRoom}
          experience={experience}
          onSwitchExperience={switchExperience}
          authPending={!accountChecked}
          light={lightSocialShell}
        />


      {toast && (
        <div role="status" className="fixed bottom-[calc(6rem+env(safe-area-inset-bottom))] right-4 z-50 rounded-xl border border-fuchsia-500/40 bg-[#0f0b1a]/95 px-4 py-2.5 text-xs font-medium text-ivory shadow-2xl backdrop-blur-md md:bottom-6">
          {toast}
        </div>
      )}

      {/* Main Container */}
      <main className={`mx-auto w-full min-w-0 max-w-[1280px] px-4 sm:px-6 lg:px-8 ${activeRoomId ? 'pt-2 pb-0' : 'pb-[calc(8.5rem+env(safe-area-inset-bottom))] pt-3 lg:pb-12 lg:pt-8'}`}>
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
            onRequireAuth={() => { pendingAuthRoomRef.current = activeRoomId; setAuthOpen(true); }}
            onRoomScroll={setRoomTopBarHidden}
            initialRoleName={roomJoinRole}
            onInitialRoleConsumed={() => setRoomJoinRole('')}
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
            rooms={roleplayLiveRooms}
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
            rooms={isDiscussion(experience) ? discussionRooms : roleplayLiveRooms}
            endedRooms={isDiscussion(experience)
              ? endedRooms.filter((room) => (room.primary_genre || 'roleplay') === 'discussion')
              : endedRooms.filter((room) => (room.primary_genre || 'roleplay') !== 'discussion')}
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
            onNavigate={(id) => { setActiveRoomId(null); setNav(id); }}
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
            onLogout={logout}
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
            />

            {currentUser.role !== 'participant' ? (
              <div className="-mt-5 mb-4 flex justify-end">
                <button
                  type="button"
                  onClick={() => setNav('profile')}
                  className="rw-btn rw-btn-ghost min-h-9 px-3 text-xs text-slate-300"
                >
                  {t('profilePage.changePhoto')}
                </button>
              </div>
            ) : null}

            {currentUser.role === 'participant' && studioUpgradeState !== 'failed' ? (
              <div className="rw-panel max-w-2xl p-6 text-sm text-slate-300 sm:p-8">
                {t('common.loading')}
              </div>
            ) : currentUser.role === 'participant' ? (
              <div className="rw-panel max-w-2xl space-y-4 p-6 sm:p-8">
                <div className="flex items-center gap-2 text-sm font-bold text-amber-300">
                  <Crown className="h-5 w-5" aria-hidden="true" /> {t('studio.becomeTitle')}
                </div>
                <p className="text-sm leading-relaxed text-slate-300">{t('studio.becomeDesc')}</p>
                <button
                  onClick={() => apiFetch('/api/auth/become-master', { method: 'POST' }).then((res) => { if (res?.user) setCurrentUser(res.user); setStudioUpgradeState('done'); loadAccount(); flash(t('studio.unlockedToast')); }).catch((err) => flash(err.message))}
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
                      {pickedRole ? (
                        <p className="mt-1.5 text-[11px] font-semibold text-emerald-300">
                          {t('studio.youWillPlay', { role: pickedRole.title || pickedRole.name })}
                        </p>
                      ) : null}
                    </div>
                  </div>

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
                    <div className="col-span-2 sm:col-span-2 rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2">
                      <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400">
                        {t('studio.castPriceField')} / {t('studio.spectatorPriceField')}
                      </div>
                      <div className="mt-0.5 text-[11px] leading-snug text-amber-200/90">{t('money.pricing')}</div>
                    </div>
                  </div>

                  <div className={`grid gap-3 sm:grid-cols-3 ${showAdvancedForm ? '' : 'hidden'}`}>
                    <div>
                      <label className="rw-label" htmlFor="studio-room-type">{t('studio.roomTypeLabel')}</label>
                      <select
                        id="studio-room-type"
                        value={roomType}
                        onChange={(e) => {
                          const next = e.target.value;
                          setRoomType(next);
                          if (next === 'scheduled' && !scheduledStart) {
                            // Pre-fill the next half hour, so the field is never empty.
                            const step = 30 * 60 * 1000;
                            const when = new Date(Math.ceil((Date.now() + 60 * 1000) / step) * step);
                            const pad = (n) => String(n).padStart(2, '0');
                            setScheduledStart(`${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}T${pad(when.getHours())}:${pad(when.getMinutes())}`);
                          }
                        }}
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
                      value={spectatorsEnabled ? spectatorAccess : 'off'}
                      onChange={(e) => {
                        const value = e.target.value;
                        if (value === 'off') {
                          setSpectatorsEnabled(false);
                        } else {
                          setSpectatorsEnabled(true);
                          setSpectatorAccess(value);
                        }
                      }}
                      className="rw-field"
                    >
                      <option value="open_preview">{t('studio.accessOpenPreview')}</option>
                      <option value="approval_only">{t('studio.accessApprovalOnly')}</option>
                      <option value="off">{t('studio.accessSpectatorsOff')}</option>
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

                  <button type="submit" disabled={roomLaunching} className="rw-btn rw-btn-primary w-full disabled:opacity-60">
                    {roomLaunching ? t('studio.launchingRoom') : t('studio.launchRoomBtn')}
                  </button>
                </form>

                <div className="space-y-4 lg:sticky lg:top-24">
                  <div className="rw-card space-y-3 p-5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="flex items-center gap-2 text-sm font-bold text-ivory">
                        <Wallet className="h-4 w-4 text-emerald-400" aria-hidden="true" /> {t('studio.ledgerTitle')}
                      </h3>
                    </div>
                    {ledger ? (
                      <>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="rw-card-inset p-2.5">
                            <div className="text-[9px] font-bold uppercase tracking-[0.1em] text-slate-400">{t('studio.trialBalance')}</div>
                            <div className="mt-1 text-sm font-bold tabular-nums text-emerald-300">{formatCurrency(Number(ledger.trial_balance_inr || 0), 'INR', 2)}</div>
                          </div>
                          <div className="rw-card-inset p-2.5">
                            <div className="text-[9px] font-bold uppercase tracking-[0.1em] text-slate-400">{t('studio.trialEarnings')}</div>
                            <div className="mt-1 text-sm font-bold tabular-nums text-ivory">{formatCurrency(Number(ledger.trial_earnings_inr || 0), 'INR', 2)}</div>
                          </div>
                        </div>
                        <p className="text-[11px] leading-relaxed text-slate-400">{t('wallet.trialComingSoon')}</p>
                        {(ledger.trial_transactions || []).length ? (
                          <div>
                            <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">{t('wallet.recent')}</div>
                            <ul className="mt-1.5 max-h-32 space-y-1 overflow-y-auto pr-1">
                              {ledger.trial_transactions.slice(0, 8).map((tx) => (
                                <li key={tx.id} className="rw-card-inset flex items-center justify-between gap-2 p-2 text-[11px]">
                                  <span className="min-w-0 truncate text-slate-300">{t(tx.kind === 'grant' ? 'wallet.trialCredit' : tx.kind === 'spend' ? 'wallet.trialSpend' : 'wallet.trialEarning')}</span>
                                  <span className="font-bold tabular-nums text-emerald-200">{formatCurrency(Number(tx.amount_inr || 0), 'INR', 2)}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <p className="text-xs leading-relaxed text-slate-300">{t('wallet.noTransactions')}</p>
                    )}
                  </div>

                  <div className="rw-card space-y-1.5 p-5">
                    <h3 className="text-sm font-bold text-ivory">{t('studio.kycFormTitle')}</h3>
                    <p className="text-[11px] leading-relaxed text-amber-200/90">{t('money.kycComingSoon')}</p>
                  </div>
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
                <input value={customThemeTitle} onChange={(e) => setCustomThemeTitle(e.target.value)} placeholder={t('studio.themeTitlePlaceholder')} required maxLength={70} aria-label={t('studio.themeTitlePlaceholder')} className="rw-field" />
                <label className="block text-[11px] font-bold uppercase tracking-[0.16em] text-slate-400">
                  {t('studio.genreLabel')}
                  <select value={customThemeGenre} onChange={(e) => setCustomThemeGenre(e.target.value)} className="rw-field mt-1.5 min-h-11 w-full text-[14px] font-semibold normal-case tracking-normal text-ivory">
                    {GENRES.map((genre) => (
                      <option key={genre.slug} value={genre.slug}>{genre.label}</option>
                    ))}
                  </select>
                </label>
                <textarea rows={3} value={customThemeDesc} onChange={(e) => setCustomThemeDesc(e.target.value)} placeholder={t('studio.themeDescPlaceholder')} required maxLength={240} aria-label={t('studio.themeDescPlaceholder')} className="rw-field resize-none" />
                <p className="text-[11px] leading-relaxed text-slate-400">{t('studio.themeIdeaHint')}</p>
                <button type="submit" disabled={creatingTheme} className="rw-btn rw-btn-primary w-full text-xs">{creatingTheme ? t('studio.themeGenerating') : t('studio.saveThemeBtn')}</button>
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
              backLabel={t('nav.mySpace')}
              onBack={() => setNav('myspace')}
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
              backLabel={t('nav.mySpace')}
              onBack={() => setNav('myspace')}
            />
            <ReferralAffiliate asPage user={currentUser} />
          </div>
        ) : nav === 'theme-detail' && !selectedThemeRoute ? (
          <div className="mx-auto max-w-5xl py-20 text-center text-sm text-slate-300">
            {t('room.entering')}
          </div>
        ) : nav === 'theme-detail' && selectedThemeRoute ? (
          <div className="theme-page mx-auto flex min-h-[calc(100dvh-9.75rem-env(safe-area-inset-bottom))] max-w-5xl flex-col lg:block lg:min-h-0">
            <PageHeader
              compact
              eyebrow={genreLabel(selectedThemeRoute.genre || selectedThemeRoute.subgenre || 'general', appLanguage)}
              title={storyCopy(selectedThemeRoute.slug, appLanguage)?.title || selectedThemeRoute.title}
              backLabel={themeBackTo === 'lobby'
                ? t('theme.backToHome')
                : (themeBackTo === 'genres' ? t('nav.genresShort') : t('theme.backToWorlds'))}
              onBack={() => setNav(themeBackTo === 'lobby' ? 'lobby' : (themeBackTo === 'genres' ? 'genres' : 'explore'))}
            />

            <div className="rw-card flex flex-1 flex-col overflow-hidden lg:block">
              <div
                className="theme-hero relative flex min-h-[170px] flex-1 flex-col justify-between gap-3 overflow-hidden border-b border-line/70 p-3.5 sm:min-h-[270px] sm:gap-4 sm:p-7 lg:flex-none"
                style={{ background: selectedThemeRoute.backdrop_gradient }}
              >
                {selectedThemeRoute.slug ? (
                  <>
                    <img
                      src={imgUrl(selectedThemeRoute.thumbnail_url || getWorldArtUrl(selectedThemeRoute.slug), 960)}
                      alt=""
                      onError={(e) => { const img = e.currentTarget; if (img.dataset.fb) return; img.dataset.fb = '1'; img.src = '/worlds/fallback.svg'; }}
                      className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-90"
                    />
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0b0714] via-[#0b0714]/40 to-transparent" />
                  </>
                ) : null}
                <div className="theme-badges relative flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <AmbientSoundBadge
                    label={selectedThemeRoute.ambient_label}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/45 px-2.5 py-1 text-[10.5px] font-medium text-white backdrop-blur-md hover:bg-black/60 sm:px-3 sm:py-1.5 sm:text-[11px]"
                  />
                  {currentUser?.role !== 'master' && currentUser?.role !== 'admin' ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-500/20 px-2.5 py-1 text-[10.5px] font-semibold text-amber-100 backdrop-blur-md sm:px-3 sm:py-1.5 sm:text-[11px]">
                      {t('hero.freePreview')}
                    </span>
                  ) : null}
                  {selectedThemeRoute.is_ai_generated ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300/40 bg-cyan-600/35 px-3 py-1.5 text-[11px] font-semibold text-white backdrop-blur-md">
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      AI-generated world · {selectedThemeRoute.visual_provider || 'provider'}
                    </span>
                  ) : null}
                </div>
                {(() => {
                  const plotLine = storyCopy(selectedThemeRoute.slug, appLanguage)?.tagline || selectedThemeRoute.description;
                  const plotDetail = storyPlot(selectedThemeRoute.slug, appLanguage) || selectedThemeRoute.opening_prompt || selectedThemeRoute.description;
                  const plotOpen = plotOpenId === selectedThemeRoute.id;
                  if (!plotLine) return null;
                  return (
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setPlotOpenId(plotOpen ? null : selectedThemeRoute.id)}
                        aria-expanded={plotOpen}
                        className={`theme-plot flex w-full items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-left backdrop-blur-md transition active:scale-[0.99] sm:gap-3 sm:px-3.5 sm:py-3 ${plotOpen
                          ? 'border-fuchsia-300/50 bg-black/65'
                          : 'border-fuchsia-300/25 bg-black/50 hover:border-fuchsia-300/50 hover:bg-black/65'}`}
                      >
                        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-fuchsia-500/20 text-fuchsia-200 sm:h-8 sm:w-8" aria-hidden="true">
                          <MessageSquareText className="h-4 w-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[10px] font-semibold uppercase tracking-[0.12em] text-fuchsia-200/85">{t('theme.storyPlotLabel')}</span>
                          <span className="mt-0.5 block text-[11.5px] leading-snug text-white/90 sm:text-[12.5px]">{plotLine}</span>
                        </span>
                        <ChevronDown className={`h-4 w-4 shrink-0 text-white/70 transition ${plotOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                      </button>
                      {plotOpen && plotDetail ? (
                        <div className="mt-2 rounded-2xl border border-fuchsia-300/25 bg-[#0b0714]/85 p-3 backdrop-blur-md sm:p-3.5">
                          <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-fuchsia-200/85">{t('theme.storyPlotLabel')}</p>
                          <p className="mt-1 text-[11.5px] leading-relaxed text-slate-100 sm:mt-1.5 sm:text-[12.5px]">{plotDetail}</p>
                        </div>
                      ) : null}
                    </div>
                  );
                })()}
              </div>

              <div className="theme-card-body space-y-4 p-3.5 sm:space-y-6 sm:p-6">
                <div>
                  <h2 className="mb-3 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.12em] text-slate-300 sm:mb-3.5">
                    <span className="rw-eyebrow-rule" aria-hidden="true" />
                    {t('theme.rolesTitle', { count: (selectedThemeRoute.roles || []).length })}
                  </h2>
                  {themeRoleOptions.some(({ role: r, index: i, canPlay }) => canPlay && !roleTakenByHuman(r, i, selectedThemeLiveRoom)) ? (
                    <p className="rw-role-prompt">{t('theme.pickRolePrompt')}</p>
                  ) : null}
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 sm:gap-2.5">
                    {themeRoleOptions.map(({ role: r, index: i, canPlay }) => {
                      const taken = roleTakenByHuman(r, i, selectedThemeLiveRoom);
                      const blocked = taken || !canPlay;
                      const isPicked = Boolean(pickedRole && Number(pickedRole.index) === i);
                      return (
                        <button
                          type="button"
                          key={`${r.role}-${i}`}
                          disabled={blocked}
                          aria-pressed={blocked ? undefined : isPicked}
                          onClick={() => {
                            if (blocked) return;
                            setPickedThemeRole(isPicked ? null : {
                              themeId: selectedThemeRoute.id,
                              index: i,
                              name: r.name,
                              title: r.role
                            });
                          }}
                          className={`theme-role-card rw-card-inset flex flex-col items-center justify-center gap-1.5 p-2.5 text-center transition sm:gap-2 sm:p-3.5 ${blocked ? 'cursor-default' : 'cursor-pointer hover:border-emerald-400/40'} ${!canPlay && !taken ? 'opacity-55' : ''} ${isPicked ? 'border-emerald-400/80 bg-emerald-500/10 ring-2 ring-emerald-400/50' : ''}`}
                        >
                          <span className="relative inline-flex">
                            <img
                              src={imgUrl(r.avatar, 160)}
                              alt=""
                              loading="eager"
                              decoding="async"
                              onError={(e) => { e.currentTarget.style.opacity = '0'; }}
                              className={`h-[4.25rem] w-[4.25rem] rounded-full bg-slate-800 object-cover ring-2 sm:h-24 sm:w-24 ${taken ? 'ring-rose-400/70' : (!canPlay ? 'ring-slate-500/40' : (isPicked ? 'ring-emerald-300' : 'ring-emerald-400/60'))}`}
                            />
                            {/* Green means open to this viewer, red means a person already plays it,
                                and a muted dot is a character of another gender. */}
                            <span
                              aria-hidden="true"
                              title={taken ? t('theme.roleTaken') : (canPlay ? t('theme.roleFree') : '')}
                              className={`absolute right-0 top-0 h-3.5 w-3.5 rounded-full border-2 border-[#0f0b1a] ${taken ? 'bg-rose-400 shadow-[0_0_6px_rgba(251,113,133,0.95)]' : (!canPlay ? 'bg-slate-500/80' : 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.95)]')}`}
                            />
                            {isPicked ? (
                              <span className="absolute -bottom-0.5 -right-0.5 grid h-5 w-5 place-items-center rounded-full border-2 border-[#0f0b1a] bg-emerald-400 text-[#0b0714]">
                                <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
                              </span>
                            ) : null}
                          </span>
                          <span className="text-[11.5px] font-bold leading-tight text-ivory sm:text-[12.5px]">{r.role}</span>
                          {isPicked ? (
                            <span className="text-[9.5px] font-semibold uppercase tracking-[0.08em] text-emerald-300">{t('theme.roleChosen')}</span>
                          ) : blocked ? (
                            <span className={`text-[8.5px] font-semibold uppercase tracking-[0.06em] ${taken ? 'text-rose-300' : 'text-slate-400'}`}>
                              {taken ? t('theme.roleTaken') : t('theme.roleUnavailable')}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="border-t border-line/70 pt-3.5 sm:pt-5">
                  {(() => {
                    const liveRoom = selectedThemeLiveRoom;
                    const canWatch = roomHasHuman(liveRoom);
                    const hostRoom = () => {
                      if (!currentUser) { setAuthOpen(true); return; }
                      hostThemeRoom(selectedThemeRoute);
                    };
                    const pickedIndex = pickedRole ? Number(pickedRole.index) : -1;
                    const pickedTaken = pickedRole
                      ? roleTakenByHuman((selectedThemeRoute.roles || [])[pickedIndex], pickedIndex, liveRoom)
                      : true;
                    // A picked open role on a live room turns the main action
                    // into a join button for that role.
                    const joinReady = Boolean(liveRoom && pickedRole && !pickedTaken);
                    // Entering a live room with a picked role takes that open
                    // seat through the normal join flow.
                    const enterLive = () => {
                      setRoomJoinRole(pickedRole && !pickedTaken ? (pickedRole.name || pickedRole.title) : '');
                      openRoom(liveRoom.id);
                    };
                    return (
                      <>
                        {joinReady ? (
                          <div className="flex flex-col gap-2 sm:flex-row">
                            <button onClick={enterLive} className="rw-btn rw-btn-primary min-h-11 w-full justify-center px-5 text-[13px] sm:min-h-12 sm:w-auto">
                              <Play className="h-4 w-4" aria-hidden="true" />
                              {t('room.joinAsRole', { role: pickedRole.title || pickedRole.name })}
                            </button>
                            <button onClick={hostRoom} disabled={hostLaunching} className="rw-btn rw-btn-quiet min-h-11 w-full justify-center px-4 text-[13px] disabled:opacity-60 sm:min-h-12 sm:w-auto">
                              {t('theme.hostWithTheme')}
                            </button>
                          </div>
                        ) : canWatch ? (
                          <div className="flex flex-col gap-2 sm:flex-row">
                            <button onClick={enterLive} className="rw-btn rw-btn-primary min-h-11 w-full justify-center px-5 text-[13px] sm:min-h-12 sm:w-auto">
                              <Play className="h-4 w-4" aria-hidden="true" />
                              {t('theme.watchRoleplay')}
                            </button>
                            <button onClick={hostRoom} disabled={hostLaunching} className="rw-btn rw-btn-quiet min-h-11 w-full justify-center px-4 text-[13px] disabled:opacity-60 sm:min-h-12 sm:w-auto">
                              {t('theme.hostWithTheme')}
                            </button>
                          </div>
                        ) : (
                          <button onClick={hostRoom} disabled={hostLaunching} className="rw-btn rw-btn-primary min-h-11 w-full justify-center px-5 text-[13px] disabled:opacity-60 sm:min-h-12 sm:w-auto">
                            <Sparkles className="h-4 w-4" aria-hidden="true" />
                            {pickedRole
                              ? t('theme.startAsRole', { role: pickedRole.title || pickedRole.name })
                              : t('theme.hostWithTheme')}
                          </button>
                        )}
                        <p className="mt-2 hidden text-center text-[11px] text-slate-400 sm:block sm:text-left">
                          {joinReady || canWatch
                            ? t('theme.watchHint')
                            : pickedRole ? t('theme.roleStartHint') : t('theme.hostHint')}
                        </p>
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
        <nav aria-label={t('nav.home')} data-mobile-nav className="fixed inset-x-0 bottom-0 z-30 lg:hidden">
          <div className="mx-auto max-w-md pb-[calc(4px+env(safe-area-inset-bottom))]">
            <div className={`relative flex h-[72px] items-center justify-between overflow-visible rounded-[1.4rem] border px-1.5 backdrop-blur-xl ${lightSocialShell
              ? 'border-slate-200 bg-white shadow-[0_-10px_40px_-18px_rgba(49,26,94,0.35)]'
              : 'border-white/10 bg-[#0c0916] shadow-[0_-10px_40px_-14px_rgba(0,0,0,0.95)]'}`}>
              {[
                { id: 'lobby', label: t('nav.home'), Icon: Home },
                { id: 'explore', label: t('nav.explore'), Icon: Compass },
                { id: 'studio', label: t('nav.create'), Icon: Plus, center: true, choose: true },
                { id: 'rooms', label: t('nav.liveRooms'), Icon: Radio },
                { id: 'myspace', label: t('nav.mySpace'), Icon: User, auth: true }
              ].map((item) => (
                <button
                  key={item.id}
                  onClick={() => {
                    if (item.choose) {
                      setActiveRoomId(null);
                      setCreateChoiceOpen(true);
                      return;
                    }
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
                    ? ''
                    : lightSocialShell
                      ? (nav === item.id ? 'text-violet-700' : 'text-slate-500')
                      : (nav === item.id ? 'bg-white/[0.06] text-fuchsia-300' : 'text-slate-300')}`}
                >
                  {item.center ? (
                    <>
                      <span className="-mt-5 grid h-12 w-12 place-items-center rounded-full bg-violet-600 text-white shadow-[0_10px_20px_-8px_rgba(124,58,237,0.9)]">
                        <item.Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className={`text-[10px] font-semibold ${lightSocialShell ? 'text-violet-700' : 'text-fuchsia-200'}`}>{item.label}</span>
                    </>
                  ) : (
                    <>
                      <item.Icon className="h-[22px] w-[22px]" aria-hidden="true" />
                      {item.label}
                    </>
                  )}
                </button>
              ))}
            </div>
          </div>
        </nav>
      )}

      {/* The centre Create button asks one question first: a room or a community. */}
      {createChoiceOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('createChoice.title')}
          onClick={() => setCreateChoiceOpen(false)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] backdrop-blur-sm sm:items-center"
        >
          <div onClick={(event) => event.stopPropagation()} className="rw-glass w-full max-w-sm rounded-2xl p-4">
            <p className="rw-display text-[1.35rem] leading-tight text-ivory">{t('createChoice.title')}</p>
            <div className="mt-4 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setCreateChoiceOpen(false);
                  if (!currentUser) { setAuthOpen(true); return; }
                  setActiveRoomId(null);
                  setNav('studio');
                }}
                className="rw-card w-full px-4 py-3 text-left transition hover:border-fuchsia-400/40"
              >
                <span className="block text-sm font-bold text-ivory">{t('createChoice.room')}</span>
                <span className="mt-0.5 block text-[12px] text-slate-300">{t('createChoice.roomBody')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreateChoiceOpen(false);
                  if (!currentUser) { setAuthOpen(true); return; }
                  setActiveRoomId(null);
                  setCommunitiesCreateOpen(true);
                  setNav('communities');
                }}
                className="rw-card w-full px-4 py-3 text-left transition hover:border-fuchsia-400/40"
              >
                <span className="block text-sm font-bold text-ivory">{t('createChoice.community')}</span>
                <span className="mt-0.5 block text-[12px] text-slate-300">{t('createChoice.communityBody')}</span>
              </button>
            </div>
            <button type="button" onClick={() => setCreateChoiceOpen(false)} className="rw-btn rw-btn-quiet mt-3 min-h-10 w-full text-xs">
              {t('common.close')}
            </button>
          </div>
        </div>
      ) : null}

      <Suspense fallback={null}>
      <LegalModal doc={legalDoc} onClose={() => setLegalDoc(null)} />
      {/* A first visit asks for a language, but a link to a legal document must
          show that document. The picker waits for the next page. */}
      <LanguageWelcome open={!welcomeDone && !legalDoc} onDone={() => setWelcomeDone(true)} />

      <ExperienceGate
        open={experienceGateOpen && !currentUser && welcomeDone && !legalDoc}
        onPick={(picked) => {
          setExperienceState(picked);
          saveExperience(picked);
          setExperienceGateOpen(false);
          // Keep the page the visitor was already reading (for example a story
          // opened from Home); sending them to the lobby lost that story.
        }}
        onClose={() => setExperienceGateOpen(false)}
      />

      <AuthModal
        open={authOpen}
        inviteOnly={Boolean(systemStatus.invite_only)}
        onClose={() => setAuthOpen(false)}
        onSuccess={(user, trialCredit) => {
          setCurrentUser(user);
          loadAccount();
          loadPublic();
          if (trialCredit?.granted && Number(trialCredit.amount_inr || 0) > 0) {
            flash(t('wallet.trialGrantedToast', { amount: formatCurrency(Number(trialCredit.amount_inr), 'INR', 0) }));
          }
          if (!user.gender) setGenderPrompt(user);
          const pendingRoom = pendingAuthRoomRef.current;
          pendingAuthRoomRef.current = null;
          if (pendingRoom) {
            roomReturnPendingRef.current = false;
            setActiveRoomId(pendingRoom);
          }
        }}
      />

      {genderPrompt ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="gender-prompt-title"
          className="fixed inset-0 z-[60] flex items-end justify-center bg-black/80 p-3 backdrop-blur-sm sm:items-center"
        >
          <div className="w-full max-w-sm rounded-2xl border border-white/12 bg-[#0f0b1a]/95 p-5 shadow-2xl">
            <h3 id="gender-prompt-title" className="text-sm font-bold text-white">{t('genderPrompt.title')}</h3>
            <p className="mt-1 text-[12px] leading-relaxed text-slate-300">{t('genderPrompt.body')}</p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => saveGender('male')}
                className="min-h-11 rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-3 text-sm font-bold text-cyan-100 transition hover:bg-cyan-500/25"
              >
                {t('genderPrompt.male')}
              </button>
              <button
                type="button"
                onClick={() => saveGender('female')}
                className="min-h-11 rounded-xl border border-fuchsia-400/40 bg-fuchsia-500/15 px-3 text-sm font-bold text-fuchsia-100 transition hover:bg-fuchsia-500/25"
              >
                {t('genderPrompt.female')}
              </button>
            </div>
          </div>
        </div>
      ) : null}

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
