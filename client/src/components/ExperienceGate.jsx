import { MessagesSquare, Theater } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y.js';
import { useI18n } from '../i18n/I18nProvider.jsx';

// First visit: two ways in. A guest picks one and lands on the matching home.
// Nothing is locked in, and the same switch sits in the top bar afterwards.
const PATHS = [
  {
    id: 'roleplay',
    Icon: Theater,
    titleKey: 'experience.roleplay',
    copyKey: 'experience.roleplayCardCopy',
    tone: 'from-fuchsia-600/45 via-purple-700/30 to-[#0f0b1a]'
  },
  {
    id: 'discussion',
    Icon: MessagesSquare,
    titleKey: 'experience.discussion',
    copyKey: 'experience.discussionCardCopy',
    tone: 'from-cyan-500/40 via-sky-700/25 to-[#0f0b1a]'
  }
];

export function ExperienceGate({ open, onPick, onClose }) {
  const { t } = useI18n();
  const dialogRef = useDialogA11y(open, onClose);
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/75 p-2 backdrop-blur-sm sm:items-center sm:p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="experience-title"
        className="w-full max-w-2xl overflow-hidden rounded-t-3xl border border-white/10 bg-[#0f0b1a] shadow-2xl sm:rounded-3xl"
      >
        <div className="max-h-[88vh] overflow-y-auto p-5 sm:p-7">
          <p className="rw-eyebrow rw-brand-name">
            <span className="rw-eyebrow-rule" aria-hidden="true" />
            {t('app.name')}
          </p>
          <h2 id="experience-title" className="rw-display mt-2 text-2xl text-ivory sm:text-3xl">
            {t('experience.pickTitle')}
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{t('experience.pickCopy')}</p>

          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {PATHS.map(({ id, Icon, titleKey, copyKey, tone }) => (
              <button
                key={id}
                type="button"
                onClick={() => onPick?.(id)}
                className={`group relative overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br ${tone} p-5 text-left transition hover:border-white/30`}
              >
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-white/10 text-white">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <span className="mt-3 block text-base font-bold text-ivory">{t(titleKey)}</span>
                <span className="mt-1 block text-[11.5px] leading-relaxed text-slate-300">{t(copyKey)}</span>
                <span className="mt-3 inline-flex items-center text-[11px] font-semibold text-fuchsia-200">
                  {t('experience.continue')} →
                </span>
              </button>
            ))}
          </div>

          <div className="mt-5 flex items-center justify-between gap-3 border-t border-white/10 pt-4">
            <button
              type="button"
              onClick={() => onClose?.()}
              className="text-[11px] font-medium text-slate-400 transition hover:text-slate-200"
            >
              {t('experience.decideLater')}
            </button>
            <span className="text-[10px] text-slate-500">{t('experience.switchLaterHint')}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
