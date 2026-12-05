import { ArrowRight, Handshake, Lock, MessageSquare, Sparkles, TrendingUp, UserPlus, Users } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';

const STEP_ICONS = [UserPlus, MessageSquare, Users, TrendingUp, Handshake];

export function FlowView({ currentUser, onRequireAuth, onOpenStudio, onBackHome }) {
  const { t } = useI18n();

  const steps = [
    { number: 1, title: t('flow.step1Title'), desc: t('flow.step1Desc') },
    { number: 2, title: t('flow.step2Title'), desc: t('flow.step2Desc') },
    { number: 3, title: t('flow.step3Title'), desc: t('flow.step3Desc') },
    { number: 4, title: t('flow.step4Title'), desc: t('flow.step4Desc'), locked: true },
    { number: 5, title: t('flow.step5Title'), desc: t('flow.step5Desc') }
  ];

  return (
    <div className="mx-auto max-w-5xl">
      <div className="grid gap-10 lg:grid-cols-[0.82fr_1.18fr] lg:gap-14">
        <div className="lg:sticky lg:top-24 lg:self-start">
          <p className="rw-eyebrow">
            <span className="rw-eyebrow-rule" aria-hidden="true" />
            {t('flow.eyebrow')}
          </p>
          <h1 className="rw-display mt-3 text-[clamp(2.4rem,5.2vw,3.6rem)] text-ivory">
            {t('flow.title')}
          </h1>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-slate-300">{t('flow.subtitle')}</p>

          <div className="mt-6 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-4 py-2.5 text-[11px] font-semibold text-slate-200">
            <Sparkles className="h-3.5 w-3.5 text-fuchsia-300" aria-hidden="true" />
            {t('flow.footerPill')}
          </div>

          <div className="mt-8 hidden space-y-2.5 lg:block">
            <button
              type="button"
              onClick={() => {
                if (!currentUser) {
                  onRequireAuth();
                  return;
                }
                onOpenStudio();
              }}
              className="rw-btn rw-btn-primary w-full"
            >
              {t('flow.startCta')}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
            <button type="button" onClick={onBackHome} className="rw-btn rw-btn-ghost w-full text-xs">
              {t('flow.homeCta')}
            </button>
          </div>
        </div>

        <ol className="space-y-3.5">
          {steps.map((step, index) => {
            const Icon = STEP_ICONS[index];
            return (
              <li
                key={step.number}
                className={`rw-card flex items-start gap-4 p-5 ${
                  step.locked ? 'border-dashed border-white/15 bg-white/[0.015]' : ''
                }`}
              >
                <div
                  className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl border text-sm font-extrabold ${
                    step.locked
                      ? 'border-white/15 bg-white/[0.03] text-slate-500'
                      : 'border-fuchsia-400/40 bg-fuchsia-500/15 text-fuchsia-100'
                  }`}
                  aria-hidden="true"
                >
                  {String(step.number).padStart(2, '0')}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Icon
                      aria-hidden="true"
                      className={`h-4 w-4 shrink-0 ${step.locked ? 'text-slate-500' : 'text-fuchsia-300'}`}
                    />
                    <h2 className={`text-[15px] font-bold tracking-tight ${step.locked ? 'text-slate-300' : 'text-ivory'}`}>
                      {step.title}
                    </h2>
                    {step.locked ? (
                      <span className="rw-badge border border-white/15 bg-white/[0.05] text-slate-300">
                        <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                        {t('flow.locked')}
                      </span>
                    ) : null}
                  </div>

                  <p className="mt-1 text-[13px] leading-relaxed text-slate-300">{step.desc}</p>

                  {step.locked ? (
                    <p className="mt-3 rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-[12px] leading-relaxed text-slate-300">
                      {t('flow.lockedNote')}
                    </p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>

        <div className="mt-6 space-y-2.5 lg:hidden">
          <button
            type="button"
            onClick={() => {
              if (!currentUser) {
                onRequireAuth();
                return;
              }
              onOpenStudio();
            }}
            className="rw-btn rw-btn-primary w-full"
          >
            {t('flow.startCta')}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" onClick={onBackHome} className="rw-btn rw-btn-ghost w-full text-xs">
            {t('flow.homeCta')}
          </button>
        </div>
      </div>
    </div>
  );
}
