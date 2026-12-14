import { useEffect, useRef, useState } from 'react';
import {
  Bell, Check, ChevronDown, Compass, Crown, Drama, Globe, Home, LogIn, MessagesSquare,
  Search, Shield, ShieldCheck, Sparkles, Theater, Trophy, User, Users
} from 'lucide-react';
import { resolveMediaUrl } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { isLocaleComplete } from '../i18n/index';
import { profileName } from '../lib/profileName.js';

function Brand({ onClick, compact = false, logoOnly = false, social = false }) {
  const { t } = useI18n();
  return (
    <button onClick={onClick} className="group flex min-w-0 items-center gap-2 text-left lg:gap-3">
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br shadow-lg ring-1 ring-white/20 transition group-hover:scale-105 ${social ? 'from-violet-500 via-purple-500 to-fuchsia-500 shadow-violet-500/25' : 'from-fuchsia-500 via-purple-600 to-indigo-600 shadow-fuchsia-600/25'}`}>
        <Theater className="h-5 w-5 text-white" aria-hidden="true" />
      </span>
      <span className={logoOnly ? 'hidden' : 'min-w-0'}>
        <span className={`block font-extrabold uppercase ${social ? 'text-[#221B3A]' : 'text-ivory'} ${compact ? 'whitespace-normal break-words text-[9px] leading-[1.15] tracking-[0.03em]' : 'truncate text-[11px] tracking-[0.1em] xl:text-[12px] xl:tracking-[0.16em]'}`}>
          {t('app.name')}
        </span>
        {!compact ? (
          <span className="block truncate text-[9px] font-semibold uppercase tracking-[0.14em] text-slate-500">
            {t('landing.liveTag')}
          </span>
        ) : null}
      </span>
    </button>
  );
}

// The site has two ways in. This pill switches between them from any page, so a
// person is never stuck in the mode they picked on the first visit.
export function ExperienceSwitch({ experience = 'roleplay', onChange, compact = false }) {
  const { t } = useI18n();
  const items = [
    { id: 'roleplay', Icon: Drama, labelKey: 'experience.roleplayShort', fullKey: 'experience.roleplay' },
    { id: 'discussion', Icon: MessagesSquare, labelKey: 'experience.discussionShort', fullKey: 'experience.discussion' }
  ];
  // On the phone the switch was two bare icons, and nobody could tell what
  // they meant. It is now one button that opens a short, named menu.
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  useEffect(() => {
    if (!menuOpen) return undefined;
    const closeOutside = (event) => {
      if (!menuRef.current?.contains(event.target)) setMenuOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [menuOpen]);
  const current = items.find((item) => item.id === experience) || items[0];
  const CurrentIcon = current.Icon;
  return (
    <div
      ref={menuRef}
      role="group"
      data-tour="experience-switch"
      aria-label={t('experience.switchAria')}
      className={`relative inline-flex shrink-0 items-center gap-0.5 rounded-full border p-0.5 ${experience === 'discussion' ? 'border-violet-200 bg-white shadow-[0_2px_8px_-4px_rgba(49,26,94,0.35)]' : 'border-white/15 bg-[#0c0816] shadow-[inset_0_1px_3px_rgba(0,0,0,0.7)]'}`}
    >
      {compact ? (
        <>
          <button
            type="button"
            onClick={() => setMenuOpen((value) => !value)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={t(current.fullKey)}
            title={t(current.fullKey)}
            className={`inline-flex min-h-10 items-center gap-1 rounded-full px-2 text-[10px] font-bold transition ${experience === 'discussion' ? 'text-violet-700 hover:bg-violet-100' : 'text-slate-200 hover:bg-white/10'}`}
          >
            <CurrentIcon className="h-4 w-4" aria-hidden="true" />
            <ChevronDown className={`h-3 w-3 text-slate-400 transition ${menuOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {menuOpen ? (
            <div
              role="menu"
              aria-label={t('experience.switchAria')}
              className={`absolute right-0 top-full z-50 mt-2 w-52 rounded-2xl border p-1.5 text-xs shadow-2xl ${experience === 'discussion' ? 'border-slate-200 bg-white text-[#221B3A]' : 'border-white/15 bg-[#0f0b18] text-slate-100'}`}
            >
              <p className={`px-2 pb-1 pt-0.5 text-[9px] font-bold uppercase tracking-[0.16em] ${experience === 'discussion' ? 'text-slate-400' : 'text-slate-500'}`}>
                {t('experience.switchAria')}
              </p>
              {items.map(({ id, Icon, labelKey, fullKey }) => {
                const active = experience === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => { setMenuOpen(false); if (!active) onChange?.(id); }}
                    className={`flex min-h-10 w-full items-center gap-2 rounded-lg px-2 py-2 text-left font-semibold transition ${active
                      ? (experience === 'discussion' ? 'bg-violet-50 text-violet-700' : 'bg-white/[0.08] text-fuchsia-200')
                      : (experience === 'discussion' ? 'text-slate-600 hover:bg-slate-50' : 'text-slate-300 hover:bg-white/[0.06]')}`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{t(fullKey)}</span>
                    {active ? <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </>
      ) : items.map(({ id, Icon, labelKey, fullKey }) => {
        const active = experience === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => { if (!active) onChange?.(id); }}
            aria-pressed={active}
            title={t(fullKey)}
            aria-label={t(fullKey)}
            className={`inline-flex items-center gap-1.5 rounded-full text-[11px] font-semibold transition min-h-8 px-2 xl:px-2.5 ${
              active
                ? (experience === 'discussion'
                  ? 'bg-violet-600 text-white shadow-[0_2px_10px_-4px_rgba(124,58,237,0.8)]'
                  : 'bg-gradient-to-br from-teal-500 to-emerald-600 text-white shadow-[0_2px_10px_-2px_rgba(20,184,166,0.7)] ring-1 ring-white/25')
                : (experience === 'discussion'
                  ? 'bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-700'
                  : 'bg-white/[0.07] text-slate-300 ring-1 ring-white/10 hover:bg-white/[0.12] hover:text-white')
            }`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden lg:inline">{t(labelKey)}</span>
          </button>
        );
      })}
    </div>
  );
}

function RailItem({ icon: Icon, label, active, onClick, tone = 'default' }) {
  const activeTone = tone === 'ember'
    ? 'from-amber-400 to-orange-500 text-black'
    : 'from-fuchsia-500 to-indigo-600 text-white';
  return (
    <button
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={`rw-sheen group relative flex w-full items-center gap-3 overflow-hidden rounded-xl px-2.5 py-2 text-[13px] font-semibold transition ${
        active
          ? 'bg-white/[0.07] text-ivory shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1),0_16px_36px_-28px_rgba(217,70,239,0.7)]'
          : 'text-slate-300 hover:bg-white/[0.04] hover:text-slate-100'
      }`}
    >
      <span
        className={`grid h-8 w-8 shrink-0 place-items-center rounded-[0.6rem] transition ${
          active
            ? `bg-gradient-to-br ${activeTone} shadow-md`
            : 'bg-white/[0.035] text-slate-300 group-hover:text-slate-200'
        }`}
      >
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
      {active ? <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-fuchsia-400" /> : null}
    </button>
  );
}

function LanguageMenu({ compact = false, light = false }) {
  const { t, appLanguage, setAppLanguage, registry, messages } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const closeOutside = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  const current = registry.find((entry) => entry.code === appLanguage) || registry[0];

  return (
    <div className="relative shrink-0" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        data-tour="language"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${t('nav.language')}: ${current.label}`}
        title={current.label}
        className={`flex min-h-9 items-center gap-1.5 rounded-full border font-bold transition ${light ? 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-800' : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-white/[0.07] hover:text-white'} ${compact ? 'px-2 text-[10px]' : 'px-2.5 text-[10px] uppercase'}`}
      >
        <Globe className={`h-3 w-3 ${light ? 'text-violet-500' : 'text-fuchsia-300'}`} aria-hidden="true" />
        {/* The phone header needs the width for the mode switch, so the menu
            shows the globe alone there; its label still names the language. */}
        {compact ? null : <span>{current.code.split('-')[0].toUpperCase()}</span>}
        {compact ? null : (
          <ChevronDown className={`h-3 w-3 text-slate-400 transition ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        )}
      </button>

      {open ? (
        <div
          role="listbox"
          aria-label={t('nav.language')}
          className="absolute right-0 top-full z-50 mt-2 max-h-[60vh] w-60 overflow-y-auto rounded-2xl border border-white/15 bg-[#0f0b18]/95 p-1.5 text-xs shadow-2xl backdrop-blur-md"
        >
          {registry.map((entry) => {
            const complete = isLocaleComplete(entry.code);
            const selected = entry.code === appLanguage;
            return (
              <button
                key={entry.code}
                type="button"
                role="option"
                aria-selected={selected}
                disabled={!complete}
                onClick={() => {
                  setAppLanguage(entry.code);
                  setOpen(false);
                }}
                className={`flex min-h-10 w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition ${selected ? 'bg-fuchsia-500/15 font-semibold text-fuchsia-100' : 'text-slate-200 hover:bg-white/[0.06]'} ${complete ? '' : 'cursor-not-allowed opacity-40'}`}
              >
                <span className="min-w-0 truncate">{entry.label}</span>
                {selected ? <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function DesktopSidebar({ nav, onNavigate, currentUser, rooms = [], onOpenAuth, onLogout, onSwitchMode, primaryMode = 'audience' }) {
  const { t, appLanguage, setAppLanguage, registry, messages } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);

  const primary = [
    { id: 'lobby', label: t('nav.home'), Icon: Home },
    { id: 'explore', label: t('nav.exploreWorlds'), Icon: Compass },
    { id: 'communities', label: t('nav.communities'), Icon: Users },
    { id: 'games', label: t('nav.games'), Icon: Trophy }
  ];
  const secondary = [
    { id: 'myspace', label: t('nav.mySpace'), Icon: User, auth: true },
    { id: 'flow', label: t('nav.flow'), Icon: Sparkles },
    { id: 'profile', label: t('nav.profile'), Icon: User, auth: true },
    { id: 'characters', label: t('menu.characters'), Icon: Users, auth: true },
    { id: 'studio', label: t('menu.masterStudio'), Icon: Crown, auth: true },
    { id: 'safety', label: t('menu.safety'), Icon: ShieldCheck, auth: true },
    { id: 'notifications', label: t('menu.notifications'), Icon: Bell, auth: true },
    { id: 'referrals', label: t('menu.referrals'), Icon: Globe, auth: true }
  ];
  if (currentUser?.role === 'admin') {
    secondary.push({ id: 'admin', label: t('menu.adminPanel'), Icon: Shield, auth: true });
  }

  const go = (item) => {
    if (item.auth && !currentUser) {
      onOpenAuth();
      return;
    }
    setMenuOpen(false);
    onNavigate(item.id);
  };

  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-[17.5rem] flex-col border-r border-white/[0.07] bg-[#0a0713]/60 shadow-[18px_0_60px_-45px_rgba(0,0,0,0.95)] backdrop-blur-2xl lg:flex">
      <div className="px-4 pb-5 pt-5">
        <Brand onClick={() => onNavigate('lobby')} />
      </div>

      <nav aria-label={t('nav.home')} className="space-y-1 px-3">
        {primary.map((item) => (
          <RailItem
            key={item.id}
            icon={item.Icon}
            label={item.label}
            active={nav === item.id}
            onClick={() => go(item)}
          />
        ))}
      </nav>

      <div className="mx-5 my-4 rw-divider" />

      <div className="flex-1 overflow-y-auto px-3 pb-3">
        <p className="px-2.5 pb-2 text-[9px] font-bold uppercase tracking-[0.24em] text-slate-600">
          {t('menu.account', { role: currentUser?.role || 'guest' })}
        </p>
        <nav aria-label={t('nav.profile')} className="space-y-1">
          {secondary.map((item) => (
            <RailItem
              key={item.id}
              icon={item.Icon}
              label={item.label}
              active={nav === item.id}
              onClick={() => go(item)}
              tone={item.id === 'studio' ? 'ember' : 'default'}
            />
          ))}
        </nav>
      </div>

      <div className="space-y-3 border-t border-white/[0.06] p-3">
        {rooms.length > 0 ? (
          <button
            onClick={() => onNavigate('lobby')}
            className="group flex w-full items-center gap-2.5 rounded-xl border border-emerald-400/20 bg-emerald-500/[0.07] px-3 py-2.5 text-left"
          >
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[11px] font-bold text-emerald-100">
                {t('home.liveRooms', { count: rooms.length })}
              </span>
              <span className="block truncate text-[10px] text-emerald-200/60">{t('rooms.onAirEyebrow')}</span>
            </span>
          </button>
        ) : null}

        <label className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-2.5 py-1.5 text-slate-300">
          <Globe className="h-3.5 w-3.5 shrink-0 text-fuchsia-300" aria-hidden="true" />
          <select
            aria-label={t('nav.language')}
            value={appLanguage}
            onChange={(e) => setAppLanguage(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-[11px] text-slate-300 outline-none"
          >
            {registry.map((l) => {
              const complete = isLocaleComplete(l.code);
              return (
                <option key={l.code} value={l.code} disabled={!complete} className="bg-slate-900 text-slate-200">
                  {complete ? l.label : `${l.label} (${t('lang.comingSoonShort')})`}
                </option>
              );
            })}
          </select>
        </label>

        {currentUser ? (
          <div className="relative">
            <button
              onClick={() => setMenuOpen((v) => !v)}
              className="flex w-full items-center gap-2.5 rounded-xl border border-white/[0.08] bg-white/[0.03] p-2 text-left transition hover:bg-white/[0.06]"
            >
              <img
                src={resolveMediaUrl(currentUser.avatar_url)}
                alt=""
                className="h-9 w-9 shrink-0 rounded-full bg-slate-800 object-cover ring-1 ring-white/20"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-bold text-ivory">{profileName(currentUser)}</span>
                <span className="block truncate text-[10px] uppercase tracking-[0.14em] text-fuchsia-300">{currentUser.role}</span>
              </span>
              <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-slate-500 transition ${menuOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>

            {menuOpen ? (
              <div className="absolute bottom-full left-0 z-50 mb-2 w-full overflow-hidden rounded-2xl border border-white/10 bg-[#0f0b1a] p-1.5 text-xs shadow-2xl">
                <button onClick={() => { setMenuOpen(false); onNavigate('profile'); }} className="min-h-10 w-full rounded-lg px-3 py-2 text-left font-semibold text-fuchsia-200 hover:bg-fuchsia-500/10">{t('nav.profile')}</button>
                <button onClick={() => { setMenuOpen(false); onNavigate('characters'); }} className="min-h-10 w-full rounded-lg px-3 py-2 text-left text-slate-200 hover:bg-white/[0.06]">{t('menu.characters')}</button>
                <button onClick={() => { setMenuOpen(false); onNavigate('studio'); }} className="min-h-10 w-full rounded-lg px-3 py-2 text-left text-slate-200 hover:bg-white/[0.06]">{t('menu.masterStudio')}</button>
                <div className="my-1 rw-divider" />
                <p className="px-3 pb-1 text-[9px] font-bold uppercase tracking-[0.2em] text-slate-500">{t('menu.switchRole')}</p>
                <button
                  onClick={() => { setMenuOpen(false); onSwitchMode?.('audience'); }}
                  aria-pressed={primaryMode === 'audience'}
                  className={`min-h-10 w-full rounded-lg px-3 py-2 text-left hover:bg-white/[0.06] ${primaryMode === 'audience' ? 'font-semibold text-fuchsia-200' : 'text-slate-200'}`}
                >
                  {t('menu.audienceMode')}
                </button>
                <button
                  onClick={() => { setMenuOpen(false); onSwitchMode?.('owner'); }}
                  aria-pressed={primaryMode === 'owner'}
                  className={`min-h-10 w-full rounded-lg px-3 py-2 text-left hover:bg-white/[0.06] ${primaryMode === 'owner' ? 'font-semibold text-fuchsia-200' : 'text-slate-200'}`}
                >
                  {t('menu.ownerMode')}
                </button>
                <div className="my-1 rw-divider" />
                <button onClick={() => { setMenuOpen(false); onLogout(); }} className="min-h-10 w-full rounded-lg px-3 py-2 text-left text-rose-300 hover:bg-rose-500/10">{t('menu.signOut')}</button>
              </div>
            ) : null}
          </div>
        ) : (
          <button onClick={onOpenAuth} className="rw-btn rw-btn-primary w-full text-xs">
            <LogIn className="h-4 w-4" aria-hidden="true" />
            {t('nav.loginJoin')}
          </button>
        )}
      </div>
    </aside>
  );
}

export function DesktopTopNav({ nav, onNavigate, onGoLive, currentUser, rooms = [], involvedStories = [], onOpenRoom, onOpenAuth, onLogout, onSwitchMode, primaryMode = 'audience', experience = 'roleplay', onSwitchExperience }) {
  const { t, appLanguage, setAppLanguage, registry, messages } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  // The account menu closes on an outside click, on Escape and on any page
  // change, so it never sits on top of the page the person just opened.
  useEffect(() => {
    if (!menuOpen) return undefined;
    const closeOutside = (event) => {
      if (!menuRef.current?.contains(event.target)) setMenuOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [menuOpen]);

  useEffect(() => {
    setMenuOpen(false);
  }, [nav]);

  // The discussion side has no story index, so its top bar carries the group
  // links instead of the story links.
  const links = experience === 'discussion'
    ? [
      { id: 'lobby', label: t('nav.home'), action: () => onNavigate('lobby') },
      { id: 'rooms', label: t('discuss.liveTitle'), action: () => onNavigate('rooms') },
      { id: 'flow', label: t('nav.howItWorks'), action: () => onNavigate('flow') }
    ]
    : [
      { id: 'lobby', label: t('nav.home'), action: () => onNavigate('lobby') },
      { id: 'genres', label: t('nav.genres'), action: () => onNavigate('genres') },
      { id: 'rooms', label: t('nav.exploreRooms'), action: () => onNavigate('rooms') },
      { id: 'explore', label: t('nav.storyWorlds'), action: () => onNavigate('explore') },
      { id: 'flow', label: t('nav.howItWorks'), action: () => onNavigate('flow') }
    ];

  const menuItem = 'min-h-10 w-full rounded-lg px-3 py-2 text-left transition hover:bg-white/[0.06]';
  const socialBar = experience === 'discussion';

  return (
    <header className={`sticky top-0 z-40 hidden border-b backdrop-blur-2xl lg:block ${socialBar ? 'border-slate-200 bg-white/85' : 'border-white/[0.07] bg-[#08060d]/80'}`}>
      <div className="mx-auto flex h-16 w-full max-w-[1216px] items-center gap-5 px-4 sm:px-6 lg:px-8">
        {/* The name stays next to the mark at every width. A lone square read
            like a broken logo on medium screens. */}
        <Brand onClick={() => onNavigate('lobby')} social={socialBar} />

        <ExperienceSwitch experience={experience} onChange={onSwitchExperience} />

        <nav aria-label={t('nav.home')} className="flex shrink-0 items-center gap-0.5">
          {links.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => { setMenuOpen(false); item.action(); }}
              aria-current={nav === item.id ? 'page' : undefined}
              className={`rw-sheen relative shrink-0 whitespace-nowrap rounded-full px-3 py-2 text-[12px] font-semibold transition ${
                item.id === 'live' || item.id === 'flow' ? 'hidden xl:inline-block' : ''
              } ${
                nav === item.id
                  ? (socialBar ? 'bg-violet-100 text-violet-700' : 'bg-white/[0.08] text-ivory shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)]')
                  : (socialBar ? 'text-slate-600 hover:bg-violet-50 hover:text-violet-700' : 'text-slate-300 hover:bg-white/[0.05] hover:text-white')
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          {involvedStories.length > 0 ? (
            <div className="flex items-center gap-1.5">
              {involvedStories.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onOpenRoom?.(s.id)}
                  title={s.name}
                  aria-label={`${t('events.live')}: ${s.name}`}
                  className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/20"
                >
                  <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]" />
                  <span className="whitespace-nowrap">{t('events.live')}</span>
                </button>
              ))}
            </div>
          ) : null}
          {currentUser ? (
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              aria-label={t('menu.notifications')}
              className={`grid h-9 w-9 place-items-center rounded-full border transition ${socialBar ? 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-800' : 'border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-white/[0.07] hover:text-white'}`}
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
          <LanguageMenu light={socialBar} />

          {currentUser ? (
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((value) => !value)}
                aria-expanded={menuOpen}
                className="flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.04] py-1 pl-1 pr-2.5 transition hover:bg-white/[0.07]"
              >
                <img
                  src={resolveMediaUrl(currentUser.avatar_url)}
                  alt=""
                  className="h-8 w-8 rounded-full bg-slate-800 object-cover ring-1 ring-white/20"
                />
                <span className="max-w-[7rem] truncate text-[11px] font-semibold text-ivory">
                  {profileName(currentUser)}
                </span>
                <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition ${menuOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
              </button>

              {menuOpen ? (
                <div className="rw-glass absolute right-0 top-full z-50 mt-2 w-60 rounded-2xl p-1.5 text-xs">
                  <button onClick={() => { setMenuOpen(false); onNavigate('myspace'); }} className={`${menuItem} font-semibold text-fuchsia-200 hover:bg-fuchsia-500/10`}>{t('nav.mySpace')}</button>
                  <button onClick={() => { setMenuOpen(false); onNavigate('communities'); }} className={`${menuItem} text-slate-200`}>{t('nav.communities')}</button>
                  <button onClick={() => { setMenuOpen(false); onNavigate('games'); }} className={`${menuItem} text-slate-200`}>{t('nav.games')}</button>
                  <button onClick={() => { setMenuOpen(false); onNavigate('profile'); }} className={`${menuItem} text-slate-200`}>{t('nav.profile')}</button>
                  <button onClick={() => { setMenuOpen(false); onNavigate('characters'); }} className={`${menuItem} text-slate-200`}>{t('menu.characters')}</button>
                  <button onClick={() => { setMenuOpen(false); onNavigate('studio'); }} className={`${menuItem} text-slate-200`}>{t('menu.masterStudio')}</button>
                  <button onClick={() => { setMenuOpen(false); onNavigate('safety'); }} className={`${menuItem} text-slate-200`}>{t('menu.safety')}</button>
                  <button onClick={() => { setMenuOpen(false); onNavigate('notifications'); }} className={`${menuItem} text-slate-200`}>{t('menu.notifications')}</button>
                  <button onClick={() => { setMenuOpen(false); onNavigate('referrals'); }} className={`${menuItem} text-slate-200`}>{t('menu.referrals')}</button>
                  {currentUser.role === 'admin' ? (
                    <button onClick={() => { setMenuOpen(false); onNavigate('admin'); }} className={`${menuItem} text-slate-200`}>{t('menu.adminPanel')}</button>
                  ) : null}
                  <div className="my-1 rw-divider" />
                  <p className="px-3 pb-1 text-[9px] font-bold uppercase tracking-[0.2em] text-slate-500">{t('experience.switchAria')}</p>
                  <button
                    onClick={() => { setMenuOpen(false); onSwitchExperience?.('roleplay'); }}
                    aria-pressed={experience === 'roleplay'}
                    className={`${menuItem} ${experience === 'roleplay' ? 'font-semibold text-fuchsia-200 hover:bg-fuchsia-500/10' : 'text-slate-200'}`}
                  >
                    {t('experience.roleplay')}
                  </button>
                  <button
                    onClick={() => { setMenuOpen(false); onSwitchExperience?.('discussion'); }}
                    aria-pressed={experience === 'discussion'}
                    className={`${menuItem} ${experience === 'discussion' ? 'font-semibold text-fuchsia-200 hover:bg-fuchsia-500/10' : 'text-slate-200'}`}
                  >
                    {t('experience.discussion')}
                  </button>
                  <div className="my-1 rw-divider" />
                  <p className="px-3 pb-1 text-[9px] font-bold uppercase tracking-[0.2em] text-slate-500">{t('menu.switchRole')}</p>
                  <button
                    onClick={() => { setMenuOpen(false); onSwitchMode?.('audience'); }}
                    aria-pressed={primaryMode === 'audience'}
                    className={`${menuItem} ${primaryMode === 'audience' ? 'font-semibold text-fuchsia-200 hover:bg-fuchsia-500/10' : 'text-slate-200'}`}
                  >
                    {t('menu.audienceMode')}
                  </button>
                  <button
                    onClick={() => { setMenuOpen(false); onSwitchMode?.('owner'); }}
                    aria-pressed={primaryMode === 'owner'}
                    className={`${menuItem} ${primaryMode === 'owner' ? 'font-semibold text-fuchsia-200 hover:bg-fuchsia-500/10' : 'text-slate-200'}`}
                  >
                    {t('menu.ownerMode')}
                  </button>
                  <div className="my-1 rw-divider" />
                  <button onClick={() => { setMenuOpen(false); onLogout(); }} className={`${menuItem} text-rose-300 hover:bg-rose-500/10`}>{t('menu.signOut')}</button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <button onClick={onOpenAuth} className={socialBar
                ? 'inline-flex min-h-9 items-center justify-center whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 text-[11px] font-semibold text-slate-700 transition hover:border-violet-300 hover:text-violet-700'
                : 'rw-btn rw-btn-ghost min-h-9 whitespace-nowrap px-3 text-[11px] text-slate-200'}>
                {t('nav.login')}
              </button>
              <button onClick={onOpenAuth} className="rw-btn rw-btn-primary min-h-9 whitespace-nowrap px-4 text-[11px]">
                {t('nav.join')}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

const PAGE_LABELS = {
  lobby: 'nav.home',
  explore: 'worlds.title',
  flow: 'nav.flow',
  communities: 'nav.communities',
  community: 'nav.communities',
  games: 'nav.games',
  myspace: 'nav.mySpace',
  profile: 'nav.profile',
  characters: 'menu.characters',
  studio: 'menu.masterStudio',
  safety: 'menu.safety',
  notifications: 'menu.notifications',
  referrals: 'menu.referrals',
  admin: 'menu.adminPanel',
  'theme-detail': 'theme.detailTitle'
};

export function DesktopTopBar({ nav, rooms = [], onNavigate }) {
  const { t } = useI18n();
  const label = t(PAGE_LABELS[nav] || 'nav.home');

  return (
    <div className="sticky top-0 z-30 hidden items-center justify-between gap-6 border-b border-white/[0.07] bg-[#08060d]/60 px-8 py-3 backdrop-blur-xl lg:flex">
      <div className="min-w-0">
        <p className="text-[9px] font-bold uppercase tracking-[0.28em] text-slate-500">{t('app.name')}</p>
        <div className="truncate text-sm font-bold text-ivory">{label}</div>
      </div>

      <div className="flex items-center gap-2.5">
        <button
          onClick={() => onNavigate('explore')}
          className="flex min-w-[16rem] items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-4 py-2 text-xs text-slate-500 transition hover:border-fuchsia-400/30 hover:text-slate-300"
        >
          <Search className="h-3.5 w-3.5" aria-hidden="true" />
          {t('explore.searchPlaceholder')}
        </button>
        {rooms.length > 0 ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-semibold text-emerald-200">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            {t('home.liveRooms', { count: rooms.length })}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function MobileTopBar({ currentUser, onNavigate, onOpenAuth, involvedStories = [], onOpenRoom, experience = 'roleplay', onSwitchExperience }) {
  const { t, appLanguage, setAppLanguage, registry, messages } = useI18n();
  return (
    <>
    <header className={`sticky top-0 z-40 border-b backdrop-blur-xl lg:hidden ${experience === 'discussion' ? 'border-slate-200 bg-white/90' : 'border-white/[0.07] bg-[#08060d]/65'}`}>
      <div className="flex items-center justify-between gap-2 px-4 py-2.5">
        <Brand onClick={() => onNavigate('lobby')} compact social={experience === 'discussion'} />
        <div className="flex shrink-0 items-center gap-1.5">
          <ExperienceSwitch experience={experience} onChange={onSwitchExperience} compact />
          <LanguageMenu compact light={experience === 'discussion'} />
          {currentUser ? (
            <button onClick={() => onNavigate('profile')} className="rounded-full p-0.5 ring-1 ring-white/15">
              <img
                src={resolveMediaUrl(currentUser.avatar_url)}
                alt=""
                className="h-8 w-8 rounded-full bg-slate-800 object-cover"
              />
            </button>
          ) : (
            <button onClick={onOpenAuth} className="rw-btn rw-btn-primary min-h-9 shrink-0 whitespace-nowrap px-3 text-[11px] sm:px-3.5">
              {t('nav.join')}
            </button>
          )}
        </div>
      </div>
      {!isLocaleComplete(appLanguage) ? (
        <div className="border-t border-white/[0.06] bg-amber-500/10 px-4 py-1 text-center text-[10px] text-amber-200">
          {t('lang.incomplete')}
        </div>
      ) : null}
      {involvedStories.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] px-4 py-1.5">
          {involvedStories.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onOpenRoom?.(s.id)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-200"
            >
              <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]" />
              {s.name}
            </button>
          ))}
        </div>
      ) : null}
    </header>
    </>
  );
}
