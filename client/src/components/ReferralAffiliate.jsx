import { useState } from 'react';
import { Check, Copy, Users, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';

export function ReferralAffiliate({ user, onClose, asPage = false }) {
  const { t, formatCurrency, formatNumber } = useI18n();
  const [copied, setCopied] = useState(false);
  const [mode, setMode] = useState('demo');
  const referralCode = user?.viewer_code ? `RPW-${user.viewer_code}` : 'RPW-INVITE';
  const shareUrl = `${window.location.origin}/?ref=${encodeURIComponent(referralCode)}`;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = shareUrl;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className={`${asPage ? 'max-w-3xl mx-auto' : ''} rounded-2xl border border-white/10 bg-slate-900 p-4 sm:p-5 space-y-4 text-xs`}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-bold text-white text-sm">
          <Users className="h-4 w-4 text-emerald-400" /> {t('ref.title')}
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-white/10 bg-slate-950 p-0.5 text-[11px]">
            <button type="button" onClick={() => setMode('demo')} className={`px-2 py-1 rounded-md ${mode === 'demo' ? 'bg-fuchsia-600 text-white' : 'text-slate-400'}`}>
              {t('common.demo')}
            </button>
            <button type="button" onClick={() => setMode('live')} className={`px-2 py-1 rounded-md ${mode === 'live' ? 'bg-fuchsia-600 text-white' : 'text-slate-400'}`}>
              {t('common.liveLabel')}
            </button>
          </div>
          {onClose && (
            <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white" aria-label={t('common.close')}>
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      <p className="text-slate-300 leading-relaxed">{t('ref.desc')}</p>
      <div className={`rounded-xl border px-3 py-2 text-[11px] ${mode === 'demo' ? 'border-amber-500/30 bg-amber-500/10 text-amber-100' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100'}`}>
        {mode === 'demo' ? t('ref.demoMode') : t('ref.liveMode')}
      </div>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-950 p-3">
        <div className="min-w-0">
          <div className="text-[10px] uppercase tracking-wider text-slate-500">{t('ref.codeLabel')}</div>
          <div className="font-mono font-semibold text-fuchsia-300 truncate">{referralCode}</div>
          <div className="text-[11px] text-slate-500 truncate">{shareUrl}</div>
        </div>
        <button
          type="button"
          onClick={copyLink}
          className="flex items-center justify-center gap-1 rounded-lg bg-fuchsia-600 px-3 py-2 font-semibold text-white hover:bg-fuchsia-500 shrink-0"
        >
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? t('common.copied') : t('ref.copyLink')}
        </button>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {[
          [t('ref.clicks'), mode === 'demo' ? formatNumber(128) : '—'],
          [t('ref.signups'), mode === 'demo' ? formatNumber(24) : '—'],
          [t('ref.conversions'), mode === 'demo' ? formatNumber(7) : '—'],
          [t('ref.earnings'), mode === 'demo' ? formatCurrency(1240) : formatCurrency(0, 'INR', 2)]
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-white/10 bg-slate-950 p-3">
            <div className="text-slate-400 text-[11px]">{label}</div>
            <div className="text-white font-bold text-sm mt-1">{value}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
