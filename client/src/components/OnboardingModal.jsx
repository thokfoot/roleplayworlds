import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, Crown, MessagesSquare, Sparkles, Theater, Users, X } from 'lucide-react';
import { apiFetch } from '../api';
import { useDialogA11y } from '../hooks/useDialogA11y.js';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { DISCUSSION_TOPICS, saveExperience } from '../lib/experience.js';

// Genre cards. Visuals reuse the AI-generated world art already shipped with the
// app (client/public/worlds), so onboarding keeps one consistent art direction.
const GENRES = [
  {
    id: 'travel-romance',
    key: 'travel',
    themeSlug: 'midnight-train',
    image: '/worlds/midnight-train.jpg',
    interests: ['travel', 'storytelling', 'roleplay']
  },
  {
    id: 'flirty-thriller',
    key: 'thriller',
    themeSlug: 'late-night-cab',
    image: '/worlds/late-night-cab.jpg',
    interests: ['movies', 'series', 'storytelling']
  },
  {
    id: 'bold-romance',
    key: 'bold',
    themeSlug: 'office-overtime',
    image: '/worlds/office-overtime.jpg',
    interests: ['books', 'storytelling', 'roleplay']
  },
  {
    id: 'social-drama',
    key: 'drama',
    themeSlug: 'college-reunion',
    image: '/worlds/college-reunion.jpg',
    interests: ['friendship', 'music', 'storytelling']
  },
  {
    id: 'mystery-suspense',
    key: 'mystery',
    themeSlug: 'haunted-haveli',
    image: '/worlds/haunted-haveli.jpg',
    interests: ['books', 'movies', 'storytelling']
  },
  {
    id: 'cozy-slice',
    key: 'cozy',
    themeSlug: 'monsoon-cafe',
    image: '/worlds/monsoon-cafe.jpg',
    interests: ['food', 'cooking', 'music']
  }
];

const MODES = [
  {
    id: 'audience',
    image: '/worlds/college-reunion.jpg',
    Icon: Users
  },
  {
    id: 'owner',
    image: '/worlds/office-overtime.jpg',
    Icon: Crown
  }
];

// Two ways into the site. The same two choices sit in the top bar afterwards.
const PATHS = [
  {
    id: 'roleplay',
    Icon: Theater,
    titleKey: 'experience.roleplay',
    copyKey: 'experience.roleplayCardCopy',
    ctaKey: 'experience.roleplayCta',
    tone: 'from-fuchsia-600/45 via-purple-700/30 to-[#0f0b1a]'
  },
  {
    id: 'discussion',
    Icon: MessagesSquare,
    titleKey: 'experience.discussion',
    copyKey: 'experience.discussionCardCopy',
    ctaKey: 'experience.discussionCta',
    tone: 'from-cyan-500/40 via-sky-700/25 to-[#0f0b1a]'
  }
];

function storageKey(user) {
  return `rw_onboarded_v2_${user?.id ?? 'guest'}`;
}

export function isOnboarded(user) {
  if (!user?.id) return true;
  try {
    return Boolean(window.localStorage.getItem(storageKey(user)));
  } catch {
    return true;
  }
}

