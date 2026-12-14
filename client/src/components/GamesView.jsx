import { useEffect, useState } from 'react';
import { ArrowRight, Compass, Music, Sparkles, Trophy, Type, Users } from 'lucide-react';
import { apiFetch } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { PageHeader } from './ui';

const KIND_META = {
  quiz: { icon: Trophy, labelKey: 'games.kindQuiz' },
  trivia: { icon: Sparkles, labelKey: 'games.kindQuiz' },
  word_game: { icon: Type, labelKey: 'games.kindWordGame' },
  guess_song: { icon: Music, labelKey: 'games.kindGuessSong' },
  prompt: { icon: Users, labelKey: 'games.kindPrompt' }
};

export function GamesView({ onOpenCommunities, currentUser, onRequireAuth }) {
  const { t } = useI18n();
  const [templates, setTemplates] = useState([]);
  const [status, setStatus] = useState('loading');

  useEffect(() => {
    apiFetch('/api/activities')
      .then((res) => {
        setTemplates(res.templates || []);
        setStatus('ready');
      })
      .catch(() => setStatus('error'));
  }, []);

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        eyebrow={t('games.eyebrow')}
        title={t('games.title')}
        subtitle={t('games.subtitle')}
      />

      <div className="mb-6 flex items-start gap-3 rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.07] p-4">
        <Compass className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" aria-hidden="true" />
        <p className="text-[12px] leading-relaxed text-cyan-100/90">
          {t('games.howBody')}
        </p>
      </div>

      {status === 'loading' ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {[0, 1].map((index) => (
            <div key={index} className="rw-card p-5">
              <div className="rw-skeleton h-6 w-1/2 rounded" />
              <div className="rw-skeleton mt-3 h-14 w-full rounded" />
            </div>
          ))}
        </div>
      ) : status === 'error' ? (
        <div role="alert" className="rw-card p-8 text-center text-sm text-rose-100">{t('games.loadError')}</div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {templates.map((template) => {
            const meta = KIND_META[template.kind] || KIND_META.quiz;
            const Icon = meta.icon;
            return (
              <article key={template.id} className="rw-card flex flex-col gap-3 p-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br from-fuchsia-500/25 to-indigo-600/25 ring-1 ring-white/15">
                    <Icon className="h-5 w-5 text-fuchsia-200" aria-hidden="true" />
                  </span>
                  <span className="rw-badge border border-white/10 bg-white/[0.04] text-slate-300">
                    {t(meta.labelKey)}
                  </span>
                </div>
                <h3 className="rw-display text-[1.3rem] leading-tight text-ivory">{template.title}</h3>
                <p className="text-[13px] leading-relaxed text-slate-300">{template.description}</p>
                <p className="mt-auto text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                  {t('games.roundCount', { count: template.round_count })}
                </p>
              </article>
            );
          })}
        </div>
      )}

      <div className="mt-7 rw-panel flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center sm:p-6">
        <div>
          <h2 className="rw-display text-[1.4rem] text-ivory">{t('games.findSessionTitle')}</h2>
          <p className="mt-1 max-w-md text-[13px] leading-relaxed text-slate-300">{t('games.findSessionBody')}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (!currentUser && onRequireAuth) onRequireAuth();
            onOpenCommunities();
          }}
          className="rw-btn rw-btn-primary min-h-11 shrink-0 px-5 text-xs"
        >
          {t('games.browseCommunities')}
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
