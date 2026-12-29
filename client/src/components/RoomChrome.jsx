import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { imgUrl } from '../lib/art.js';
import { assignedRoleGender } from '../lib/roleGender.js';
import {
  ArrowLeft, BellRing, Bot, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock, Copy, Flag, Languages, MessagesSquare,
  Mic, MicOff, Plus, ScrollText, Share2, Users, Volume2, VolumeX, X
} from 'lucide-react';

// The moods of a live chat, in the order the chips show them.
export const CHAT_MOODS = ['normal', 'horror', 'romantic', 'nasty', 'serious', 'quarrel', 'religious', 'poetic'];

export function moodLabel(t, mood) {
  const key = CHAT_MOODS.includes(mood) ? mood : 'normal';
  return t(`room.mood.${key}`);
}

/** Round portrait with initials when the art is missing. */
function RoundAvatar({ src, label, ring = 'ring-1 ring-white/25', className = 'h-10 w-10', blurred = false, shape = 'rounded-full', style = undefined }) {
  const [broken, setBroken] = useState(false);
  const initials = (String(label || '?').split(/[·*]/).pop() || '?')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join('') || '?';
  const blurClass = blurred ? 'scale-110 blur-[5px]' : '';
  if (!src || broken) {
    return (
      <span style={style} className={`grid shrink-0 place-items-center ${shape} bg-gradient-to-br from-fuchsia-600/50 to-indigo-700/60 text-[11px] font-bold text-white ${ring} ${className} ${blurClass}`}>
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
      className={`shrink-0 ${shape} bg-slate-800 object-cover ${ring} ${className} ${blurClass}`}
    />
  );
}

/**
 * The mood of the chat, switched from inside the conversation at any time.
 * Everyone sees the current mood; the Master and seated players can change it.
 */
export function MoodBar({ t, mood, canChange, busy, onChange }) {
  const current = CHAT_MOODS.includes(mood) ? mood : 'normal';
  return (
    <div className="relative shrink-0 border-t border-white/10 bg-[#0b0714]/95">
      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto px-3 py-1.5 pr-8 sm:py-2">
        <span className="hidden shrink-0 pr-0.5 text-[9px] font-bold uppercase tracking-[0.14em] text-slate-400 sm:inline">
          {t('room.moodLabel')}
        </span>
        {CHAT_MOODS.map((value) => {
          const active = current === value;
          return (
            <button
              key={value}
              type="button"
              onClick={() => onChange(value)}
              disabled={!canChange || busy}
              aria-pressed={active}
              title={canChange ? t('room.moodChangeHint') : t('room.moodReadOnly')}
              className={`min-h-9 shrink-0 rounded-full border px-3 text-[11px] font-semibold transition active:scale-95 ${
                active
                  ? 'border-fuchsia-400/80 bg-gradient-to-r from-fuchsia-500/40 to-indigo-500/30 text-white shadow-[0_0_14px_-4px_rgba(217,70,239,0.9)]'
                  : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/10'
              } ${canChange ? '' : 'opacity-70'}`}
            >
              {moodLabel(t, value)}
            </button>
          );
        })}
      </div>
      <div className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-[#0b0714] to-transparent" aria-hidden="true" />
    </div>
  );
}

/**
 * Room chrome: a slim header that hides itself while people read the chat, a
 * left menu drawer that keeps every option one tap away, a cast bubble that
 * slides the cast in as round portraits, and the mood strip.
 */
export function RoomChrome({
  t,
  title,
  timerLabel,
  isLive,
  isMaster,
  mySeat,
  currentUser,
  previewExpired,
  autoPilotOn,
  autopilotBusy,
  aiCastOn,
  translationMatters,
  autoTranslate,
  localeLabel,
  seats = [],
  masterUserId,
  storyOptions = [],
  storyKey,
  storyLocked,
  isDiscussion = false,
  showMood = false,
  mood = 'normal',
  moodBusy = false,
  onMoodChange,
  ambientLabel = '',
  ambientOn = false,
  onToggleAmbient,
  viewerSeated = false,
  joinPrompt = false,
  openRailNonce = 0,
  onBack,
  onOpenSummary,
  onToggleAutoPilot,
  onOpenSideChat,
  sideChatBuzz = null,
  onToggleFollow,
  isFollowing,
  onOpenAiPanel,
  onSeatPress,
  onTakeOverSeat,
  onSeatChat,
  onMuteSeat,
  onKickSeat,
  onToggleSeatReply,
  replyBusySeat = null,
  onReport,
  onToggleTranslate,
  onStorySelect,
  onRailChange,
  topOpen = false,
  onTopOpenChange = null,
  chatRef = null,
  shareUrl = ''
}) {
  const [openSeatId, setOpenSeatId] = useState(null);
  // Bounds of the chat area, so the open cast rail spans the chat height.
  const [railBox, setRailBox] = useState(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [muteBusy, setMuteBusy] = useState(false);
  async function muteSeat(seat) {
    if (muteBusy) return;
    setMuteBusy(true);
    try { await onMuteSeat?.(seat); } finally { setMuteBusy(false); }
  }
  async function copyShareLink() {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(shareUrl);
      else throw new Error('no clipboard');
    } catch {
      const input = document.createElement('textarea');
      input.value = shareUrl;
      input.setAttribute('readonly', '');
      input.style.position = 'fixed';
      input.style.opacity = '0';
      document.body.appendChild(input);
      input.select();
      try { document.execCommand('copy'); } catch { /* link stays in the field for manual copy */ }
      document.body.removeChild(input);
    }
    setShareCopied(true);
    setTimeout(() => setShareCopied(false), 2000);
  }
  const [railOpen, setRailOpen] = useState(false);
  useEffect(() => {
    if (openRailNonce > 0) setRailOpen(true);
  }, [openRailNonce]);
  const railTimer = useRef(null);
  const railRef = useRef(null);
  const closeRail = () => { setRailOpen(false); setOpenSeatId(null); };
  // The rail hides after 10 s without a tap inside it, so there is time to
  // read a card and pick a seat while the AI cast keeps chatting.
  const keepRailOpen = () => {
    clearTimeout(railTimer.current);
    railTimer.current = setTimeout(closeRail, 10000);
  };
  useEffect(() => {
    if (!railOpen) { clearTimeout(railTimer.current); return undefined; }
    keepRailOpen();
    return () => clearTimeout(railTimer.current);
  }, [railOpen]);
  // A tap anywhere outside the rail closes it at once.
  useEffect(() => {
    if (!railOpen) return undefined;
    const onDown = (event) => {
      if (railRef.current && !railRef.current.contains(event.target)) closeRail();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [railOpen]);

  // Mood panel: same idea as the two arrows. It opens from the right-bottom
  // arrow, and hides after 10 s without a tap or on a tap outside.
  const [moodOpen, setMoodOpen] = useState(false);
  const moodPanelRef = useRef(null);
  const moodTimer = useRef(null);
  const keepMoodOpen = () => {
    clearTimeout(moodTimer.current);
    moodTimer.current = setTimeout(() => setMoodOpen(false), 10000);
  };
  useEffect(() => {
    if (!moodOpen) { clearTimeout(moodTimer.current); return undefined; }
    keepMoodOpen();
    return () => clearTimeout(moodTimer.current);
  }, [moodOpen]);
  useEffect(() => {
    if (!moodOpen) return undefined;
    const onDown = (event) => {
      if (moodPanelRef.current && !moodPanelRef.current.contains(event.target)) setMoodOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [moodOpen]);
  useEffect(() => {
    if (!showMood) setMoodOpen(false);
  }, [showMood]);
  const currentMood = CHAT_MOODS.includes(mood) ? mood : 'normal';
  // A visitor who has not taken a seat yet picks a free character first.
  // Only roles whose gender matches the viewer's profile gender are offered.
  const myGender = String(currentUser?.gender || '').toLowerCase();
  const roleFitsGender = (seat) => {
    const roleGender = assignedRoleGender({
      gender: seat?.role_gender,
      name: seat?.role_name,
      title: seat?.role_title
    }, Math.max(0, Number(seat?.seat_number || 2) - 2));
    if (!['male', 'female'].includes(roleGender)) return true;
    if (!currentUser) return true;
    return roleGender === myGender;
  };
  const isOpenSeat = (seat) => seat.occupant_type === 'empty' || seat.occupant_type === 'ai_npc';
  const visitorChoosing = !isMaster && !mySeat && isLive && !previewExpired;
  // A watching visitor sees every character role, with a clear Available or
  // Taken label, so the whole cast is visible and no role looks missing.
  const shownSeats = visitorChoosing
    ? seats.filter((seat) => seat.seat_number > 1)
    : seats;
  // Measure the chat area while the rail is open. The rail then stretches
  // from the top to the bottom of the chat, not as a small floating column.
  useEffect(() => {
    const el = chatRef?.current;
    if (!railOpen || !el) { setRailBox(null); return undefined; }
    const update = () => setRailBox({ top: el.offsetTop, height: el.offsetHeight });
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [railOpen, chatRef]);
  // The chat moves right while the rail is open, and returns when it closes.
  useEffect(() => {
    onRailChange?.(railOpen);
  }, [railOpen, onRailChange]);
  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      setOpenSeatId(null);
      setShareOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Phone top toolbar: hidden by default behind a small down arrow at the top
  // center. A tap opens it; it closes by itself after a short time.
  const topTimer = useRef(null);
  const keepTopOpen = () => {
    if (!topOpen) return;
    clearTimeout(topTimer.current);
    topTimer.current = setTimeout(() => onTopOpenChange?.(false), 12000);
  };
  useEffect(() => {
    if (!topOpen) { clearTimeout(topTimer.current); return undefined; }
    keepTopOpen();
    return () => clearTimeout(topTimer.current);
  }, [topOpen]);

  const iconBtn = 'grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.06] transition hover:bg-white/15';

  return (
    <>
      {/* Header: on phones it folds away and opens from the top arrow; it
          stays open on wider screens. */}
      <button
        type="button"
        onClick={() => onTopOpenChange?.(!topOpen)}
        aria-label={t('room.toolbarToggle')}
        aria-expanded={topOpen}
        title={t('room.toolbarToggle')}
        className="rw-cast-arrow rw-top-arrow absolute left-1/2 top-0 z-40 grid h-5 w-11 -translate-x-1/2 place-items-center rounded-b-xl border border-t-0 border-yellow-200 bg-yellow-400/45 text-white backdrop-blur transition hover:bg-yellow-300/70"
      >
        {topOpen
          ? <ChevronUp className="h-4 w-4" aria-hidden="true" />
          : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
      </button>
      <div
        onPointerDown={keepTopOpen}
        onPointerMove={keepTopOpen}
        className={`rw-room-head rw-room-top-head relative z-30 shrink-0 border-b border-white/10 bg-[#0b0714]/95 backdrop-blur ${topOpen ? 'rw-open' : ''}`}
      >
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 px-2 py-1.5">
          <button
            type="button"
            onClick={onBack}
            aria-label={t('room.leaveRoom')}
            title={t('room.leaveRoom')}
            className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-semibold text-white/85 hover:bg-white/10"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('room.leaveRoom')}</span>
          </button>
          <h2 className="min-w-0 flex-1 basis-24 line-clamp-2 text-[13px] font-bold leading-snug text-white" title={title}>
            {title}
          </h2>
          <span className="flex shrink-0 items-center gap-1 rounded-lg bg-black/55 px-1.5 py-1 font-mono text-[10px] font-semibold text-amber-300">
            <Clock className="h-3 w-3" aria-hidden="true" />
            {isLive ? timerLabel : t('room.endedBadge')}
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {currentUser && !previewExpired ? (
              <button
                type="button"
                onClick={onOpenSummary}
                aria-label={t('room.storyInfoBtn')}
                title={t('room.storyInfoBtn')}
                className={`${iconBtn} text-fuchsia-200`}
              >
                <ScrollText className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
            {ambientLabel ? (
              <button
                type="button"
                onClick={() => onToggleAmbient?.()}
                aria-pressed={ambientOn}
                aria-label={`${t('ambient.label')} · ${ambientLabel}`}
                title={`${t('ambient.label')} · ${ambientLabel}`}
                className={`${iconBtn} ${ambientOn ? 'bg-fuchsia-500/25 text-fuchsia-100' : 'text-slate-300'}`}
              >
                {ambientOn
                  ? <Volume2 className="h-4 w-4" aria-hidden="true" />
                  : <VolumeX className="h-4 w-4" aria-hidden="true" />}
              </button>
            ) : null}
            {shareUrl ? (
              <button
                type="button"
                onClick={() => { setShareCopied(false); setShareOpen(true); }}
                aria-label={t('room.shareRoom')}
                title={t('room.shareRoom')}
                className={`${iconBtn} text-sky-200`}
              >
                <Share2 className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
            {currentUser ? (
              <button
                type="button"
                onClick={onReport}
                aria-label={t('room.reportRoom')}
                title={t('room.reportRoom')}
                className={`${iconBtn} text-rose-200`}
              >
                <Flag className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
          {currentUser && viewerSeated && isLive && !previewExpired ? (
            <button
              type="button"
              onClick={onOpenSideChat}
              aria-label={t('room.sideChatTitle')}
              title={sideChatBuzz
                ? t('room.sideChatBuzz', { name: sideChatBuzz.senderName || t('room.sideChatTitle') })
                : t('room.sideChatTitle')}
              className={`${iconBtn} relative ${
                sideChatBuzz
                  ? 'animate-bounce text-rose-200 ring-2 ring-rose-400/80'
                  : 'text-cyan-300'
              }`}
            >
              <MessagesSquare className="h-4 w-4" aria-hidden="true" />
              {sideChatBuzz ? (
                <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full bg-rose-500 ring-2 ring-[#0b0714]" aria-hidden="true" />
              ) : null}
            </button>
          ) : null}
          {currentUser && !isMaster ? (
            <button
              type="button"
              onClick={onToggleFollow}
              aria-pressed={isFollowing}
              aria-label={isFollowing ? t('room.following') : t('room.followPlus')}
              title={isFollowing ? t('room.following') : t('room.followPlus')}
              className={`${iconBtn} ${isFollowing ? 'text-emerald-300' : 'text-slate-300'}`}
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
          {translationMatters && ((isLive && currentUser && !previewExpired) || !isLive) ? (
            <button
              type="button"
              onClick={onToggleTranslate}
              aria-pressed={autoTranslate}
              aria-label={autoTranslate ? t('room.translationOn', { language: localeLabel }) : t('room.translateTo', { language: localeLabel })}
              title={autoTranslate ? t('room.translationOn', { language: localeLabel }) : t('room.translateTo', { language: localeLabel })}
              className={`${iconBtn} ${autoTranslate ? 'bg-fuchsia-500/25 text-fuchsia-200' : 'text-slate-300'}`}
            >
              <Languages className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
          {isMaster && isLive && !previewExpired ? (
            <button
              type="button"
              onClick={() => onOpenAiPanel?.()}
              aria-label={t('room.aiCastMenu')}
              title={t('room.aiCastToggleTitle')}
              className={`${iconBtn} relative ${aiCastOn ? 'text-cyan-300' : 'text-slate-400'}`}
            >
              <Bot className="h-4 w-4" aria-hidden="true" />
              <span
                aria-hidden="true"
                className={`absolute right-0.5 top-0.5 h-2 w-2 rounded-full ring-2 ring-[#0b0714] ${aiCastOn ? 'bg-emerald-400' : 'bg-orange-500'}`}
              />
            </button>
          ) : null}
          {isMaster && isLive && !storyLocked && !isDiscussion && storyOptions.length > 1 ? (
            <select
              value={storyKey || 'main'}
              onChange={(event) => onStorySelect(event.target.value)}
              aria-label={t('room.switchStoryAria')}
              title={t('room.switchStoryAria')}
              className="h-9 max-w-[4.75rem] shrink-0 rounded-lg border border-cyan-400/40 bg-[#090612] px-1 text-[10px] text-cyan-100"
            >
              {storyOptions.map((story) => (
                <option key={story.key} value={story.key}>{story.title}</option>
              ))}
            </select>
          ) : null}
          </div>
        </div>
      </div>

      {shareOpen && shareUrl ? createPortal(
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/80 p-3 backdrop-blur-sm sm:items-center"
          onClick={() => setShareOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('room.shareTitle')}
            className="w-full max-w-sm rounded-2xl border border-white/12 bg-[#0f0b1a] p-4 shadow-[0_40px_100px_-40px_rgba(0,0,0,0.95)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-white">{t('room.shareTitle')}</h3>
                <p className="mt-0.5 text-[11px] text-slate-400">{t('room.shareHint')}</p>
              </div>
              <button
                type="button"
                onClick={() => setShareOpen(false)}
                aria-label={t('common.close')}
                className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <input
              readOnly
              value={shareUrl}
              aria-label={t('room.shareTitle')}
              onFocus={(event) => event.currentTarget.select()}
              className="mt-3 w-full rounded-xl border border-white/15 bg-black/40 px-3 py-2 text-xs text-sky-100"
            />
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={copyShareLink}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-fuchsia-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-fuchsia-500"
              >
                {shareCopied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                {shareCopied ? t('room.shareCopied') : t('room.shareCopy')}
              </button>
              {typeof navigator !== 'undefined' && typeof navigator.share === 'function' ? (
                <button
                  type="button"
                  onClick={() => { navigator.share({ title, url: shareUrl }).catch(() => {}); }}
                  className="rounded-xl border border-white/15 px-3 py-2.5 text-xs font-semibold text-slate-200 hover:bg-white/10"
                >
                  {t('room.shareSend')}
                </button>
              ) : null}
            </div>
          </div>
        </div>,
        document.body
      ) : null}

      {/* Cast rail: hidden behind a side arrow. A tap on the arrow opens the
          rail with clear round portraits. A tap on a portrait opens its name
          and role card. The Master also switches that character's replies on
          or off from the same card. */}
      {seats.length > 0 && !railOpen ? (
        <button
          type="button"
          onClick={() => setRailOpen(true)}
          aria-label={t('room.castPanelTitle')}
          title={t('room.castPanelTitle')}
          className={`rw-cast-arrow ${joinPrompt ? 'rw-join-arrow' : ''} absolute left-0 top-1/2 z-20 grid h-10 w-5 -translate-y-1/2 place-items-center rounded-r-xl border border-l-0 border-yellow-200 bg-yellow-400/45 text-white backdrop-blur transition hover:bg-yellow-300/70`}
        >
          {joinPrompt ? <span aria-hidden="true" className="rw-join-ring" /> : null}
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
          {sideChatBuzz ? (
            <span aria-hidden="true" className="pointer-events-none absolute -right-1.5 -top-1.5 grid h-4 w-4 animate-bounce place-items-center rounded-full bg-rose-500 text-white shadow-[0_0_10px_rgba(244,63,94,0.9)]">
              <BellRing className="h-2.5 w-2.5" />
            </span>
          ) : null}
        </button>
      ) : null}
      {seats.length > 0 && railOpen ? (() => {
        const openedSeat = seats.find((seat) => seat.id === openSeatId) || null;
        // Fit all cast cards in the rail height: shrink the portraits when the
        // chat area is short (for example with the mood bar open).
        const shownCount = Math.max(1, shownSeats.filter((seat) => !(seat.occupant_type === 'empty' && !isMaster && mySeat)).length);
        const panelH = railBox ? Math.max(160, railBox.height - 8) : 0;
        const listH = Math.max(120, panelH - 34 - 12 - 6 * (shownCount - 1));
        const avatarPx = Math.max(28, Math.min(56, Math.floor(listH / shownCount - 30)));
        const avatarStyle = { width: avatarPx, height: avatarPx };
        return (
        <div
          ref={railRef}
          onPointerDown={keepRailOpen}
          onPointerMove={keepRailOpen}
          aria-label={t('room.castPanelTitle')}
          style={railBox ? { top: railBox.top + 4, height: Math.max(160, railBox.height - 8) } : { display: 'none' }}
          className="rw-cast-rail absolute left-0 z-20 flex flex-col rounded-r-2xl border border-l-0 border-white/12 bg-[#0b0714] pt-0 shadow-[8px_0_24px_-12px_rgba(0,0,0,0.9)] backdrop-blur-md"
        >
          <div className="flex shrink-0 items-center justify-between gap-1 border-b border-white/10 py-1 pl-2 pr-1">
            <span className="min-w-0 truncate text-[8.5px] font-bold uppercase tracking-[0.1em] text-slate-400">{visitorChoosing ? t('room.chooseCharacter') : t('room.castPanelTitle')}</span>
            <button
              type="button"
              onClick={() => { closeRail(); }}
              aria-label={t('room.castPanelTitle')}
              title={t('room.castPanelTitle')}
              className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-fuchsia-400/60 bg-fuchsia-500/30 text-white transition hover:bg-fuchsia-500/55"
            >
              <ChevronLeft className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col justify-around gap-1.5 overflow-y-auto overscroll-contain no-scrollbar px-1.5 py-1.5">
          {shownSeats.length === 0 ? (
            <p className="px-1 py-3 text-center text-[10px] leading-snug text-slate-400">{t('room.noMatchingCharacters')}</p>
          ) : null}
          {shownSeats.map((seat) => {
            const isAi = seat.occupant_type === 'ai_npc';
            const isSeatMaster = seat.occupant_type === 'master';
            const isEmpty = seat.occupant_type === 'empty';
            const isSelf = currentUser && Number(seat.user_id) === Number(currentUser.id);
            const role = seat.role_title || seat.role_name || '';
            const name = seat.character_name_snapshot || role;
            const replyOn = Number(seat.reply_enabled ?? 1) === 1;
            const open = openSeatId === seat.id;
            // The bell rings only on the character this side chat belongs to.
            const buzzHit = Boolean(sideChatBuzz) && (
              (Boolean(seat.user_id) && (sideChatBuzz.userIds || []).map(Number).includes(Number(seat.user_id)))
              || (sideChatBuzz.seatNumbers || []).map(Number).includes(Number(seat.seat_number))
            );
            const freeGlow = 'border-emerald-300 ring-2 ring-emerald-400 ring-offset-2 ring-offset-[#0b0714] shadow-[0_0_14px_2px_rgba(52,211,153,0.65)]';
            const takenGlow = 'border-rose-300 ring-2 ring-rose-400 ring-offset-2 ring-offset-[#0b0714] shadow-[0_0_14px_2px_rgba(244,63,94,0.6)]';
            if (isEmpty && !isMaster && mySeat) return null;
            if (isEmpty) {
              return (
                <button
                  key={`rail-${seat.id}`}
                  type="button"
                  onClick={() => { closeRail(); onSeatPress?.(seat); }}
                  aria-label={t('room.roleOpen')}
                  title={t('room.roleOpen')}
                  className="flex w-full shrink-0 flex-col items-center gap-1 rounded-xl border border-dashed border-emerald-300/70 bg-emerald-500/10 px-1 py-1.5 text-center transition hover:bg-emerald-500/25"
                >
                  <span style={avatarStyle} className="grid shrink-0 place-items-center rounded-2xl border border-dashed border-emerald-300 bg-emerald-500/15 text-emerald-100">
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="w-full break-words text-[9.5px] font-bold leading-[1.15] text-ivory">{seat.role_title || seat.role_name || t('room.roleOpen')}</span>
                  <span className="whitespace-nowrap text-[9px] font-bold uppercase tracking-wide text-emerald-300">{t('room.roleOpen')}</span>
                </button>
              );
            }
            const replyOff = isMaster && !isSeatMaster && !replyOn;
            const glow = !isMaster
              ? (isAi ? freeGlow : takenGlow)
              : (isSeatMaster
                ? 'border-amber-200 ring-2 ring-amber-300 ring-offset-2 ring-offset-[#0b0714]'
                : isAi
                  ? 'border-cyan-200 ring-2 ring-cyan-300 ring-offset-2 ring-offset-[#0b0714]'
                  : 'border-fuchsia-200 ring-2 ring-fuchsia-400 ring-offset-2 ring-offset-[#0b0714]');
            return (
              <button
                key={`rail-${seat.id}`}
                type="button"
                onClick={() => {
                  // A visitor without a seat goes straight to the join flow.
                  if (!isMaster && !mySeat) {
                    closeRail();
                    onSeatPress?.(seat);
                    return;
                  }
                  setOpenSeatId((prev) => (prev === seat.id ? null : seat.id));
                }}
                aria-label={name}
                title={role && role !== name ? `${role} · ${name}` : name}
                aria-expanded={open}
                className={`flex w-full shrink-0 flex-col items-center gap-1 rounded-xl border px-1 py-1.5 text-center transition duration-200 ${
                  open ? 'border-fuchsia-300/60 bg-white/[0.07]' : 'border-white/10 bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.07]'
                } ${replyOff ? 'opacity-45 grayscale' : ''}`}
              >
                <span style={avatarStyle} className={`relative grid shrink-0 place-items-center rounded-2xl bg-slate-900 ${glow}`}>
                  <RoundAvatar
                    src={seat.character_avatar_snapshot || seat.role_avatar}
                    label={name}
                    ring=""
                    shape="rounded-2xl"
                    className=""
                    style={avatarStyle}
                    blurred={false}
                  />
                  {isMaster && !isSeatMaster && isAi ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -bottom-0.5 -right-0.5 z-10 grid h-4 w-4 place-items-center rounded-full bg-[#090612]/90"
                    >
                      <span className={`h-2.5 w-2.5 rounded-full ${replyOn ? 'bg-emerald-400' : 'bg-orange-500'}`} />
                    </span>
                  ) : null}
                  {buzzHit ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -right-1.5 -top-1.5 z-20 grid h-5 w-5 animate-bounce place-items-center rounded-full bg-rose-500 text-white shadow-[0_0_10px_rgba(244,63,94,0.9)]"
                    >
                      <BellRing className="h-3 w-3" />
                    </span>
                  ) : null}
                </span>
                <span className="w-full break-words text-[9.5px] font-bold leading-[1.15] text-ivory">{role || name}</span>
                {visitorChoosing ? (
                  <span className={`whitespace-nowrap text-[9px] font-bold uppercase tracking-wide ${isAi ? 'text-emerald-300' : 'text-rose-300'}`}>
                    {isAi ? t('room.roleOpen') : t('room.roleTakenShort')}
                  </span>
                ) : null}
              </button>
            );
          })}
          </div>
          {openedSeat ? (() => {
            const isAi = openedSeat.occupant_type === 'ai_npc';
            const isSeatMaster = openedSeat.occupant_type === 'master';
            const isSelf = currentUser && Number(openedSeat.user_id) === Number(currentUser.id);
            const role = openedSeat.role_title || openedSeat.role_name || '';
            const name = openedSeat.character_name_snapshot || role;
            const replyOn = Number(openedSeat.reply_enabled ?? 1) === 1;
            const canToggleReply = isMaster && !isSeatMaster;
            const canSeatChat = Boolean(currentUser && viewerSeated && isLive && !previewExpired && !isSelf);
            const canKick = isMaster && !isSeatMaster && !isAi && Boolean(openedSeat.user_id);
            const canMute = canKick;
            const seatMuted = Boolean(Number(openedSeat.is_muted));
            return (
              <div className="absolute left-full top-1/2 z-50 ml-2 w-56 -translate-y-1/2 rounded-xl border border-white/15 bg-[#140d24]/95 p-2.5 text-left opacity-100 shadow-2xl backdrop-blur">
                <p className="truncate text-[11px] font-bold text-white">{name}</p>
                <p className="mt-0.5 truncate text-[10px] text-amber-200">{role}</p>
                <p className="mt-0.5 text-[9px] font-semibold uppercase tracking-[0.1em] text-slate-400">
                  {isAi ? t('room.castAiTag') : isSeatMaster ? t('room.castMasterTag') : t('room.castHumanTag')}
                </p>
                {isMaster && isAi ? (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      closeRail();
                      onTakeOverSeat?.(openedSeat);
                    }}
                    className="mt-2 flex min-h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2 text-[10px] font-bold text-cyan-100 transition hover:bg-cyan-500/25"
                  >
                    {t('room.playRole') || 'Play this role'}
                  </button>
                ) : null}
                {canToggleReply ? (
                  <button
                    type="button"
                    onClick={(event) => { event.stopPropagation(); keepRailOpen(); onToggleSeatReply?.(openedSeat); }}
                    disabled={replyBusySeat === openedSeat.seat_number}
                    aria-pressed={replyOn}
                    className={`mt-2 flex min-h-8 w-full items-center justify-between gap-2 rounded-lg border px-2 text-[10px] font-bold transition disabled:opacity-60 ${
                      replyOn
                        ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-100'
                        : 'border-orange-400/40 bg-orange-500/15 text-orange-100'
                    }`}
                  >
                    <span>{replyOn ? t('room.switchOffUser') : t('room.switchOnUser')}</span>
                    <span className={`rounded-full px-1.5 py-0.5 ${replyOn ? 'bg-emerald-400 text-black' : 'bg-orange-500 text-black'}`}>
                      {replyOn ? t('room.aiCastOn') : t('room.aiCastOff')}
                    </span>
                  </button>
                ) : null}
                {canSeatChat ? (
                  <>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onSeatChat?.(openedSeat, 'one');
                      }}
                      className="mt-2 flex min-h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2 text-[10px] font-bold text-cyan-100 transition hover:bg-cyan-500/25"
                    >
                      <MessagesSquare className="h-3 w-3" aria-hidden="true" />
                      {t('room.sideChatWith', { name })}
                    </button>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onSeatChat?.(openedSeat, 'many');
                      }}
                      className="mt-1.5 flex min-h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-fuchsia-400/40 bg-fuchsia-500/15 px-2 text-[10px] font-bold text-fuchsia-100 transition hover:bg-fuchsia-500/25"
                    >
                      <Users className="h-3 w-3" aria-hidden="true" />
                      {t('room.sideChatMultiple')}
                    </button>
                  </>
                ) : null}
                {canMute ? (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      keepRailOpen();
                      muteSeat(openedSeat);
                    }}
                    disabled={muteBusy}
                    className={`mt-2 flex min-h-8 w-full items-center justify-center gap-1.5 rounded-lg border px-2 text-[10px] font-bold transition disabled:opacity-60 ${
                      seatMuted
                        ? 'border-amber-400/40 bg-amber-500/15 text-amber-100 hover:bg-amber-500/25'
                        : 'border-slate-400/40 bg-white/[0.06] text-slate-100 hover:bg-white/15'
                    }`}
                  >
                    {seatMuted
                      ? <Mic className="h-3 w-3" aria-hidden="true" />
                      : <MicOff className="h-3 w-3" aria-hidden="true" />}
                    {seatMuted ? t('room.unmute') : t('room.mute')}
                  </button>
                ) : null}
                {canKick ? (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onKickSeat?.(openedSeat);
                    }}
                    className="mt-2 flex min-h-8 w-full items-center justify-center rounded-lg border border-rose-400/40 bg-rose-500/15 px-2 text-[10px] font-bold text-rose-100 transition hover:bg-rose-500/25"
                  >
                    {t('room.removeFromRoom')}
                  </button>
                ) : null}
              </div>
            );
          })() : null}
        </div>
        );
      })() : null}

      {/* Highlighted invite for a watching visitor: tap to open the cast rail
          and pick an available character. */}
      {joinPrompt && !railOpen ? (
        <button
          type="button"
          onClick={() => setRailOpen(true)}
          className="rw-join-cta absolute bottom-[calc(5.75rem+env(safe-area-inset-bottom))] left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded-full border border-amber-200/80 bg-gradient-to-r from-amber-300 via-amber-400 to-fuchsia-500 px-4 py-2 text-[12px] font-extrabold text-[#1a0d02]"
        >
          {t('room.wannaJoin')}
        </button>
      ) : null}

      {/* Chat mood: behind a right-bottom arrow, like the top and left arrows.
          The chat then keeps the height the mood bar used to take. A tap opens
          the mood list; it closes after 3 s without a tap or on a tap outside. */}
      {showMood && !moodOpen ? (
        <button
          type="button"
          onClick={() => setMoodOpen(true)}
          aria-label={t('room.moodLabel')}
          title={t('room.moodLabel')}
          className="rw-cast-arrow rw-mood-arrow absolute bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-0 z-20 grid h-10 w-5 place-items-center rounded-l-xl border border-r-0 border-yellow-200 bg-yellow-400/45 text-white backdrop-blur transition hover:bg-yellow-300/70"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : null}
      {showMood && moodOpen ? (
        <div
          ref={moodPanelRef}
          onPointerDown={keepMoodOpen}
          onPointerMove={keepMoodOpen}
          aria-label={t('room.moodLabel')}
          className="rw-mood-panel absolute bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-0 z-20 w-48 rounded-l-2xl border border-r-0 border-white/12 bg-[#0b0714] p-2 shadow-[-8px_0_24px_-12px_rgba(0,0,0,0.9)] backdrop-blur-md"
        >
          <div className="flex items-center justify-between gap-1 pb-1 pl-1">
            <span className="min-w-0 truncate text-[9px] font-bold uppercase tracking-[0.1em] text-slate-400">{t('room.moodLabel')}</span>
            <button
              type="button"
              onClick={() => setMoodOpen(false)}
              aria-label={t('common.close')}
              className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-fuchsia-400/60 bg-fuchsia-500/30 text-white transition hover:bg-fuchsia-500/55"
            >
              <ChevronRight className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1">
            {CHAT_MOODS.map((value) => {
              const active = currentMood === value;
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => onMoodChange?.(value)}
                  disabled={moodBusy}
                  aria-pressed={active}
                  className={`min-h-8 rounded-lg border px-1.5 text-[10px] font-semibold transition active:scale-95 disabled:opacity-60 ${
                    active
                      ? 'border-fuchsia-400/80 bg-gradient-to-r from-fuchsia-500/40 to-indigo-500/30 text-white shadow-[0_0_14px_-4px_rgba(217,70,239,0.9)]'
                      : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {moodLabel(t, value)}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

    </>
  );
}