export function OnboardingModal({
  open,
  user,
  interests = [],
  initialExperience = '',
  onComplete,
  onClose
}) {
  const dialogRef = useDialogA11y(open, onClose);
  const { t } = useI18n();
  // 1 = pick role play or discussion, 2 = who you are (role play) or topics
  // (discussion), 3 = genre (role play only).
  const [step, setStep] = useState(1);
  const [experience, setExperience] = useState('roleplay');
  const [mode, setMode] = useState('');
  const [genre, setGenre] = useState('');
  const [topics, setTopics] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setStep(1);
      setExperience(initialExperience === 'discussion' ? 'discussion' : 'roleplay');
      setMode('');
      setTopics([]);
      setError('');
      setSaving(false);
    }
  }, [open, initialExperience]);

  const selectedGenre = useMemo(() => GENRES.find((g) => g.id === genre) || null, [genre]);
  const isOwner = mode === 'owner';
  const isDiscussion = experience === 'discussion';

  function remember(choice, chosenExperience = experience) {
    saveExperience(chosenExperience);
    try {
      window.localStorage.setItem(storageKey(user), JSON.stringify({
        primary_mode: choice,
        experience: chosenExperience,
        at: new Date().toISOString()
      }));
    } catch {
      // Private mode: the modal simply shows again next time.
    }
  }

  function skip() {
    remember('later');
    onClose?.();
  }

  async function saveMode(nextMode) {
    await apiFetch('/api/me/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ primary_mode: nextMode })
    }).catch(() => null);
  }

  async function finishAsOwner() {
    setSaving(true);
    setError('');
    try {
      await saveMode('owner');
      if (user?.role === 'participant') {
        await apiFetch('/api/auth/become-master', { method: 'POST' }).catch(() => null);
      }
      remember('owner', 'roleplay');
      onComplete?.({ primary_mode: 'owner', experience: 'roleplay', intent: 'owner' });
      onClose?.();
    } catch (err) {
      setError(err.message || t('onboard.errChoice'));
    } finally {
      setSaving(false);
    }
  }

  async function finishAsAudience(genreId) {
    const picked = GENRES.find((g) => g.id === genreId) || selectedGenre;
    if (!picked) return;
    setSaving(true);
    setError('');
    try {
      await saveMode('audience');
      const merged = [...new Set([...(interests || []), ...picked.interests])].slice(0, 12);
      await apiFetch('/api/me/interests', {
        method: 'PUT',
        body: JSON.stringify({ interests: merged })
      }).catch(() => null);
      remember('audience', 'roleplay');
      onComplete?.({ primary_mode: 'audience', experience: 'roleplay', intent: 'audience', genre: picked, interests: merged });
      onClose?.();
    } catch (err) {
      setError(err.message || t('onboard.errChoices'));
    } finally {
      setSaving(false);
    }
  }

  async function finishAsDiscussion() {
    setSaving(true);
    setError('');
    try {
      await saveMode('audience');
      const picked = topics
        .map((id) => DISCUSSION_TOPICS.find((item) => item.id === id))
        .filter(Boolean)
        .map((item) => t(item.labelKey));
      const merged = [...new Set([...(interests || []), ...picked])].slice(0, 12);
      if (picked.length) {
        await apiFetch('/api/me/interests', {
          method: 'PUT',
          body: JSON.stringify({ interests: merged })
        }).catch(() => null);
      }
      remember('audience', 'discussion');
      onComplete?.({ primary_mode: 'audience', experience: 'discussion', topics: picked, interests: merged });
      onClose?.();
    } catch (err) {
      setError(err.message || t('onboard.errChoices'));
    } finally {
      setSaving(false);
    }
  }

  function toggleTopic(id) {
    setTopics((current) => (
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id].slice(0, 5)
    ));
  }

  if (!open) return null;

  const title = step === 1
    ? t('experience.pickTitle')
    : isDiscussion
      ? t('onboard.titleTopics')
      : step === 2
        ? t('onboard.welcome', { name: user?.display_name ? `, ${user.display_name}` : '' })
        : t('onboard.titleGenre');
  const subtitle = step === 1
    ? t('experience.pickCopy')
    : isDiscussion
      ? t('onboard.subtitleTopics')
      : step === 2
        ? t('onboard.subtitleMode')
        : t('onboard.subtitleGenre');
  // Role play is three steps now (way in, who you are, genre), so the old
  // "step 1 of 2" labels are replaced by what each step asks for.
  const eyebrow = step === 1
    ? t('experience.step')
    : isDiscussion
      ? t('experience.discussion')
      : isOwner
        ? t('onboard.eyebrowOwner')
        : step === 2 ? t('experience.stepWho') : t('experience.stepGenre');

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/75 p-2 backdrop-blur-sm sm:items-center sm:p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-title"
        className="relative w-full max-w-3xl overflow-hidden rounded-t-3xl border border-white/10 bg-[#0f0b1a] shadow-2xl sm:rounded-3xl"
      >
        {step !== 1 ? (
          <button
            type="button"
            onClick={skip}
            aria-label={t('onboard.skipClose')}
            className="absolute right-3 top-3 z-10 grid h-9 w-9 place-items-center rounded-full bg-black/40 text-slate-300 transition hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}

        <div className="max-h-[88vh] overflow-y-auto p-5 sm:p-7">
          <p className="rw-eyebrow">
            <span className="rw-eyebrow-rule" aria-hidden="true" />
            {eyebrow}
          </p>
          <h2 id="onboarding-title" className="rw-display mt-2 text-2xl text-ivory sm:text-3xl">{title}</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{subtitle}</p>

          {step === 1 ? (
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              {PATHS.map(({ id, Icon, titleKey, copyKey, ctaKey, tone }) => {
                const active = experience === id;
                return (
                  <div
                    key={id}
                    className={`flex flex-col overflow-hidden rounded-2xl border transition ${
                      active
                        ? 'border-fuchsia-400/60 shadow-[0_0_0_1px_rgba(217,70,239,0.35)]'
                        : 'border-white/10 hover:border-white/25'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setExperience(id)}
                      aria-pressed={active}
                      className={`block w-full flex-1 bg-gradient-to-br ${tone} p-5 text-left`}
                    >
                      <span className="flex items-start justify-between gap-2">
                        <span className="grid h-11 w-11 place-items-center rounded-xl bg-white/10 text-white">
                          <Icon className="h-5 w-5" aria-hidden="true" />
                        </span>
                        {active ? (
                          <span className="grid h-6 w-6 place-items-center rounded-full bg-fuchsia-500 text-white">
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-3 block text-base font-bold text-ivory">{t(titleKey)}</span>
                      <span className="mt-1 block text-[11.5px] leading-relaxed text-slate-300">{t(copyKey)}</span>
                    </button>
                    <div className="mt-auto px-3 pb-3 pt-3">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          setExperience(id);
                          setStep(2);
                        }}
                        className="rw-btn rw-btn-primary min-h-10 w-full justify-center px-4 text-xs disabled:opacity-40"
                      >
                        {t(ctaKey)}
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : isDiscussion ? (
            <div className="mt-5">
              <div className="flex flex-wrap gap-2">
                {DISCUSSION_TOPICS.map((item) => {
                  const active = topics.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => toggleTopic(item.id)}
                      aria-pressed={active}
                      className={`rw-chip min-h-10 ${active ? 'border-fuchsia-400/70 text-fuchsia-100' : ''}`}
                    >
                      {t(item.labelKey)}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[10.5px] text-slate-500">{t('onboard.topicsHint')}</p>
            </div>
          ) : step === 2 ? (
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              {MODES.map(({ id, image, Icon }) => {
                const title = t(`onboard.${id}Title`);
                const copy = t(`onboard.${id}Copy`);
                const cta = t(`onboard.${id}Cta`);
                const active = mode === id;
                return (
                  <div
                    key={id}
                    className={`flex flex-col overflow-hidden rounded-2xl border transition ${
                      active
                        ? 'border-fuchsia-400/60 shadow-[0_0_0_1px_rgba(217,70,239,0.35)]'
                        : 'border-white/10 hover:border-white/25'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setMode(id)}
                      aria-pressed={active}
                      className="block w-full flex-1 text-left"
                    >
                      <span className="relative block">
                        <img
                          src={image}
                          alt=""
                          loading="lazy"
                          onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }}
                          className="h-32 w-full object-cover sm:h-36"
                        />
                        <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0f0b1a] via-[#0f0b1a]/40 to-transparent" />
                        {active ? (
                          <span className="absolute right-2 top-2 grid h-6 w-6 place-items-center rounded-full bg-fuchsia-500 text-white">
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          </span>
                        ) : null}
                      </span>
                      <span className="block p-4">
                        <span className="flex items-center gap-2">
                          <span className="grid h-8 w-8 place-items-center rounded-lg bg-white/[0.06] text-fuchsia-200">
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <span className="text-sm font-bold text-ivory">{title}</span>
                        </span>
                        <span className="mt-2 block text-[11px] leading-relaxed text-slate-400">{copy}</span>
                      </span>
                    </button>
                    <div className="mt-auto px-4 pb-4 pt-3">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          setMode(id);
                          if (id === 'owner') finishAsOwner();
                          else setStep(3);
                        }}
                        className="rw-btn rw-btn-primary min-h-10 w-full px-4 text-xs disabled:opacity-40"
                      >
                        {id === 'owner' && saving && active ? t('onboard.opening') : cta}
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {GENRES.map((g) => {
                const active = genre === g.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      if (saving) return;
                      setGenre(g.id);
                      finishAsAudience(g.id);
                    }}
                    aria-pressed={active}
                    className={`group relative overflow-hidden rounded-2xl border text-left transition disabled:opacity-60 ${
                      active
                        ? 'border-fuchsia-400/70 shadow-[0_0_0_1px_rgba(217,70,239,0.4)]'
                        : 'border-white/10 hover:border-white/30'
                    }`}
                  >
                    <img
                      src={g.image}
                      alt=""
                      loading="lazy"
                      onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }}
                      className="h-28 w-full object-cover transition duration-300 group-hover:scale-[1.03] sm:h-32"
                    />
                    <span className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-[#0b0813] via-[#0b0813]/70 to-transparent" />
                    <span className="absolute inset-x-0 bottom-0 p-2.5">
                      <span className="block text-[12px] font-bold text-ivory">{t(`onboard.genre.${g.key}.label`)}</span>
                      <span className="mt-0.5 hidden text-[10px] leading-snug text-slate-300 sm:block">{t(`onboard.genre.${g.key}.blurb`)}</span>
                    </span>
                    {active ? (
                      <span className="absolute right-2 top-2 grid h-6 w-6 place-items-center rounded-full bg-fuchsia-500 text-white">
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}

          {error ? <p role="alert" className="mt-4 text-[11px] text-rose-400">{error}</p> : null}

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
            {step === 1 ? (
              <button
                type="button"
                onClick={skip}
                className="text-[11px] font-medium text-slate-400 transition hover:text-slate-200"
              >
                {t('onboard.decideLater')}
              </button>
            ) : <span />}
            <div className="flex items-center gap-2">
              {step > 1 ? (
                <button
                  type="button"
                  onClick={() => setStep(step === 3 ? 2 : 1)}
                  className="rw-btn rw-btn-ghost min-h-10 px-3 text-xs"
                >
                  {t('onboard.back')}
                </button>
              ) : null}
              {step === 3 ? (
                <span className="text-[11px] text-slate-400">{saving ? t('onboard.opening') : t('onboard.subtitleGenre')}</span>
              ) : null}
              {isDiscussion && step === 2 ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={finishAsDiscussion}
                  className="rw-btn rw-btn-primary min-h-11 px-6 text-xs disabled:opacity-40"
                >
                  {saving ? t('onboard.opening') : t('onboard.enterDiscussions')}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
