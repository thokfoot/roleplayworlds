import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, Crown, Sparkles, Users, X } from 'lucide-react';
import { apiFetch } from '../api';
import { useDialogA11y } from '../hooks/useDialogA11y.js';

// Genre cards. Visuals reuse the AI-generated world art already shipped with the
// app (client/public/worlds), so onboarding keeps one consistent art direction.
const GENRES = [
  {
    id: 'travel-romance',
    label: 'Travel Romance',
    blurb: 'Trains, cabs and strangers who change the trip.',
    image: '/worlds/midnight-train.jpg',
    interests: ['travel', 'storytelling', 'roleplay']
  },
  {
    id: 'flirty-thriller',
    label: 'Flirty Thriller',
    blurb: 'Late-night rides, secrets and second thoughts.',
    image: '/worlds/late-night-cab.jpg',
    interests: ['movies', 'series', 'storytelling']
  },
  {
    id: 'bold-romance',
    label: 'Bold Romance',
    blurb: 'Old sparks, long hours and unfinished talk.',
    image: '/worlds/office-overtime.jpg',
    interests: ['storytelling', 'roleplay', 'poetry']
  },
  {
    id: 'social-drama',
    label: 'Social Drama',
    blurb: 'Reunions, rooftops and truth-hour confessions.',
    image: '/worlds/college-reunion.jpg',
    interests: ['culture', 'roleplay', 'storytelling']
  },
  {
    id: 'mystery-suspense',
    label: 'Mystery & Suspense',
    blurb: 'Locked doors, old houses and one missing letter.',
    image: '/worlds/haunted-haveli.jpg',
    interests: ['movies', 'books', 'storytelling']
  },
  {
    id: 'cozy-slice',
    label: 'Cozy Slice of Life',
    blurb: 'Rain, chai and easy conversations.',
    image: '/worlds/monsoon-cafe.jpg',
    interests: ['food', 'cooking', 'music']
  }
];

const MODES = [
  {
    id: 'audience',
    title: "I'm an Audience Member",
    copy: 'Discover communities, join conversations, meet people and take part in activities.',
    cta: 'Explore communities',
    image: '/worlds/college-reunion.jpg',
    Icon: Users
  },
  {
    id: 'owner',
    title: "I'm a Story Master",
    copy: 'Host themed chat rooms, choose a world and a cast, and run sessions on your schedule.',
    cta: 'Open the Studio',
    image: '/worlds/office-overtime.jpg',
    Icon: Crown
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
  onComplete,
  onClose
}) {
  const dialogRef = useDialogA11y(open, onClose);
  const [step, setStep] = useState(1);
  const [mode, setMode] = useState('');
  const [genre, setGenre] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setStep(1);
      setMode('');
      setError('');
      setSaving(false);
    }
  }, [open]);

  const selectedGenre = useMemo(() => GENRES.find((g) => g.id === genre) || null, [genre]);
  const isOwner = mode === 'owner';

  function remember(choice) {
    try {
      window.localStorage.setItem(storageKey(user), JSON.stringify({
        primary_mode: choice,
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
      remember('owner');
      onComplete?.({ primary_mode: 'owner', intent: 'owner' });
      onClose?.();
    } catch (err) {
      setError(err.message || 'Could not save your choice.');
    } finally {
      setSaving(false);
    }
  }

  async function finishAsAudience() {
    if (!selectedGenre) return;
    setSaving(true);
    setError('');
    try {
      await saveMode('audience');
      const merged = [...new Set([...(interests || []), ...selectedGenre.interests])].slice(0, 12);
      await apiFetch('/api/me/interests', {
        method: 'PUT',
        body: JSON.stringify({ interests: merged })
      }).catch(() => null);
      remember('audience');
      onComplete?.({ primary_mode: 'audience', intent: 'audience', genre: selectedGenre, interests: merged });
      onClose?.();
    } catch (err) {
      setError(err.message || 'Could not save your choices.');
    } finally {
      setSaving(false);
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-title"
        className="relative w-full max-w-3xl overflow-hidden rounded-t-3xl border border-white/10 bg-[#0f0b1a] shadow-2xl sm:rounded-3xl"
      >
        <button
          type="button"
          onClick={skip}
          aria-label="Skip"
          className="absolute right-3 top-3 z-10 grid h-9 w-9 place-items-center rounded-full bg-black/40 text-slate-300 transition hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="max-h-[88vh] overflow-y-auto p-5 sm:p-7">
          <p className="rw-eyebrow">
            <span className="rw-eyebrow-rule" aria-hidden="true" />
            {isOwner ? 'Host a themed room' : step === 1 ? 'Step 1 of 2' : 'Step 2 of 2'}
          </p>
          <h2 id="onboarding-title" className="rw-display mt-2 text-2xl text-ivory sm:text-3xl">
            {step === 1
              ? `Welcome${user?.display_name ? `, ${user.display_name}` : ''} — how do you want to start?`
              : 'What do you want to explore?'}
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
            {step === 1
              ? 'Choose how you want to begin. You can do both later — this only decides where we take you first.'
              : 'Pick one genre now — it personalises the communities and rooms we suggest. You can change it anytime in My Space.'}
          </p>

          {step === 1 ? (
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              {MODES.map(({ id, title, copy, cta, image, Icon }) => {
                const active = mode === id;
                return (
                  <div
                    key={id}
                    className={`overflow-hidden rounded-2xl border transition ${
                      active
                        ? 'border-fuchsia-400/60 shadow-[0_0_0_1px_rgba(217,70,239,0.35)]'
                        : 'border-white/10 hover:border-white/25'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setMode(id)}
                      aria-pressed={active}
                      className="block w-full text-left"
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
                    <div className="px-4 pb-4">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          setMode(id);
                          if (id === 'owner') finishAsOwner();
                          else setStep(2);
                        }}
                        className="rw-btn rw-btn-primary min-h-10 w-full px-4 text-xs disabled:opacity-40"
                      >
                        {id === 'owner' && saving && active ? 'Opening…' : cta}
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
                    onClick={() => setGenre(g.id)}
                    aria-pressed={active}
                    className={`group relative overflow-hidden rounded-2xl border text-left transition ${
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
                      <span className="block text-[12px] font-bold text-ivory">{g.label}</span>
                      <span className="mt-0.5 hidden text-[10px] leading-snug text-slate-300 sm:block">{g.blurb}</span>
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
            <button
              type="button"
              onClick={skip}
              className="text-[11px] font-medium text-slate-400 transition hover:text-slate-200"
            >
              Decide later
            </button>
            <div className="flex items-center gap-2">
              {step === 2 ? (
                <button type="button" onClick={() => setStep(1)} className="rw-btn rw-btn-ghost min-h-10 px-3 text-xs">
                  Back
                </button>
              ) : null}
              {step === 2 ? (
                <button
                  type="button"
                  disabled={!genre || saving}
                  onClick={finishAsAudience}
                  className="rw-btn rw-btn-primary min-h-11 px-6 text-xs disabled:opacity-40"
                >
                  {saving ? 'Opening…' : 'Join'}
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
