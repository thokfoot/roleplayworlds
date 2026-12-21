import { Users, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';

export function ReferralAffiliate({ onClose, asPage = false }) {
  const { t } = useI18n();

  return (
    <div className={`${asPage ? 'max-w-3xl mx-auto' : ''} rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 sm:p-5 space-y-3 text-xs`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-bold text-white text-sm">
          <Users className="h-4 w-4 text-emerald-400" /> {t('ref.title')}
        </div>
        {onClose && (
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white" aria-label={t('common.close')}>
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <span className="rw-badge inline-block w-fit border border-amber-400/30 bg-amber-500/10 text-amber-200">{t('money.wip')}</span>
      <p className="text-[11px] leading-relaxed text-slate-300">{t('money.referrals')}</p>
    </div>
  );
}
