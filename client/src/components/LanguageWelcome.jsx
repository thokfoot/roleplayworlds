import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Globe, Sparkles } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y.js';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { isLocaleComplete } from '../i18n/index';

// A first-time visitor picks a language before anything else, then sees two
// short tips that point at the controls they will need later: the language
// button and the mode switch. The device remembers both tips are done.
const STORAGE_KEY = 'rw_welcome_v1';

export function isWelcomeDone() {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'done';
  } catch {
    return true;
  }
}

function markWelcomeDone() {
  try {
    localStorage.setItem(STORAGE_KEY, 'done');
  } catch {
    // A blocked storage still lets the visit continue.
  }
}

const STEPS = ['language', 'languageDone', 'tour-language', 'tour-switch'];

// One header sits on desktop and another on phones, so several nodes can carry
// the same marker. The first visible one is the one the train points at.
function targetRect(selector) {
  const nodes = Array.from(document.querySelectorAll(selector));
  for (const node of nodes) {
    const rect = node.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0 && window.getComputedStyle(node).visibility !== 'hidden') {
      return rect;
    }
  }
  return null;
}

function Spotlight({ selector, children }) {
  const [rect, setRect] = useState(null);

  const measure = useCallback(() => {
    setRect(selector ? targetRect(selector) : null);
  }, [selector]);

  useLayoutEffect(() => {
    measure();
    const nodes = Array.from(document.querySelectorAll(selector || ''));
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    nodes.forEach((node) => observer?.observe(node));
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    // The header can paint a moment after the overlay, so keep looking briefly.
    const timer = window.setInterval(measure, 250);
    const stop = window.setTimeout(() => window.clearInterval(timer), 3000);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
      window.clearInterval(timer);
      window.clearTimeout(stop);
    };
  }, [measure, selector]);

  const pad = 6;
  const hole = rect
    ? { left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }
    : null;

  // Four panels leave the marked control clear; everything else is dimmed and
  // blurred, so the eye lands on the one control the tip is about.
  const panel = 'fixed z-[90] bg-[#05030a]/72 backdrop-blur-[3px]';

  return (
    <>
      {hole ? (
        <>
          <div className={panel} style={{ left: 0, right: 0, top: 0, height: Math.max(0, hole.top) }} />
          <div className={panel} style={{ left: 0, right: 0, top: hole.top + hole.height, bottom: 0 }} />
          <div className={panel} style={{ top: hole.top, height: hole.height, left: 0, width: Math.max(0, hole.left) }} />
          <div className={panel} style={{ top: hole.top, height: hole.height, left: hole.left + hole.width, right: 0 }} />
          <div
            aria-hidden="true"
            className="pointer-events-none fixed z-[91] rounded-full ring-2 ring-fuchsia-300/90 shadow-[0_0_0_4px_rgba(217,70,239,0.28),0_0_38px_rgba(217,70,239,0.65)]"
            style={{ ...hole, animation: 'rw-tour-pulse 1.8s ease-in-out infinite' }}
          />
        </>
      ) : (
        <div className="fixed inset-0 z-[90] bg-[#05030a]/75 backdrop-blur-[3px]" />
      )}
      {children}
    </>
  );
}

