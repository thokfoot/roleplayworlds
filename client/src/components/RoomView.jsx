import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Bot, CheckCircle2, ChevronDown, Clock, Crown, Eye, Flag, ImagePlus,
  Languages, LoaderCircle, Lock, MicOff, Send, ShieldBan, Sparkles, Vote
} from 'lucide-react';
import { apiFetch, connectRoomSocket } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { WatermarkedMedia } from './WatermarkedMedia';
import { CheckoutModal } from './CheckoutModal';
import { useDialogA11y } from '../hooks/useDialogA11y.js';

function formatCountdown(targetIso) {
  if (!targetIso) return '00:00';
  const diff = Math.max(0, Math.floor((new Date(targetIso).getTime() - Date.now()) / 1000));
  const mins = String(Math.floor(diff / 60)).padStart(2, '0');
  const secs = String(diff % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function getOriginalLangTag(text) {
  if (/[\u0900-\u097F]/.test(String(text || ''))) return 'हिंदी · Original';
  return 'Original';
}

function cleanRoleplayName(name) {
  return String(name || '')
    .replace(/^AI:\s*/i, '')
    .replace(/^\*\s*/, '')
    .replace(/\s*\*$/, '')
    .trim();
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

export function RoomView({ roomId, currentUser, characters, paymentsEnabled = false, mediaUploadsEnabled = false, onBack, onOpenReport, onRequireAuth }) {
  const { t, formatCurrency, formatNumber, appLanguage, locale } = useI18n();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [messageText, setMessageText] = useState('');
  const [sending, setSending] = useState(false);
  const [timerLabel, setTimerLabel] = useState('--:--');
  const [previewSecs, setPreviewSecs] = useState(null);
  const [checkoutInfo, setCheckoutInfo] = useState(null);
  const [showMasterPanel, setShowMasterPanel] = useState(false);
  const [showCastGrid, setShowCastGrid] = useState(false);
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
  const [autoTranslate, setAutoTranslate] = useState(false);
  const [translationStatus, setTranslationStatus] = useState('');
  const [translationBusy, setTranslationBusy] = useState(false);
  const [translatedMessages, setTranslatedMessages] = useState({});
  const [originalMessageIds, setOriginalMessageIds] = useState(() => new Set());
  const freeJoinDialogRef = useDialogA11y(Boolean(selectedSeatForFreeJoin), () => setSelectedSeatForFreeJoin(null));
  const aiFillDialogRef = useDialogA11y(Boolean(selectedSeatForAiFill), () => setSelectedSeatForAiFill(null));

  const chatContainerRef = useRef(null);
  const fileInputRef = useRef(null);
  const translationCacheRef = useRef(new Set());
  const translationRunRef = useRef(0);
  const targetLanguage = appLanguage.split('-')[0].toLowerCase();
  const viewerState = data?.viewer_state || {};
  const socketEligible = Boolean(
    currentUser
    && data?.room?.status === 'live'
    && (viewerState.is_master || viewerState.seat || ['preview', 'paid'].includes(viewerState.spectator?.status))
    && viewerState.preview_seconds_remaining !== 0
  );

  const fetchRoom = useCallback(async () => {
    try {
      const res = await apiFetch(`/api/rooms/${roomId}`);
      setData(res);
      setSceneMood(res.room.active_scene_mood || '');
      setPreviewSecs(res.viewer_state?.preview_seconds_remaining ?? null);
      setError('');
    } catch (err) {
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
        }
        setData((prev) => {
          if (!prev) return prev;
          if (prev.messages.some((m) => m.id === evt.payload.id)) return prev;
          return { ...prev, messages: [...prev.messages, evt.payload] };
        });
      } else if (evt.type === 'ai_typing') {
        if (evt.payload?.is_typing) {
          setAiTyping(evt.payload);
        } else {
          setAiTyping(null);
        }
      } else if (evt.type === 'room_updated') {
        fetchRoom();
      } else if (evt.type === 'connection_error') {
        setError(evt.payload?.error || 'Room connection failed.');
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
    if (!autoTranslate || !data?.messages?.length) {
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
          setTranslationStatus(message);
          setTranslationBusy(false);
        }
      });

    return () => {
      cancelled = true;
      if (runId === translationRunRef.current) translationRunRef.current += 1;
    };
  }, [autoTranslate, data?.messages, locale.label, roomId, t, targetLanguage]);

  function toggleChatTranslation() {
    if (autoTranslate) {
      setAutoTranslate(false);
      setTranslationStatus('');
      setTranslationBusy(false);
      return;
    }
    if (!currentUser) {
      onRequireAuth?.();
      return;
    }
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
      if (seat.occupant_type === 'empty') {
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

    if (data.room.cast_price_inr === 0 || hasCompCastPass) {
      const firstChar = characters[0];
      setSelectedSeatForFreeJoin(seat);
      setFreeJoinCharId(firstChar?.id || '');
      setFreeJoinCharName(firstChar?.name || currentUser.display_name || '');
    } else if (!paymentsEnabled) {
      setError('Paid cast tickets are disabled during closed beta. Ask an Admin for a free Room Pass or join a free room.');
    } else {
      setCheckoutInfo({
        roomId,
        purchaseType: 'cast_seat',
        seatNumber: seat.seat_number,
        roleName: seat.role_name,
        priceInr: data.room.cast_price_inr
      });
    }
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
      fetchRoom();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleVote(pollId, optionIndex) {
    if (!currentUser) return onRequireAuth();
    try {
      await apiFetch(`/api/rooms/${roomId}/polls/${pollId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ option_index: optionIndex })
      });
      fetchRoom();
    } catch (err) {
      setError(err.message);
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
  if (!data) return <div className="p-8 text-center text-sm text-rose-400">{error || t('room.unavailable')}</div>;

  const { room, messages, polls, pending_spectators: pendingSpectators } = data;
  const activePoll = polls.find((p) => p.is_active);
  const previewCountdown = previewSecs !== null
    ? `${Math.floor(previewSecs / 60)}:${String(previewSecs % 60).padStart(2, '0')}`
    : '';

  return (
    <div className="relative flex min-h-[calc(100dvh-5rem)] flex-col overflow-hidden rounded-none border border-white/10 bg-[#090612]/80 shadow-[0_40px_120px_-70px_rgba(0,0,0,0.95)] backdrop-blur-xl sm:rounded-3xl lg:h-[calc(100dvh-5rem)] lg:min-h-0">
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
        <div className="relative flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <button onClick={onBack} aria-label={t('common.back')} className="min-h-11 min-w-11 shrink-0 rounded-xl bg-black/40 p-2 text-white hover:bg-black/60">
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="whitespace-nowrap rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-fuchsia-200">
                  {room.theme?.category}
                </span>
                <span className="whitespace-nowrap font-mono text-[10px] text-white/70">{room.code}</span>
              </div>
              <h2 className="line-clamp-2 break-words text-base font-bold leading-snug text-white">{room.title}</h2>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-white/80">
                <span>{t('room.sceneLabel', { mood: room.active_scene_mood })}</span>
                <span>•</span>
                <span className="flex items-center gap-1">
                  <Eye className="h-3 w-3" /> {t('room.watchingCount', { count: room.spectator_count })}
                </span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 self-end sm:self-auto">
            <div className="flex min-h-10 items-center gap-1 rounded-xl bg-black/50 px-2.5 py-1.5 font-mono text-xs font-semibold text-amber-300">
              <Clock className="h-3.5 w-3.5" />
              {room.status === 'live' ? timerLabel : t('room.endedBadge')}
            </div>
            {currentUser && !isMaster && (
              <button
                onClick={handleToggleFollow}
                className={`min-h-10 rounded-xl px-2.5 py-1.5 text-xs font-medium ${
                  data.viewer_state.is_following_master
                    ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30'
                    : 'bg-white/15 text-white hover:bg-white/25'
                }`}
              >
                {data.viewer_state.is_following_master ? t('room.following') : t('room.followPlus')}
              </button>
            )}
            {currentUser && (
              <button
                onClick={() =>
                  onOpenReport({
                    entityType: 'room',
                    entityId: room.id,
                    roomId: room.id,
                    userId: room.master_user_id,
                    label: `${t('room.reportTargetPrefix')}: ${room.title}`
                  })
                }
                title={t('room.reportRoom')}
                aria-label={t('room.reportRoom')}
                className="min-h-11 min-w-11 rounded-xl bg-black/40 p-2 text-rose-300 hover:bg-rose-600 hover:text-white"
              >
                <Flag className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* phone: cast strip + expander */}
        <div className="relative mt-3 flex items-center justify-between gap-3 lg:hidden">
          <div className="flex items-center gap-1.5">
            {room.seats.map((seat) => (
              <img
                key={seat.id}
                src={seat.character_avatar_snapshot || seat.role_avatar}
                alt=""
                className={`h-7 w-7 rounded-full object-cover ${
                  seat.occupant_type === 'master'
                    ? 'ring-2 ring-amber-400'
                    : seat.occupant_type === 'empty'
                    ? 'opacity-50 grayscale ring-1 ring-white/20'
                    : 'ring-1 ring-fuchsia-400/60'
                }`}
              />
            ))}
            <span className="ml-1 text-[10px] font-semibold text-white/70">
              {room.seats.filter((seat) => seat.occupant_type !== 'empty').length}/{room.seat_capacity || 6}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowCastGrid((value) => !value)}
            aria-expanded={showCastGrid}
            className="rw-btn rw-btn-quiet min-h-9 gap-1.5 px-3 text-[11px]"
          >
            {t('room.castLabel')}
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showCastGrid ? 'rotate-180' : ''}`} />
          </button>
        </div>

        {/* 6-Seat Uniform Visual Character Stage (1 Master + 5 Unique Roles) */}
        <div className={`relative mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6 ${showCastGrid ? '' : 'hidden lg:grid'}`}>
          {room.seats.map((seat) => {
            const isEmpty = seat.occupant_type === 'empty';
            const isAi = seat.occupant_type === 'ai_npc';
            const isSeatMaster = seat.occupant_type === 'master';
            const isParticipant = seat.occupant_type === 'participant';
            const isSelf = currentUser && seat.user_id === currentUser.id;
            const avatar = seat.character_avatar_snapshot || seat.role_avatar;
            const canClickSeat = isMaster ? (isEmpty || isAi) : (!mySeat && (isEmpty || isAi));

            const roleBadgeLabel = isSeatMaster
              ? t('room.roleMaster')
              : (isParticipant || isAi)
              ? t('room.roleParticipant')
              : t('room.roleAvailable');

            const roleBadgeStyle = isSeatMaster
              ? 'bg-amber-500/20 text-amber-200 border-amber-400/40'
              : (isParticipant || isAi)
              ? 'bg-fuchsia-500/20 text-fuchsia-200 border-fuchsia-400/40'
              : 'bg-emerald-500/15 text-emerald-200 border-emerald-400/35';

            const ringStyle = isSeatMaster
              ? 'ring-2 ring-amber-400'
              : (isParticipant || isAi)
              ? 'ring-2 ring-fuchsia-400'
              : 'ring-1 ring-white/25 opacity-60 grayscale';

            return (
              <div
                key={seat.id}
                onClick={() => canClickSeat && handleSeatClick(seat)}
                role={canClickSeat ? 'button' : undefined}
                tabIndex={canClickSeat ? 0 : undefined}
                aria-label={canClickSeat ? `${seat.role_name}, ${isEmpty ? t('room.roleAvailable') : t('room.roleParticipant')}` : undefined}
                onKeyDown={(event) => {
                  if (canClickSeat && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault();
                    handleSeatClick(seat);
                  }
                }}
                className={`relative flex min-w-0 flex-col rounded-xl border bg-white/[0.015] p-2 text-left backdrop-blur-md transition hover:shadow-[0_18px_40px_-26px_rgba(0,0,0,0.9)] sm:rounded-2xl sm:p-2.5 sm:text-center ${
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
                <div className="mb-1 flex w-full items-center justify-between gap-1">
                  <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider ${roleBadgeStyle}`}>
                    {isSeatMaster && <Crown className="h-2.5 w-2.5" />}
                    {roleBadgeLabel}
                  </span>
                  <span className={`text-[9px] font-medium ${isEmpty ? 'text-emerald-300' : 'text-slate-300'}`}>
                    {isEmpty ? 'Open' : t('room.statusOccupied')}
                  </span>
                </div>

                <div className="flex min-w-0 items-center gap-2 sm:flex-col">
                  <div className="relative my-0 shrink-0 sm:my-0.5">
                    <img
                      src={avatar}
                      alt={seat.role_name}
                      className={`h-10 w-10 rounded-full bg-slate-800 object-cover sm:h-12 sm:w-12 ${ringStyle}`}
                    />
                    {isSeatMaster && (
                      <span className="absolute -right-1 -bottom-0.5 rounded-full bg-amber-400 p-0.5 text-black shadow" title={t('room.storyMasterTitle')}>
                        <Crown className="h-2.5 w-2.5" />
                      </span>
                    )}
                    {String(avatar || '').startsWith('/generated/') && !isSeatMaster ? (
                      <span className="absolute -right-1 -top-1 rounded-full border border-cyan-200/50 bg-cyan-500 px-1 py-px text-[7px] font-extrabold leading-none text-black shadow" title="AI-generated character portrait">
                        AI
                      </span>
                    ) : null}
                    {Boolean(seat.is_muted) && (
                      <span className="absolute -left-1 -bottom-0.5 rounded-full bg-rose-600 p-0.5 text-white shadow">
                        <MicOff className="h-2.5 w-2.5" />
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1 sm:mt-1.5 sm:w-full">
                    <div className="line-clamp-2 break-words text-[11px] font-bold leading-tight text-white sm:text-xs">
                      {isEmpty
                        ? seat.role_name
                        : (cleanRoleplayName(seat.character_name_snapshot) || seat.role_name)}
                    </div>
                    <div className="mt-0.5 line-clamp-2 break-words text-[9px] leading-tight text-slate-300 sm:text-[10px]">
                      {isEmpty
                        ? isMaster
                          ? (
                            <span className="inline-block rounded-md border border-cyan-400/35 bg-cyan-500/15 px-1.5 py-0.5 font-semibold text-cyan-200 sm:px-2">
                              {t('room.addAiBtn')}
                            </span>
                          )
                          : hasCompCastPass
                          ? <span className="text-emerald-300 font-semibold">{t('room.vipPassShort')}</span>
                          : room.cast_price_inr === 0
                          ? <span className="text-emerald-300 font-semibold">{t('room.joinFree')}</span>
                          : !paymentsEnabled
                          ? <span className="text-amber-200/90 font-medium">{t('room.betaPassRequired')}</span>
                          : t('room.joinFormattedPrice', { price: formatCurrency(room.cast_price_inr) })
                        : isAi
                        ? <span className="text-cyan-200 font-medium">*{seat.role_name}</span>
                        : seat.role_name}
                    </div>
                  </div>
                </div>

                {isMaster && isParticipant && (
                  <div className="mt-1 flex gap-1" onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={() => apiFetch(`/api/rooms/${roomId}/moderation/mute`, { method: 'POST', body: JSON.stringify({ user_id: seat.user_id }) }).then(fetchRoom)}
                      className="rounded-md bg-white/10 px-2 py-0.5 text-[9px] font-semibold text-amber-200 hover:bg-amber-500/30"
                    >
                      {seat.is_muted ? t('room.unmute') : t('safety.mute')}
                    </button>
                    <button
                      onClick={() => apiFetch(`/api/rooms/${roomId}/moderation/kick`, { method: 'POST', body: JSON.stringify({ user_id: seat.user_id }) }).then(fetchRoom)}
                      className="rounded-md bg-rose-500/20 px-2 py-0.5 text-[9px] font-semibold text-rose-200 hover:bg-rose-500/40"
                    >
                      {t('room.kick')}
                    </button>
                  </div>
                )}

                {isMaster && isAi && (
                  <div className="mt-1.5">
                    <span className="inline-block rounded-md border border-cyan-400/30 bg-[#090612]/70 px-2 py-0.5 text-[9px] font-semibold text-cyan-200">
                      {t('room.removeAiBtn')}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Spectator / Private Access Banner */}
      {!isMaster && !mySeat && room.status === 'live' && (
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-indigo-950/70 px-4 py-2 text-xs">
          {mySpectator?.status === 'paid' ? (
            <span className="flex items-center gap-1.5 text-emerald-300">
              <CheckCircle2 className="h-4 w-4" />
              {mySpectator?.comp_pass ? 'VIP Pass Active — Unlimited Spectator & Poll Access' : t('room.accessApproved')}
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
                  Closed Beta • Paid passes disabled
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
      {activePoll && !previewExpired && (() => {
        const sumVotes = activePoll.counts.reduce((a, b) => a + b, 0);
        const denom = sumVotes || 1;
        return (
          <div className="shrink-0 border-b border-white/10 bg-gradient-to-r from-[#170b2b] via-[#121029] to-[#0c162b] px-4 py-3.5">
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
            </div>
          </div>
        );
      })()}

      {/* Main Live Chat / Preview Lock / Episode Ending */}
      <div ref={chatContainerRef} className="relative min-h-[52dvh] flex-1 overflow-y-auto p-3 sm:p-4 space-y-3 lg:min-h-0">
        {room.status === 'ended' && (
          <div className="mb-3 rounded-2xl border border-fuchsia-500/40 bg-gradient-to-br from-fuchsia-950/70 to-indigo-950/70 p-4 space-y-2">
            <div className="flex items-center gap-2 text-fuchsia-300 font-semibold text-sm">
              <Sparkles className="h-4 w-4" /> {t('room.episodeRecapTitle')}
            </div>
            <p className="text-xs text-slate-200">{room.recap_summary}</p>
            <p className="rounded-xl bg-black/40 p-2.5 text-xs italic text-amber-200">
              {t('room.cliffhangerLabel')}: {room.cliffhanger_text}
            </p>
            {currentUser && !isMaster && (
              <button onClick={handleToggleFollow} className="rounded-xl bg-fuchsia-600 px-4 py-2 text-xs font-semibold text-white">
                {data.viewer_state.is_following_master ? t('room.followingPart2') : t('room.followPart2')}
              </button>
            )}
          </div>
        )}

        {room.status === 'live' && !previewExpired && (
          <div className="mb-3 rounded-xl border border-white/10 bg-[#090612]/70 px-3 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <Languages className="h-4 w-4 shrink-0 text-fuchsia-300" />
                <span className="truncate text-xs font-medium text-slate-200">
                  {autoTranslate
                    ? t('room.translationOn', { language: locale.label })
                    : t('room.translateTo', { language: locale.label })}
                </span>
              </div>
              <button
                type="button"
                onClick={toggleChatTranslation}
                aria-pressed={autoTranslate}
                className={`min-h-9 shrink-0 rounded-lg px-3 text-xs font-semibold ${
                  autoTranslate
                    ? 'border border-fuchsia-400/40 bg-fuchsia-500/15 text-fuchsia-200'
                    : 'bg-fuchsia-600 text-white hover:bg-fuchsia-500'
                }`}
              >
                {autoTranslate ? t('room.translationOff') : t('room.translationEnable')}
              </button>
            </div>
            <p className="mt-1.5 text-[10px] leading-relaxed text-slate-300">
              {t('room.translationDisclosure')}
            </p>
            {(translationBusy || translationStatus) && (
              <div className="mt-2 flex items-center gap-1.5 text-[10px] text-slate-300" role="status">
                {translationBusy && <LoaderCircle className="h-3 w-3 animate-spin" />}
                <span>{translationStatus}</span>
              </div>
            )}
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
                  Paid Spectator Passes are disabled during closed beta. Ask an Admin for a free Room Pass.
                </div>
              )
            )}
          </div>
        ) : messages.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-300">{t('room.noMessages')}</div>
        ) : (
          <div className="space-y-3">
            {messages.map((m) => {
              const isSystem = m.sender_type === 'system';
              const isAiMsg = m.sender_type === 'ai_npc';
              const isMasterMsg = m.sender_type === 'master';
              const isMe = currentUser && m.sender_user_id === currentUser.id;
              const translation = translatedMessages[`${targetLanguage}:${m.id}`];
              const showOriginal = !autoTranslate || originalMessageIds.has(m.id) || !translation;
              const messageContent = isAiMsg
                ? String(showOriginal ? m.content : translation.text || '').replace(/^\[AI Character\]\s*/i, '')
                : showOriginal ? m.content : translation.text;

              if (isSystem) {
                return (
                  <div key={m.id} className="text-center text-[11px] text-fuchsia-300/80 italic py-1">
                    — {m.content} —
                  </div>
                );
              }

              const avatarRing = isMasterMsg
                ? 'ring-2 ring-amber-400/70'
                : isAiMsg
                ? 'ring-2 ring-cyan-400/70'
                : 'ring-1 ring-fuchsia-400/50';

              const bubbleClass = isMe
                ? 'bg-fuchsia-600/25 border border-fuchsia-400/40 text-white'
                : isMasterMsg
                ? 'bg-amber-500/15 border border-amber-400/35 text-amber-50'
                : isAiMsg
                ? 'bg-cyan-500/15 border border-cyan-400/35 text-cyan-50'
                : 'bg-[#0f0b1a]/95 border border-white/10 text-ivory';

              return (
                <div key={m.id} className={`flex items-start gap-2.5 ${isMe ? 'flex-row-reverse' : ''}`}>
                  <div className="relative shrink-0">
                    <img
                      src={m.character_avatar_snapshot}
                      alt={m.character_name_snapshot}
                      className={`h-9 w-9 rounded-full bg-slate-800 object-cover ${avatarRing}`}
                    />
                    {isMasterMsg && (
                      <span className="absolute -right-0.5 -bottom-0.5 rounded-full bg-amber-400 p-0.5 text-black shadow">
                        <Crown className="h-2.5 w-2.5" />
                      </span>
                    )}
                  </div>

                  <div className={`max-w-[82%] space-y-1 ${isMe ? 'items-end text-right' : ''}`}>
                    <div className={`flex flex-wrap items-center gap-1.5 text-[11px] ${isMe ? 'justify-end' : ''}`}>
                      <span className="font-semibold text-white">
                        {isAiMsg ? cleanRoleplayName(m.character_name_snapshot) : m.character_name_snapshot}
                      </span>
                      <span
                        className={`rounded-md border px-1.5 py-0.5 text-[9px] font-semibold ${
                          isMasterMsg
                            ? 'border-amber-400/35 bg-amber-500/15 text-amber-200'
                            : 'border-white/10 bg-white/10 text-fuchsia-200'
                        }`}
                      >
                        {isAiMsg ? `*${m.role_name_snapshot}` : m.role_name_snapshot}
                      </span>
                      <span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[9px] text-slate-300">
                        {getOriginalLangTag(m.content)}
                      </span>
                      {currentUser && !isMe && m.sender_user_id && (
                        <span className="inline-flex items-center gap-1 ml-1">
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

                    <div className={`rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed ${bubbleClass}`}>
                      {messageContent}
                      {autoTranslate && translation && (
                        <button
                          type="button"
                          onClick={() => toggleMessageOriginal(m.id)}
                          className={`mt-2 block text-[10px] font-medium underline underline-offset-2 ${
                            isMe ? 'ml-auto text-fuchsia-200' : 'text-slate-300'
                          }`}
                        >
                          {showOriginal ? t('room.showTranslation') : t('room.showOriginal')}
                        </button>
                      )}
                      {m.media && (
                        <div className="mt-2">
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
                    className="h-8 w-8 rounded-full bg-slate-800 object-cover ring-2 ring-cyan-400/70"
                  />
                )}
                <div className="inline-flex items-center gap-2 rounded-2xl border border-cyan-400/30 bg-cyan-500/10 px-3.5 py-2 text-xs text-cyan-100">
                  <span className="font-semibold">{cleanRoleplayName(aiTyping.character_name || aiTyping.role_name)}</span>
                  <span className="text-[10px] text-cyan-200/80">(*{aiTyping.role_name})</span>
                  <span className="text-cyan-200/80">is typing</span>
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
        <div className="shrink-0 border-t border-white/10 bg-[#0f0b1a] p-3 text-xs space-y-3 max-h-64 overflow-y-auto">
          <div className="flex flex-wrap items-center gap-2">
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
            {!room.extension_used && (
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
              title={mediaUploadsEnabled ? t('room.shareMedia') : 'Media uploads disabled during closed beta'}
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
                  body: JSON.stringify({ recap_summary: endRecap, cliffhanger_text: endCliffhanger })
                }).then(fetchRoom)
              }
              className="rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white"
            >
              {t('room.endEpisode')}
            </button>
          </div>
        </div>
      )}

      {/* Bottom Chat Input Bar */}
      {room.status === 'live' && (
        <div className="rw-glass-bar shrink-0 p-2.5 sm:p-3">
          {error && <div className="mb-2 text-xs text-rose-400">{error}</div>}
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
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                placeholder={t('room.speakAs', { name: mySeat.character_name_snapshot })}
                className="flex-1 rounded-xl border border-white/10 bg-[#090612] px-3.5 py-2.5 text-xs sm:text-sm text-white placeholder-slate-500 focus:border-fuchsia-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={sending || !messageText.trim()}
                aria-label={t('room.send')}
                className="grid min-h-11 min-w-11 place-items-center rounded-full bg-gradient-to-br from-fuchsia-500 to-indigo-600 p-2.5 text-white shadow-[0_10px_24px_-10px_rgba(217,70,239,0.9)] transition hover:brightness-110 hover:shadow-[0_14px_30px_-10px_rgba(217,70,239,1)] disabled:opacity-40"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          ) : (
            <div className="flex items-center justify-between text-xs text-slate-300 px-1">
              <span>{t('room.spectatingHint')}</span>
            </div>
          )}
        </div>
      )}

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
            <h3 id="free-join-dialog-title" className="font-semibold text-white">{t('room.joinAsRole', { role: selectedSeatForFreeJoin.role_name })}</h3>
            <div>
              <label htmlFor="free-join-character-name" className="mb-1 block text-xs text-slate-300">Your Name in this Story</label>
              <input
                id="free-join-character-name"
                data-dialog-initial-focus
                value={freeJoinCharName}
                onChange={(e) => setFreeJoinCharName(e.target.value)}
                maxLength={40}
                placeholder="e.g. Neha, Arjun..."
                className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label htmlFor="free-join-character" className="mb-1 block text-xs text-slate-300">Character Passport Avatar</label>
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
            <h3 id="ai-fill-dialog-title" className="font-semibold text-white">Add {selectedSeatForAiFill.role_name}</h3>
            <div>
              <label htmlFor="ai-fill-character-name" className="mb-1 block text-xs text-slate-300">Character Name</label>
              <input
                id="ai-fill-character-name"
                data-dialog-initial-focus
                value={aiFillName}
                onChange={(e) => setAiFillName(e.target.value)}
                maxLength={40}
                placeholder="e.g. Sumit"
                className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2 text-sm text-white"
              />
              <p className="mt-1 text-[11px] text-slate-300">
                Appears as <strong>{aiFillName.trim() || defaultAiNameForRole(selectedSeatForAiFill.role_name, selectedSeatForAiFill.seat_number)}</strong> / <span className="text-cyan-300">*{selectedSeatForAiFill.role_name}</span>
              </p>
            </div>
            <div className="flex gap-2">
              <button onClick={() => setSelectedSeatForAiFill(null)} className="flex-1 rounded-xl border border-white/10 py-2 text-xs">
                {t('common.cancel')}
              </button>
              <button onClick={confirmAiFill} className="flex-1 rounded-xl bg-cyan-600 py-2 text-xs font-semibold text-white hover:bg-cyan-500">
                Add to Story
              </button>
            </div>
          </div>
        </div>
      )}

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
