import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Bot, CheckCircle2, Clock, Crown, Eye, Flag,
  Languages, LoaderCircle, Lock, MessagesSquare, MicOff, RefreshCw, ScrollText, Send, ShieldBan, Sparkles, UserPlus, Users, Vote, X
} from 'lucide-react';
import { apiFetch, connectRoomSocket } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { localizeServerMessage } from '../i18n/serverMessages.js';
import { WatermarkedMedia } from './WatermarkedMedia';
import { SideChatDrawer } from './SideChatDrawer';
import { CheckoutModal } from './CheckoutModal';
import { useDialogA11y } from '../hooks/useDialogA11y.js';
import { roomDisplayTitle } from '../lib/roomTitle.js';
import { imgUrl } from '../lib/art.js';
import { assignedRoleGender } from '../lib/roleGender.js';
import { RoomChrome } from './RoomChrome.jsx';
import { useAmbientScene } from './AmbientSound.jsx';
import { ChatAttachMenu, PollDialog } from './ChatAttachMenu.jsx';

// Rooms ended before the recap was localised stored the server's English
// placeholder. Show the reader's language for those too.
const LEGACY_DEFAULT_RECAP = 'An intense episode full of twists, secret looks, and unforgettable dialogue!';
const LEGACY_DEFAULT_CLIFFHANGER = 'Just as the truth was about to come out, a stranger knocked on the door... Part 2 coming soon!';

// Message times are stored in UTC. A saved row has no zone marker
// ("YYYY-MM-DD HH:MM:SS"), so mark it as UTC before the browser converts it to
// the reader's own time zone. Live socket lines already carry a zone.
function parseMessageTime(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  let text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(text) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(text)) {
    text = `${text.replace(' ', 'T')}Z`;
  }
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

const messageTimeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const messageDateTimeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function formatMessageTime(value) {
  const date = parseMessageTime(value);
  return date ? messageTimeFormat.format(date) : '';
}

function formatMessageDateTime(value) {
  const date = parseMessageTime(value);
  return date ? messageDateTimeFormat.format(date) : '';
}

