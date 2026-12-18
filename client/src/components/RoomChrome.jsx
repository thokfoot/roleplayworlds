import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, Bot, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Clock, Crown, Flag, Languages, Menu, MessagesSquare,
  Plus, ScrollText, Sparkles, Users, Volume2, VolumeX, X
} from 'lucide-react';

// The moods of a live chat, in the order the chips show them.
export const CHAT_MOODS = ['normal', 'horror', 'romantic', 'nasty', 'serious', 'quarrel', 'religious', 'poetic'];

export function moodLabel(t, mood) {
  const key = CHAT_MOODS.includes(mood) ? mood : 'normal';
  return t(`room.mood.${key}`);
}

/** Round portrait with initials when the art is missing. */
function RoundAvatar({ src, label, ring = 'ring-1 ring-white/25', className = 'h-10 w-10', blurred = false }) {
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
      <span className={`grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-fuchsia-600/50 to-indigo-700/60 text-[11px] font-bold text-white ${ring} ${className} ${blurClass}`}>
        {initials}
      </span>
    );
  }
  return (
    <img
      src={src}
      alt=""
      onError={() => setBroken(true)}
      className={`shrink-0 rounded-full bg-slate-800 object-cover ${ring} ${className} ${blurClass}`}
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
    <div className="shrink-0 border-t border-white/10 bg-[#0b0714]/95 px-2 py-1.5">
      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
        <span className="shrink-0 pr-0.5 text-[9px] font-bold uppercase tracking-[0.14em] text-slate-400">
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
              className={`min-h-8 shrink-0 rounded-full border px-2.5 text-[10px] font-semibold transition ${
                active
                  ? 'border-fuchsia-400/70 bg-fuchsia-500/25 text-white'
                  : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/10'
              } ${canChange ? '' : 'opacity-70'}`}
            >
              {moodLabel(t, value)}
            </button>
          );
        })}
      </div>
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
  ambientLabel = '',
  ambientOn = false,
  onToggleAmbient,
  viewerSeated = false,
  onBack,
  onOpenSummary,
  onToggleAutoPilot,
  onOpenSideChat,
  onToggleFollow,
  isFollowing,
  onOpenAiPanel,
  onOpenMasterPanel,
  onSeatPress,
  onToggleSeatReply,
  replyBusySeat = null,
  onReport,
  onToggleTranslate,
  onStorySelect
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [openSeatIds, setOpenSeatIds] = useState(() => new Set());
  const [railOpen, setRailOpen] = useState(false);
  const railTimer = useRef(null);
  const closeRail = () => { setRailOpen(false); setOpenSeatIds(new Set()); };
  const keepRailOpen = () => {
    clearTimeout(railTimer.current);
    railTimer.current = setTimeout(closeRail, 6000);
  };
  useEffect(() => {
    if (!railOpen) { clearTimeout(railTimer.current); return undefined; }
    keepRailOpen();
    return () => clearTimeout(railTimer.current);
  }, [railOpen]);
  // The header steps out of the way while the chat is read and returns on a tap
  // or on hover, so the story gets the screen height.
  const [headerVisible, setHeaderVisible] = useState(true);
  const hideTimer = useRef(null);

  useEffect(() => {
    if (!headerVisible) return undefined;
    hideTimer.current = setTimeout(() => setHeaderVisible(false), 6000);
    return () => clearTimeout(hideTimer.current);
  }, [headerVisible]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      setMenuOpen(false);
      setOpenSeatIds(new Set());
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const rowItem = 'flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 text-start text-xs font-semibold text-slate-100 hover:bg-white/10';

  return (
    <>
      <div
        onPointerEnter={() => setHeaderVisible(true)}
        onFocus={() => setHeaderVisible(true)}
        className={`relative z-30 shrink-0 overflow-hidden border-b border-white/10 bg-[#0b0714]/95 backdrop-blur transition-all duration-300 ${
          headerVisible ? 'max-h-24 opacity-100' : 'max-h-0 border-b-0 opacity-0'
        }`}
      >
        <div className="flex items-center gap-1.5 px-2 py-1.5">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label={t('room.moreOptions')}
            title={t('room.moreOptions')}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.06] text-white hover:bg-white/15"
          >
            <Menu className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onBack}
            aria-label={t('common.back')}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/80 hover:bg-white/10"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <h2 className="min-w-0 flex-1 truncate text-[13px] font-bold leading-tight text-white" title={title}>
            {title}
          </h2>
          <span className="flex shrink-0 items-center gap-1 rounded-lg bg-black/55 px-1.5 py-1 font-mono text-[10px] font-semibold text-amber-300">
            <Clock className="h-3 w-3" aria-hidden="true" />
            {isLive ? timerLabel : t('room.endedBadge')}
          </span>
          <button
            type="button"
            onClick={() => setHeaderVisible(false)}
            aria-label={t('room.hideHeader')}
            title={t('room.hideHeader')}
            className="grid h-8 w-7 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <ChevronDown className="h-4 w-4 rotate-180" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Bring the header back after it hid itself. */}
      {!headerVisible ? (
        <button
          type="button"
          onClick={() => setHeaderVisible(true)}
          aria-label={t('room.showHeader')}
          title={t('room.showHeader')}
          className="absolute left-1/2 top-0 z-30 -translate-x-1/2 rounded-b-xl border border-t-0 border-white/15 bg-[#0b0714]/90 px-3 py-0.5 text-slate-300 shadow-lg hover:text-white"
        >
          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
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
          className="absolute left-0 top-1/2 z-20 grid h-9 w-6 -translate-y-1/2 place-items-center rounded-r-xl border border-l-0 border-white/15 bg-transparent text-slate-200 opacity-55 transition hover:bg-black/35 hover:opacity-100"
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : null}
      {seats.length > 0 && railOpen ? (
        <div
          onPointerDown={keepRailOpen}
          onPointerMove={keepRailOpen}
          aria-label={t('room.castPanelTitle')}
          className="absolute left-1.5 top-1/2 z-20 flex max-h-[80%] -translate-y-1/2 flex-col items-center gap-2 overflow-y-auto overscroll-contain rounded-full bg-transparent px-2 py-3 no-scrollbar"
        >
          <button
            type="button"
            onClick={() => { closeRail(); }}
            aria-label={t('room.castPanelTitle')}
            title={t('room.castPanelTitle')}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-white/15 bg-black/20 text-slate-200 opacity-70 transition hover:bg-black/50 hover:opacity-100"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          {seats.map((seat) => {
            const isAi = seat.occupant_type === 'ai_npc';
            const isSeatMaster = seat.occupant_type === 'master';
            const isEmpty = seat.occupant_type === 'empty';
            const isSelf = currentUser && Number(seat.user_id) === Number(currentUser.id);
            const role = seat.role_title || seat.role_name || '';
            const name = seat.character_name_snapshot || role;
            const replyOn = Number(seat.reply_enabled ?? 1) === 1;
            const open = openSeatIds.has(seat.id);
            if (isEmpty && !isMaster && mySeat) return null;
            if (isEmpty) {
              return (
                <button
                  key={`rail-${seat.id}`}
                  type="button"
                  onClick={() => onSeatPress?.(seat)}
                  aria-label={t('room.roleAvailable')}
                  title={t('room.roleAvailable')}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-dashed border-white/30 bg-white/[0.06] text-slate-300 transition hover:border-fuchsia-400/60 hover:text-fuchsia-200"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              );
            }
            // The Master switches a character's replies on or off with one tap
            // on its portrait. The Master's own seat is never switched off.
            const canToggleReply = isMaster && !isSeatMaster;
            const replyOff = canToggleReply && !replyOn;
            const replyLabel = `${name} — ${t('room.replyControl')}: ${replyOn ? t('room.aiCastOn') : t('room.aiCastOff')}`;
            return (
              <div key={`rail-${seat.id}`} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (canToggleReply) {
                      onToggleSeatReply?.(seat);
                      return;
                    }
                    setOpenSeatIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(seat.id)) next.delete(seat.id); else next.add(seat.id);
                      return next;
                    });
                  }}
                  disabled={canToggleReply && replyBusySeat === seat.seat_number}
                  aria-label={canToggleReply ? replyLabel : name}
                  title={canToggleReply ? replyLabel : name}
                  aria-pressed={canToggleReply ? replyOn : undefined}
                  aria-expanded={canToggleReply ? undefined : open}
                  className={`relative grid h-9 w-9 place-items-center overflow-hidden rounded-full border bg-slate-900 transition duration-200 disabled:opacity-60 ${
                    open ? 'border-fuchsia-300 opacity-60' : isSelf ? 'border-fuchsia-400/60 opacity-100' : 'border-white/20 opacity-100'
                  } ${replyOff ? 'opacity-40 grayscale' : ''} ${isSeatMaster ? 'ring-2 ring-amber-400/60' : isAi ? 'ring-1 ring-cyan-400/60' : ''}`}
                >
                  <RoundAvatar
                    src={seat.character_avatar_snapshot || seat.role_avatar}
                    label={name}
                    ring=""
                    className="h-9 w-9 rounded-full"
                    blurred={false}
                  />
                </button>
                {canToggleReply ? (
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute bottom-0 right-0 z-10 grid h-4 w-4 place-items-center rounded-full bg-[#090612]/80 ${open ? 'opacity-100' : 'opacity-100'}`}
                  >
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${replyOn ? 'bg-emerald-400' : 'bg-orange-500'}`}
                    />
                  </span>
                ) : null}
                {open ? (
                  <div className="absolute left-full top-1/2 z-40 ml-2 w-48 -translate-y-1/2 rounded-xl border border-white/15 bg-[#140d24]/95 p-2.5 text-left opacity-100 shadow-2xl backdrop-blur">
                    <p className="truncate text-[11px] font-bold text-white">{name}</p>
                    <p className="mt-0.5 truncate text-[10px] text-amber-200">{role}</p>
                    <p className="mt-0.5 text-[9px] font-semibold uppercase tracking-[0.1em] text-slate-400">
                      {isAi ? t('room.castAiTag') : isSeatMaster ? t('room.castMasterTag') : t('room.castHumanTag')}
                    </p>
                    {canToggleReply ? (
                      <button
                        type="button"
                        onClick={(event) => { event.stopPropagation(); onToggleSeatReply?.(seat); }}
                        disabled={replyBusySeat === seat.seat_number}
                        aria-pressed={replyOn}
                        className={`mt-2 flex min-h-8 w-full items-center justify-between gap-2 rounded-lg border px-2 text-[10px] font-bold transition disabled:opacity-60 ${
                          replyOn
                            ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-100'
                            : 'border-orange-400/40 bg-orange-500/15 text-orange-100'
                        }`}
                      >
                        <span>{t('room.replyControl')}</span>
                        <span className={`rounded-full px-1.5 py-0.5 ${replyOn ? 'bg-emerald-400 text-black' : 'bg-orange-500 text-black'}`}>
                          {replyOn ? t('room.aiCastOn') : t('room.aiCastOff')}
                        </span>
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Menu drawer: every room option in one left panel. */}
      <div
        className={`fixed inset-0 z-40 bg-black/60 transition-opacity ${menuOpen ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        onClick={() => setMenuOpen(false)}
        aria-hidden="true"
      />
      <aside
        aria-label={t('room.moreOptions')}
        aria-hidden={!menuOpen}
        className={`fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] overflow-y-auto border-r border-white/10 bg-[#0b0714] p-2 shadow-2xl transition-transform duration-300 ${
          menuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between px-1.5 pb-1.5 pt-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{t('room.moreOptions')}</span>
          <button
            type="button"
            onClick={() => setMenuOpen(false)}
            aria-label={t('common.close')}
            className="grid h-8 w-8 place-items-center rounded-lg bg-white/10 text-white hover:bg-white/20"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {currentUser && !previewExpired ? (
          <button type="button" onClick={() => { setMenuOpen(false); onOpenSummary(); }} className={rowItem}>
            <ScrollText className="h-4 w-4 shrink-0 text-fuchsia-300" aria-hidden="true" />
            {t('room.storySummaryBtn') || 'Summary'}
          </button>
        ) : null}

        {currentUser && mySeat && isLive && !previewExpired ? (
          <button
            type="button"
            onClick={() => { setMenuOpen(false); onToggleAutoPilot(); }}
            disabled={autopilotBusy}
            aria-pressed={autoPilotOn}
            className={rowItem}
          >
            <Sparkles className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            {t('room.autoPilotBtn') || 'Auto-pilot'}
            <span className={`ml-auto text-[10px] font-bold ${autoPilotOn ? 'text-amber-300' : 'text-slate-400'}`}>
              {autoPilotOn ? (t('room.autoPilotOn') || 'On') : (t('room.autoPilotOff') || 'Off')}
            </span>
          </button>
        ) : null}

        {currentUser && isLive && !previewExpired ? (
          <button type="button" onClick={() => { setMenuOpen(false); onOpenSideChat(); }} className={rowItem}>
            <MessagesSquare className="h-4 w-4 shrink-0 text-cyan-300" aria-hidden="true" />
            {t('room.sideChatTitle')}
          </button>
        ) : null}

        {currentUser && !isMaster ? (
          <button type="button" onClick={() => { setMenuOpen(false); onToggleFollow(); }} aria-pressed={isFollowing} className={rowItem}>
            <CheckCircle2 className={`h-4 w-4 shrink-0 ${isFollowing ? 'text-emerald-300' : 'text-slate-400'}`} aria-hidden="true" />
            {isFollowing ? t('room.following') : t('room.followPlus')}
          </button>
        ) : null}

        {isMaster && isLive && onOpenMasterPanel ? (
          <button type="button" onClick={() => { setMenuOpen(false); onOpenMasterPanel(); }} className={rowItem}>
            <Crown className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            {t('room.studioBtn')}
          </button>
        ) : null}

        {isMaster && isLive ? (
          <button type="button" onClick={() => { setMenuOpen(false); onOpenAiPanel(); }} aria-pressed={aiCastOn} className={rowItem}>
            <Bot className={`h-4 w-4 shrink-0 ${aiCastOn ? 'text-cyan-300' : 'text-slate-500'}`} aria-hidden="true" />
            {t('room.aiCastMenu')}
            <span className={`ml-auto text-[10px] font-bold ${aiCastOn ? 'text-cyan-300' : 'text-slate-400'}`}>
              {aiCastOn ? t('room.aiCastOn') : t('room.aiCastOff')}
            </span>
          </button>
        ) : null}

        {ambientLabel ? (
          <button type="button" onClick={() => { setMenuOpen(false); onToggleAmbient?.(); }} aria-pressed={ambientOn} className={rowItem}>
            {ambientOn
              ? <Volume2 className="h-4 w-4 shrink-0 text-fuchsia-300" aria-hidden="true" />
              : <VolumeX className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />}
            <span className="min-w-0 flex-1 truncate">{t('ambient.label')} · {ambientLabel}</span>
            <span className={`ml-auto text-[10px] font-bold ${ambientOn ? 'text-fuchsia-300' : 'text-slate-400'}`}>
              {ambientOn ? t('ambient.on') : t('ambient.off')}
            </span>
          </button>
        ) : null}

        {translationMatters && ((isLive && currentUser && !previewExpired) || !isLive) ? (
          <button type="button" onClick={() => { setMenuOpen(false); onToggleTranslate(); }} aria-pressed={autoTranslate} className={rowItem}>
            <Languages className={`h-4 w-4 shrink-0 ${autoTranslate ? 'text-fuchsia-300' : 'text-slate-400'}`} aria-hidden="true" />
            {autoTranslate
              ? t('room.translationOn', { language: localeLabel })
              : t('room.translateTo', { language: localeLabel })}
          </button>
        ) : null}

        {isMaster && isLive && !storyLocked && !isDiscussion && storyOptions.length > 1 ? (
          <div className="mt-1 rounded-lg border border-white/10 bg-black/40 p-2">
            <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-cyan-200">
              {t('room.storyLabel') || 'Story'}
            </div>
            <select
              value={storyKey || 'main'}
              onChange={(event) => { setMenuOpen(false); onStorySelect(event.target.value); }}
              aria-label={t('room.switchStoryAria')}
              className="min-h-9 w-full rounded-lg border border-white/15 bg-[#090612] px-2 text-[12px] text-white"
            >
              {storyOptions.map((story) => (
                <option key={story.key} value={story.key}>{story.title}</option>
              ))}
            </select>
          </div>
        ) : null}

        {currentUser ? (
          <button
            type="button"
            onClick={() => { setMenuOpen(false); onReport(); }}
            className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 text-start text-xs font-semibold text-rose-200 hover:bg-rose-500/15"
          >
            <Flag className="h-4 w-4 shrink-0" aria-hidden="true" />
            {t('room.reportRoom')}
          </button>
        ) : null}

        {viewerSeated ? (
          <p className="px-2 pt-1 text-[10px] leading-relaxed text-slate-500">{t('room.moodChangeHint')}</p>
        ) : null}
      </aside>
    </>
  );
}
