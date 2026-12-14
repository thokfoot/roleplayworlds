import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, BellRing, Bot, CheckCircle2, Clock, Crown, Eye, Flag, ImagePlus,
  Languages, LoaderCircle, Lock, MessagesSquare, MicOff, MoreVertical, RefreshCw, ScrollText, Send, ShieldBan, Sparkles, Users, Vote, X
} from 'lucide-react';
import { apiFetch, connectRoomSocket } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { localizeServerMessage } from '../i18n/serverMessages.js';
import { WatermarkedMedia } from './WatermarkedMedia';
import { SideChatDrawer } from './SideChatDrawer';
import { CheckoutModal } from './CheckoutModal';
import { useDialogA11y } from '../hooks/useDialogA11y.js';
import { roomDisplayTitle } from '../lib/roomTitle.js';

// Rooms ended before the recap was localised stored the server's English
// placeholder. Show the reader's language for those too.
const LEGACY_DEFAULT_RECAP = 'An intense episode full of twists, secret looks, and unforgettable dialogue!';
const LEGACY_DEFAULT_CLIFFHANGER = 'Just as the truth was about to come out, a stranger knocked on the door... Part 2 coming soon!';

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
      src={src}
      alt=""
      onError={() => setBroken(true)}
      style={style}
      className={`shrink-0 bg-slate-800 object-cover ${className} ${ring}`}
    />
  );
}