function formatCountdown(targetIso) {
  if (!targetIso) return '00:00';
  const diff = Math.max(0, Math.floor((new Date(targetIso).getTime() - Date.now()) / 1000));
  const mins = String(Math.floor(diff / 60)).padStart(2, '0');
  const secs = String(diff % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

/**
 * The cast ticket this viewer would pay. Verified Girls (female accounts with
 * an Admin-approved profile photo) pay half of the Master's price.
 */
function castPriceForViewer(room, currentUser) {
  const base = Math.max(0, Number(room?.cast_price_inr || 0));
  if (base === 0) return 0;
  if (currentUser?.verified_girl) {
    const half = Number(room?.verified_girl_cast_price_inr);
    return Number.isFinite(half) && half >= 0 ? half : Math.round(base / 2);
  }
  return base;
}

function cleanRoleplayName(name) {
  return String(name || '')
    .replace(/^AI:\s*/i, '')
    .replace(/^\*\s*/, '')
    .replace(/\s*\*$/, '')
    .trim();
}

/**
 * An AI speaker shows its role first, then the character it plays behind a star:
 * "Co-Passenger *Ankit". When the role itself is the character (Sarpanch Devi),
 * only the role is shown so no invented name is appended.
 */
function aiSpeakerLabel(roleTitle, characterName) {
  const role = cleanRoleplayName(roleTitle);
  const name = cleanRoleplayName(characterName);
  if (!name || !role || name.toLowerCase() === role.toLowerCase()) return role || '';
  return `${role} · ${name}`;
}

const CAST_COLORS = ['#f472b6', '#38bdf8', '#34d399', '#fbbf24', '#a78bfa', '#fb923c'];

// One stable colour per seat. Every viewer sees the same colour for the same
// character: in the chat line, the portrait ring and any photo the seat shares.
function castColorForSeat(seatNumber) {
  const index = (Math.max(1, Number(seatNumber) || 1) - 1) % CAST_COLORS.length;
  return CAST_COLORS[index];
}

function defaultAiNameForRole(roleName, seatNumber = 2) {
  const r = String(roleName || '').toLowerCase();
  if (r.includes('tte')) return 'Sumit';
  if (r.includes('chai')) return 'Ramesh';
  if (r.includes('co-passenger') || r.includes('co-rider')) return 'Riya';
  if (r.includes('stranger') || r.includes('mystery')) return 'Aarav';
  if (r.includes('bride') || r.includes('runaway')) return 'Ananya';
  if (r.includes('driver')) return 'Karan';
  if (r.includes('flame')) return 'Dev';
  const pool = ['Sumit', 'Riya', 'Aarav', 'Kavita', 'Nikhil', 'Pooja'];
  return pool[Math.abs(Number(seatNumber || 0)) % pool.length];
}

/** Cast portrait that falls back to initials when a theme's art is missing. */
function CastAvatar({ src, label, className = 'h-8 w-8', ring = '', style }) {
  const [broken, setBroken] = useState(false);
  // "Co-Passenger *Aarav" should read as A, not C*.
  const initials = (String(label || '').split(/[·*]/).pop() || String(label || ''))
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join('') || '?';
  if (!src || broken) {
    return (
      <span
        aria-hidden="true"
        style={style}
        className={`grid shrink-0 place-items-center bg-gradient-to-br from-fuchsia-600/50 to-indigo-700/60 text-[9px] font-bold text-white ${className} ${ring}`}
      >
        {initials}
      </span>
    );
  }
  return (
    <img
      src={imgUrl(src, 160)}
      alt=""
      onError={() => setBroken(true)}
      style={style}
      className={`shrink-0 bg-slate-800 object-cover ${className} ${ring}`}
    />
  );
}

export function RoomView({ roomId, currentUser, characters, paymentsEnabled = false, mediaUploadsEnabled = false, onBack, onOpenReport, onRequireAuth, onRoomScroll, initialRoleName = '', onInitialRoleConsumed }) {
  const { t, formatCurrency, formatNumber, appLanguage, locale } = useI18n();
  // Server messages arrive in English; show them in the reader's language when
  // a known message fits, so an error reads as help and not a raw code.
  const friendlyError = useCallback((message) => localizeServerMessage(message, appLanguage) || message, [appLanguage]);
  const [data, setData] = useState(null);
  // The room row and the world card show the localized story title; the room
  // header must show the same name.
  const shownTitle = data?.room ? roomDisplayTitle(data.room, appLanguage) : '';
  const [loading, setLoading] = useState(true);
  // True until the opening room call finishes, so a retry can use the long wait.
  const firstLoadRef = useRef(true);
  const [error, setError] = useState('');
  const [endingRoom, setEndingRoom] = useState(false);
  const [socketLost, setSocketLost] = useState(false);
  const ambient = useAmbientScene(data?.room?.theme?.ambient_label || '');
  const [messageText, setMessageText] = useState('');
  const [sending, setSending] = useState(false);
  const [timerLabel, setTimerLabel] = useState('--:--');
  const [previewSecs, setPreviewSecs] = useState(null);
  const [checkoutInfo, setCheckoutInfo] = useState(null);
  const [showPollDialog, setShowPollDialog] = useState(false);
  const [pollBusy, setPollBusy] = useState(false);
  const [moodBusy, setMoodBusy] = useState(false);
  // AI cast panel: one switch for the whole cast, one switch per character role.
  const [showAiPanel, setShowAiPanel] = useState(false);
  const [aiPanelBusy, setAiPanelBusy] = useState(false);
  // Tapping a face in the chat says which role it is and who plays it.
  const [showCastInfo, setShowCastInfo] = useState(false);
  const [castInfo, setCastInfo] = useState(null);
  const [showSideChat, setShowSideChat] = useState(false);
  const [sideChatWith, setSideChatWith] = useState(null);
  const [sideChatSeat, setSideChatSeat] = useState(null);
  const [sideChatCompose, setSideChatCompose] = useState(false);
  // True while the cast rail is open: the chat moves right so it stays clear.
  const [castRailOpen, setCastRailOpen] = useState(false);
  // Top toolbar: closed on phones so the chat gets the space, open on desktop.
  const [topToolbarOpen, setTopToolbarOpen] = useState(() => typeof window !== 'undefined' && window.innerWidth >= 1024);
  // Always-on story room: ask a new visitor which role they want to play.
  const [rolePickerOpen, setRolePickerOpen] = useState(false);
  const [railOpenNonce, setRailOpenNonce] = useState(0);
  const rolePickerAutoRef = useRef(false);
  // Buzz on the side chat button when another person sends a side chat message.
  const [sideBuzz, setSideBuzz] = useState(null);
  const [showSummary, setShowSummary] = useState(false);
  const [summaryPayload, setSummaryPayload] = useState(null);
  const [summaryStatus, setSummaryStatus] = useState('idle');
  const [summaryError, setSummaryError] = useState('');
  const [autopilotBusy, setAutopilotBusy] = useState(false);
  const [replyBusySeat, setReplyBusySeat] = useState(null);
  const replyBusyRef = useRef(new Set());
  const replyPendingRef = useRef(new Map());
  const fetchSeqRef = useRef(0);
  // A role picked on the story page is tried only once per room screen.
  const autoRoleTriedRef = useRef(false);

  function openSideChatWith(userId, compose = false, seatNumber = null) {
    setSideChatWith(userId || null);
    setSideChatSeat(seatNumber ? Number(seatNumber) : null);
    setSideChatCompose(Boolean(compose));
    setSideBuzz(null);
    setShowSideChat(true);
  }

  async function loadStorySummary() {
    setSummaryStatus('loading');
    setSummaryError('');
    try {
      const res = await apiFetch(`/api/rooms/${roomId}/story-summary`, {
        method: 'POST',
        body: JSON.stringify({ language_code: targetLanguage })
      });
      setSummaryPayload(res);
      setSummaryStatus('ready');
    } catch (err) {
      setSummaryError(err.message || '');
      setSummaryStatus('error');
    }
  }

  function openStorySummary() {
    setShowSummary(true);
    if ((!summaryPayload || summaryPayload.language !== targetLanguage) && summaryStatus !== 'loading') loadStorySummary();
  }
  async function handleToggleAutoPilot(enable) {
    if (autopilotBusy) return;
    setAutopilotBusy(true);
    setError('');
    try {
      await apiFetch(`/api/rooms/${roomId}/autopilot`, {
        method: 'POST',
        body: JSON.stringify({ enabled: enable })
      });
      await fetchRoom();
    } catch (err) {
      setError(err.message);
    } finally {
      setAutopilotBusy(false);
    }
  }
  const [sceneMood, setSceneMood] = useState('');
  const [uploadStatus, setUploadStatus] = useState('');
  const [endRecap, setEndRecap] = useState('');
  const [endCliffhanger, setEndCliffhanger] = useState('');
  const [selectedSeatForFreeJoin, setSelectedSeatForFreeJoin] = useState(null);
  const [freeJoinCharId, setFreeJoinCharId] = useState('');
  const [freeJoinCharName, setFreeJoinCharName] = useState('');
  const [trialWallet, setTrialWallet] = useState(null);
  const [freeJoinError, setFreeJoinError] = useState('');
  const [selectedSeatForAiFill, setSelectedSeatForAiFill] = useState(null);
  const [aiFillName, setAiFillName] = useState('');
  const [aiTyping, setAiTyping] = useState(null);
  const [aiNudge, setAiNudge] = useState(null);
  // The whole page follows the interface language, so the chat does too: every
  // line is translated into it as soon as it arrives. The header button is the
  // way back to the original lines.
  const [autoTranslate, setAutoTranslate] = useState(() => localStorage.getItem('rw_chat_translate') !== '0');
  // null, 'preparing', or an error message. The preparing text is translated
  // at render time so a language switch never leaves old-language text behind.
  const [translationStatus, setTranslationStatus] = useState(null);
  // A preview spectator sees the poll but cannot vote. Say why instead of
  // leaving the tap without an answer.
  const [pollError, setPollError] = useState('');
  // Translation runs through a paid provider. When the server has none, the
  // room keeps the original text and stops asking for translations.
  const [translationUnavailable, setTranslationUnavailable] = useState(false);
  const [translationBusy, setTranslationBusy] = useState(false);
  const [translatedMessages, setTranslatedMessages] = useState({});
  const [originalMessageIds, setOriginalMessageIds] = useState(() => new Set());
  const freeJoinDialogRef = useDialogA11y(Boolean(selectedSeatForFreeJoin), () => setSelectedSeatForFreeJoin(null));
  const aiFillDialogRef = useDialogA11y(Boolean(selectedSeatForAiFill), () => setSelectedSeatForAiFill(null));
  const summaryDialogRef = useDialogA11y(showSummary, () => setShowSummary(false));

  const chatContainerRef = useRef(null);
  const lastChatScrollRef = useRef(0);
  const ignoreChatScrollRef = useRef(false);
  const roomChromeLockRef = useRef(0);
  const composerRef = useRef(null);
  const sideChatEventRef = useRef(null);
  const fileInputRef = useRef(null);
  const translationCacheRef = useRef(new Set());
  const translationRunRef = useRef(0);
  const targetLanguage = appLanguage.split('-')[0].toLowerCase();
  const tRef = useRef(t);
  tRef.current = t;
  // A room that already speaks the interface language needs no translation:
  // skip the provider call (and the privacy disclosure) in that case.
  const roomLanguageCode = String(data?.room?.language_code || '').split('-')[0].toLowerCase();
  const translationMatters = !roomLanguageCode || roomLanguageCode !== targetLanguage;
  const viewerState = data?.viewer_state || {};
  const socketEligible = Boolean(
    currentUser
    && data?.room?.status === 'live'
    && (viewerState.is_master || viewerState.seat || ['preview', 'paid'].includes(viewerState.spectator?.status))
    && viewerState.preview_seconds_remaining !== 0
  );

  const fetchRoom = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    try {
      // The first load must not sit for the full 20 s API timeout: on a phone
      // connection that looks like a dead page. A real room answers in about
      // 2.5 s on a slow link, so 5 s stops the wait before the visitor gives up.
      const res = await apiFetch(`/api/rooms/${roomId}`, { timeoutMs: firstLoadRef.current ? 5000 : undefined });
      firstLoadRef.current = false;
      // A newer refresh already started: drop this older answer so it cannot
      // put old reply lights back on screen.
      if (seq !== fetchSeqRef.current) return;
      // Keep a reply switch the Master just tapped until the server confirms it.
      if (res?.room?.seats && replyPendingRef.current.size > 0) {
        res.room = {
          ...res.room,
          seats: res.room.seats.map((s) => {
            const key = Number(s.seat_number);
            return replyPendingRef.current.has(key)
              ? { ...s, reply_enabled: replyPendingRef.current.get(key) }
              : s;
          })
        };
      }
      setData(res);
      setSceneMood(res.room.active_scene_mood || '');
      setPreviewSecs(res.viewer_state?.preview_seconds_remaining ?? null);
      setError('');
    } catch (err) {
      firstLoadRef.current = false;
      if (seq === fetchSeqRef.current) setError(err.message);
    } finally {
      if (seq === fetchSeqRef.current) setLoading(false);
    }
  }, [roomId]);

  useEffect(() => {
    fetchRoom();
  }, [fetchRoom]);

  // A signed-out visitor can read an open live room. There is no socket for a
  // guest, so the page refreshes the room on a short timer while it is live.
  useEffect(() => {
    if (currentUser || !data || data.room.status !== 'live') return undefined;
    const timer = setInterval(() => fetchRoom(), 5000);
    return () => clearInterval(timer);
  }, [currentUser, data?.room?.status, fetchRoom]);

  useEffect(() => {
    if (!data || !currentUser) return;
    const vs = data.viewer_state;
    if (!vs?.seat && !vs?.spectator && data.room.status === 'live') {
      apiFetch(`/api/rooms/${roomId}/spectate`, { method: 'POST' })
        .then(() => fetchRoom())
        .catch(() => {});
    }
  }, [data, currentUser, roomId, fetchRoom]);

  // A pending join request is answered by the Master, not by this socket: poll
  // the room so approval or denial shows up without a reload.
  useEffect(() => {
    const waitingCast = data?.viewer_state?.cast_request?.status === 'pending';
    const waitingSpectator = data?.viewer_state?.spectator?.status === 'pending_approval';
    if (!currentUser || (!waitingCast && !waitingSpectator)) return undefined;
    const timer = setInterval(() => fetchRoom(), 4000);
    return () => clearInterval(timer);
  }, [currentUser, data?.viewer_state?.cast_request?.status, data?.viewer_state?.spectator?.status, fetchRoom]);

  useEffect(() => {
    if (!socketEligible) return undefined;

    const ws = connectRoomSocket(roomId, (evt) => {
      if (evt.type === 'new_message') {
        if (evt.payload?.sender_type === 'ai_npc') {
          setAiTyping(null);
        } else if (evt.payload?.sender_type) {
          // A human line gives the AI its next turn: the nudge is answered.
          setAiNudge(null);
        }
        setData((prev) => {
          if (!prev) return prev;
          if (prev.messages.some((m) => m.id === evt.payload.id)) return prev;
          // The first cast line starts the story server-side, so the Master's
          // story and chat-mode switches lock right away instead of waiting
          // for the next room refresh.
          const startsStory = !prev.room?.story_locked
            && evt.payload?.sender_type
            && evt.payload.sender_type !== 'master';
          return {
            ...prev,
            room: startsStory ? { ...prev.room, story_locked: 1 } : prev.room,
            messages: [...prev.messages, evt.payload]
          };
        });
      } else if (evt.type === 'ai_nudge') {
        setAiNudge(evt.payload || null);
      } else if (evt.type === 'ai_typing') {
        if (evt.payload?.is_typing) {
          setAiTyping(evt.payload);
        } else {
          setAiTyping(null);
        }
      } else if (evt.type === 'side_message' || evt.type === 'side_thread_new' || evt.type === 'side_thread_updated') {
        sideChatEventRef.current?.(evt.payload);
      } else if (evt.type === 'room_updated') {
        fetchRoom();
      } else if (evt.type === 'room_access_revoked' || evt.type === 'socket_closed') {
        // A kicked seat or an expired preview closes the socket: reload so the
        // screen shows the real state (spectator banner, no composer).
        fetchRoom();
      } else if (evt.type === 'connection_error') {
        setSocketLost(true);
        setError(localizeServerMessage(evt.payload?.error, localStorage.getItem('rw_app_language') || 'en') || t('room.connectionFailed'));
      }
    });
    return () => ws.close();
  }, [socketEligible, currentUser?.id, roomId, fetchRoom]);

  useEffect(() => {
    if (data?.room?.ends_at && data.room.status === 'live') {
      setTimerLabel(formatCountdown(data.room.ends_at));
    }
    const interval = setInterval(() => {
      if (data?.room?.ends_at && data.room.status === 'live') {
        setTimerLabel(formatCountdown(data.room.ends_at));
      }
      setPreviewSecs((prev) => (prev !== null && prev > 0 ? prev - 1 : prev));
    }, 1000);
    return () => clearInterval(interval);
  }, [data?.room?.ends_at, data?.room?.status]);

  useEffect(() => {
    const chatContainer = chatContainerRef.current;
    if (chatContainer) {
      ignoreChatScrollRef.current = true;
      chatContainer.scrollTo({ top: chatContainer.scrollHeight, behavior: 'auto' });
      window.setTimeout(() => { ignoreChatScrollRef.current = false; }, 250);
    }
  }, [data?.messages?.length, aiTyping]);

  const endedRoom = data?.room?.status === 'ended';
  const mayTranslate = Boolean(currentUser) || endedRoom;
  const lastTranslatedMessageId = data?.messages?.length ? data.messages[data.messages.length - 1].id : 0;
  const translationInFlightRef = useRef(new Map());
  const translationLanguageRef = useRef(targetLanguage);
  translationLanguageRef.current = targetLanguage;

  useEffect(() => {
    if (!translationMatters || !autoTranslate || !mayTranslate || translationUnavailable || !data?.messages?.length) {
      setTranslationBusy(false);
      setTranslationStatus(null);
      return undefined;
    }

    const pending = data.messages.filter((message) => {
      const key = `${targetLanguage}:${message.id}:${message.content}`;
      return !translationCacheRef.current.has(key)
        && !(Date.now() - (translationInFlightRef.current.get(key) || 0) < 30000);
    });
    if (!pending.length) {
      setTranslationBusy(false);
      setTranslationStatus(null);
      return undefined;
    }

    const runId = ++translationRunRef.current;
    let cancelled = false;
    setTranslationBusy(true);
    setTranslationStatus('preparing');

    const translatePending = async () => {
      for (let index = 0; index < pending.length; index += 20) {
        if (cancelled) return;
        const batch = pending.slice(index, index + 20);
        const markedAt = Date.now();
        for (const message of batch) {
          translationInFlightRef.current.set(`${targetLanguage}:${message.id}:${message.content}`, markedAt);
        }
        const response = await apiFetch(`/api/rooms/${roomId}/messages/translate`, {
          method: 'POST',
          timeoutMs: 35000,
          body: JSON.stringify({
            message_ids: batch.map((message) => message.id),
            target_language: targetLanguage
          })
        });
        if (cancelled) return;
        const translationsById = new Map(
          (response.translations || []).map((translation) => [translation.message_id, translation.content])
        );

        for (const message of batch) {
          const cacheKey = `${targetLanguage}:${message.id}:${message.content}`;
          translationCacheRef.current.add(cacheKey);
          const translated = translationsById.get(message.id);
          if (typeof translated !== 'string' || !translated || translated === message.content) continue;

          setTranslatedMessages((previous) => ({
            ...previous,
            [`${targetLanguage}:${message.id}`]: { text: translated }
          }));
        }
      }
    };

    translatePending()
      .then(() => {
        if (!cancelled && runId === translationRunRef.current) {
          setTranslationStatus(null);
          setTranslationBusy(false);
        }
      })
      .catch((translationError) => {
        if (!cancelled && runId === translationRunRef.current) {
          const message = translationError.status === 502
            ? tRef.current('room.translationFailed')
            : translationError.message || tRef.current('room.translationFailed');
          if (translationError.status === 502 || translationError.status === 503) {
            setTranslationUnavailable(true);
            setTranslationStatus(null);
          } else {
            setTranslationStatus(message);
          window.setTimeout(() => setTranslationStatus((current) => (current === message ? null : current)), 8000);
          }
          setTranslationBusy(false);
        }
      });

    return () => {
      if (translationLanguageRef.current !== targetLanguage) {
        cancelled = true;
        if (runId === translationRunRef.current) translationRunRef.current += 1;
      }
    };
  }, [autoTranslate, currentUser?.id, mayTranslate, data?.messages?.length, lastTranslatedMessageId, roomId, targetLanguage, translationMatters, translationUnavailable]);

  // Role titles and the scene label live in the database in English, so the room
  // page would read half-translated. Translate those short labels into the same
  // language as the chat and reuse them wherever they appear.
  const labelCacheRef = useRef({});
  const [labelTranslations, setLabelTranslations] = useState({});
  const roomLabels = useMemo(() => {
    if (!data?.room || !autoTranslate || translationUnavailable) return [];
    const labels = new Set();
    if (data.room.active_scene_mood) labels.add(data.room.active_scene_mood);
    if (data.room.theme?.category) labels.add(data.room.theme.category);
    for (const seat of data.room.seats || []) {
      if (seat.role_title) labels.add(seat.role_title);
    }
    // An ended episode also shows its recap and cliffhanger to every viewer,
    // so those two lines follow the reader's language as well.
    if (data.room.status === 'ended') {
      if (data.room.recap_summary) labels.add(data.room.recap_summary);
      if (data.room.cliffhanger_text) labels.add(data.room.cliffhanger_text);
    }
    const storyDescription = String(data.room.description || data.room.story_premise || data.room.topic || '').trim();
    if (storyDescription && storyDescription.length <= 1500) labels.add(storyDescription);
    return [...labels].filter((label) => /[A-Za-z]/.test(String(label || '')));
  }, [autoTranslate, data?.room]);

  useEffect(() => {
    if (!translationMatters || !autoTranslate || !mayTranslate || translationUnavailable || !roomLabels.length) return undefined;
    const pending = roomLabels.filter((label) => !labelCacheRef.current[`${targetLanguage}:${label}`]);
    if (!pending.length) return undefined;
    let cancelled = false;
    apiFetch(`/api/rooms/${roomId}/labels/translate`, {
      method: 'POST',
      body: JSON.stringify({ labels: pending, target_language: targetLanguage })
    })
      .then((response) => {
        if (cancelled) return;
        const updates = {};
        for (const [label, translated] of Object.entries(response?.translations || {})) {
          if (typeof translated !== 'string' || !translated) continue;
          labelCacheRef.current[`${targetLanguage}:${label}`] = translated;
          updates[`${targetLanguage}:${label}`] = translated;
        }
        if (Object.keys(updates).length) setLabelTranslations((previous) => ({ ...previous, ...updates }));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [autoTranslate, currentUser?.id, mayTranslate, roomId, roomLabels, targetLanguage, translationMatters, translationUnavailable]);

  // Original text when translation is off or the label only holds a name.
  const tx = useCallback((text) => {
    if (!translationMatters || !autoTranslate || !text) return text;
    return labelTranslations[`${targetLanguage}:${text}`] || text;
  }, [autoTranslate, labelTranslations, targetLanguage, translationMatters]);

  function toggleChatTranslation() {
    if (autoTranslate) {
      localStorage.setItem('rw_chat_translate', '0');
      setAutoTranslate(false);
      setTranslationStatus(null);
      setTranslationBusy(false);
      return;
    }
    if (!currentUser && !endedRoom) {
      onRequireAuth?.();
      return;
    }
    localStorage.setItem('rw_chat_translate', '1');
    setAutoTranslate(true);
  }

  function toggleMessageOriginal(messageId) {
    setOriginalMessageIds((previous) => {
      const next = new Set(previous);
      if (next.has(messageId)) next.delete(messageId);
      else next.add(messageId);
      return next;
    });
  }

  const isMaster = Boolean(data?.viewer_state?.is_master);
  const mySeat = data?.viewer_state?.seat;
  const mySpectator = data?.viewer_state?.spectator;
  const compPass = data?.viewer_state?.complimentary_pass;
  const hasCompCastPass = compPass?.pass_type === 'cast_seat' || compPass?.pass_type === 'all_access';

  const previewExpired = useMemo(() => {
    if (!data || isMaster || mySeat) return false;
    // An ended episode shows its recap to everyone instead of a paywall.
    if (data.room?.status === 'ended') return false;
    if (!currentUser) return false;
    if (mySpectator?.status === 'paid') return false;
    if (mySpectator?.status === 'pending_approval') return true;
    return previewSecs !== null && previewSecs <= 0;
  }, [data, isMaster, mySeat, mySpectator, previewSecs, currentUser]);

  async function handleSendMessage(e) {
    e.preventDefault();
    if (!messageText.trim() || sending) return;
    setSending(true);
    try {
      const res = await apiFetch(`/api/rooms/${roomId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: messageText.trim() })
      });
      setMessageText('');
      setAiNudge(null);
      setData((prev) => {
        if (!prev || prev.messages.some((m) => m.id === res.message.id)) return prev;
        return { ...prev, messages: [...prev.messages, res.message] };
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  async function handleSeatClick(seat) {
    if (!currentUser) return onRequireAuth();
    if (isMaster) {
      // The Master can seat an AI character in any empty guest seat, a story
      // room or a discussion group alike.
      if (seat.occupant_type === 'empty') {
        if (data?.room?.ai_cast_enabled === false) {
          setError(t('room.aiCastOffHint'));
          return;
        }
        setSelectedSeatForAiFill(seat);
        setAiFillName(defaultAiNameForRole(seat.role_name, seat.seat_number));
      } else if (seat.occupant_type === 'ai_npc') {
        await apiFetch(`/api/rooms/${roomId}/seats/${seat.seat_number}/ai-npc`, {
          method: 'POST',
          body: JSON.stringify({ enable: false })
        });
        fetchRoom();
      }
      return;
    }
    if (mySeat) return;
    setError('');
    if (seat.occupant_type === 'participant' || seat.occupant_type === 'master') {
      setError(t('room.seatOccupiedHint'));
      return;
    }
    if (seat.occupant_type !== 'empty' && seat.occupant_type !== 'ai_npc') return;

    const requiredRoleGender = assignedRoleGender({
      gender: seat.role_gender,
      name: seat.role_name,
      title: seat.role_title
    }, Math.max(0, Number(seat.seat_number || 2) - 2));
    if (currentUser.role !== 'admin' && ['male', 'female'].includes(requiredRoleGender)) {
      const userGender = String(currentUser.gender || '').toLowerCase();
      if (!userGender) {
        setError(t('room.genderRequiredHint'));
        return;
      }
      if (userGender !== requiredRoleGender) {
        setError(t('room.roleForGender', { gender: requiredRoleGender, mine: userGender }));
        return;
      }
    }

    const myCastPrice = castPriceForViewer(data.room, currentUser);
    // Payments are paused: a cast seat is open to every viewer for now.
    if (!paymentsEnabled || myCastPrice === 0 || hasCompCastPass) {
      const firstChar = characters[0];
      setSelectedSeatForFreeJoin(seat);
      setFreeJoinError('');
      apiFetch('/api/payments/trial-wallet').then(setTrialWallet).catch(() => {});
      setFreeJoinCharId(firstChar?.id || '');
      // The story's own character name is the default name. The passport is
      // only the face for the seat.
      setFreeJoinCharName(seat.role_name || seat.role_title || currentUser.display_name || '');
    } else {
      setCheckoutInfo({
        roomId,
        purchaseType: 'cast_seat',
        seatNumber: seat.seat_number,
        roleName: seat.role_title || seat.role_name,
        priceInr: myCastPrice
      });
    }
  }

  // The visitor picked a role on the story page before opening this room.
  // Take that open seat for them through the normal join flow (passport pick,
  // ticket if paid, Master approval).
  useEffect(() => {
    if (!initialRoleName || autoRoleTriedRef.current) return;
    if (!data?.room) return;
    autoRoleTriedRef.current = true;
    onInitialRoleConsumed?.();
    if (!currentUser || isMaster || mySeat || data.viewer_state?.cast_request) return;
    const wanted = String(initialRoleName).trim().toLowerCase();
    if (!wanted) return;
    const seats = Array.isArray(data.room.seats) ? data.room.seats : [];
    const match = seats.find((seat) => Number(seat.seat_number) > 1
      && (seat.occupant_type === 'empty' || seat.occupant_type === 'ai_npc')
      && [seat.role_name, seat.role_title].some((value) => String(value || '').trim().toLowerCase() === wanted));
    if (match) handleSeatClick(match);
  }, [initialRoleName, data, currentUser, isMaster, mySeat, onInitialRoleConsumed]);

  async function toggleAiCast() {
    const isOn = Number(data?.room?.ai_cast_enabled ?? 1) === 1;
    setAiPanelBusy(true);
    try {
      await apiFetch(`/api/rooms/${roomId}/ai-cast`, {
        method: 'POST',
        body: JSON.stringify({ enable: !isOn })
      });
      await fetchRoom();
    } catch (err) {
      setError(err.message);
    } finally {
      setAiPanelBusy(false);
    }
  }

  // One character role on or off. Empty -> AI takes the role; AI -> the role
  // goes back to open. A role a real player holds stays locked to that player.
  async function setSeatAi(seat, enable) {
    setAiPanelBusy(true);
    try {
      if (enable && Number(data?.room?.ai_cast_enabled ?? 1) === 0) {
        await apiFetch(`/api/rooms/${roomId}/ai-cast`, {
          method: 'POST',
          body: JSON.stringify({ enable: true })
        });
      }
      await apiFetch(`/api/rooms/${roomId}/seats/${seat.seat_number}/ai-npc`, {
        method: 'POST',
        body: JSON.stringify({
          enable,
          character_name: enable
            ? (seat.character_name_snapshot || defaultAiNameForRole(seat.role_name, seat.seat_number))
            : undefined
        })
      });
      await fetchRoom();
    } catch (err) {
      setError(err.message);
    } finally {
      setAiPanelBusy(false);
    }
  }

  // Fill every open role with an AI character in one tap.
  async function fillAiCast() {
    setAiPanelBusy(true);
    try {
      if (Number(data?.room?.ai_cast_enabled ?? 1) === 0) {
        await apiFetch(`/api/rooms/${roomId}/ai-cast`, {
          method: 'POST',
          body: JSON.stringify({ enable: true })
        });
      }
      const latest = await apiFetch(`/api/rooms/${roomId}`);
      const openSeats = (latest?.room?.seats || []).filter((seat) => seat.seat_number > 1 && seat.occupant_type === 'empty');
      for (const seat of openSeats) {
        await apiFetch(`/api/rooms/${roomId}/seats/${seat.seat_number}/ai-npc`, {
          method: 'POST',
          body: JSON.stringify({
            enable: true,
            character_name: defaultAiNameForRole(seat.role_name, seat.seat_number)
          })
        });
      }
      await fetchRoom();
    } catch (err) {
      setError(err.message);
    } finally {
      setAiPanelBusy(false);
    }
  }

  function openCastInfo(message) {
    const seats = data?.room?.seats || [];
    const seat = message.sender_user_id
      ? seats.find((s) => Number(s.user_id) === Number(message.sender_user_id))
      : seats.find((s) => s.occupant_type === 'ai_npc'
        && String(s.character_name_snapshot || '').trim().toLowerCase()
          === String(message.character_name_snapshot || '').trim().toLowerCase());
    const isMine = Boolean(currentUser && seat?.user_id && Number(seat.user_id) === Number(currentUser.id));
    const isAi = !message.sender_user_id || seat?.occupant_type === 'ai_npc';
    const autoPilot = Boolean(Number(message.is_auto_pilot)) || Boolean(Number(seat?.auto_pilot));
    setCastInfo({
      avatar: message.character_avatar_snapshot || seat?.character_avatar_snapshot || seat?.role_avatar || '',
      characterName: seat?.character_name_snapshot || message.character_name_snapshot || '',
      roleTitle: seat?.role_title || message.role_name_snapshot || '',
      seatNumber: seat?.seat_number || null,
      autoPilot,
      isAi,
      isMine,
      player: seat?.player_display_name || (seat?.user_id === room.master_user_id ? room.master?.display_name : ''),
      username: seat?.player_username || (seat?.user_id === room.master_user_id ? room.master?.username : '')
    });
    setShowCastInfo(true);
  }

  async function confirmAiFill() {
    if (!selectedSeatForAiFill) return;
    try {
      await apiFetch(`/api/rooms/${roomId}/seats/${selectedSeatForAiFill.seat_number}/ai-npc`, {
        method: 'POST',
        body: JSON.stringify({
          enable: true,
          character_name: aiFillName.trim() || defaultAiNameForRole(selectedSeatForAiFill.role_name, selectedSeatForAiFill.seat_number)
        })
      });
      setSelectedSeatForAiFill(null);
      fetchRoom();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleEndRoom() {
    if (endingRoom) return;
    if (typeof window !== 'undefined' && !window.confirm(t('room.endRoomConfirm'))) return;
    setEndingRoom(true);
    setError('');
    try {
      await apiFetch(`/api/rooms/${roomId}/end`, { method: 'POST', body: JSON.stringify({}) });
      await fetchRoom();
    } catch (err) {
      setError(err.message);
    } finally {
      setEndingRoom(false);
    }
  }

  async function handleTakeOverSeat(seat) {
    if (!seat || !isMaster) return;
    setError('');
    try {
      await apiFetch(`/api/rooms/${roomId}/seats/${seat.seat_number}/take-over`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      await fetchRoom();
    } catch (err) {
      setError(err.message);
    }
  }

  async function confirmFreeJoin() {
    if (!selectedSeatForFreeJoin) return;
    setFreeJoinError('');
    // A saved character needs no name. A new name must be readable.
    if (!Number(freeJoinCharId) && freeJoinCharName.trim().length < 2) {
      setFreeJoinError(t('room.nameTooShort'));
      return;
    }
    try {
      let characterId = Number(freeJoinCharId);
      // A brand new account has no Character Passport yet. Make one from the
      // name so joining takes one tap.
      if (!characterId) {
        const rawName = (freeJoinCharName.trim() || currentUser?.display_name || 'Player').slice(0, 40);
        const name = rawName.length >= 2 ? rawName : `${rawName}12`;
        const created = await apiFetch('/api/characters', {
          method: 'POST',
          body: JSON.stringify({ name })
        });
        characterId = Number(created?.character?.id);
      }
      if (!characterId) return;
      await apiFetch(`/api/rooms/${roomId}/join-cast`, {
        method: 'POST',
        body: JSON.stringify({
          seat_number: selectedSeatForFreeJoin.seat_number,
          character_id: characterId,
          character_name: freeJoinCharName.trim() || undefined
        })
      });
      setSelectedSeatForFreeJoin(null);
      apiFetch('/api/payments/trial-wallet').then(setTrialWallet).catch(() => {});
      fetchRoom();
    } catch (err) {
      setError(err.message);
      setFreeJoinError(err.message);
      apiFetch('/api/payments/trial-wallet').then(setTrialWallet).catch(() => {});
    }
  }

  async function muteSeatUser(seat) {
    if (!isMaster || !seat?.user_id) return;
    try {
      await apiFetch(`/api/rooms/${roomId}/moderation/mute`, {
        method: 'POST',
        body: JSON.stringify({ user_id: seat.user_id })
      });
      await fetchRoom();
    } catch (err) {
      setError(err.message);
    }
  }

  async function kickSeatUser(seat) {
    if (!isMaster || !seat?.user_id) return;
    const label = seat.character_name_snapshot || seat.role_title || seat.role_name || '';
    if (typeof window !== 'undefined' && !window.confirm(t('room.removePlayerConfirm', { name: label }))) return;
    try {
      await apiFetch(`/api/rooms/${roomId}/moderation/kick`, {
        method: 'POST',
        body: JSON.stringify({ user_id: seat.user_id })
      });
      await fetchRoom();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleVote(pollId, optionIndex) {
    if (!currentUser) return onRequireAuth();
    setPollError('');
    try {
      await apiFetch(`/api/rooms/${roomId}/polls/${pollId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ option_index: optionIndex })
      });
      fetchRoom();
    } catch (err) {
      setPollError(err.status === 403 ? t('room.voteNeedsAccess') : err.message);
    }
  }

  function setSeatReplyInState(seatNumber, enabled) {
    setData((prev) => {
      if (!prev?.room?.seats) return prev;
      return {
        ...prev,
        room: {
          ...prev.room,
          seats: prev.room.seats.map((s) => (
            Number(s.seat_number) === Number(seatNumber) ? { ...s, reply_enabled: enabled ? 1 : 0 } : s
          ))
        }
      };
    });
  }

  async function toggleSeatReply(seat) {
    if (!isMaster || replyBusyRef.current.has(seat.seat_number)) return;
    const key = Number(seat.seat_number);
    const previous = Number(seat.reply_enabled ?? 1) === 1 ? 1 : 0;
    const next = previous === 1 ? 0 : 1;
    replyBusyRef.current.add(key);
    setReplyBusySeat(key);
    // Show the switch change at once; the server answer is the source of truth.
    replyPendingRef.current.set(key, next);
    setSeatReplyInState(key, next === 1);
    try {
      const result = await apiFetch(`/api/rooms/${roomId}/seats/${key}/reply`, {
        method: 'POST',
        body: JSON.stringify({ enabled: next === 1 })
      });
      const saved = result && result.reply_enabled !== undefined
        ? (Number(result.reply_enabled) === 1 ? 1 : 0)
        : next;
      replyPendingRef.current.set(key, saved);
      setSeatReplyInState(key, saved === 1);
      // The server has committed the change. Any refresh started from here on
      // reads the saved value, so the pending guard can be released.
      replyPendingRef.current.delete(key);
      fetchRoom();
    } catch (err) {
      replyPendingRef.current.delete(key);
      setSeatReplyInState(key, previous === 1);
      setError(err.message);
    } finally {
      replyBusyRef.current.delete(key);
      setReplyBusySeat((current) => (Number(current) === key ? null : current));
    }
  }

  async function handleCreatePoll(poll) {
    setPollBusy(true);
    try {
      await apiFetch(`/api/rooms/${roomId}/polls`, {
        method: 'POST',
        body: JSON.stringify(poll)
      });
      await fetchRoom();
    } finally {
      setPollBusy(false);
    }
  }

  async function handleChatUpload(file) {
    const form = new FormData();
    form.append('room_id', String(roomId));
    form.append('file', file);
    const uploaded = await apiFetch('/api/media/chat-upload', { method: 'POST', body: form });
    const res = await apiFetch(`/api/rooms/${roomId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content: '', media_id: uploaded.media.id })
    });
    setAiNudge(null);
    setData((prev) => {
      if (!prev || prev.messages.some((m) => m.id === res.message.id)) return prev;
      return { ...prev, messages: [...prev.messages, res.message] };
    });
  }

  async function handleMediaUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadStatus(t('room.scanningMedia'));
    try {
      const form = new FormData();
      form.append('room_id', String(roomId));
      form.append('file', file);
      const res = await apiFetch('/api/media/upload', { method: 'POST', body: form });
      if (res.media.moderation_status === 'approved') {
        await apiFetch(`/api/rooms/${roomId}/messages`, {
          method: 'POST',
          body: JSON.stringify({ content: t('room.sharedSnapshot'), media_id: res.media.id })
        });
        setUploadStatus(t('room.mediaApprovedShared'));
        fetchRoom();
      } else {
        setUploadStatus(t('room.mediaStatusNote', { status: res.media.moderation_status, notes: res.media.moderation_notes }));
      }
    } catch (err) {
      setUploadStatus(t('room.uploadFailed', { error: err.message }));
    } finally {
      e.target.value = '';
    }
  }

  async function handleLaunchTemplatePoll(template) {
    await apiFetch(`/api/rooms/${roomId}/polls`, {
      method: 'POST',
      body: JSON.stringify(template)
    });
    fetchRoom();
  }

  async function handleToggleFollow() {
    if (!currentUser) return onRequireAuth();
    const isFollowing = data.viewer_state.is_following_master;
    await apiFetch(`/api/masters/${data.room.master_user_id}/follow`, {
      method: isFollowing ? 'DELETE' : 'POST'
    });
    fetchRoom();
  }

  // A seated player can give up the character and keep watching as a viewer.
  async function handleLeaveSeat() {
    if (!currentUser || isMaster || !mySeat) return;
    if (typeof window !== 'undefined' && !window.confirm(t('room.leaveSeatConfirm'))) return;
    try {
      await apiFetch(`/api/rooms/${roomId}/seat`, { method: 'DELETE' });
      await apiFetch(`/api/rooms/${roomId}/spectate`, { method: 'POST' }).catch(() => {});
      await fetchRoom();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleBlockUser(userId) {
    if (!currentUser || !userId || userId === currentUser.id) return;
    await apiFetch(`/api/users/${userId}/block`, { method: 'POST' });
    fetchRoom();
  }

  // The mood of the chat: the Master and seated players switch it at any time
  // and the whole AI cast follows it.
  async function changeMood(mood) {
    if (moodBusy) return;
    setMoodBusy(true);
    try {
      await apiFetch(`/api/rooms/${roomId}/chat-mood`, {
        method: 'POST',
        body: JSON.stringify({ mood })
      });
      await fetchRoom();
    } catch (err) {
      setError(err.message);
    } finally {
      setMoodBusy(false);
    }
  }

  // A tapped portrait in the cast panel opens the same card as a chat line.
  function openSeatInfo(seat) {
    const seatRoom = data?.room;
    const isAi = seat.occupant_type === 'ai_npc';
    setCastInfo({
      avatar: seat.character_avatar_snapshot || seat.role_avatar || '',
      characterName: seat.character_name_snapshot || '',
      roleTitle: seat.role_title || seat.role_name || '',
      seatNumber: seat.seat_number || null,
      autoPilot: Boolean(Number(seat.auto_pilot)),
      isAi,
      isMine: Boolean(currentUser && seat.user_id && Number(seat.user_id) === Number(currentUser.id)),
      player: seat.player_display_name || (seat.user_id === seatRoom?.master_user_id ? seatRoom?.master?.display_name : ''),
      username: seat.player_username || (seat.user_id === seatRoom?.master_user_id ? seatRoom?.master?.username : '')
    });
    setShowCastInfo(true);
  }

  // Always-on story room: ask a new visitor which role they want to play.
  // This hook must stay above the loading and error returns below, or the
  // room crashes with a hook-order error when the room data arrives.
  const alwaysOnRoom = Number(data?.room?.is_always_on || 0) === 1;
  const rolePickerCastRequest = data?.viewer_state?.cast_request || null;
  const rolePickerSpectator = data?.viewer_state?.spectator || null;
  const rolePickerRoomStatus = data?.room?.status || '';
  useEffect(() => {
    if (!alwaysOnRoom || !currentUser || isMaster || mySeat || rolePickerRoomStatus !== 'live' || previewExpired) return;
    if (rolePickerCastRequest || rolePickerSpectator?.status === 'pending_approval') return;
    if (rolePickerAutoRef.current) return;
    rolePickerAutoRef.current = true;
    setRolePickerOpen(true);
  }, [alwaysOnRoom, rolePickerRoomStatus, rolePickerCastRequest, rolePickerSpectator, currentUser, isMaster, mySeat, previewExpired]);

  if (loading) return <div className="p-8 text-center text-sm text-slate-300">{t('room.entering')}</div>;
  if (!data) {
    // A missing or ended room will not appear on retry. Offer a way out instead.
    const goneForGood = /not found|ended|404|410/i.test(String(error || ''));
    return (
      <div className="flex flex-col items-center gap-3 p-8 text-center">
        <p className="text-sm text-rose-300">{friendlyError(error) || t('room.unavailable')}</p>
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className="rw-btn rw-btn-primary min-h-11 px-5 text-xs"
          >
            {goneForGood ? t('roomsPage.exploreThemes') : t('common.back')}
          </button>
        ) : null}
        {goneForGood ? null : (
          <button
            type="button"
            onClick={() => { setLoading(true); fetchRoom(); }}
            className="rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/10 px-3 py-1.5 text-xs font-semibold text-fuchsia-200 hover:bg-fuchsia-500/20"
          >
            {t('common.retry')}
          </button>
        )}
      </div>
    );
  }

  const { room, messages, polls, pending_spectators: pendingSpectators, pending_cast_requests: pendingCastRequests = [] } = data;
  const myCastRequest = data?.viewer_state?.cast_request || null;
  const spectatorsOff = Number(room.spectators_enabled ?? 1) === 0;
  const joinPrompt = Boolean(currentUser) && !isMaster && !mySeat && room.status === 'live' && !spectatorsOff && !previewExpired && !myCastRequest && mySpectator?.status !== 'pending_approval';
  const viewerCastPrice = castPriceForViewer(room, currentUser);
  const aiCastOn = Number(room.ai_cast_enabled ?? 1) === 1;
  const storyDescription = String(room.description || room.story_premise || room.topic || '').trim();
  const activePoll = polls.find((p) => p.is_active);
  function seatRowForMessage(message) {
    const seats = room.seats || [];
    return seats.find((seat) => (
      (message.sender_user_id && Number(seat.user_id) === Number(message.sender_user_id))
      || (seat.role_name && seat.role_name === message.role_name_snapshot)
      || (seat.role_title && seat.role_title === message.role_name_snapshot)
    )) || null;
  }

  function colorForMessage(message) {
    const seat = seatRowForMessage(message);
    return castColorForSeat(seat?.seat_number || ((Number(message.id) || 0) % 6) + 1);
  }

  function isAutoPilotMessage(message) {
    return Boolean(Number(message.is_auto_pilot)) || Boolean(Number(seatRowForMessage(message)?.auto_pilot));
  }

  function handleChatScroll(event) {
    const next = event.currentTarget.scrollTop;
    // Hiding or showing the top bar resizes the room, and the browser then
    // nudges scrollTop to keep the chat in place. Ignore those scroll events
    // so the bar does not flicker back and forth in a loop.
    if (ignoreChatScrollRef.current || Date.now() < roomChromeLockRef.current) {
      lastChatScrollRef.current = next;
      return;
    }
    const prev = lastChatScrollRef.current;
    lastChatScrollRef.current = next;
    if (Math.abs(next - prev) < 4) return;
    roomChromeLockRef.current = Date.now() + 450;
    if (next <= 60) onRoomScroll?.(false);
    else if (next > prev) onRoomScroll?.(true);
    else onRoomScroll?.(false);
  }

  const previewCountdown = previewSecs !== null
    ? `${Math.floor(previewSecs / 60)}:${String(previewSecs % 60).padStart(2, '0')}`
    : '';

  return (
    <div className="relative flex h-[calc(100dvh-var(--rw-room-top,4.5rem))] min-h-0 flex-col overflow-hidden rounded-none border border-white/10 bg-[#090612]/80 shadow-[0_40px_120px_-70px_rgba(0,0,0,0.95)] backdrop-blur-xl sm:rounded-3xl lg:h-[calc(100dvh-var(--rw-room-top-lg,5rem))]">
      <RoomChrome
        t={t}
        title={shownTitle}
        timerLabel={alwaysOnRoom ? (t('room.alwaysOnBadge') || 'Always on') : timerLabel}
        isLive={room.status === 'live'}
        isMaster={isMaster}
        mySeat={mySeat}
        currentUser={currentUser}
        previewExpired={previewExpired}
        autoPilotOn={Boolean(Number(mySeat?.auto_pilot))}
        autopilotBusy={autopilotBusy}
        aiCastOn={aiCastOn}
        translationMatters={translationMatters}
        autoTranslate={autoTranslate}
        localeLabel={locale.label}
        seats={room.seats || []}
        storyOptions={data.story_options || []}
        storyKey={room.story_key}
        storyLocked={Boolean(room.story_locked)}
        isDiscussion={room.primary_genre === 'discussion'}
        viewerSeated={Boolean(mySeat) || isMaster}
        joinPrompt={joinPrompt}
        openRailNonce={railOpenNonce}
        ambientLabel={room.theme?.ambient_label || ''}
        ambientOn={Boolean(ambient?.enabled)}
        onToggleAmbient={() => ambient?.toggle()}
        onBack={onBack}
        onOpenSummary={openStorySummary}
        onToggleAutoPilot={() => handleToggleAutoPilot(!Number(mySeat?.auto_pilot))}
        onOpenSideChat={() => openSideChatWith(null)}
        onRailChange={setCastRailOpen}
        topOpen={topToolbarOpen}
        onTopOpenChange={setTopToolbarOpen}
        chatRef={chatContainerRef}
        sideChatBuzz={!showSideChat ? sideBuzz : null}
        onToggleFollow={handleToggleFollow}
        isFollowing={Boolean(data.viewer_state.is_following_master)}
        showMood={room.status === 'live' && Boolean(isMaster) && ((room.primary_genre || 'roleplay') !== 'discussion' || alwaysOnRoom) && !previewExpired}
        mood={room.chat_mood || 'normal'}
        moodBusy={moodBusy}
        onMoodChange={changeMood}
        onOpenAiPanel={() => setShowAiPanel(true)}
        onSeatPress={(seat) => handleSeatClick(seat)}
        onTakeOverSeat={(seat) => handleTakeOverSeat(seat)}
        onSeatChat={(seat) => openSideChatWith(seat?.user_id || null, !seat?.user_id, seat?.user_id ? null : seat?.seat_number)}
        onMuteSeat={(seat) => muteSeatUser(seat)}
        onKickSeat={(seat) => kickSeatUser(seat)}
        onToggleSeatReply={toggleSeatReply}
        replyBusySeat={replyBusySeat}
        onReport={() => onOpenReport({
          entityType: 'room',
          entityId: room.id,
          roomId: room.id,
          userId: room.master_user_id,
          label: t('room.reportTargetPrefix') + ': ' + shownTitle
        })}
        onToggleTranslate={toggleChatTranslation}
        shareUrl={typeof window !== 'undefined' ? `${window.location.origin}/?room=${roomId}` : ''}
        onStorySelect={(key) => apiFetch('/api/rooms/' + roomId + '/story', {
          method: 'POST',
          body: JSON.stringify({ story_key: key })
        }).then(fetchRoom).catch((err) => setError(err.message))}
      />
      {/* A seated player can leave the character and keep watching the story. */}
      {currentUser && !isMaster && room.status === 'live' && (mySeat || (!spectatorsOff && !myCastRequest && mySpectator?.status !== 'pending_approval')) ? (
        <div className="rw-room-banner shrink-0 flex items-center justify-between gap-2 border-b border-white/10 bg-black/30 px-4 py-1.5 text-[11px]">
          <span className="min-w-0 truncate text-slate-200">
            {mySeat ? t('room.playingBadge') : t('room.watchingBadge')}
          </span>
          {mySeat ? (
            <button
              type="button"
              onClick={handleLeaveSeat}
              className="shrink-0 rounded-lg border border-white/15 px-2.5 py-1 font-semibold text-slate-200 hover:bg-white/10"
            >
              {t('room.leaveSeatWatch')}
            </button>
          ) : null}
        </div>
      ) : null}
      {/* Spectator / Private Access Banner. A viewer who already has access
          needs no banner; only a state that asks for an action is shown. */}
      {currentUser && !isMaster && !mySeat && room.status === 'live'
        && !spectatorsOff
        && mySpectator?.status !== 'paid'
        && (room.spectator_access === 'approval_only' || Number(room.spectator_price_inr) > 0) && (
        <div className="rw-room-banner shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-indigo-950/70 px-4 py-2 text-xs">
          {mySpectator?.status === 'pending_approval' ? (
            <span className="text-amber-300">{t('room.waitingApproval')}</span>
          ) : mySpectator?.status === 'kicked' ? (
            <span className="text-rose-300">{t('room.accessRejected')}</span>
          ) : room?.spectator_access === 'approval_only' ? (
            <>
              <span className="text-indigo-100">{t('room.privateRequest')}</span>
              <button
                onClick={() => currentUser ? apiFetch(`/api/rooms/${roomId}/spectate`, { method: 'POST' }).then(fetchRoom).catch((e) => setError(e.message)) : onRequireAuth()}
                className="rounded-lg bg-fuchsia-600 px-3 py-1 font-semibold text-white hover:bg-fuchsia-500"
              >
                {t('room.requestAccess')}
              </button>
            </>
          ) : (
            <>
              <span className="text-indigo-100">
                {t('room.spectatorPreview')} {previewCountdown ? `• ${t('room.timeLeft', { time: previewCountdown })}` : ''}
              </span>
              {paymentsEnabled ? (
                <button
                  onClick={() => currentUser ? setCheckoutInfo({ roomId, purchaseType: 'spectator_pass', priceInr: room.spectator_price_inr }) : onRequireAuth()}
                  className="rounded-lg bg-fuchsia-600 px-3 py-1 font-semibold text-white hover:bg-fuchsia-500"
                >
                  {t('room.unlockFormattedEpisode', { price: formatCurrency(room.spectator_price_inr) })}
                </button>
              ) : null}
            </>
          )}
        </div>
      )}

      {/* Pending join and spectator requests: clear cards with three actions
          for the Master (Allow, Deny, Message). */}
      {isMaster && (pendingSpectators.length > 0 || pendingCastRequests.length > 0) && (
        <div className="shrink-0 max-h-[42dvh] overflow-y-auto overscroll-contain border-b border-amber-500/25 bg-gradient-to-b from-amber-950/40 to-[#0b0714] px-3 py-2.5">
          {pendingCastRequests.length > 0 && (
            <>
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-200">
                <UserPlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {t('room.castRequests', { count: formatNumber(pendingCastRequests.length) })}
              </div>
              <div className="space-y-2">
                {pendingCastRequests.map((cr) => {
                  const reqName = cr.character_name || cr.display_name || `@${cr.username}`;
                  const reqRole = cr.role_title || cr.role_name || '';
                  return (
                    <div key={`cast-req-${cr.id}`} className="rounded-2xl border border-amber-400/25 bg-black/35 p-2.5">
                      <div className="flex items-center gap-2.5">
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-amber-400/50 to-fuchsia-600/60 text-xs font-bold text-white">
                          {String(reqName).replace(/^@/, '').trim().charAt(0).toUpperCase() || '?'}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] font-semibold leading-tight text-white">{reqName}</div>
                          <div className="mt-0.5 truncate text-[11px] text-amber-200/90">
                            {t('room.castRequestWants', { role: reqRole })}
                          </div>
                        </div>
                      </div>
                      <div className="mt-2 grid grid-cols-3 gap-1.5">
                        <button
                          onClick={() => apiFetch(`/api/rooms/${roomId}/cast-requests/${cr.user_id}/approve`, { method: 'POST', body: JSON.stringify({ approve: true }) }).then(fetchRoom)}
                          className="min-h-9 rounded-xl bg-emerald-500/90 px-2 text-[11px] font-bold text-white transition hover:bg-emerald-400 active:scale-95"
                        >
                          {t('room.allow')}
                        </button>
                        <button
                          onClick={() => apiFetch(`/api/rooms/${roomId}/cast-requests/${cr.user_id}/approve`, { method: 'POST', body: JSON.stringify({ approve: false }) }).then(fetchRoom)}
                          className="min-h-9 rounded-xl border border-rose-400/40 bg-rose-500/10 px-2 text-[11px] font-bold text-rose-200 transition hover:bg-rose-500/20 active:scale-95"
                        >
                          {t('room.deny')}
                        </button>
                        <button
                          onClick={() => openSideChatWith(cr.user_id)}
                          className="min-h-9 rounded-xl border border-cyan-400/40 bg-cyan-500/10 px-2 text-[11px] font-bold text-cyan-200 transition hover:bg-cyan-500/20 active:scale-95"
                        >
                          {t('room.requestMessage')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
          {pendingSpectators.length > 0 && (
            <>
              <div className={`mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-200 ${pendingCastRequests.length > 0 ? 'mt-3' : ''}`}>
                <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {t('room.spectatorRequests', { count: formatNumber(pendingSpectators.length) })}
              </div>
              <div className="space-y-2">
                {pendingSpectators.map((sp) => (
                  <div key={sp.user_id} className="rounded-2xl border border-amber-400/25 bg-black/35 p-2.5">
                    <div className="flex items-center gap-2.5">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-amber-400/50 to-fuchsia-600/60 text-xs font-bold text-white">
                        {String(sp.username || '?').charAt(0).toUpperCase()}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-semibold leading-tight text-white">@{sp.username}</div>
                        <div className="mt-0.5 text-[11px] text-amber-200/90">{t('room.spectatorRequestWants')}</div>
                      </div>
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-1.5">
                      <button
                        onClick={() => apiFetch(`/api/rooms/${roomId}/spectators/${sp.user_id}/approve`, { method: 'POST', body: JSON.stringify({ approve: true }) }).then(fetchRoom)}
                        className="min-h-9 rounded-xl bg-emerald-500/90 px-2 text-[11px] font-bold text-white transition hover:bg-emerald-400 active:scale-95"
                      >
                        {t('room.allow')}
                      </button>
                      <button
                        onClick={() => apiFetch(`/api/rooms/${roomId}/spectators/${sp.user_id}/approve`, { method: 'POST', body: JSON.stringify({ approve: false }) }).then(fetchRoom)}
                        className="min-h-9 rounded-xl border border-rose-400/40 bg-rose-500/10 px-2 text-[11px] font-bold text-rose-200 transition hover:bg-rose-500/20 active:scale-95"
                      >
                        {t('room.deny')}
                      </button>
                      <button
                        onClick={() => openSideChatWith(sp.user_id)}
                        className="min-h-9 rounded-xl border border-cyan-400/40 bg-cyan-500/10 px-2 text-[11px] font-bold text-cyan-200 transition hover:bg-cyan-500/20 active:scale-95"
                      >
                        {t('room.requestMessage')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* A player who asked to enter the story sees the request status here. */}
      {!isMaster && !mySeat && room.status === 'live' && myCastRequest && myCastRequest.status === 'pending' && (
        <div className="shrink-0 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
          {t('room.castRequestWaiting', { role: myCastRequest.role_title || myCastRequest.role_name || myCastRequest.character_name || '' })}
        </div>
      )}
      {!isMaster && !mySeat && room.status === 'live' && myCastRequest && myCastRequest.status === 'denied' && (
        <div className="shrink-0 border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-200">
          {t('room.castRequestDenied')}
        </div>
      )}

      {/* Prominent Story Decision Poll Card */}
      {activePoll && !previewExpired && room.status === 'live' && (() => {
        const sumVotes = activePoll.counts.reduce((a, b) => a + b, 0);
        const denom = sumVotes || 1;
        return (
          <div className="max-h-[26dvh] shrink-0 overflow-y-auto overscroll-contain border-b border-white/10 bg-gradient-to-r from-[#170b2b] via-[#121029] to-[#0c162b] px-4 py-3.5 lg:max-h-none lg:overflow-visible">
            <div className="rw-glass rounded-2xl border-fuchsia-400/30 p-3.5 space-y-3 shadow-fuchsia-950/30">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.12em] text-fuchsia-300">
                  <Vote className="h-3.5 w-3.5" />
                  {t('room.storyDecisionEyebrow')}
                </span>
                <span className="rounded-full border border-white/15 bg-black/40 px-2.5 py-0.5 text-[11px] font-semibold text-slate-200">
                  {t('room.votesCount', { count: sumVotes })}
                </span>
              </div>
              <div className="text-sm sm:text-base font-bold text-white leading-snug">
                {activePoll.question}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {activePoll.options.map((opt, idx) => {
                  const voteCount = activePoll.counts[idx] || 0;
                  const pct = sumVotes > 0 ? Math.round((voteCount / denom) * 100) : 0;
                  const picked = activePoll.my_vote === idx;
                  return (
                    <button
                      key={idx}
                      onClick={() => handleVote(activePoll.id, idx)}
                      className={`relative min-h-11 overflow-hidden rounded-xl border px-3 py-2 text-left text-xs transition ${
                        picked
                          ? 'border-fuchsia-400 bg-fuchsia-500/15 text-white ring-1 ring-fuchsia-400/40'
                          : 'border-white/10 bg-[#090612]/75 text-slate-200 hover:border-fuchsia-400/50 hover:bg-[#0f0b1a]'
                      }`}
                    >
                      <div
                        className={`absolute inset-y-0 left-0 transition-all duration-500 ${
                          picked ? 'bg-fuchsia-500/25' : 'bg-white/[0.06]'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                      <div className="relative flex items-center justify-between gap-2">
                        <span className="font-semibold truncate">{opt}</span>
                        <span className="shrink-0 font-mono text-[10px] text-fuchsia-200">
                          {formatNumber(voteCount)} • {formatNumber(pct)}%
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
              {pollError ? (
                <p role="alert" className="text-[11px] text-rose-300">{pollError}</p>
              ) : null}
            </div>
          </div>
        );
      })()}

      {/* The Master can close the room early instead of waiting for the timer. */}
      {isMaster && room.status === 'live' && !alwaysOnRoom && (
        <div className={`rw-room-head ${topToolbarOpen ? 'rw-open' : ''} flex shrink-0 items-center justify-end border-b border-white/10 bg-[#0b0714]/80 px-3 py-1.5`}>
          <button
            type="button"
            onClick={handleEndRoom}
            disabled={endingRoom}
            className="rounded-lg border border-rose-400/40 bg-rose-500/10 px-3 py-1 text-[11px] font-semibold text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50"
          >
            {endingRoom ? t('room.endingRoom') : t('room.endRoom')}
          </button>
        </div>
      )}

      {/* Main Live Chat / Preview Lock / Episode Ending */}
      <div ref={chatContainerRef} onScroll={handleChatScroll} style={{ paddingLeft: castRailOpen ? 'calc(var(--rw-rail-w, 104px) + 6px)' : undefined }} className={`relative flex min-h-0 flex-1 flex-col space-y-2.5 [&>*]:shrink-0 overflow-y-auto overscroll-contain px-2.5 sm:px-3 transition-[padding-left] duration-200 ${topToolbarOpen ? 'pt-2.5' : 'pt-6 sm:pt-2.5'} ${joinPrompt && !showSideChat ? 'pb-40' : 'pb-2.5'}`}>
        {socketLost && (
          <div role="alert" className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
            <span>{t('room.connectionFailed')}</span>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="shrink-0 rounded-lg bg-rose-500/80 px-2.5 py-1 font-semibold text-white hover:bg-rose-500"
            >
              {t('room.reloadRoom')}
            </button>
          </div>
        )}

        {room.status === 'ended' && (
          <div className="mb-3 rounded-2xl border border-fuchsia-500/40 bg-gradient-to-br from-fuchsia-950/70 to-indigo-950/70 p-4 space-y-2">
            <div className="flex items-center gap-2 text-fuchsia-300 font-semibold text-sm">
              <Sparkles className="h-4 w-4" /> {t('room.episodeRecapTitle')}
            </div>
            <p className="text-xs text-slate-200">
              {!room.recap_summary || room.recap_summary === LEGACY_DEFAULT_RECAP
                ? t('room.defaultRecap')
                : tx(room.recap_summary)}
            </p>
            <p className="rounded-xl bg-black/40 p-2.5 text-xs italic text-amber-200">
              {t('room.cliffhangerLabel')}: {!room.cliffhanger_text || room.cliffhanger_text === LEGACY_DEFAULT_CLIFFHANGER
                ? t('room.defaultCliffhanger')
                : tx(room.cliffhanger_text)}
            </p>
            {currentUser && !isMaster && (
              <button onClick={handleToggleFollow} className="rounded-xl bg-fuchsia-600 px-4 py-2 text-xs font-semibold text-white">
                {data.viewer_state.is_following_master ? t('room.followingPart2') : t('room.followPart2')}
              </button>
            )}
          </div>
        )}

        {room.primary_genre !== 'discussion' && (room.status === 'live' || room.status === 'ended') && !previewExpired && autoTranslate && translationMatters && !translationUnavailable && (
          <div className="mb-2 flex items-center justify-between gap-2 text-[10px] text-slate-400">
            <span className="flex items-center gap-1.5 text-fuchsia-200">
              <Languages className="h-3 w-3" />
              {t('room.translationOn', { language: locale.label })}
            </span>
          </div>
        )}
        {(translationBusy || translationStatus) && (room.status === 'live' || room.status === 'ended') && !previewExpired && (
          <div className="mb-2 flex items-center gap-1.5 text-[10px] text-slate-300" role="status">
            {translationBusy && <LoaderCircle className="h-3 w-3 animate-spin" />}
            <span>
              {translationStatus === 'preparing'
                ? t('room.translationPreparing', { language: locale.label })
                : translationStatus}
            </span>
          </div>
        )}

        {previewExpired ? (
          <div className="flex h-full flex-col items-center justify-center text-center p-6">
            <Lock className="h-10 w-10 text-fuchsia-400 mb-3" />
            <h3 className="text-base font-bold text-white">
              {mySpectator?.status === 'pending_approval' ? t('room.approvalRequiredTitle') : t('room.previewEndedTitle')}
            </h3>
            <p className="mt-1 max-w-sm text-xs text-slate-300">
              {mySpectator?.status === 'pending_approval'
                ? t('room.approvalRequiredDesc')
                : t('room.previewEndedDesc')}
            </p>
            {mySpectator?.status !== 'pending_approval' && (
              paymentsEnabled ? (
                <button
                  onClick={() =>
                    setCheckoutInfo({
                      roomId,
                      purchaseType: 'spectator_pass',
                      priceInr: room.spectator_price_inr
                    })
                  }
                  className="mt-4 rounded-xl bg-fuchsia-600 px-5 py-2.5 text-xs font-semibold text-white"
                >
                  {t('room.unlockSpectatorPass', { price: formatCurrency(room.spectator_price_inr) })}
                </button>
              ) : (
                <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
                  {t('room.paidPassesDisabled')}
                </div>
              )
            )}
          </div>
        ) : messages.length === 0 ? (
          spectatorsOff && !isMaster && !mySeat ? (
            <div className="flex flex-col items-center justify-center gap-3 px-6 py-8 text-center">
              <Lock className="h-8 w-8 text-fuchsia-400" aria-hidden="true" />
              <p className="max-w-sm text-xs text-slate-300">{t('room.spectatorsOffNotice')}</p>
            </div>
          ) : !currentUser && room.status === 'live' && room.spectator_access === 'approval_only' ? (
            <div className="flex flex-col items-center justify-center gap-3 px-6 py-8 text-center">
              <Lock className="h-8 w-8 text-fuchsia-400" aria-hidden="true" />
              <p className="max-w-sm text-xs text-slate-300">
                {room.primary_genre === 'discussion' ? t('room.loginToJoinDiscussion') : t('room.loginToWatch')}
              </p>
              <button
                type="button"
                onClick={onRequireAuth}
                className="rw-btn rw-btn-primary min-h-10 px-5 text-xs"
              >
                {room.primary_genre === 'discussion' ? t('room.joinCtaDiscussion') : t('room.loginToWatchCta')}
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-8 text-center">
              <p className="max-w-sm text-xs text-slate-300">
                {room.status === 'live'
                  ? (t('room.guestWaiting') || 'The story is starting. Stay here to watch. Sign in when you want to join the cast.')
                  : t('room.noMessages')}
              </p>
              {!currentUser && room.status === 'live' ? (
                <button
                  type="button"
                  onClick={onRequireAuth}
                  className="rw-btn rw-btn-quiet min-h-9 px-4 text-[11px]"
                >
                  {room.primary_genre === 'discussion' ? t('room.joinCtaDiscussion') : t('room.loginToWatchCta')}
                </button>
              ) : null}
            </div>
          )
        ) : (
          <div className="space-y-3" style={{ marginTop: 'auto' }}>
            {messages.map((m) => {
              const isSystem = m.sender_type === 'system';
              const isAiMsg = m.sender_type === 'ai_npc';
              const isMasterMsg = m.sender_type === 'master';
              // A story room has no host identity: its owner speaks as a character.
              const showHostMark = isMasterMsg && (room.primary_genre || 'roleplay') === 'discussion';
              const isMe = currentUser && m.sender_user_id === currentUser.id;
              const translation = translatedMessages[`${targetLanguage}:${m.id}`];
              const showOriginal = !autoTranslate || originalMessageIds.has(m.id) || !translation;
              const messageContent = isAiMsg
                ? String(showOriginal ? m.content : translation.text || '').replace(/^\[AI Character\]\s*/i, '')
                : showOriginal ? m.content : translation.text;

              if (isSystem) {
                return (
                  <div key={m.id} className="text-center text-[11px] text-fuchsia-300/80 italic py-1">
                    — {localizeServerMessage(showOriginal ? m.content : translation?.text || m.content, appLanguage)} —
                  </div>
                );
              }

              const seatColor = colorForMessage(m);
              const autoPilot = isAutoPilotMessage(m);

              const bubbleStyle = { borderLeftColor: seatColor, borderLeftWidth: '3px' };

            const bubbleClass = isMe
                ? 'bg-fuchsia-600/25 border border-fuchsia-400/40 text-white'
                : showHostMark
                ? 'bg-amber-500/15 border border-amber-400/35 text-amber-50'
                : isAiMsg
                ? 'bg-cyan-500/15 border border-cyan-400/35 text-cyan-50'
                : 'bg-[#0f0b1a]/95 border border-white/10 text-ivory';

              return (
                <div key={m.id} className={`group flex items-start gap-2.5 ${isMe ? 'flex-row-reverse' : ''}`}>
                  <button
                    type="button"
                    onClick={() => openCastInfo(m)}
                    title={t('room.castInfoTitle')}
                    aria-label={t('room.castInfoTitle')}
                    className="relative shrink-0 rounded-full transition hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-300"
                  >
                    <CastAvatar
                      src={m.character_avatar_snapshot}
                      label={m.character_name_snapshot || m.role_name_snapshot}
                      className="h-8 w-8 rounded-full"
                      ring="ring-2"
                      style={{ '--tw-ring-color': seatColor }}
                    />
                    {showHostMark && (
                      <span className="absolute -right-0.5 -bottom-0.5 rounded-full bg-amber-400 p-0.5 text-black shadow">
                        <Crown className="h-2.5 w-2.5" />
                      </span>
                    )}
                  </button>

                  <div className={`max-w-[82%] space-y-1 ${isMe ? 'items-end text-right' : ''}`}>
                    <div className={`flex flex-wrap items-center gap-1.5 text-[11px] ${isMe ? 'justify-end' : ''}`}>
                      <span className="font-semibold" style={{ color: seatColor }}>
                        {isAiMsg ? aiSpeakerLabel(tx(m.role_name_snapshot), m.character_name_snapshot) : m.character_name_snapshot}
                        {autoPilot ? (
                          <button
                            type="button"
                            onClick={() => openCastInfo(m)}
                            title={t('room.autoPilotDetails') || 'Auto-pilot is on. The AI plays this character until the player takes over.'}
                            aria-label={t('room.autoPilotBadge') || 'Auto-pilot'}
                            className="ml-0.5 inline-block align-super text-[13px] font-black leading-none text-amber-300 hover:text-amber-200"
                          >
                            *
                          </button>
                        ) : null}
                      </span>
                      {!isAiMsg && (
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[9px] font-semibold ${
                            showHostMark
                              ? 'border-amber-400/35 bg-amber-500/15 text-amber-200'
                              : 'border-white/10 bg-white/10 text-fuchsia-200'
                          }`}
                        >
                          {tx(m.role_name_snapshot)}
                        </span>
                      )}
                      {m.created_at && (
                        <time
                          dateTime={m.created_at}
                          title={formatMessageDateTime(m.created_at)}
                          className="text-[10px] font-medium text-slate-400/80"
                        >
                          {formatMessageTime(m.created_at)}
                        </time>
                      )}
                      {currentUser && !isMe && m.sender_user_id && (
                        <span className="ml-1 inline-flex items-center gap-1 opacity-100 transition sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
                          <button
                            onClick={() =>
                              onOpenReport({
                                entityType: 'message',
                                entityId: m.id,
                                userId: m.sender_user_id,
                                characterId: m.sender_character_id,
                                characterName: m.character_name_snapshot,
                                roomId,
                                label: `${m.character_name_snapshot} (${m.role_name_snapshot})`,
                                previewText: m.content
                              })
                            }
                            title={t('room.reportMessage')}
                            className="text-slate-500 hover:text-rose-400"
                          >
                            <Flag className="h-3 w-3" />
                          </button>
                          <button
                            onClick={() => handleBlockUser(m.sender_user_id)}
                            title={t('room.blockUser')}
                            className="text-slate-500 hover:text-amber-400"
                          >
                            <ShieldBan className="h-3 w-3" />
                          </button>
                        </span>
                      )}
                    </div>

                    <div style={bubbleStyle} className={`whitespace-pre-line rounded-2xl px-3 py-2 text-start text-xs sm:text-sm leading-relaxed ${bubbleClass}`}>
                      {messageContent}
                      {autoTranslate && translation && (
                        <button
                          type="button"
                          onClick={() => toggleMessageOriginal(m.id)}
                          aria-pressed={showOriginal}
                          title={showOriginal ? t('room.showTranslation') : t('room.showOriginalBySender')}
                          aria-label={showOriginal ? t('room.showTranslation') : t('room.showOriginalBySender')}
                          className={`mt-1 grid h-6 w-6 place-items-center rounded-md border transition ${
                            isMe ? 'ml-auto' : ''
                          } ${
                            showOriginal
                              ? 'border-fuchsia-400/40 bg-fuchsia-500/15 text-fuchsia-200'
                              : 'border-white/15 bg-black/30 text-slate-300 hover:bg-white/10 hover:text-white'
                          }`}
                        >
                          <Languages className="h-3 w-3" />
                        </button>
                      )}
                      {m.media && (
                        <div className="mt-2 rounded-xl" style={{ boxShadow: '0 0 0 2px ' + seatColor }}>
                          <WatermarkedMedia
                            media={m.media}
                            viewerCode={currentUser?.viewer_code}
                            roomId={roomId}
                            onReport={currentUser ? onOpenReport : null}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {aiTyping && (
              <div className="flex items-center gap-2.5 pt-1" data-testid="ai-typing-indicator">
                {aiTyping.role_avatar && (
                  <img
                    src={imgUrl(aiTyping.role_avatar, 160)}
                    alt={aiTyping.role_name}
                    className="h-8 w-8 rounded-full bg-slate-800 object-cover ring-2"
                    style={{ '--tw-ring-color': castColorForSeat(aiTyping.seat_number) }}
                  />
                )}
                <div className="inline-flex items-center gap-2 rounded-2xl border bg-cyan-500/10 px-3.5 py-2 text-xs text-cyan-100" style={{ borderColor: castColorForSeat(aiTyping.seat_number) + '66' }}>
                  <span className="font-semibold">{aiSpeakerLabel(aiTyping.role_name, aiTyping.character_name)}</span>
                  <span className="text-cyan-200/80">{t('room.isTyping')}</span>
                  <span className="inline-flex items-center gap-0.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-cyan-300 animate-bounce [animation-delay:0ms]" />
                    <span className="h-1.5 w-1.5 rounded-full bg-cyan-300 animate-bounce [animation-delay:150ms]" />
                    <span className="h-1.5 w-1.5 rounded-full bg-cyan-300 animate-bounce [animation-delay:300ms]" />
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Chat Input Bar */}
      {room.status === 'live' && (
        <div className="rw-glass-bar shrink-0 p-2 pb-[max(0.375rem,env(safe-area-inset-bottom))] sm:p-3">
          {error && <div role="alert" className="mb-2 text-xs text-rose-400">{friendlyError(error)}</div>}
          {mySeat?.is_muted ? (
            <div className="mb-2 flex items-center gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-100">
              <MicOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('room.mutedNotice')}</span>
            </div>
          ) : null}
          {mySeat ? (
            <form onSubmit={handleSendMessage} className="flex items-center gap-2">
              <ChatAttachMenu
                onOpenPoll={() => setShowPollDialog(true)}
                onUpload={handleChatUpload}
              />
              <input
                ref={composerRef}
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                placeholder={t('room.speakAs', { name: mySeat.character_name_snapshot })}
                disabled={Boolean(mySeat.is_muted)}
                className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#090612] px-3.5 py-2.5 text-base sm:text-sm text-white placeholder-slate-500 focus:border-fuchsia-500 focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={sending || !messageText.trim() || Boolean(mySeat.is_muted)}
                aria-label={t('room.send')}
                className="grid min-h-11 min-w-11 place-items-center rounded-full bg-gradient-to-br from-fuchsia-500 to-indigo-600 p-2.5 text-white shadow-[0_10px_24px_-10px_rgba(217,70,239,0.9)] transition hover:brightness-110 hover:shadow-[0_14px_30px_-10px_rgba(217,70,239,1)] disabled:opacity-40"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          ) : (
            <div className="flex items-center justify-between gap-2 px-1 text-xs text-slate-300">
              <span className="hidden lg:inline">
                {room.primary_genre === 'discussion' ? t('room.spectatingHintDiscussion') : t('room.spectatingHint')}
              </span>
            </div>
          )}
        </div>
      )}

      <PollDialog
        open={showPollDialog}
        busy={pollBusy}
        onClose={() => setShowPollDialog(false)}
        onCreate={handleCreatePoll}
      />

      {/* AI cast panel: the whole cast and every character role in one place. */}
      {showAiPanel && isMaster && room.status === 'live' ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setShowAiPanel(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ai-cast-panel-title"
            onClick={(event) => event.stopPropagation()}
            className="max-h-[85dvh] w-full overflow-y-auto rounded-t-3xl border border-white/12 bg-[#0f0b1a] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-md sm:rounded-2xl sm:pb-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 id="ai-cast-panel-title" className="flex items-center gap-2 text-sm font-bold text-white">
                  <Bot className="h-4 w-4 text-cyan-300" aria-hidden="true" />
                  {t('room.aiCastPanelTitle')}
                </h3>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                  {t('room.aiCastPanelHint')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAiPanel(false)}
                aria-label={t('common.close')}
                className="grid min-h-10 min-w-10 shrink-0 place-items-center rounded-xl bg-white/10 text-white hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={toggleAiCast}
              disabled={aiPanelBusy}
              aria-pressed={aiCastOn}
              className={`mt-3 flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border px-3 text-xs font-semibold transition disabled:opacity-60 ${
                aiCastOn
                  ? 'border-cyan-400/40 bg-cyan-500/15 text-cyan-100'
                  : 'border-white/12 bg-white/[0.04] text-slate-300'
              }`}
            >
              <span className="flex items-center gap-2">
                <Bot className="h-4 w-4" aria-hidden="true" />
                {t('room.aiCastMenu')}
              </span>
              <span className="flex items-center gap-2">
                {aiPanelBusy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  aiCastOn ? 'bg-cyan-400/20 text-cyan-200' : 'bg-white/10 text-slate-400'
                }`}>
                  {aiCastOn ? t('room.aiCastOn') : t('room.aiCastOff')}
                </span>
              </span>
            </button>

            <div className="mt-3 space-y-1.5">
              {(room.seats || []).filter((seat) => seat.seat_number > 1).map((seat) => {
                const seatIsAi = seat.occupant_type === 'ai_npc';
                const seatIsHuman = seat.occupant_type === 'participant';
                const roleLabel = tx(seat.role_title || seat.role_name);
                return (
                  <div
                    key={`ai-panel-${seat.id}`}
                    className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/35 px-2.5 py-2"
                  >
                    <CastAvatar
                      src={seat.character_avatar_snapshot || seat.role_avatar}
                      label={seat.character_name_snapshot || roleLabel}
                      className="h-8 w-8 rounded-full"
                      ring={seatIsAi ? 'ring-2 ring-cyan-400/60' : 'ring-1 ring-white/20'}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[11px] font-semibold text-white">{roleLabel}</div>
                      <div className="truncate text-[10px] text-slate-400">
                        {seatIsHuman
                          ? (seat.character_name_snapshot || t('room.aiCastRoleHuman'))
                          : seatIsAi
                            ? (seat.character_name_snapshot || t('room.aiCastOn'))
                            : t('room.roleAvailable')}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSeatAi(seat, !seatIsAi)}
                      disabled={seatIsHuman || aiPanelBusy}
                      aria-pressed={seatIsAi}
                      aria-label={`${roleLabel} — ${seatIsAi ? t('room.aiCastOn') : t('room.aiCastOff')}`}
                      className={`min-h-9 shrink-0 rounded-lg px-2.5 text-[10px] font-bold transition disabled:cursor-not-allowed disabled:opacity-70 ${
                        seatIsHuman
                          ? 'bg-white/10 text-slate-400'
                          : seatIsAi
                            ? 'bg-cyan-500 text-black hover:bg-cyan-400'
                            : 'bg-white/10 text-slate-200 hover:bg-white/20'
                      }`}
                    >
                      {seatIsHuman
                        ? t('room.aiCastRoleHuman')
                        : seatIsAi
                          ? t('room.aiCastOn')
                          : t('room.aiCastOff')}
                    </button>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={fillAiCast}
              disabled={aiPanelBusy}
              className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-br from-cyan-500 to-indigo-600 px-3 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${aiPanelBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
              {t('room.aiCastFillAll')}
            </button>
          </div>
        </div>
      ) : null}

      {/* Who plays this face? One short card, opened from any chat avatar. */}
      {showCastInfo && castInfo ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setShowCastInfo(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="cast-info-title"
            onClick={(event) => event.stopPropagation()}
            className="w-full rounded-t-3xl border border-white/12 bg-[#0f0b1a] p-5 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-sm sm:rounded-2xl sm:pb-5"
          >
            <div className="flex items-start gap-3">
              <CastAvatar
                src={castInfo.avatar}
                label={castInfo.characterName || castInfo.roleTitle}
                className="h-14 w-14 rounded-2xl"
                ring={castInfo.isAi ? 'ring-2 ring-cyan-400/70' : 'ring-2 ring-fuchsia-400/60'}
              />
              <div className="min-w-0 flex-1">
                <h3 id="cast-info-title" className="truncate text-base font-bold text-white">
                  {castInfo.characterName || castInfo.roleTitle}
                </h3>
                <p className="mt-0.5 truncate text-[12px] font-semibold text-amber-200">{castInfo.roleTitle}</p>
                <p className="mt-2 text-[11px] leading-relaxed text-slate-300">
                  {castInfo.isAi
                    ? t('room.castInfoAi')
                    : castInfo.isMine
                      ? t('room.castInfoSelf')
                      : t('room.castInfoPlayer', {
                        name: castInfo.username ? `@${castInfo.username}` : (castInfo.player || t('room.aiCastRoleHuman'))
                      })}
                </p>
                {!castInfo.isAi && castInfo.player && castInfo.player !== castInfo.characterName ? (
                  <p className="mt-1 truncate text-[10px] text-slate-500">{castInfo.player}</p>
                ) : null}
                {castInfo.autoPilot ? (
                  <div className="mt-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-2.5">
                    <p className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-200">
                      <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('room.autoPilotBadge') || 'Auto-pilot'}
                      <span aria-hidden="true">*</span>
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-amber-50/90">
                      {t('room.autoPilotDetails') || 'The AI writes this character s lines until the player takes over.'}
                    </p>
                    {castInfo.isMine && room.status === 'live' ? (
                      <button
                        type="button"
                        onClick={() => { setShowCastInfo(false); handleToggleAutoPilot(false); }}
                        disabled={autopilotBusy}
                        className="mt-2 inline-flex min-h-9 items-center rounded-lg bg-amber-500 px-3 text-[11px] font-bold text-black hover:bg-amber-400 disabled:opacity-50"
                      >
                        {t('room.autoPilotTakeOver') || 'Take over'}
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {castInfo.isMine && !castInfo.isAi && !castInfo.autoPilot && room.status === 'live' ? (
                  <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.04] p-2.5">
                    <p className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
                      <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('room.autoPilotBtn') || 'Auto-pilot'}
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                      {t('room.autoPilotHint') || 'The AI plays your character while you are away.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => { setShowCastInfo(false); handleToggleAutoPilot(true); }}
                      disabled={autopilotBusy}
                      className="mt-2 inline-flex min-h-9 items-center rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 text-[11px] font-bold text-amber-100 hover:bg-amber-500/25 disabled:opacity-50"
                    >
                      {t('room.autoPilotOn') || 'On'}
                    </button>
                  </div>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => setShowCastInfo(false)}
                aria-label={t('common.close')}
                className="grid min-h-10 min-w-10 shrink-0 place-items-center rounded-xl bg-white/10 text-white hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Always-on room: ask the visitor which story role they want to play. */}
      {rolePickerOpen && alwaysOnRoom && currentUser && !isMaster && !mySeat ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 p-4"
          onClick={() => setRolePickerOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="role-picker-title"
            className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-white/12 bg-[#0f0b1a] p-4 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 id="role-picker-title" className="text-sm font-bold text-white">
                  {t('room.alwaysOnPickRole') || 'Which role do you want to play?'}
                </h3>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                  {t('room.alwaysOnPickRoleHint') || 'Pick one character. AI plays the rest of the cast.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRolePickerOpen(false)}
                aria-label={t('common.close')}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {(room.seats || []).filter((seat) => Number(seat.seat_number) > 1).map((seat) => {
                const roleGender = assignedRoleGender({
                  gender: seat.role_gender,
                  name: seat.role_name,
                  title: seat.role_title
                }, Math.max(0, Number(seat.seat_number || 2) - 2));
                const mine = String(currentUser.gender || '').toLowerCase();
                const gendered = ['male', 'female'].includes(roleGender);
                const genderBlocked = currentUser.role !== 'admin' && gendered
                  && (!['male', 'female'].includes(mine) || roleGender !== mine);
                const taken = seat.occupant_type !== 'empty' && seat.occupant_type !== 'ai_npc';
                const blocked = taken || genderBlocked;
                const status = taken
                  ? t('room.roleTakenShort')
                  : genderBlocked
                    ? t('room.roleGenderOnlyShort', { gender: roleGender === 'male' ? t('room.genderMale') : t('room.genderFemale') })
                    : t('room.roleOpen');
                return (
                  <button
                    key={`role-pick-${seat.id}`}
                    type="button"
                    disabled={blocked}
                    onClick={() => {
                      setRolePickerOpen(false);
                      handleSeatClick(seat);
                    }}
                    className={`flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] p-2 text-left transition ${
                      blocked ? 'cursor-not-allowed opacity-70' : 'hover:border-fuchsia-300/50 hover:bg-white/[0.08]'
                    }`}
                  >
                    <CastAvatar
                      src={seat.character_avatar_snapshot || seat.role_avatar}
                      label={seat.character_name_snapshot || seat.role_name || seat.role_title}
                      className="h-11 w-11 shrink-0 rounded-full"
                      ring={`ring-2 ${taken ? 'ring-rose-400/60' : genderBlocked ? 'ring-slate-500/50' : 'ring-emerald-400/60'}`}
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-[12px] font-bold text-ivory">{seat.character_name_snapshot || seat.role_name}</span>
                      <span className="block truncate text-[10.5px] text-slate-400">{seat.role_title || seat.role_name}</span>
                      <span className={`mt-0.5 block text-[10px] font-bold uppercase leading-tight tracking-[0.04em] ${taken ? 'text-rose-300' : genderBlocked ? 'text-slate-300' : 'text-emerald-300'}`}>{status}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Free Cast Join Modal */}
      {selectedSeatForFreeJoin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 p-4">
          <div
            ref={freeJoinDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="free-join-dialog-title"
            tabIndex={-1}
            className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-white/12 bg-[#0f0b1a] p-4 space-y-3"
          >
            <h3 id="free-join-dialog-title" className="font-semibold text-white">{t('room.joinAsRole', { role: selectedSeatForFreeJoin.role_title || selectedSeatForFreeJoin.role_name })}</h3>
            {currentUser?.role !== 'admin' && ['male', 'female'].includes(assignedRoleGender({
              gender: selectedSeatForFreeJoin.role_gender,
              name: selectedSeatForFreeJoin.role_name,
              title: selectedSeatForFreeJoin.role_title
            }, Math.max(0, Number(selectedSeatForFreeJoin.seat_number || 2) - 2))) ? (
              <p className="text-[11px] text-cyan-200/80">
                {t('room.roleGenderOnly', { gender: assignedRoleGender({
                  gender: selectedSeatForFreeJoin.role_gender,
                  name: selectedSeatForFreeJoin.role_name,
                  title: selectedSeatForFreeJoin.role_title
                }, Math.max(0, Number(selectedSeatForFreeJoin.seat_number || 2) - 2)) })}
              </p>
            ) : null}
            {Number(castPriceForViewer(data.room, currentUser)) > 0 && currentUser?.role !== 'admin' ? (
              <p className="text-[11px] text-amber-200/90">
                {t('wallet.trialPriceNote', {
                  price: formatCurrency(castPriceForViewer(data.room, currentUser), 'INR', 0),
                  balance: formatCurrency(Number(trialWallet?.trial_balance_inr ?? 0), 'INR', 0)
                })}
              </p>
            ) : (
              <p className="text-[11px] font-semibold text-emerald-200/90">{t('wallet.freeSeatNote')}</p>
            )}
            {freeJoinError ? <p role="alert" className="text-[11px] text-rose-300">{friendlyError(freeJoinError)}</p> : null}
            <div>
              <label htmlFor="free-join-character-name" className="mb-1 block text-xs text-slate-300">
                {room.primary_genre === 'discussion' ? t('room.yourNameInGroup') : t('room.yourNameInStory')}
              </label>
              <input
                id="free-join-character-name"
                data-dialog-initial-focus
                value={freeJoinCharName}
                onChange={(e) => setFreeJoinCharName(e.target.value)}
                maxLength={40}
                minLength={2}
                required
                placeholder={t('room.yourNameExample')}
                className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label htmlFor="free-join-character" className="mb-1 block text-xs text-slate-300">{t('room.characterPassportAvatar')}</label>
              <select
                id="free-join-character"
                value={freeJoinCharId}
                onChange={(e) => {
                  setFreeJoinCharId(e.target.value);
                  const picked = characters.find((c) => String(c.id) === String(e.target.value));
                  if (picked && !freeJoinCharName.trim()) setFreeJoinCharName(picked.name);
                }}
                className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2 text-sm text-white"
              >
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="flex gap-2">
              <button onClick={() => setSelectedSeatForFreeJoin(null)} className="flex-1 rounded-xl border border-white/10 py-2 text-xs">
                {t('common.cancel')}
              </button>
              <button onClick={confirmFreeJoin} className="flex-1 rounded-xl bg-fuchsia-600 py-2 text-xs font-semibold text-white">
                {t('room.joinCta')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Master Fill Seat Name Modal */}
      {selectedSeatForAiFill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 p-4">
          <div
            ref={aiFillDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="ai-fill-dialog-title"
            tabIndex={-1}
            className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-2xl border border-white/12 bg-[#0f0b1a] p-4 space-y-3"
          >
            <h3 id="ai-fill-dialog-title" className="font-semibold text-white">{t('room.addRoleTitle', { role: selectedSeatForAiFill.role_title || selectedSeatForAiFill.role_name })}</h3>
            <div>
              <label htmlFor="ai-fill-character-name" className="mb-1 block text-xs text-slate-300">{t('room.characterNameLabel')}</label>
              <input
                id="ai-fill-character-name"
                data-dialog-initial-focus
                value={aiFillName}
                onChange={(e) => setAiFillName(e.target.value)}
                maxLength={40}
                placeholder={t('room.characterNameExample')}
                className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2 text-sm text-white"
              />
              <p className="mt-1 text-[11px] text-slate-300">
                {t('room.aiAppearsAs')} <span className="text-cyan-300">
                  {aiSpeakerLabel(
                    selectedSeatForAiFill.role_title || selectedSeatForAiFill.role_name,
                    aiFillName.trim() || defaultAiNameForRole(selectedSeatForAiFill.role_name, selectedSeatForAiFill.seat_number)
                  )}
                </span>
              </p>
            </div>
            <div className="flex gap-2">
              <button onClick={() => setSelectedSeatForAiFill(null)} className="flex-1 rounded-xl border border-white/10 py-2 text-xs">
                {t('common.cancel')}
              </button>
              <button onClick={confirmAiFill} className="flex-1 rounded-xl bg-cyan-600 py-2 text-xs font-semibold text-white hover:bg-cyan-500">
                {t('room.addToStory')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Story-so-far recap: AI compiles the whole room into 4-5 lines for new viewers */}
      {showSummary && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setShowSummary(false)}
        >
          <div
            ref={summaryDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="story-summary-title"
            tabIndex={-1}
            onClick={(event) => event.stopPropagation()}
            className="max-h-[80dvh] w-full overflow-y-auto rounded-t-3xl border border-white/12 bg-[#0f0b1a] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-w-lg sm:rounded-2xl sm:pb-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 id="story-summary-title" className="flex items-center gap-2 text-sm font-bold text-white">
                  <ScrollText className="h-4 w-4 text-fuchsia-300" />
                  {t('room.storySummaryTitle') || 'Story so far'}
                </h3>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                  {t('room.storySummaryHint') || 'AI reads every chat in this room and compiles a 4–5 line recap for anyone who just joined.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSummary(false)}
                aria-label={t('common.close') || 'Close'}
                className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-xl bg-white/10 p-2 text-white hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {storyDescription && storyDescription !== shownTitle ? (
              <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.04] p-3">
                <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-fuchsia-300">
                  {t('room.storyDescriptionTitle') || 'Story description'}
                </p>
                <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-slate-200">
                  {tx(storyDescription)}
                </p>
              </div>
            ) : null}

            <div className="mt-3 min-h-[4rem]" aria-live="polite">
              {summaryStatus === 'loading' ? (
                <div className="flex items-center gap-2 text-xs text-slate-300">
                  <LoaderCircle className="h-4 w-4 animate-spin text-fuchsia-300" />
                  {t('room.storySummaryLoading') || 'Compiling the story so far...'}
                </div>
              ) : summaryStatus === 'error' ? (
                <p className="text-xs text-rose-300">
                  {summaryError || t('room.storySummaryError') || 'Could not build the summary. Try again.'}
                </p>
              ) : summaryPayload?.summary ? (
                <>
                  <p className="whitespace-pre-line text-sm leading-relaxed text-slate-100">{summaryPayload.summary}</p>
                  {!summaryPayload.ai && (
                    <p className="mt-2 text-[10px] leading-relaxed text-amber-200/80">
                      {t('room.storySummaryOffline') || 'AI recap is offline right now — showing the latest lines instead.'}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-xs text-slate-300">
                  {summaryStatus === 'ready'
                    ? (t('room.storySummaryEmpty') || 'The story has not started yet.')
                    : (t('room.storySummaryLoading') || 'Compiling the story so far...')}
                </p>
              )}
            </div>

            <div className="mt-4 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={loadStorySummary}
                disabled={summaryStatus === 'loading'}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-fuchsia-600 px-3 text-xs font-semibold text-white hover:bg-fuchsia-500 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${summaryStatus === 'loading' ? 'animate-spin' : ''}`} />
                {t('room.storySummaryRefresh') || 'Refresh summary'}
              </button>
              {summaryPayload?.message_count ? (
                <span className="text-[10px] text-slate-400">
                  {formatNumber(summaryPayload.message_count)} {t('room.storySummaryMessages') || 'messages'}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      )}

      <SideChatDrawer
        roomId={roomId}
        currentUser={currentUser}
        open={showSideChat && room.status === 'live'}
        onClose={() => {
          setShowSideChat(false);
          setSideChatWith(null);
          setSideChatSeat(null);
          setSideChatCompose(false);
        }}
        initialUserId={sideChatWith}
        initialSeatNumber={sideChatSeat}
        startComposing={sideChatCompose}
        eventRef={sideChatEventRef}
        buzz={sideBuzz}
        onBuzz={setSideBuzz}
      />

      <CheckoutModal
        checkoutInfo={checkoutInfo}
        characters={characters}
        onClose={() => setCheckoutInfo(null)}
        onSuccess={() => {
          setCheckoutInfo(null);
          fetchRoom();
        }}
      />
    </div>
  );
}
