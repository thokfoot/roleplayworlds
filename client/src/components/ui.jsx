import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, Clock, Sparkles, Users } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { getWorldArtUrl, imgUrl } from '../lib/art';

export function SectionHeading({ index, eyebrow, title, subtitle, action, id, className = '' }) {
  return (
    <div className={`flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between ${className}`}>
      <div className="min-w-0">
        <p className="rw-eyebrow text-[10px] tracking-[0.18em]">
          <span className="rw-eyebrow-rule" aria-hidden="true" />
          {index ? <span className="hidden text-ivory/35 sm:inline">{index}</span> : null}
          <span className="truncate">{eyebrow}</span>
        </p>
        <h2 id={id} className="rw-display mt-2 text-[1.7rem] leading-none text-ivory sm:mt-2.5 sm:text-[clamp(1.9rem,3.6vw,2.9rem)] sm:leading-[0.98]">
          {title}
        </h2>
        {subtitle ? <p className="mt-2 line-clamp-2 max-w-xl text-[11px] leading-relaxed text-slate-300 sm:text-sm">{subtitle}</p> : null}
      </div>
      {action ? <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:shrink-0">{action}</div> : null}
    </div>
  );
}

export function PageHeader({ eyebrow, title, subtitle, action, backLabel, onBack, light = false, compact = false }) {
  return (
    <header className={compact ? 'mb-4 sm:mb-6' : 'mb-7'}>
      {onBack ? (
        <button type="button" onClick={onBack} className={`rw-btn rw-btn-ghost -ml-2 px-2 text-xs ${compact ? 'mb-1 min-h-8' : 'mb-4 min-h-9'} ${light ? 'text-violet-700' : 'text-fuchsia-300'}`}>
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          {backLabel}
        </button>
      ) : null}
      <div className="flex flex-wrap items-end justify-between gap-5">
        <div className="min-w-0">
          {eyebrow ? (
            <p className="rw-eyebrow">
              <span className="rw-eyebrow-rule" aria-hidden="true" />
              {eyebrow}
            </p>
          ) : null}
          <h1 className={`rw-display ${compact ? 'mt-2 text-[clamp(1.55rem,6vw,3.4rem)] sm:mt-2.5 sm:text-[clamp(2rem,4.4vw,3.4rem)]' : 'mt-2.5 text-[clamp(2rem,4.4vw,3.4rem)]'} ${light ? 'text-[#221B3A]' : 'text-ivory'}`}>{title}</h1>
          {subtitle ? <p className={`mt-2.5 max-w-2xl text-sm leading-relaxed ${light ? 'text-[#4B4563]' : 'text-slate-300'}`}>{subtitle}</p> : null}
        </div>
        {action ? <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto [&>*]:w-full sm:[&>*]:w-auto">{action}</div> : null}
      </div>
    </header>
  );
}

export function WorldCard({ world, live = false, onOpen }) {
  const { t } = useI18n();

  return (
    <button
      type="button"
      onClick={() => onOpen(world.id)}
      className="rw-card rw-card-lift group flex h-full w-full flex-col overflow-hidden text-left"
    >
      <span className="rw-sheen relative block aspect-[16/10] w-full overflow-hidden border-b border-line/70" style={{ background: world.backdrop_gradient }}>
        {world.slug ? (
          <img
            src={imgUrl(world.thumbnail_url || getWorldArtUrl(world.slug), 480)}
            alt=""
            loading="lazy"
            onError={(e) => { const img = e.currentTarget; if (img.dataset.fb) return; img.dataset.fb = '1'; img.src = '/worlds/fallback.svg'; }}
            className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.04]"
          />
        ) : null}
        <span className="absolute inset-0 bg-gradient-to-t from-[#0f0b1a] via-transparent to-transparent" />
        <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-fuchsia-100 backdrop-blur-md">
          <Sparkles className="h-3 w-3" aria-hidden="true" />
          {world.category}
        </span>
        {live ? (
          <span className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-300/45 bg-emerald-600/35 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-white backdrop-blur-md">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-200" aria-hidden="true" />
            {t('explore.liveTag')}
          </span>
        ) : null}
      </span>

      <span className="flex flex-1 flex-col gap-2 p-4">
        <span className="rw-display block text-[1.3rem] leading-tight text-ivory line-clamp-2">{world.title}</span>
        {world.description ? (
          <span className="block text-[13px] leading-relaxed text-slate-300 line-clamp-2">{world.description}</span>
        ) : null}

        <span className="mt-auto flex items-center justify-between gap-2 pt-2">
          <span className="flex min-w-0 items-center gap-3 text-[11px] font-medium text-slate-300">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5 text-ember" aria-hidden="true" />
              {t('hero.h0')}
            </span>
            <span className="inline-flex items-center gap-1">
              <Users className="h-3.5 w-3.5 text-fuchsia-300" aria-hidden="true" />
              {t('worlds.castRoles', { count: world.roles?.length || 5 })}
            </span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/20 bg-white/[0.07] px-3 py-1.5 text-[11px] font-semibold text-ivory transition group-hover:border-fuchsia-400/50 group-hover:bg-fuchsia-500/25">
            {t('worlds.exploreStory')}
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </span>
        </span>
      </span>
    </button>
  );
}

export function EmptyState({ title, description, action, light = false }) {
  return (
    <div className={light
      ? 'rounded-2xl border border-slate-200/80 bg-white px-6 py-12 text-center shadow-[0_10px_30px_-24px_rgba(49,26,94,0.45)]'
      : 'rw-card-inset px-6 py-12 text-center'}>
      <p className={`text-sm font-semibold ${light ? 'text-[#221B3A]' : 'text-ivory'}`}>{title}</p>
      {description ? <p className={`mx-auto mt-1.5 max-w-sm text-xs ${light ? 'text-slate-500' : 'text-slate-300'}`}>{description}</p> : null}
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  );
}


// A horizontally scrolling chip strip. When chips run past the right edge it
// shows an arrow at that edge that nudges the strip along.
export function ChipRow({ children, className = '' }) {
  const { t } = useI18n();
  const ref = useRef(null);
  const [canScrollRight, setCanScrollRight] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    // The strip can grow after mount (chips arrive with data, webfonts widen
    // them), and the strip's own box does not change then, so watch the chips
    // themselves as well as the strip.
    const sync = () => {
      const remaining = el.scrollWidth - el.clientWidth - Math.abs(el.scrollLeft);
      setCanScrollRight(remaining > 8);
    };
    sync();
    const frame = requestAnimationFrame(sync);
    document.fonts?.ready.then(sync).catch(() => {});
    el.addEventListener('scroll', sync, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
    observer?.observe(el);
    [...el.children].forEach((child) => observer?.observe(child));
    window.addEventListener('resize', sync);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('scroll', sync);
      observer?.disconnect();
      window.removeEventListener('resize', sync);
    };
  });

  const nudge = () => {
    const el = ref.current;
    if (!el) return;
    // In RTL the hidden chips sit towards the left, so scroll the other way.
    const rtl = getComputedStyle(el).direction === 'rtl';
    el.scrollBy({ left: (rtl ? -1 : 1) * Math.round(el.clientWidth * 0.8), behavior: 'smooth' });
  };

  return (
    <div className="flex items-center gap-1.5">
      <div
        ref={ref}
        className={`no-scrollbar rw-chip-strip flex min-w-0 flex-1 items-center gap-2 overflow-x-auto pb-1 pr-4${canScrollRight ? ' rw-chip-strip-fade' : ''} ${className}`}
      >
        {children}
      </div>
      {canScrollRight ? (
        <button
          type="button"
          aria-label={t('nav.more')}
          onClick={nudge}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-line/70 bg-[#120d1c]/90 text-fuchsia-100 shadow-[0_8px_22px_-8px_rgba(0,0,0,0.95)] backdrop-blur transition hover:text-white active:scale-95"
        >
          <ChevronRight className="h-4 w-4 rtl:-scale-x-100" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
