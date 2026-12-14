import { useState } from 'react';
import { ShieldAlert, CheckCircle2, X } from 'lucide-react';
import { apiFetch } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { enumLabel } from '../i18n/labels.js';
import { useDialogA11y } from '../hooks/useDialogA11y.js';

const REPORT_REASON_IDS = [
  'suspected_underage',
  'nudity_or_sexual_content',
  'harassment_or_bullying',
  'threats_or_intimidation',
  'fake_profile_or_impersonation',
  'fraud_or_payment_scam',
  'unwanted_sexual_messages',
  'hate_speech',
  'spam',
  'other'
];

export function ReportModal({ target, onClose }) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submittedReport, setSubmittedReport] = useState(null);
  const dialogRef = useDialogA11y(Boolean(target), onClose);

  if (!target) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    if (!reason) {
      setError(t('report.selectReason'));
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const isCommunity = target.entityType === 'community';
      const isCommunityMessage = target.entityType === 'community_message';
      const res = await apiFetch(
        isCommunityMessage
          ? `/api/communities/messages/${target.entityId}/report`
          : isCommunity ? `/api/communities/${target.entityId}/report` : '/api/reports',
        {
          method: 'POST',
          body: JSON.stringify(isCommunity || isCommunityMessage
            ? { report_category: reason, description }
            : {
                reported_entity_type: target.entityType,
                reported_entity_id: target.entityId,
                reported_user_id: target.userId || null,
                reported_character_id: target.characterId || null,
                character_name_snapshot: target.characterName || '',
                room_id: target.roomId || null,
                report_category: reason,
                description
              })
        }
      );
      setSubmittedReport(res.report);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center overflow-y-auto bg-black/75 p-3 backdrop-blur-sm">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-modal-title"
        tabIndex={-1}
        className="max-h-[calc(100dvh-1.5rem)] w-full max-w-md overflow-y-auto rounded-3xl border border-white/12 bg-[#0f0b1a]/80 p-5 shadow-[0_40px_100px_-40px_rgba(0,0,0,0.95)] backdrop-blur-2xl"
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-rose-400">
            <ShieldAlert className="h-5 w-5" />
            <h3 id="report-modal-title" className="font-semibold text-white">
              {submittedReport ? t('report.submittedTitle') : t('report.title', { type: enumLabel(t, 'report.entity', target.entityType) })}
            </h3>
          </div>
          <button data-dialog-initial-focus onClick={onClose} aria-label={t('common.close')} className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        {submittedReport ? (
          <div className="space-y-4 text-sm">
            <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-emerald-200">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                {t('report.received')}
              </div>
              <p className="mt-2 text-xs text-emerald-100/80">
                {t('report.reviewNote')}
              </p>
            </div>
            <div className="rounded-xl bg-[#090612] p-3 text-xs space-y-1 border border-white/5">
              <div><span className="text-slate-300">{t('report.id')}</span> <span className="font-mono text-white">{submittedReport.report_number}</span></div>
              <div><span className="text-slate-300">{t('report.status')}</span> <span className="text-amber-300 uppercase">{enumLabel(t, 'report.status', submittedReport.status)}</span></div>
              <div><span className="text-slate-300">{t('report.priority')}</span> <span className="text-slate-200 uppercase">{enumLabel(t, 'report.priority', submittedReport.priority)}</span></div>
            </div>
            <button onClick={onClose} className="w-full rounded-xl bg-fuchsia-600 py-2.5 font-semibold text-white hover:bg-fuchsia-500">
              {t('report.done')}
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3 text-sm">
            <div className="rounded-xl bg-[#090612]/80 p-3 border border-white/10">
              <div className="text-xs text-slate-300">{t('report.target')}</div>
              <div className="font-medium text-white">{target.label || `${enumLabel(t, 'report.entity', target.entityType)} #${target.entityId}`}</div>
              {target.previewText && (
                <div className="mt-1 truncate text-xs text-slate-300 italic">"{target.previewText}"</div>
              )}
            </div>

            <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
              {REPORT_REASON_IDS.map((reasonId) => (
                <label
                  key={reasonId}
                  className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-xs transition ${
                    reason === reasonId
                      ? 'border-fuchsia-500 bg-fuchsia-500/15 text-white'
                      : 'border-white/10 bg-[#090612]/50 text-slate-300 hover:border-white/25'
                  }`}
                >
                  <input
                    type="radio"
                    name="report_reason"
                    value={reasonId}
                    checked={reason === reasonId}
                    onChange={() => setReason(reasonId)}
                    className="accent-fuchsia-500"
                  />
                  <span>{t(`report.reason.${reasonId}`)}</span>
                </label>
              ))}
            </div>

            <div>
              <label htmlFor="report-details" className="mb-1 block text-xs text-slate-300">{t('report.detailsLabel')}</label>
              <textarea
                id="report-details"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('report.detailsPlaceholder')}
                className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-fuchsia-500 focus:outline-none"
              />
            </div>

            <p className="text-[11px] text-slate-300">{t('report.confidential')}</p>

            {error && <div role="alert" className="rounded-lg bg-rose-500/20 px-3 py-2 text-xs text-rose-300">{error}</div>}

            <div className="flex gap-2 pt-1">
              <button type="button" onClick={onClose} className="flex-1 rounded-xl border border-white/10 py-2.5 text-xs font-medium text-slate-300 hover:bg-white/5">
                {t('report.cancel')}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 rounded-xl bg-rose-600 py-2.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {submitting ? t('report.submitting') : t('report.submit')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
