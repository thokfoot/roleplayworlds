import { useEffect, useState } from 'react';
import { Bell, CheckCircle2, X } from 'lucide-react';
import { apiFetch } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';

const DEFAULT_SETTINGS = {
  room_starts: true,
  master_episodes: true,
  safety_reports: true,
  payout_updates: true,
  session_reminders: true,
  followed_hosts: true,
  community_updates: true
};

export function NotificationPreferences({ onSave, onClose, asPage = false }) {
  const { t } = useI18n();
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    let cancelled = false;
    apiFetch('/api/me/preferences')
      .then((res) => {
        if (!cancelled) {
          setSettings((prev) => ({ ...prev, ...(res.preferences?.notifications || {}) }));
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSave() {
    setSaving(true);
    setError('');
    try {
      const res = await apiFetch('/api/me/preferences', {
        method: 'PATCH',
        body: JSON.stringify({ notifications: settings })
      });
      const notifications = res.preferences?.notifications || settings;
      setSettings((prev) => ({ ...prev, ...notifications }));
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
      onSave?.(notifications);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const options = [
    ['room_starts', t('notif.roomStarts')],
    ['master_episodes', t('notif.masterEpisodes')],
    ['session_reminders', t('notif.sessionReminders')],
    ['community_updates', t('notif.communityUpdates')],
    ['followed_hosts', t('notif.followedHosts')],
    ['safety_reports', t('notif.safetyReports')],
    ['payout_updates', t('notif.payoutUpdates')]
  ];

  return (
    <div className={`${asPage ? 'max-w-2xl mx-auto' : ''} rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 sm:p-5 space-y-4 text-xs`}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-bold text-white text-sm">
          <Bell className="h-4 w-4 text-fuchsia-400" /> {t('notif.title')}
        </div>
        <div className="flex items-center gap-2">
          {savedNotice && (
            <span className="flex items-center gap-1 text-emerald-400 text-[11px]">
              <CheckCircle2 className="h-3.5 w-3.5" /> {t('common.saved')}
            </span>
          )}
          {onClose && (
            <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white" aria-label={t('common.close')}>
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      <p className="text-slate-300 text-[11px] leading-relaxed">{t('notif.demo')}</p>
      {error ? (
        <div role="alert" className="rounded-lg bg-rose-500/20 px-3 py-2 text-[11px] text-rose-300">{error}</div>
      ) : null}
      <div className="space-y-2 text-slate-200">
        {options.map(([key, label]) => (
          <label key={key} className="flex min-h-11 items-center gap-3 cursor-pointer rounded-lg px-2 text-slate-200 hover:bg-white/[0.03]">
            <input
              type="checkbox"
              checked={Boolean(settings[key])}
              disabled={loading || saving}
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
        disabled={loading || saving}
        className="min-h-11 rounded-xl bg-fuchsia-600 px-4 py-2 font-semibold text-white hover:bg-fuchsia-500 disabled:opacity-50"
      >
        {t('notif.save')}
      </button>
    </div>
  );
}
