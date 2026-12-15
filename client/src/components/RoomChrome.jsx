import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, Bot, CheckCircle2, ChevronDown, Clock, Crown, Flag, Languages, Menu, MessagesSquare,
  ScrollText, Sparkles, Users, Volume2, VolumeX, X
} from 'lucide-react';

// The moods of a live chat, in the order the chips show them.
export const CHAT_MOODS = ['normal', 'horror', 'romantic', 'nasty', 'serious', 'quarrel', 'religious', 'poetic'];

export function moodLabel(t, mood) {
  const key = CHAT_MOODS.includes(mood) ? mood : 'normal';
  return t(`room.mood.${key}`);
}

/** Round portrait with initials when the art is missing. */
function RoundAvatar({ src, label, ring = 'ring-1 ring-white/25', className = 'h-10 w-10' }) {
  const [broken, setBroken] = useState(false);
  const initials = (String(label || '?').split(/[·*]/).pop() || '?')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join('') || '?';
  if (!src || broken) {
    return (
      <span className={`grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-fuchsia-600/50 to-indigo-700/60 text-[11px] font-bold text-white ${ring} ${className}`}>
        {initials}
      </span>
    );
  }
  return (
    <img
      src={src}
      alt=""
      onError={() => setBroken(true)}
      className={`shrink-0 rounded-full bg-slate-800 object-cover ${ring} ${className}`}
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
  castOpen = false,
  onCastOpenChange,
  onBack,
  onOpenSummary,
  onToggleAutoPilot,
  onOpenSideChat,
  onToggleFollow,
  isFollowing,
  onOpenAiPanel,
  onOpenMasterPanel,
  onSeatPress,
  onReport,
  onToggleTranslate,
  onStorySelect
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const toggleCast = (value) => onCastOpenChange?.(typeof value === 'boolean' ? value : !castOpen);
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
      onCastOpenChange?.(false);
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
            onClick={() => toggleCast()}
            aria-label={t('room.openCast')}
            title={t('room.openCast')}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.06] text-fuchsia-200 hover:bg-white/15"
          >
            <Users className="h-4 w-4" aria-hidden="true" />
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

      {/* The cast bubble stays on the left edge and toggles the cast panel. */}
      <button
        type="button"
        onClick={() => toggleCast()}
        aria-expanded={castOpen}
        aria-label={t('room.openCast')}
        title={t('room.openCast')}
        className={`absolute left-0 top-1/2 z-30 grid h-10 w-7 -translate-y-1/2 place-items-center rounded-r-xl border border-l-0 border-white/15 text-fuchsia-200 shadow-lg transition ${
          castOpen ? 'bg-fuchsia-600 text-white' : 'bg-[#0b0714]/90 hover:bg-[#150e22]'
        }`}
      >
        <Users className="h-4 w-4" aria-hidden="true" />
      </button>

      {/* Cast panel: every seat as a round portrait, sliding in from the left. */}
      <div
        className={`fixed inset-0 z-40 bg-black/60 transition-opacity ${castOpen ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        onClick={() => toggleCast(false)}
        aria-hidden="true"
      />
      <aside
        aria-label={t('room.castPanelTitle')}
        aria-hidden={!castOpen}
        className={`fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] overflow-y-auto border-r border-white/10 bg-[#0b0714] p-3 shadow-2xl transition-transform duration-300 ${
          castOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">{t('room.castPanelTitle')}</span>
          <button
            type="button"
            onClick={() => toggleCast(false)}
            aria-label={t('common.close')}
            className="grid h-8 w-8 place-items-center rounded-lg bg-white/10 text-white hover:bg-white/20"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="space-y-1">
          {seats.map((seat) => {
            const isAi = seat.occupant_type === 'ai_npc';
            const isSeatMaster = seat.occupant_type === 'master';
            const isEmpty = seat.occupant_type === 'empty';
            const isSelf = currentUser && Number(seat.user_id) === Number(currentUser.id);
            const name = isAi
              ? (seat.character_name_snapshot || seat.role_title || seat.role_name)
              : (seat.character_name_snapshot || seat.role_title || seat.role_name);
            const role = seat.role_title || seat.role_name || '';
            return (
              <button
                key={seat.id}
                type="button"
                onClick={() => { toggleCast(false); onSeatPress?.(seat); }}
                className={`flex w-full items-center gap-2.5 rounded-xl border p-1.5 text-left transition hover:bg-white/[0.06] ${
                  isSelf ? 'border-fuchsia-400/60 bg-fuchsia-500/10' : 'border-white/10 bg-white/[0.02]'
                }`}
              >
                <RoundAvatar
                  src={seat.character_avatar_snapshot || seat.role_avatar}
                  label={name}
                  ring={isSeatMaster ? 'ring-2 ring-amber-400' : isAi ? 'ring-2 ring-cyan-400/70' : 'ring-1 ring-white/25'}
                  className="h-11 w-11"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] font-semibold text-white">{name}</span>
                  <span className="block truncate text-[10px] text-slate-400">
                    {isEmpty
                      ? t('room.roleAvailable')
                      : isAi
                        ? t('room.castAiTag')
                        : isSeatMaster
                          ? t('room.castMasterTag')
                          : t('room.castHumanTag')}
                    {role && role !== name ? ` · ${role}` : ''}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </aside>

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

        <button type="button" onClick={() => { setMenuOpen(false); toggleCast(true); }} className={rowItem}>
          <Users className="h-4 w-4 shrink-0 text-fuchsia-300" aria-hidden="true" />
          {t('room.castLabel')}
        </button>

        {currentUser && isLive && !previewExpired && translationMatters ? (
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
