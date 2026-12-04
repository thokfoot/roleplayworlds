import { useEffect, useState } from 'react';
import { Bell, CheckCircle2, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';

const SAVED_SETTINGS_KEY = 'roleplay-worlds-notification-settings';

export function NotificationPreferences({ onSave, onClose, asPage = false }) {
  const { t } = useI18n();
  const [settings, setSettings] = useState({
    room_starts: true,
    master_episodes: true,
    safety_reports: true,
    payout_updates: true
  });
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SAVED_SETTINGS_KEY);
      if (raw) setSettings((prev) => ({ ...prev, ...JSON.parse(raw) }));
    } catch {
      // ignore invalid storage
    }
  }, []);

  function handleSave() {
    localStorage.setItem(SAVED_SETTINGS_KEY, JSON.stringify(settings));
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
    if (onSave) onSave(settings);
  }

  return (
    <div className={`${asPage ? 'max-w-2xl mx-auto' : ''} rounded-2xl border border-white/10 bg-slate-900 p-4 sm:p-5 space-y-4 text-xs`}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-bold text-white text-sm">
          <Bell className="h-4 w-4 text-fuchsia-400" /> {t('notif.title')}
        </div>
        <div className="flex items-center gap-2">
          {savedNotice && (
            <span className="flex items-center gap-1 text-emerald-400 text-[11px]">
              <CheckCircle2 className="h-3.5 w-3.5" / > {t('common.saved')}
            </span>
          )}
          {onClose && (
            <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white" aria-label={t("common.close")}>
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      <p className="text-slate-400 text-[11px] leading-relaxed">{t('notif.demo')}</p>
      <div className="space-y-2 text-slate-200">
        {[
          ['room_starts', t('notif.roomStarts')],
          ['master_episodes', t('notif.masterEpisodes')],
          ['safety_reports', t('notif.safetyReports')],
          ['payout_updates', t('notif.payoutUpdates')]
        ].map(([key, label]) => (
          <label key={key} className="flex min-h-11 items-center gap-3 cursor-pointer rounded-lg px-2 text-slate-200 hover:bg-white/[0.03]">
            <input
              type="checkbox"
              checked={Boolean(settings[key])}
              onChange={(e) => setSettings((s) => ({ ...s, [key]: e.target.checked }))}
              className="h-4 w-4 shrink-0 accent-fuchsia-500"
            />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <button
        type="button"
        onClick={handleSave}
        className="min-h-11 rounded-xl bg-fuchsia-600 px-4 py-2 font-semibold text-white hover:bg-fuchsia-500"
      >
        {t('notif.save')}
      </button>
    </div>
  );
}
