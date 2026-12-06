import { Crown, Headphones, MessageSquareText, Sparkles, Users, Vote, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { getWorldArtUrl } from '../lib/art';
import { useDialogA11y } from '../hooks/useDialogA11y.js';

export function ThemePreviewModal({ theme, currentUser, onClose, onHostWithTheme, onRequireAuth, onViewDetail }) {
  const { t } = useI18n();
  const dialogRef = useDialogA11y(Boolean(theme), onClose);
  if (!theme) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center overflow-y-auto bg-black/80 p-3 backdrop-blur-md">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="theme-preview-title"
        tabIndex={-1}
        className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#0e091b]/85 shadow-[0_40px_120px_-40px_rgba(0,0,0,0.95)] backdrop-blur-2xl"
      >
        {/* Banner */}
        <div
          className="relative overflow-hidden p-6 sm:p-7 border-b border-white/10"
          style={{ background: theme.backdrop_gradient }}
        >
          {theme.slug && (
            <>
              <img
                src={theme.thumbnail_url || getWorldArtUrl(theme.slug)}
                alt={theme.title}
                onError={(e) => { e.currentTarget.style.display = 'none'; }}
                className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-55"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0e091b]/95 via-[#0e091b]/45 to-black/25" />
            </>
          )}
          <button
            data-dialog-initial-focus
            onClick={onClose}
            aria-label={t('common.close')}
            className="absolute right-4 top-4 z-10 rounded-full bg-black/40 p-2 text-white/80 hover:bg-black/60 hover:text-white transition"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="relative flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-wider">
            <span className="rounded-full bg-black/40 px-3 py-1 text-fuchsia-200 border border-white/15">
              {theme.category}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-white/90">
              <Headphones className="h-3 w-3" /> {theme.ambient_label}
            </span>
          </div>

          <h3 id="theme-preview-title" className="relative mt-3 text-xl sm:text-2xl font-extrabold tracking-tight text-white">
            {theme.title}
          </h3>
          <p className="relative mt-1.5 text-xs sm:text-sm text-white/85 max-w-xl leading-relaxed">
            {theme.description}
          </p>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 text-xs">
          {/* Opening Prompt */}
          <div className="rounded-2xl border border-fuchsia-500/20 bg-fuchsia-500/[0.06] p-4 space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-fuchsia-300">
              <MessageSquareText className="h-4 w-4" /> {t('theme.openingScene')}
            </div>
            <p className="text-slate-200 leading-relaxed italic">"{theme.opening_prompt}"</p>
          </div>

          {/* 5 Unique Roles */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-white">
                <Users className="h-4 w-4 text-indigo-400" /> {t('theme.rolesTitle')}
              </div>
              <span className="text-[11px] text-slate-300">{t('theme.oneRoleOneChar')}</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {(theme.roles || []).map((r, idx) => (
                <div
                  key={idx}
                  className="flex flex-col items-center rounded-xl border border-white/10 bg-white/[0.03] p-2.5 text-center"
                >
                  <img
                    src={r.avatar}
                    alt={r.name || r.role}
                    className="h-12 w-12 rounded-full bg-slate-800 border border-white/15 object-cover"
                  />
                  <span className="mt-1.5 font-semibold text-white text-[11px] leading-tight">
                    {r.name || r.role}
                  </span>
                  {r.role ? (
                    <span className="text-[9px] uppercase tracking-[0.1em] text-fuchsia-200/80">{r.role}</span>
                  ) : null}
                  {r.description ? (
                    <span className="mt-1 text-[10px] leading-snug text-slate-300 line-clamp-3">{r.description}</span>
                  ) : null}
                </div>
              ))}
            </div>
          </div>

          {/* Poll Templates */}
          {theme.polls?.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-semibold text-white">
                <Vote className="h-4 w-4 text-amber-400" /> {t('theme.interactivePolls', { count: theme.polls.length })}
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                {theme.polls.map((p, idx) => (
                  <div key={idx} className="rounded-xl border border-white/10 bg-[#090612]/70 p-3 space-y-1">
                    <div className="font-medium text-ivory">{p.question}</div>
                    <div className="text-[10px] text-slate-300">
                      {p.options?.join(' • ')}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer CTA */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-[#090612]/80 px-5 py-4">
          <div className="text-[11px] text-slate-300">{t('theme.durationNote')}</div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {onViewDetail && (
              <button onClick={() => onViewDetail(theme)} className="min-h-11 rounded-xl border border-fuchsia-500/30 bg-fuchsia-500/10 px-4 py-2 text-xs font-semibold text-fuchsia-200 hover:bg-fuchsia-500/20">
                {t('theme.viewDetail')}
              </button>
            )}
            {(currentUser?.role === 'master' || currentUser?.role === 'admin') ? (
              <button
                onClick={() => onHostWithTheme(theme)}
                className="min-h-11 inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-600 to-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-fuchsia-600/25 hover:opacity-95"
              >
                <Crown className="h-3.5 w-3.5" /> {t('theme.hostRoom')}
              </button>
            ) : !currentUser ? (
              <button
                onClick={() => { onClose(); onRequireAuth(); }}
                className="min-h-11 inline-flex items-center gap-1.5 rounded-xl bg-fuchsia-600 px-4 py-2 text-xs font-semibold text-white hover:bg-fuchsia-500"
              >
                <Sparkles className="h-3.5 w-3.5" /> {t('theme.loginToPlay')}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
