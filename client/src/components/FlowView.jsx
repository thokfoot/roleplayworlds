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

// The same three picture steps as the home page, so both pages use one story:
// choose your world, become a character, shape the story together.
const STEPS = [
  {
    id: 'world',
    image: '/worlds/midnight-train.jpg',
    titleKey: 'landing.howChooseTitle',
    copyKey: 'landing.howChooseCopy'
  },
  {
    id: 'character',
    image: '/steps/step-2-character.jpg',
    titleKey: 'landing.howCharacterTitle',
    copyKey: 'landing.howCharacterCopy'
  },
  {
    id: 'story',
    image: '/steps/step-3-story.jpg',
    titleKey: 'landing.howTogetherTitle',
    copyKey: 'landing.howTogetherCopy'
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
            {t('flow.stepsTitle')}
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

      {/* The same three picture steps as the home page. */}
      <ol className="mt-8 grid gap-3 sm:grid-cols-3 sm:gap-4">
        {STEPS.map((step, stepIndex) => (
          <li key={step.id} className="rw-card rw-how-step">
            <div className="rw-how-step-art">
              <img
                src={step.image}
                alt=""
                loading="lazy"
                onError={(event) => { event.currentTarget.style.display = 'none'; }}
              />
              <span className="rw-how-step-shade" aria-hidden="true" />
              <span className="rw-how-step-num">{String(stepIndex + 1).padStart(2, '0')}</span>
            </div>
            <div className="min-w-0 flex-1 px-3 py-3 sm:px-4 sm:pb-4 sm:pt-3">
              <h3 className="rw-display text-[1.05rem] leading-tight text-ivory sm:text-[1.3rem]">{t(step.titleKey)}</h3>
              <p className="mt-1 text-[11.5px] leading-snug text-slate-300 sm:mt-1.5 sm:text-[13px]">{t(step.copyKey)}</p>
            </div>
          </li>
        ))}
      </ol>

      <h2 className="rw-display mt-9 text-[1.4rem] leading-tight text-ivory sm:text-[1.7rem]">
        {t('flow.pathsTitle')}
      </h2>

      <div className="mt-3 grid gap-3 md:grid-cols-2 md:gap-5">
        {PATHS.map(({ id, Icon, titleKey, stepKeys }) => (
          <article key={id} className="rw-card p-5">
            <h3 className="flex items-center gap-2 text-[15px] font-bold text-ivory">
              <Icon className="h-4 w-4 text-fuchsia-300" aria-hidden="true" />
              {t(titleKey)}
            </h3>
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