export function LanguageWelcome({ open = false, onDone }) {
  const { t, appLanguage, setAppLanguage, registry, messages } = useI18n();
  const [stepIndex, setStepIndex] = useState(0);
  const dialogRef = useDialogA11y(open, () => finish());
  const startedRef = useRef(false);

  const step = STEPS[Math.min(stepIndex, STEPS.length - 1)];

  const finish = useCallback(() => {
    if (!open || !startedRef.current) return;
    markWelcomeDone();
    onDone?.();
  }, [open, onDone]);

  useEffect(() => {
    if (!open) {
      startedRef.current = false;
      setStepIndex(0);
    }
  }, [open]);

  if (!open) return null;

  const next = () => {
    startedRef.current = true;
    if (stepIndex >= STEPS.length - 1) {
      finish();
      return;
    }
    setStepIndex((value) => value + 1);
  };

  const completeLocales = registry.filter((entry) => isLocaleComplete(entry.code));
  const current = registry.find((entry) => entry.code === appLanguage) || registry[0];

  if (step === 'language') {
    return (
      <div className="fixed inset-0 z-[95] flex items-end justify-center bg-black/80 p-2 backdrop-blur-sm sm:items-center sm:p-4">
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="welcome-language-title"
          className="w-full max-w-xl overflow-hidden rounded-t-3xl border border-white/10 bg-[#0f0b1a] shadow-2xl sm:rounded-3xl"
        >
          <div className="max-h-[88vh] overflow-y-auto p-5 sm:p-7">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br from-teal-500 to-emerald-600 text-white ring-1 ring-white/20">
              <Globe className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2 id="welcome-language-title" className="rw-display mt-3 text-2xl text-ivory sm:text-3xl">
              {t('welcome.languageTitle')}
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{t('welcome.languageCopy')}</p>

            {/* The list scrolls on its own, so the continue button stays in view. */}
            <div className="mt-4 grid max-h-[46vh] gap-2 overflow-y-auto pr-1 sm:max-h-[40vh] sm:grid-cols-2">
              {completeLocales.map((entry) => {
                const selected = entry.code === appLanguage;
                return (
                  <button
                    key={entry.code}
                    type="button"
                    onClick={() => setAppLanguage(entry.code)}
                    aria-pressed={selected}
                    className={`flex min-h-11 items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left text-[13px] transition ${
                      selected
                        ? 'border-teal-300/60 bg-teal-500/15 font-semibold text-teal-50'
                        : 'border-white/10 bg-white/[0.03] text-slate-200 hover:border-white/25 hover:bg-white/[0.07]'
                    }`}
                  >
                    <span className="min-w-0 truncate">{entry.label}</span>
                    {selected ? <Check className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
                  </button>
                );
              })}
            </div>

            <div className="mt-5 flex items-center justify-between gap-3 border-t border-white/10 pt-4">
              <span className="truncate text-[10.5px] text-slate-500">
                {t('welcome.currentChoice', { language: current.label })}
              </span>
              <button type="button" onClick={next} className="rw-btn rw-btn-primary min-h-11 shrink-0 px-5 text-[13px]">
                {t('welcome.continue')}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (step === 'languageDone') {
    return (
      <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="welcome-done-title"
          className="w-full max-w-md rounded-3xl border border-white/10 bg-[#0f0b1a] p-6 text-center shadow-2xl"
        >
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-gradient-to-br from-teal-500 to-emerald-600 text-white ring-1 ring-white/20">
            <Check className="h-6 w-6" aria-hidden="true" />
          </span>
          <h2 id="welcome-done-title" className="rw-display mt-3 text-xl text-ivory">{t('welcome.savedTitle')}</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{t('welcome.savedCopy')}</p>
          <button type="button" onClick={next} className="rw-btn rw-btn-primary mt-5 min-h-11 w-full justify-center px-5 text-[13px]">
            {t('welcome.showMe')}
          </button>
        </div>
      </div>
    );
  }

  const isSwitch = step === 'tour-switch';
  const selector = isSwitch ? '[data-tour="experience-switch"]' : '[data-tour="language"]';

  return (
    <Spotlight selector={selector}>
      <div
        role="dialog"
        aria-modal="true"
        aria-live="polite"
        className="fixed inset-x-3 bottom-4 z-[93] mx-auto w-auto max-w-md rounded-2xl border border-fuchsia-400/40 bg-[#150c24]/97 p-4 shadow-[0_24px_70px_-30px_rgba(0,0,0,1)] sm:inset-x-auto sm:right-6"
      >
        <p className="rw-eyebrow">
          <Sparkles className="h-3 w-3" aria-hidden="true" />
          {isSwitch ? t('welcome.tourStepTwo') : t('welcome.tourStepOne')}
        </p>
        <h2 className="mt-1.5 text-[15px] font-bold text-ivory">
          {isSwitch ? t('welcome.tourSwitchTitle') : t('welcome.tourLanguageTitle')}
        </h2>
        <p className="mt-1 text-[12px] leading-relaxed text-slate-300">
          {isSwitch ? t('welcome.tourSwitchBody') : t('welcome.tourLanguageBody')}
        </p>
        <div className="mt-3 flex items-center justify-end gap-2">
          <button type="button" onClick={finish} className="text-[11px] font-semibold text-slate-400 transition hover:text-slate-200">
            {t('welcome.skip')}
          </button>
          <button type="button" onClick={next} className="rw-btn rw-btn-primary min-h-9 px-4 text-[12px]">
            {isSwitch ? t('welcome.gotIt') : t('welcome.next')}
          </button>
        </div>
      </div>
    </Spotlight>
  );
}