export function RoomView({ roomId, currentUser, characters, paymentsEnabled = false, mediaUploadsEnabled = false, onBack, onOpenReport, onRequireAuth }) {
  const { t, formatCurrency, formatNumber, appLanguage, locale } = useI18n();
  const [data, setData] = useState(null);
  // The room row and the world card show the localized story title; the room
  // header must show the same name.
  const shownTitle = data?.room ? roomDisplayTitle(data.room, appLanguage) : '';
  const [loading, setLoading] = useState(true);
  // True until the opening room call finishes, so a retry can use the long wait.
  const firstLoadRef = useRef(true);
  const [error, setError] = useState('');
  const [messageText, setMessageText] = useState('');
  const [sending, setSending] = useState(false);
  const [timerLabel, setTimerLabel] = useState('--:--');
  const [previewSecs, setPreviewSecs] = useState(null);
  const [checkoutInfo, setCheckoutInfo] = useState(null);
  const [showMasterPanel, setShowMasterPanel] = useState(false);
  const [showCastGrid, setShowCastGrid] = useState(false);
  const [showRoomMenu, setShowRoomMenu] = useState(false);
  // AI cast panel: one switch for the whole cast, one switch per character role.
  const [showAiPanel, setShowAiPanel] = useState(false);
  const [aiPanelBusy, setAiPanelBusy] = useState(false);
  // Tapping a face in the chat says which role it is and who plays it.
  const [showCastInfo, setShowCastInfo] = useState(false);
  const [castInfo, setCastInfo] = useState(null);
  const [showSideChat, setShowSideChat] = useState(false);
  const [sideChatWith, setSideChatWith] = useState(null);
  const [showSummary, setShowSummary] = useState(false);
  const [summaryPayload, setSummaryPayload] = useState(null);
  const [summaryStatus, setSummaryStatus] = useState('idle');
  const [summaryError, setSummaryError] = useState('');
  const [autopilotBusy, setAutopilotBusy] = useState(false);

  function openSideChatWith(userId) {
    setSideChatWith(userId || null);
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
  const [selectedSeatForAiFill, setSelectedSeatForAiFill] = useState(null);
  const [aiFillName, setAiFillName] = useState('');
  const [aiTyping, setAiTyping] = useState(null);
  const [aiNudge, setAiNudge] = useState(null);
  // The whole page follows the interface language, so the chat does too: every
  // line is translated into it as soon as it arrives. The header button is the
  // way back to the original lines.
  const [autoTranslate, setAutoTranslate] = useState(() => localStorage.getItem('rw_chat_translate') !== '0');
  const [translationStatus, setTranslationStatus] = useState('');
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
  const composerRef = useRef(null);
  const sideChatEventRef = useRef(null);
  const fileInputRef = useRef(null);
  const translationCacheRef = useRef(new Set());
  const translationRunRef = useRef(0);
  const targetLanguage = appLanguage.split('-')[0].toLowerCase();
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
    try {
      // The first load must not sit for the full 20 s API timeout: on a phone
      // connection that looks like a dead page. A real room answers in about
      // 2.5 s on a slow link, so 5 s stops the wait before the visitor gives up.
      const res = await apiFetch(`/api/rooms/${roomId}`, { timeoutMs: firstLoadRef.current ? 5000 : undefined });
      firstLoadRef.current = false;
      setData(res);
      setSceneMood(res.room.active_scene_mood || '');
      setPreviewSecs(res.viewer_state?.preview_seconds_remaining ?? null);
      setError('');
    } catch (err) {
      firstLoadRef.current = false;
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [roomId]);

  useEffect(() => {
    fetchRoom();
  }, [fetchRoom]);

  useEffect(() => {
    if (!data || !currentUser) return;
    const vs = data.viewer_state;
    if (!vs?.seat && !vs?.spectator && data.room.status === 'live') {
      apiFetch(`/api/rooms/${roomId}/spectate`, { method: 'POST' })
        .then(() => fetchRoom())
        .catch(() => {});
    }
  }, [data, currentUser, roomId, fetchRoom]);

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
    if (chatContainer) chatContainer.scrollTo({ top: chatContainer.scrollHeight, behavior: 'auto' });
  }, [data?.messages?.length, aiTyping]);

  useEffect(() => {
    if (!translationMatters || !autoTranslate || !currentUser || translationUnavailable || !data?.messages?.length) {
      setTranslationBusy(false);
      return undefined;
    }

    const pending = data.messages.filter((message) => {
      const key = `${targetLanguage}:${message.id}:${message.content}`;
      return !translationCacheRef.current.has(key);
    });
    if (!pending.length) {
      setTranslationBusy(false);
      setTranslationStatus('');
      return undefined;
    }

    const runId = ++translationRunRef.current;
    let cancelled = false;
    setTranslationBusy(true);
    setTranslationStatus(t('room.translationPreparing', { language: locale.label }));

    const translatePending = async () => {
      for (let index = 0; index < pending.length; index += 20) {
        if (cancelled) return;
        const batch = pending.slice(index, index + 20);
        const response = await apiFetch(`/api/rooms/${roomId}/messages/translate`, {
          method: 'POST',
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
          setTranslationStatus('');
          setTranslationBusy(false);
        }
      })
      .catch((translationError) => {
        if (!cancelled && runId === translationRunRef.current) {
          const message = translationError.status === 503
            ? t('room.translationNotConfigured')
            : translationError.status === 502
              ? t('room.translationFailed')
              : translationError.message || t('room.translationFailed');
          if (translationError.status === 502 || translationError.status === 503) {
            setTranslationUnavailable(true);
            setTranslationStatus('');
          } else {
            setTranslationStatus(message);
          }
          setTranslationBusy(false);
        }
      });

    return () => {
      cancelled = true;
      if (runId === translationRunRef.current) translationRunRef.current += 1;
    };
  }, [autoTranslate, currentUser?.id, data?.messages, locale.label, roomId, t, targetLanguage, translationMatters, translationUnavailable]);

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
    return [...labels].filter((label) => /[A-Za-z]/.test(String(label || '')));
  }, [autoTranslate, data?.room]);

  useEffect(() => {
    if (!translationMatters || !autoTranslate || !currentUser || translationUnavailable || !roomLabels.length) return undefined;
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
  }, [autoTranslate, currentUser?.id, roomId, roomLabels, targetLanguage, translationMatters, translationUnavailable]);

  // Original text when translation is off or the label only holds a name.
  const tx = useCallback((text) => {
    if (!translationMatters || !autoTranslate || !text) return text;
    return labelTranslations[`${targetLanguage}:${text}`] || text;
  }, [autoTranslate, labelTranslations, targetLanguage, translationMatters]);

  function toggleChatTranslation() {
    if (autoTranslate) {
      localStorage.setItem('rw_chat_translate', '0');
      setAutoTranslate(false);
      setTranslationStatus('');
      setTranslationBusy(false);
      return;
    }
    if (!currentUser) {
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
    if (seat.occupant_type !== 'empty' && seat.occupant_type !== 'ai_npc') return;

    const requiredRoleGender = String(seat.role_gender || 'any').toLowerCase();
    if (['male', 'female'].includes(requiredRoleGender)) {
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
    if (myCastPrice === 0 || hasCompCastPass) {
      const firstChar = characters[0];
      setSelectedSeatForFreeJoin(seat);
      setFreeJoinCharId(firstChar?.id || '');
      setFreeJoinCharName(firstChar?.name || currentUser.display_name || '');
    } else if (!paymentsEnabled) {
      setError(t('room.paidCastDisabled'));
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

  async function confirmFreeJoin() {
    if (!selectedSeatForFreeJoin || !freeJoinCharId) return;
    try {
      await apiFetch(`/api/rooms/${roomId}/join-cast`, {
        method: 'POST',
        body: JSON.stringify({
          seat_number: selectedSeatForFreeJoin.seat_number,
          character_id: Number(freeJoinCharId),
          character_name: freeJoinCharName.trim() || undefined
        })
      });
      setSelectedSeatForFreeJoin(null);
      setShowCastGrid(false);
      fetchRoom();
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

  async function handleBlockUser(userId) {
    if (!currentUser || !userId || userId === currentUser.id) return;
    await apiFetch(`/api/users/${userId}/block`, { method: 'POST' });
    fetchRoom();
  }

  if (loading) return <div className="p-8 text-center text-sm text-slate-300">{t('room.entering')}</div>;
  if (!data) return (
    <div className="flex flex-col items-center gap-3 p-8 text-center">
      <p className="text-sm text-rose-400">{error || t('room.unavailable')}</p>
      <button
        type="button"
        onClick={() => { setLoading(true); fetchRoom(); }}
        className="rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/10 px-3 py-1.5 text-xs font-semibold text-fuchsia-200 hover:bg-fuchsia-500/20"
      >
        {t('common.retry')}
      </button>
      {onBack && (
        <button type="button" onClick={onBack} className="text-xs text-slate-400 underline">
          {t('common.back')}
        </button>
      )}
    </div>
  );

  const { room, messages, polls, pending_spectators: pendingSpectators } = data;
  const viewerCastPrice = castPriceForViewer(room, currentUser);
  const aiCastOn = Number(room.ai_cast_enabled ?? 1) === 1;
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

  const previewCountdown = previewSecs !== null
    ? `${Math.floor(previewSecs / 60)}:${String(previewSecs % 60).padStart(2, '0')}`
    : '';

  return (
    <div className="relative flex h-[calc(100dvh-4.5rem)] min-h-0 flex-col overflow-hidden rounded-none border border-white/10 bg-[#090612]/80 shadow-[0_40px_120px_-70px_rgba(0,0,0,0.95)] backdrop-blur-xl sm:rounded-3xl lg:h-[calc(100dvh-5rem)]">
      {/* Room actions: the old three-dot menu as the fixed top row, timer on the right */}
      <div className="relative z-30 hidden shrink-0 items-center gap-1 border-b border-white/10 bg-[#0b0714]/95 px-2 py-1.5 backdrop-blur lg:flex">
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {currentUser && !previewExpired && (
            <button
              type="button"
              onClick={openStorySummary}
              aria-label={t('room.storySummaryBtn') || 'Summary'}
              title={t('room.storySummaryBtn') || 'Summary'}
              className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-lg px-0 text-[10px] font-semibold sm:min-h-9 sm:min-w-0 sm:justify-start sm:px-2 sm:text-[11px] text-slate-200 transition hover:bg-white/10"
            >
              <ScrollText className="h-3.5 w-3.5 text-fuchsia-300" aria-hidden="true" />
              <span className="hidden whitespace-nowrap sm:inline">{t('room.storySummaryBtn') || 'Summary'}</span>
            </button>
          )}
          {currentUser && mySeat && room.status === 'live' && !previewExpired && (
            <button
              type="button"
              onClick={() => handleToggleAutoPilot(!Number(mySeat.auto_pilot))}
              disabled={autopilotBusy}
              aria-pressed={Boolean(Number(mySeat.auto_pilot))}
              aria-label={t('room.autoPilotBtn') || 'Auto-pilot'}
              title={t('room.autoPilotHint') || 'The AI plays your character while you are away. Your name shows a * until you send a line or turn it off.'}
              className={'inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-lg px-0 text-[10px] font-semibold transition sm:min-h-9 sm:min-w-0 sm:justify-start sm:px-2 sm:text-[11px] ' + (Number(mySeat.auto_pilot) ? 'bg-amber-500/20 text-amber-200' : 'text-slate-200 hover:bg-white/10')}
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
              <span className="hidden whitespace-nowrap sm:inline">{t('room.autoPilotBtn') || 'Auto-pilot'}</span>
              <span className="text-[10px] font-bold">
                {Number(mySeat.auto_pilot) ? (t('room.autoPilotOn') || 'On') : (t('room.autoPilotOff') || 'Off')}
              </span>
            </button>
          )}
          {currentUser && room.status === 'live' && !previewExpired && (
            <button
              type="button"
              onClick={() => openSideChatWith(null)}
              aria-label={t('room.sideChatTitle')}
              title={t('room.sideChatTitle')}
              className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-lg px-0 text-[10px] font-semibold sm:min-h-9 sm:min-w-0 sm:justify-start sm:px-2 sm:text-[11px] text-slate-200 transition hover:bg-white/10"
            >
              <MessagesSquare className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
              <span className="hidden whitespace-nowrap sm:inline">{t('room.sideChatTitle')}</span>
            </button>
          )}
          {currentUser && !isMaster && (
            <button
              type="button"
              onClick={handleToggleFollow}
              aria-pressed={data.viewer_state.is_following_master}
              aria-label={data.viewer_state.is_following_master ? t('room.following') : t('room.followPlus')}
              title={data.viewer_state.is_following_master ? t('room.following') : t('room.followPlus')}
              className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-lg px-0 text-[10px] font-semibold sm:min-h-9 sm:min-w-0 sm:justify-start sm:px-2 sm:text-[11px] text-slate-200 transition hover:bg-white/10"
            >
              <CheckCircle2
                className={`h-3.5 w-3.5 ${data.viewer_state.is_following_master ? 'text-emerald-300' : 'text-slate-400'}`}
                aria-hidden="true"
              />
              <span className="hidden whitespace-nowrap sm:inline">
                {data.viewer_state.is_following_master ? t('room.following') : t('room.followPlus')}
              </span>
            </button>
          )}
          {isMaster && room.status === 'live' && (
            <button
              type="button"
              onClick={() => setShowAiPanel(true)}
              aria-expanded={showAiPanel}
              aria-label={t('room.aiCastMenu')}
              title={`${t('room.aiCastMenu')} — ${aiCastOn ? t('room.aiCastOn') : t('room.aiCastOff')}`}
              className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-lg px-0 text-[10px] font-semibold sm:min-h-9 sm:min-w-0 sm:justify-start sm:px-2 sm:text-[11px] text-slate-200 transition hover:bg-white/10"
            >
              <Bot className={`h-3.5 w-3.5 ${aiCastOn ? 'text-cyan-300' : 'text-slate-500'}`} aria-hidden="true" />
              <span className="hidden whitespace-nowrap sm:inline">{t('room.aiCastMenu')}</span>
              <span className={`hidden text-[10px] font-bold sm:inline ${aiCastOn ? 'text-cyan-300' : 'text-slate-400'}`}>
                {aiCastOn ? t('room.aiCastOn') : t('room.aiCastOff')}
              </span>
            </button>
          )}
          {currentUser && (
            <button
              type="button"
              onClick={() => onOpenReport({
                entityType: 'room',
                entityId: room.id,
                roomId: room.id,
                userId: room.master_user_id,
                label: `${t('room.reportTargetPrefix')}: ${shownTitle}`
              })}
              aria-label={t('room.reportRoom')}
              title={t('room.reportRoom')}
              className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-lg px-0 text-[10px] font-semibold sm:min-h-9 sm:min-w-0 sm:justify-start sm:px-2 sm:text-[11px] text-rose-200 transition hover:bg-rose-500/15"
            >
              <Flag className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden whitespace-nowrap sm:inline">{t('room.reportRoom')}</span>
            </button>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1 rounded-lg bg-black/55 px-2 py-1 font-mono text-[11px] font-semibold text-amber-300">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          {room.status === 'live' ? timerLabel : t('room.endedBadge')}
        </div>
      </div>
      {/* Atmospheric Theme Header */}
      <div
        className="relative shrink-0 overflow-hidden border-b border-white/10 p-3 sm:p-3.5 lg:p-4"
        style={{ background: room.theme?.backdrop_gradient || 'linear-gradient(135deg,#1e1b4b,#4c1d95)' }}
      >
        {room.theme?.background_url ? (
          <img
            src={room.theme.background_url}
            alt=""
            className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-45"
            onError={(event) => { event.currentTarget.style.display = 'none'; }}
          />
        ) : null}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#08060d]/25 via-[#08060d]/55 to-[#08060d]/90" aria-hidden="true" />
        {/* Phone: one short line only. Every option sits in the three-dot menu. */}
        <div className="relative z-40 flex items-center gap-2 lg:hidden">
          <button onClick={onBack} aria-label={t('common.back')} className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-black/40 text-white hover:bg-black/60">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <h2 className="min-w-0 flex-1 truncate text-sm font-bold leading-snug text-white" title={shownTitle}>
            {shownTitle}
          </h2>
          <span className="flex shrink-0 items-center gap-1 rounded-lg bg-black/55 px-1.5 py-1 font-mono text-[10px] font-semibold text-amber-300">
            <Clock className="h-3 w-3" aria-hidden="true" />
            {room.status === 'live' ? timerLabel : t('room.endedBadge')}
          </span>
          <button
            type="button"
            onClick={() => setShowRoomMenu((value) => !value)}
            aria-expanded={showRoomMenu}
            aria-label={t('room.moreOptions')}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-black/40 text-white hover:bg-black/60"
          >
            <MoreVertical className="h-4 w-4" />
          </button>
        </div>

        {showRoomMenu ? (
          <>
            <div
              className="fixed inset-0 z-30 bg-black/60 lg:hidden"
              onClick={() => setShowRoomMenu(false)}
              aria-hidden="true"
            />
            <div className="fixed inset-x-2 top-14 z-40 max-h-[70dvh] overflow-y-auto rounded-2xl border border-white/15 bg-[#0b0714] p-1.5 shadow-2xl lg:hidden">
              <div className="flex items-center justify-between px-1.5 pb-1.5 pt-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {t('room.moreOptions')}
                </span>
                <button
                  type="button"
                  onClick={() => setShowRoomMenu(false)}
                  aria-label={t('common.close')}
                  className="grid h-8 w-8 place-items-center rounded-lg bg-white/10 text-white hover:bg-white/20"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {currentUser && !previewExpired && (
                <button
                  type="button"
                  onClick={() => { setShowRoomMenu(false); openStorySummary(); }}
                  className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 text-start text-xs font-semibold text-slate-100 hover:bg-white/10"
                >
                  <ScrollText className="h-4 w-4 shrink-0 text-fuchsia-300" aria-hidden="true" />
                  {t('room.storySummaryBtn') || 'Summary'}
                </button>
              )}
              {currentUser && mySeat && room.status === 'live' && !previewExpired && (
                <button
                  type="button"
                  onClick={() => { setShowRoomMenu(false); handleToggleAutoPilot(!Number(mySeat.auto_pilot)); }}
                  disabled={autopilotBusy}
                  aria-pressed={Boolean(Number(mySeat.auto_pilot))}
                  className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 text-start text-xs font-semibold text-slate-100 hover:bg-white/10"
                >
                  <Sparkles className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                  {t('room.autoPilotBtn') || 'Auto-pilot'}
                  <span className={'ml-auto text-[10px] font-bold ' + (Number(mySeat.auto_pilot) ? 'text-amber-300' : 'text-slate-400')}>
                    {Number(mySeat.auto_pilot) ? (t('room.autoPilotOn') || 'On') : (t('room.autoPilotOff') || 'Off')}
                  </span>
                </button>
              )}
              {currentUser && room.status === 'live' && !previewExpired && translationMatters && (
                <button
                  type="button"
                  onClick={() => { setShowRoomMenu(false); openSideChatWith(null); }}
                  className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 text-start text-xs font-semibold text-slate-100 hover:bg-white/10"
                >
                  <MessagesSquare className="h-4 w-4 shrink-0 text-cyan-300" aria-hidden="true" />
                  {t('room.sideChatTitle')}
                </button>
              )}
              {currentUser && !isMaster && (
                <button
                  type="button"
                  onClick={() => { setShowRoomMenu(false); handleToggleFollow(); }}
                  aria-pressed={data.viewer_state.is_following_master}
                  className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 text-start text-xs font-semibold text-slate-100 hover:bg-white/10"
                >
                  <CheckCircle2
                    className={`h-4 w-4 shrink-0 ${data.viewer_state.is_following_master ? 'text-emerald-300' : 'text-slate-400'}`}
                    aria-hidden="true"
                  />
                  {data.viewer_state.is_following_master ? t('room.following') : t('room.followPlus')}
                </button>
              )}
              {isMaster && room.status === 'live' && (
                <button
                  type="button"
                  onClick={() => { setShowRoomMenu(false); setShowAiPanel(true); }}
                  aria-pressed={aiCastOn}
                  className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 text-start text-xs font-semibold text-slate-100 hover:bg-white/10"
                >
                  <Bot className={`h-4 w-4 shrink-0 ${aiCastOn ? 'text-cyan-300' : 'text-slate-500'}`} aria-hidden="true" />
                  {t('room.aiCastMenu')}
                  <span className={`ml-auto text-[10px] font-bold ${aiCastOn ? 'text-cyan-300' : 'text-slate-400'}`}>
                    {aiCastOn ? t('room.aiCastOn') : t('room.aiCastOff')}
                  </span>
                </button>
              )}
              {isMaster && room.status === 'live' ? (
                <p className="px-2 pb-1 text-[10px] leading-relaxed text-slate-400">{t('room.aiSeatsHint')}</p>
              ) : null}
              <button
                type="button"
                onClick={() => { setShowRoomMenu(false); setShowCastGrid(true); }}
                className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 text-start text-xs font-semibold text-slate-100 hover:bg-white/10"
              >
                <Users className="h-4 w-4 shrink-0 text-fuchsia-300" aria-hidden="true" />
                {t('room.castLabel')}
              </button>
              {currentUser && room.status === 'live' && !previewExpired && translationMatters && (
                <button
                  type="button"
                  onClick={() => { setShowRoomMenu(false); toggleChatTranslation(); }}
                  aria-pressed={autoTranslate}
                  className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 text-start text-xs font-semibold text-slate-100 hover:bg-white/10"
                >
                  <Languages className={`h-4 w-4 shrink-0 ${autoTranslate ? 'text-fuchsia-300' : 'text-slate-400'}`} aria-hidden="true" />
                  {autoTranslate ? t('room.translationOn', { language: locale.label }) : t('room.translateTo', { language: locale.label })}
                </button>
              )}
              {isMaster && room.status === 'live' && !room.story_locked && room.primary_genre !== 'discussion' && (
                <div className="mt-1 rounded-lg border border-white/10 bg-black/40 p-2">
                  <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-cyan-200">
                    {t('room.storyLabel') || 'Story'}
                  </div>
                  {(data.story_options || []).length > 1 ? (
                    <select
                      value={room.story_key || 'main'}
                      onChange={(event) =>
                        apiFetch(`/api/rooms/${roomId}/story`, {
                          method: 'POST',
                          body: JSON.stringify({ story_key: event.target.value })
                        }).then(fetchRoom).catch((err) => setError(err.message))
                      }
                      aria-label={t('room.switchStoryAria')}
                      className="mb-2 min-h-9 w-full rounded-lg border border-white/15 bg-[#090612] px-2 text-[12px] text-white"
                    >
                      {(data.story_options || []).map((story) => (
                        <option key={story.key} value={story.key}>{story.title}</option>
                      ))}
                    </select>
                  ) : (
                    <div className="mb-2 truncate text-[11px] text-white/80">
                      {room.story_title || t('room.storyLabel') || 'Story'}
                    </div>
                  )}
                  <div className="flex overflow-hidden rounded-lg border border-white/15">
                    {[['story', t('room.chatModeStory')], ['intimate', t('room.chatModeIntimate')]].map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() =>
                          apiFetch(`/api/rooms/${roomId}/chat-mode`, {
                            method: 'POST',
                            body: JSON.stringify({ mode })
                          }).then(fetchRoom).catch((err) => setError(err.message))
                        }
                        className={`min-h-9 flex-1 px-2.5 py-1 text-[10px] font-semibold ${
                          room.chat_mode === mode
                            ? 'bg-fuchsia-600 text-white'
                            : 'bg-white/[0.04] text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {currentUser && (
                <button
                  type="button"
                  onClick={() => {
                    setShowRoomMenu(false);
                    onOpenReport({
                      entityType: 'room',
                      entityId: room.id,
                      roomId: room.id,
                      userId: room.master_user_id,
                      label: `${t('room.reportTargetPrefix')}: ${shownTitle}`
                    });
                  }}
                  className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 text-start text-xs font-semibold text-rose-200 hover:bg-rose-500/15"
                >
                  <Flag className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {t('room.reportRoom')}
                </button>
              )}
            </div>
          </>
        ) : null}
        <div className="relative hidden flex-wrap items-center justify-between gap-x-2 gap-y-1.5 sm:flex-nowrap sm:items-start lg:flex">
          <button onClick={onBack} aria-label={t('common.back')} className="order-1 min-h-11 min-w-11 shrink-0 rounded-xl bg-black/40 p-2 text-white hover:bg-black/60">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="order-3 min-w-0 w-full sm:order-2 sm:flex-1">
              <h2 className="line-clamp-2 break-words text-base font-bold leading-snug text-white sm:line-clamp-1" title={shownTitle}>
                {shownTitle}
                {room.primary_genre !== 'discussion' && room.story_run ? (
                  <span
                    className="ml-2 inline-block shrink-0 align-middle rounded-full bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-200/90"
                    title={t('room.storyRunHint', { number: room.story_run })}
                  >
                    {t('room.storyRun', { number: formatNumber(room.story_run) })}
                  </span>
                ) : null}
              </h2>
              {room.primary_genre !== 'discussion' && room.story_title && room.story_title !== room.title ? (
                <p className="truncate text-[11px] font-semibold text-amber-200/90" title={room.story_premise || room.story_title}>
                  {room.story_title}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/75">
                {room.primary_genre === 'discussion'
                  ? (room.topic && room.topic !== shownTitle ? <span>{t('room.topicLabel', { topic: room.topic })}</span> : null)
                  : <span>{t('room.sceneLabel', { mood: tx(room.active_scene_mood) })}</span>}
                <span className="flex items-center gap-1">
                  <Eye className="h-3 w-3" /> {t('room.watchingCount', { count: room.spectator_count })}
                </span>
                <span className="hidden rounded-full bg-white/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-fuchsia-200 sm:inline-block">
                  {tx(room.theme?.category)}
                </span>
              </div>
          </div>

          <div className="relative order-2 flex shrink-0 items-center gap-1.5 sm:order-3">
            {currentUser && room.status === 'live' && !previewExpired && (
              <button
                type="button"
                onClick={toggleChatTranslation}
                aria-pressed={autoTranslate}
                title={`${autoTranslate
                  ? t('room.translationOn', { language: locale.label })
                  : t('room.translateTo', { language: locale.label })} — ${t('room.translationDisclosure')}`}
                aria-label={t('room.translateTo', { language: locale.label })}
                className={`grid min-h-10 min-w-10 place-items-center rounded-xl border transition ${
                  autoTranslate
                    ? 'border-fuchsia-400/45 bg-fuchsia-500/25 text-fuchsia-100'
                    : 'border-white/10 bg-white/10 text-white/80 hover:bg-white/20'
                }`}
              >
                <Languages className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {showCastGrid ? (
          <div
            className="fixed inset-0 z-30 bg-black/70 lg:hidden"
            onClick={() => setShowCastGrid(false)}
            aria-hidden="true"
          />
        ) : null}

        {/* Desktop cast strip. On a phone the same tiles open as a sheet from the menu. */}
        <div className={`mt-2 flex-wrap content-start gap-1.5 pb-0.5 ${
          showCastGrid
            ? 'fixed inset-x-2 top-14 bottom-2 z-40 flex overflow-y-auto rounded-2xl border border-white/15 bg-[#0b0714] p-2 shadow-2xl lg:static lg:z-auto lg:flex-nowrap lg:overflow-x-auto lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none'
            : 'hidden gap-1.5 overflow-x-auto lg:grid lg:overflow-visible'
        }`}
          style={showCastGrid ? undefined : { gridTemplateColumns: `repeat(${Math.max(1, room.seats.length)}, minmax(0, 1fr))` }}
        >
          {showCastGrid ? (
            <div className="flex basis-full items-center justify-between pb-1 lg:hidden">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">{t('room.castLabel')}</span>
              <button
                type="button"
                onClick={() => setShowCastGrid(false)}
                aria-label={t('common.close')}
                className="grid h-8 w-8 place-items-center rounded-lg bg-white/10 text-white hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : null}
          {room.seats.map((seat) => {
            const isEmpty = seat.occupant_type === 'empty';
            const isAi = seat.occupant_type === 'ai_npc';
            const isSeatMaster = seat.occupant_type === 'master';
            const isParticipant = seat.occupant_type === 'participant';
            const isSelf = currentUser && seat.user_id === currentUser.id;
            const seatColor = castColorForSeat(seat.seat_number);
            const isAwayOnAutoPilot = Boolean(Number(seat.auto_pilot));
            const avatar = seat.character_avatar_snapshot || seat.role_avatar;
            // Expanded cast shows every name in full, so a long role title wraps
            // instead of being cut to "Co-Passenger *Aarab…".
            const seatLabel = isEmpty
              ? tx(seat.role_title || seat.role_name)
              : isAi
              ? aiSpeakerLabel(tx(seat.role_title || seat.role_name), seat.character_name_snapshot)
              : (cleanRoleplayName(seat.character_name_snapshot) || tx(seat.role_name)) + (isAwayOnAutoPilot ? ' *' : '');
            const roleLabel = tx(seat.role_title || seat.role_name);
            const canClickSeat = room.status === 'live'
              && (isMaster
                ? (isEmpty || isAi)
                : (!mySeat && (isEmpty || isAi)));

            const ringStyle = isSeatMaster
              ? 'ring-2 ring-amber-400'
              : (isParticipant || isAi)
              ? 'ring-2'
              : 'ring-1 ring-white/25 opacity-60 grayscale';

            return (
              <div
                key={seat.id}
                onClick={() => canClickSeat && handleSeatClick(seat)}
                role={canClickSeat ? 'button' : undefined}
                tabIndex={canClickSeat ? 0 : undefined}
                title={isMaster && isEmpty
                  ? (room.ai_cast_enabled === false ? t('room.aiCastOff') : t('room.addAiBtn'))
                  : undefined}
                aria-label={canClickSeat ? `${tx(seat.role_title || seat.role_name)}, ${isEmpty ? t('room.roleAvailable') : t('room.roleParticipant')}` : undefined}
                onKeyDown={(event) => {
                  if (canClickSeat && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault();
                    handleSeatClick(seat);
                  }
                }}
                className={`relative flex items-center gap-1.5 rounded-lg border bg-white/[0.015] px-1.5 py-1 text-left backdrop-blur-md transition hover:shadow-[0_18px_40px_-26px_rgba(0,0,0,0.9)] ${
                  showCastGrid
                    ? 'w-full shrink-0 grow-0 basis-full px-2 py-1.5'
                    : 'min-w-0 flex-1'
                } ${
                  isSelf
                    ? 'border-fuchsia-400/70 bg-fuchsia-500/20 shadow-lg shadow-fuchsia-950/30'
                    : isSeatMaster
                    ? 'border-amber-400/35 bg-black/45'
                    : isAi
                    ? 'border-cyan-400/35 bg-cyan-950/35'
                    : isEmpty
                    ? `border-dashed border-white/25 bg-black/30 ${canClickSeat ? 'cursor-pointer hover:border-fuchsia-400 hover:bg-black/45' : ''}`
                    : 'border-white/15 bg-black/45'
                } ${isMaster && isAi ? 'cursor-pointer hover:border-cyan-300' : ''}`}
              >
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <div className="relative my-0 shrink-0">
                    <CastAvatar
                      src={avatar}
                      label={seatLabel}
                      className="h-7 w-7 rounded-full"
                      ring={ringStyle}
                      style={(isParticipant || isAi) ? { '--tw-ring-color': seatColor } : undefined}
                    />
                    {isSeatMaster && room.primary_genre === 'discussion' && (
                      <span className="absolute -right-1 -bottom-0.5 rounded-full bg-amber-400 p-0.5 text-black shadow" title={t('room.storyMasterTitle')}>
                        <Crown className="h-2.5 w-2.5" />
                      </span>
                    )}
                    {Boolean(seat.is_muted) && (
                      <span className="absolute -left-1 -bottom-0.5 rounded-full bg-rose-600 p-0.5 text-white shadow">
                        <MicOff className="h-2.5 w-2.5" />
                      </span>
                    )}
                  </div>

                  <div className={`min-w-0 flex-1 ${isMaster && isAi ? 'pr-5' : ''}`}>
                    <div
                      className={showCastGrid
                        ? 'line-clamp-2 break-words py-[0.12em] text-[11px] font-bold leading-snug text-white'
                        : 'truncate py-[0.12em] text-[10px] font-bold leading-tight text-white'}
                      title={seatLabel}
                    >
                      {seatLabel}
                    </div>
                    {showCastGrid && !isEmpty && !isAi && roleLabel && roleLabel.toLowerCase() !== seatLabel.toLowerCase() && (
                      <div className="truncate text-[10px] leading-tight text-slate-300">{roleLabel}</div>
                    )}
                    {isEmpty && !isMaster && (
                      <div className="truncate text-[8px] leading-tight text-slate-300">
                        {room.status !== 'live'
                          ? <span className="text-slate-400">{t('room.roleAvailable')}</span>
                          : hasCompCastPass
                            ? <span className="font-semibold text-emerald-300">{t('room.vipPassShort')}</span>
                            : viewerCastPrice === 0
                            ? <span className="font-semibold text-emerald-300">{t('room.joinFree')}</span>
                            : !paymentsEnabled
                            ? <span className="font-medium text-amber-200/90">{t('room.betaPassRequired')}</span>
                            : (
                              <span className="text-fuchsia-200" title={t('room.joinFormattedPrice', { price: formatCurrency(viewerCastPrice) })}>
                                {formatCurrency(viewerCastPrice)}
                                {currentUser?.verified_girl ? <span className="ml-1 text-emerald-300">50%</span> : null}
                              </span>
                            )}
                      </div>
                    )}
                  </div>
                </div>

                {isMaster && isParticipant && room.status === 'live' && (
                  <div className="flex shrink-0 gap-1" onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={() => apiFetch(`/api/rooms/${roomId}/moderation/mute`, { method: 'POST', body: JSON.stringify({ user_id: seat.user_id }) }).then(fetchRoom)}
                      title={seat.is_muted ? t('room.unmute') : t('safety.mute')}
                      aria-label={seat.is_muted ? t('room.unmute') : t('safety.mute')}
                      className="rounded-md bg-white/10 p-1.5 text-amber-200 hover:bg-amber-500/30"
                    >
                      <MicOff className="h-3 w-3" />
                    </button>
                    <button
                      onClick={() => apiFetch(`/api/rooms/${roomId}/moderation/kick`, { method: 'POST', body: JSON.stringify({ user_id: seat.user_id }) }).then(fetchRoom)}
                      title={t('room.kick')}
                      aria-label={t('room.kick')}
                      className="rounded-md bg-rose-500/20 p-1.5 text-rose-200 hover:bg-rose-500/40"
                    >
                      <ShieldBan className="h-3 w-3" />
                    </button>
                  </div>
                )}

                {room.status === 'live' && !previewExpired && !isEmpty && seat.user_id && Number(seat.user_id) !== Number(currentUser?.id) && (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      openSideChatWith(seat.user_id);
                    }}
                    title={t('room.sideChatWith', { name: seat.character_name_snapshot || seat.role_name })}
                    aria-label={t('room.sideChatWith', { name: seat.character_name_snapshot || seat.role_name })}
                    className="shrink-0 rounded-md border border-fuchsia-400/30 bg-fuchsia-500/15 p-1.5 text-fuchsia-200 hover:bg-fuchsia-500/30"
                  >
                    <MessagesSquare className="h-3 w-3" />
                  </button>
                )}

                {isMaster && isAi && room.status === 'live' && (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      handleSeatClick(seat);
                    }}
                    title={t('room.removeAiBtn')}
                    aria-label={t('room.removeAiBtn')}
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-md border border-cyan-400/30 bg-[#090612]/80 text-[12px] font-semibold leading-none text-cyan-200 hover:bg-cyan-950"
                  >
                    ×
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Story under this title + the Master's pre-start switches.
            Discussion rooms have no story, so the bar stays out of them. */}
        {(room.primary_genre || 'roleplay') !== 'discussion'
          && room.status === 'live'
          && (room.chat_mode === 'intimate' || (isMaster && !room.story_locked)) && (
          <div
            className="relative mt-2 hidden flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-black/40 px-2 py-1 lg:flex"
            title={t('room.storySwitchHint')}
          >
            {isMaster && !room.story_locked && (
              <span className="text-[10px] font-semibold uppercase tracking-wider text-cyan-200">
                {t('room.storyLabel') || 'Story'}
              </span>
            )}
            <span className="min-w-0 flex-1" />
            {room.chat_mode === 'intimate' ? (
              <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-rose-200">
                {t('room.chatModeIntimate')}
              </span>
            ) : null}
            {isMaster && room.status === 'live' && !room.story_locked ? (
              <>
                {(data.story_options || []).length > 1 ? (
                  <select
                    value={room.story_key || 'main'}
                    onChange={(event) =>
                      apiFetch(`/api/rooms/${roomId}/story`, {
                        method: 'POST',
                        body: JSON.stringify({ story_key: event.target.value })
                      }).then(fetchRoom).catch((err) => setError(err.message))
                    }
                    aria-label={t('room.switchStoryAria')}
                    className="min-h-8 max-w-[46%] rounded-lg border border-white/15 bg-[#090612] px-2 text-[11px] text-white"
                  >
                    {(data.story_options || []).map((story) => (
                      <option key={story.key} value={story.key}>{story.title}</option>
                    ))}
                  </select>
                ) : (
                  <span
                    className="max-w-[46%] truncate rounded-lg border border-white/10 px-2 py-1 text-[11px] text-white/80"
                    title={room.story_premise || ''}
                  >
                    {room.story_title || t('room.storyLabel') || 'Story'}
                  </span>
                )}
                <div className="flex overflow-hidden rounded-lg border border-white/15">
                  {[['story', t('room.chatModeStory')], ['intimate', t('room.chatModeIntimate')]].map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() =>
                        apiFetch(`/api/rooms/${roomId}/chat-mode`, {
                          method: 'POST',
                          body: JSON.stringify({ mode })
                        }).then(fetchRoom).catch((err) => setError(err.message))
                      }
                      className={`min-h-8 px-2.5 py-1 text-[10px] font-semibold ${
                        room.chat_mode === mode
                          ? 'bg-fuchsia-600 text-white'
                          : 'bg-white/[0.04] text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        )}
      </div>

      {/* Spectator / Private Access Banner */}
      {!isMaster && !mySeat && room.status === 'live'
        && (room.spectator_access === 'approval_only' || Number(room.spectator_price_inr) > 0) && (
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-indigo-950/70 px-4 py-2 text-xs">
          {mySpectator?.status === 'paid' ? (
            <span className="flex items-center gap-1.5 text-emerald-300">
              <CheckCircle2 className="h-4 w-4" />
              {t('room.accessApproved')}
            </span>
          ) : mySpectator?.status === 'pending_approval' ? (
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
              ) : (
                <span className="rounded-lg border border-amber-400/30 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200">
                  {t('room.paidPassesDisabledShort')}
                </span>
              )}
            </>
          )}
        </div>
      )}

      {/* Pending Spectator Approvals (for Private Master Rooms) */}
      {isMaster && pendingSpectators.length > 0 && (
        <div className="shrink-0 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs">
          <div className="font-semibold text-amber-200 mb-1">
            {t('room.spectatorRequests', { count: formatNumber(pendingSpectators.length) })}
          </div>
          <div className="flex flex-wrap gap-2">
            {pendingSpectators.map((sp) => (
              <div key={sp.user_id} className="flex items-center gap-2 rounded-lg bg-black/40 px-2.5 py-1">
                <span>@{sp.username}</span>
                <button
                  onClick={() => apiFetch(`/api/rooms/${roomId}/spectators/${sp.user_id}/approve`, { method: 'POST', body: JSON.stringify({ approve: true }) }).then(fetchRoom)}
                  className="text-emerald-400 hover:underline"
                >
                  {t('room.allow')}
                </button>
                <button
                  onClick={() => apiFetch(`/api/rooms/${roomId}/spectators/${sp.user_id}/approve`, { method: 'POST', body: JSON.stringify({ approve: false }) }).then(fetchRoom)}
                  className="text-rose-400 hover:underline"
                >
                  {t('room.deny')}
                </button>
              </div>
            ))}
          </div>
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

      {/* Main Live Chat / Preview Lock / Episode Ending */}
      <div ref={chatContainerRef} className="relative min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain p-2.5 sm:p-3">
        {room.status === 'ended' && (
          <div className="mb-3 rounded-2xl border border-fuchsia-500/40 bg-gradient-to-br from-fuchsia-950/70 to-indigo-950/70 p-4 space-y-2">
            <div className="flex items-center gap-2 text-fuchsia-300 font-semibold text-sm">
              <Sparkles className="h-4 w-4" /> {t('room.episodeRecapTitle')}
            </div>
            <p className="text-xs text-slate-200">
              {!room.recap_summary || room.recap_summary === LEGACY_DEFAULT_RECAP
                ? t('room.defaultRecap')
                : room.recap_summary}
            </p>
            <p className="rounded-xl bg-black/40 p-2.5 text-xs italic text-amber-200">
              {t('room.cliffhangerLabel')}: {!room.cliffhanger_text || room.cliffhanger_text === LEGACY_DEFAULT_CLIFFHANGER
                ? t('room.defaultCliffhanger')
                : room.cliffhanger_text}
            </p>
            {currentUser && !isMaster && (
              <button onClick={handleToggleFollow} className="rounded-xl bg-fuchsia-600 px-4 py-2 text-xs font-semibold text-white">
                {data.viewer_state.is_following_master ? t('room.followingPart2') : t('room.followPart2')}
              </button>
            )}
          </div>
        )}

        {room.primary_genre !== 'discussion' && currentUser && room.status === 'live' && !previewExpired && autoTranslate && translationMatters && !translationUnavailable && (
          <div className="mb-2 flex items-center justify-between gap-2 text-[10px] text-slate-400">
            <span className="flex items-center gap-1.5 text-fuchsia-200">
              <Languages className="h-3 w-3" />
              {t('room.translationOn', { language: locale.label })}
            </span>
            <span className="hidden truncate text-slate-500 sm:inline">{t('room.translationDisclosure')}</span>
          </div>
        )}
        {(translationBusy || translationStatus) && room.status === 'live' && !previewExpired && (
          <div className="mb-2 flex items-center gap-1.5 text-[10px] text-slate-300" role="status">
            {translationBusy && <LoaderCircle className="h-3 w-3 animate-spin" />}
            <span>{translationStatus}</span>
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
          !currentUser ? (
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
            <div className="py-8 text-center text-xs text-slate-300">{t('room.noMessages')}</div>
          )
        ) : (
          <div className="space-y-3">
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

                    <div style={bubbleStyle} className={`rounded-2xl px-3 py-2 text-start text-xs sm:text-sm leading-relaxed ${bubbleClass}`}>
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
                    src={aiTyping.role_avatar}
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

      {/* Master Storyteller Drawer */}
      {isMaster && showMasterPanel && room.status === 'live' && (
        <div className="absolute inset-x-0 bottom-[4.5rem] z-40 max-h-[70dvh] overflow-y-auto rounded-t-2xl border-t border-white/10 bg-[#0f0b1a] p-3 text-xs space-y-3 shadow-[0_-20px_60px_-20px_rgba(0,0,0,0.9)] sm:static sm:z-auto sm:max-h-64 sm:rounded-none sm:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-amber-300">
              {t('room.studioBtn')}
            </span>
            <button
              type="button"
              onClick={() => setShowMasterPanel(false)}
              aria-label={t('common.close') || 'Close'}
              className="grid h-8 w-8 place-items-center rounded-lg bg-white/10 text-white hover:bg-white/20"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {room.primary_genre !== 'discussion' && (
              <>
                <input
                  value={sceneMood}
                  onChange={(e) => setSceneMood(e.target.value)}
                  placeholder={t('room.sceneMoodPlaceholder')}
                  className="flex-1 rounded-lg border border-white/10 bg-[#090612] px-2.5 py-1.5 text-white"
                />
                <button
                  onClick={() => apiFetch(`/api/rooms/${roomId}/scene`, { method: 'POST', body: JSON.stringify({ mood: sceneMood }) }).then(fetchRoom)}
                  className="rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white"
                >
                  {t('room.setScene')}
                </button>
              </>
            )}
            {Number(room.extension_minutes || 0) < 30 && (
              <button
                onClick={() => apiFetch(`/api/rooms/${roomId}/extend`, { method: 'POST', body: JSON.stringify({ minutes: 10 }) }).then(fetchRoom)}
                className="rounded-lg bg-amber-600 px-3 py-1.5 font-medium text-white"
              >
                {t('room.extendClimax')}
              </button>
            )}
            <input ref={fileInputRef} type="file" accept="image/*,video/*" onChange={handleMediaUpload} className="hidden" />
            <button
              onClick={() => mediaUploadsEnabled && fileInputRef.current?.click()}
              disabled={!mediaUploadsEnabled}
              title={mediaUploadsEnabled ? t('room.shareMedia') : t('room.mediaDisabled')}
              className={`flex items-center gap-1 rounded-lg px-3 py-1.5 font-medium ${mediaUploadsEnabled ? 'bg-fuchsia-600 text-white' : 'bg-slate-800 text-slate-300 cursor-not-allowed'}`}
            >
              <ImagePlus className="h-3.5 w-3.5" /> {mediaUploadsEnabled ? t('room.shareMedia') : 'Media Off (Beta)'}
            </button>
          </div>
          {uploadStatus && <div className="text-[11px] text-cyan-300">{uploadStatus}</div>}

          {room.theme?.polls?.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-slate-300">{t('room.launchPoll')}:</span>
              {room.theme.polls.map((tpl, idx) => (
                <button
                  key={idx}
                  onClick={() => handleLaunchTemplatePoll(tpl)}
                  className="rounded-lg border border-white/10 bg-[#090612] px-2 py-1 text-[11px] text-fuchsia-200 hover:border-fuchsia-400"
                >
                  {tpl.question.slice(0, 34)}...
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1 border-t border-white/10">
            <input
              value={endRecap}
              onChange={(e) => setEndRecap(e.target.value)}
              placeholder={t('room.recapPlaceholder')}
              className="flex-1 min-w-[140px] rounded-lg border border-white/10 bg-[#090612] px-2.5 py-1.5 text-white"
            />
            <input
              value={endCliffhanger}
              onChange={(e) => setEndCliffhanger(e.target.value)}
              placeholder={t('room.cliffhangerPlaceholder')}
              className="flex-1 min-w-[140px] rounded-lg border border-white/10 bg-[#090612] px-2.5 py-1.5 text-white"
            />
            <button
              onClick={() =>
                apiFetch(`/api/rooms/${roomId}/end`, {
                  method: 'POST',
                  body: JSON.stringify({
                    recap_summary: endRecap.trim() || t('room.defaultRecap'),
                    cliffhanger_text: endCliffhanger.trim() || t('room.defaultCliffhanger')
                  })
                }).then(fetchRoom)
              }
              className="rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white"
            >
              {t('room.endEpisode')}
            </button>
          </div>
        </div>
      )}

      {/* AI cast nudge: the character waits for the human, so the prompt sits
          outside the story feed instead of filling it with AI monologue. */}
      {aiNudge && room.status === 'live' && !previewExpired && (
        <div className="shrink-0 border-t border-fuchsia-400/25 bg-fuchsia-500/10 px-2.5 py-1.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setAiNudge(null);
                composerRef.current?.focus();
              }}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-fuchsia-400/30 bg-black/35 px-2.5 py-1.5 text-left text-[11px] font-medium text-fuchsia-100 transition hover:bg-black/50"
            >
              <BellRing className="h-3.5 w-3.5 shrink-0 text-fuchsia-300" />
              <span className="min-w-0 flex-1">
                {aiNudge.text ? aiNudge.text : t('room.aiNudge', { name: aiNudge.character_name || aiNudge.role_name || t('room.castLabel') })}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setAiNudge(null)}
              aria-label={t('common.close')}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Bottom Chat Input Bar */}
      {room.status === 'live' && (
        <div className="rw-glass-bar shrink-0 p-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:p-3">
          {error && <div className="mb-2 text-xs text-rose-400">{error}</div>}
          {mySeat?.is_muted ? (
            <div className="mb-2 flex items-center gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-100">
              <MicOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('room.mutedNotice')}</span>
            </div>
          ) : null}
          {mySeat ? (
            <form onSubmit={handleSendMessage} className="flex items-center gap-2">
              {isMaster && (
                <button
                  type="button"
                  onClick={() => setShowMasterPanel((s) => !s)}
                  className={`min-h-11 rounded-xl px-3 py-2.5 text-xs font-semibold ${
                    showMasterPanel ? 'bg-amber-500 text-black' : 'bg-white/10 text-amber-300'
                  }`}
                >
                  {t('room.studioBtn')}
                </button>
              )}
              <input
                ref={composerRef}
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                placeholder={t('room.speakAs', { name: mySeat.character_name_snapshot })}
                disabled={Boolean(mySeat.is_muted)}
                className="flex-1 rounded-xl border border-white/10 bg-[#090612] px-3.5 py-2.5 text-xs sm:text-sm text-white placeholder-slate-500 focus:border-fuchsia-500 focus:outline-none disabled:opacity-50"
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
              <button
                type="button"
                onClick={() => setShowCastGrid(true)}
                className="rw-btn rw-btn-quiet min-h-9 px-3 text-[11px] lg:hidden"
              >
                {room.primary_genre === 'discussion' ? t('room.seatsCtaDiscussion') : t('room.castLabel')}
              </button>
            </div>
          )}
        </div>
      )}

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
            className="max-h-[85dvh] w-full overflow-y-auto rounded-t-3xl border border-white/12 bg-[#0f0b1a]/95 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl backdrop-blur-2xl sm:max-w-md sm:rounded-2xl sm:pb-4"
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
            className="w-full rounded-t-3xl border border-white/12 bg-[#0f0b1a]/95 p-5 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl backdrop-blur-2xl sm:max-w-sm sm:rounded-2xl sm:pb-5"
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

      {/* Free Cast Join Modal */}
      {selectedSeatForFreeJoin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 p-4">
          <div
            ref={freeJoinDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="free-join-dialog-title"
            tabIndex={-1}
            className="max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-2xl border border-white/12 bg-[#0f0b1a]/85 p-4 space-y-3 backdrop-blur-2xl"
          >
            <h3 id="free-join-dialog-title" className="font-semibold text-white">{t('room.joinAsRole', { role: selectedSeatForFreeJoin.role_title || selectedSeatForFreeJoin.role_name })}</h3>
            {['male', 'female'].includes(selectedSeatForFreeJoin.role_gender) ? (
              <p className="text-[11px] text-cyan-200/80">
                {t('room.roleGenderOnly', { gender: selectedSeatForFreeJoin.role_gender })}
              </p>
            ) : null}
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
                {t('theme.enterRoom')}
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
            className="max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-2xl border border-white/12 bg-[#0f0b1a]/85 p-4 space-y-3 backdrop-blur-2xl"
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
            className="max-h-[80dvh] w-full overflow-y-auto rounded-t-3xl border border-white/12 bg-[#0f0b1a]/95 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl backdrop-blur-2xl sm:max-w-lg sm:rounded-2xl sm:pb-4"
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
        }}
        initialUserId={sideChatWith}
        eventRef={sideChatEventRef}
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
