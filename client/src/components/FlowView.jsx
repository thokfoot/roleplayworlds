import { ArrowRight, Crown, Users } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';

// The same two ways into a story that the home page shows, so both pages agree.
const PATHS = [
  {
    id: 'host',
    Icon: Crown,
    titleKey: 'landing.howHostTitle',
    stepKeys: ['landing.howHost1', 'landing.howHost2', 'landing.howHost3']
  },
  {
    id: 'join',
    Icon: Users,
    titleKey: 'landing.howJoinTitle',
    stepKeys: ['landing.howJoin1', 'landing.howJoin2', 'landing.howJoin3']
  }
];

export function FlowView({ currentUser, onRequireAuth, onOpenStudio, onBackHome }) {
  const { t } = useI18n();

  const start = () => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    onOpenStudio();
  };

  return (
    <div className="mx-auto max-w-5xl lg:flex lg:min-h-[calc(100dvh-9rem)] lg:flex-col lg:justify-center">
      <div className="grid items-center gap-6 lg:grid-cols-[1.08fr_0.92fr] lg:gap-10">
        <div>
          <p className="rw-eyebrow">
            <span className="rw-eyebrow-rule" aria-hidden="true" />
            {t('nav.howItWorks')}
          </p>
          <h1 className="rw-display mt-3 text-[clamp(2.2rem,5vw,3.4rem)] text-ivory">
            {t('landing.howSubtitle')}
          </h1>
          <div className="mt-6 flex max-w-md flex-col gap-2.5 sm:flex-row">
            <button type="button" onClick={start} className="rw-btn rw-btn-primary min-h-11 flex-1">
              {t('flow.startCta')}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
            <button type="button" onClick={onBackHome} className="rw-btn rw-btn-quiet min-h-11 flex-1 text-xs">
              {t('flow.homeCta')}
            </button>
          </div>
        </div>

        <div className="relative hidden overflow-hidden rounded-[1.8rem] border border-white/10 shadow-[0_36px_90px_-56px_rgba(0,0,0,0.95)] lg:block">
          <img
            src="/worlds/hero/midnight-train.jpg"
            alt=""
            loading="lazy"
            className="h-[24rem] w-full object-cover"
            onError={(event) => { event.currentTarget.src = '/worlds/fallback.svg'; }}
          />
          <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#08060d] via-[#08060d]/25 to-transparent" aria-hidden="true" />
          <span className="absolute inset-x-4 bottom-4 h-1 rounded-full bg-gradient-to-r from-fuchsia-400/80 via-fuchsia-300/40 to-transparent" aria-hidden="true" />
        </div>
      </div>

      <div className="mt-8 grid gap-3 md:grid-cols-2 md:gap-5">
        {PATHS.map(({ id, Icon, titleKey, stepKeys }) => (
          <article key={id} className="rw-card p-5">
            <h2 className="flex items-center gap-2 text-[15px] font-bold text-ivory">
              <Icon className="h-4 w-4 text-fuchsia-300" aria-hidden="true" />
              {t(titleKey)}
            </h2>
            <ol className="mt-4 space-y-3">
              {stepKeys.map((key, index) => (
                <li key={key} className="flex items-start gap-2.5">
                  <span className="grid h-5 w-5 shrink-0 place-items-center rounded-md bg-fuchsia-500/20 text-[10px] font-extrabold text-fuchsia-200">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <span className="min-w-0 text-[13.5px] leading-[1.45] text-slate-200">{t(key)}</span>
                </li>
              ))}
            </ol>
          </article>
        ))}
      </div>
    </div>
  );
}
