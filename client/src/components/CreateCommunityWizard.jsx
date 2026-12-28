import { useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Info, Plus, Users, X } from 'lucide-react';
import { apiFetch } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { AGE_BAND_OPTIONS, COMMUNITY_CATEGORIES } from '../lib/social';
import { STORY_LANGUAGES } from '../lib/discoveryFilters';

const STEPS = ['identity', 'audience', 'channels', 'review'];
const DEFAULT_CHANNELS = ['general', 'introductions', 'announcements', 'questions', 'activities'];
const COVERS = ['starlight', 'garden', 'cafe', 'library', 'studio'];

export function CreateCommunityWizard({ currentUser, onClose, onCreated, onRequireAuth, onToast }) {
  const { t } = useI18n();
  const [step, setStep] = useState(0);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({
    name: '',
    description: '',
    category_slug: 'books',
    language_code: '',
    cover_key: 'starlight',
    age_group: 'all_adults',
    visibility: 'public',
    join_policy: 'open',
    max_participants: 50,
    rules: '',
    default_channels: ['general', 'introductions', 'questions', 'activities']
  });

  function update(patch) {
    setForm((current) => ({ ...current, ...patch }));
  }

  function toggleChannel(key) {
    if (key === 'general') return;
    setForm((current) => ({
      ...current,
      default_channels: current.default_channels.includes(key)
        ? current.default_channels.filter((item) => item !== key)
        : [...current.default_channels, key]
    }));
  }

  function canContinue() {
    if (step === 0) return form.name.trim().length >= 3 && form.description.trim().length >= 10;
    return true;
  }

  async function submit() {
    if (!currentUser) { onRequireAuth(); return; }
    setCreating(true);
    try {
      const res = await apiFetch('/api/communities', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          max_participants: Number(form.max_participants) || 50,
          default_channels: form.default_channels.filter((key) => DEFAULT_CHANNELS.includes(key))
        })
      });
      onToast?.(t('communities.createdToast'));
      onCreated?.(res.community.id);
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center" role="dialog" aria-modal="true" aria-label={t('createCommunity.title')}>
      <div className="rw-panel flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden">
        <div className="flex items-start justify-between gap-3 border-b border-line/70 p-5">
          <div>
            <p className="rw-eyebrow">
              <span className="rw-eyebrow-rule" aria-hidden="true" />
              {t('createCommunity.eyebrow')}
            </p>
            <h2 className="rw-display mt-1.5 text-2xl text-ivory">{t('createCommunity.title')}</h2>
            <p className="mt-1 text-[11px] text-slate-400">
              {t('createCommunity.stepCount', { current: step + 1, total: STEPS.length })}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label={t('common.close')} className="rw-btn rw-btn-ghost min-h-9 px-2">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex gap-1 border-b border-line/60 px-5 py-2" aria-hidden="true">
          {STEPS.map((item, index) => (
            <span
              key={item}
              className={`h-1.5 flex-1 rounded-full ${index <= step ? 'bg-fuchsia-500' : 'bg-white/10'}`}
            />
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {step === 0 ? (
            <div className="space-y-3">
              <label className="rw-label" htmlFor="cw-name">{t('communitiesPage.nameLabel')}</label>
              <input
                id="cw-name"
                value={form.name}
                onChange={(e) => update({ name: e.target.value })}
                minLength={3}
                maxLength={60}
                placeholder={t('communitiesPage.namePlaceholder')}
                className="rw-field"
              />
              <label className="rw-label" htmlFor="cw-description">{t('communitiesPage.descriptionLabel')}</label>
              <textarea
                id="cw-description"
                value={form.description}
                onChange={(e) => update({ description: e.target.value })}
                minLength={10}
                maxLength={280}
                rows={3}
                placeholder={t('communitiesPage.descriptionPlaceholder')}
                className="rw-field resize-none"
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="rw-label" htmlFor="cw-category">{t('communitiesPage.categoryLabel')}</label>
                  <select id="cw-category" value={form.category_slug} onChange={(e) => update({ category_slug: e.target.value })} className="rw-field">
                    {COMMUNITY_CATEGORIES.map((category) => (
                      <option key={category.slug} value={category.slug}>{category.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="rw-label" htmlFor="cw-language">{t('communitiesPage.languageLabel')}</label>
                  <select id="cw-language" value={form.language_code} onChange={(e) => update({ language_code: e.target.value })} className="rw-field">
                    <option value="">{t('communitiesPage.anyLanguage')}</option>
                    {STORY_LANGUAGES.map((lang) => (
                      <option key={lang.code} value={lang.code}>{lang.label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <p className="rw-label">{t('createCommunity.coverLabel')}</p>
              <div className="flex flex-wrap gap-2">
                {COVERS.map((cover) => (
                  <button
                    key={cover}
                    type="button"
                    aria-pressed={form.cover_key === cover}
                    onClick={() => update({ cover_key: cover })}
                    className={`h-12 w-20 rounded-xl border-2 transition ${
                      form.cover_key === cover ? 'border-fuchsia-400' : 'border-white/10'
                    } ${cover.starlight ? 'bg-gradient-to-br from-fuchsia-500/40 to-indigo-700/40'
                      : cover.garden ? 'bg-gradient-to-br from-emerald-500/40 to-teal-800/40'
                        : cover.cafe ? 'bg-gradient-to-br from-amber-500/40 to-orange-900/40'
                          : cover.library ? 'bg-gradient-to-br from-cyan-500/40 to-blue-900/40'
                            : 'bg-gradient-to-br from-rose-500/40 to-purple-900/40'}`}
                  >
                    <span className="sr-only">{t(`createCommunity.cover_${cover}`)}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {step === 1 ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/[0.07] px-3 py-2.5 text-[11px] leading-relaxed text-cyan-100/85">
                <Info className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                {t('createCommunity.adultOnlyNote')}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="rw-label" htmlFor="cw-age">{t('communitiesPage.ageLabel')}</label>
                  <select id="cw-age" value={form.age_group} onChange={(e) => update({ age_group: e.target.value })} className="rw-field">
                    {AGE_BAND_OPTIONS.map((band) => (
                      <option key={band.key} value={band.key}>{t(band.labelKey)}</option>
                    ))}
                  </select>
                  <p className="mt-1 text-[10px] leading-relaxed text-slate-500">{t('communitiesPage.ageHint')}</p>
                </div>
                <div>
                  <label className="rw-label" htmlFor="cw-max">{t('communitiesPage.maxLabel')}</label>
                  <input id="cw-max" type="number" min={5} max={200} value={form.max_participants} onChange={(e) => update({ max_participants: e.target.value })} className="rw-field" />
                </div>
              </div>
              <div>
                <p className="rw-label">{t('createCommunity.visibilityLabel')}</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {['public', 'private'].map((visibility) => (
                    <button
                      key={visibility}
                      type="button"
                      aria-pressed={form.visibility === visibility}
                      onClick={() => update({ visibility })}
                      className={`rounded-xl border px-3 py-2.5 text-left text-[12px] ${
                        form.visibility === visibility
                          ? 'border-fuchsia-400/50 bg-fuchsia-500/10 text-ivory'
                          : 'border-white/10 bg-white/[0.03] text-slate-300'
                      }`}
                    >
                      <span className="block font-semibold">{t(`createCommunity.visibility_${visibility}`)}</span>
                      <span className="mt-0.5 block text-[10px] text-slate-400">{t(`createCommunity.visibilityHint_${visibility}`)}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="rw-label" htmlFor="cw-policy">{t('createCommunity.joinPolicyLabel')}</label>
                <select id="cw-policy" value={form.join_policy} onChange={(e) => update({ join_policy: e.target.value })} className="rw-field">
                  <option value="open">{t('createCommunity.policyOpen')}</option>
                  <option value="approval">{t('createCommunity.policyApproval')}</option>
                  <option value="invite">{t('createCommunity.policyInvite')}</option>
                </select>
                <p className="mt-1 text-[10px] leading-relaxed text-slate-500">{t('createCommunity.joinPolicyHint')}</p>
              </div>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="space-y-3">
              <p className="text-[12px] leading-relaxed text-slate-300">{t('createCommunity.channelsIntro')}</p>
              <div className="space-y-1.5">
                {DEFAULT_CHANNELS.map((key) => {
                  const checked = key === 'general' || form.default_channels.includes(key);
                  return (
                    <label
                      key={key}
                      className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-[12px] ${
                        checked ? 'border-fuchsia-400/40 bg-fuchsia-500/[0.07] text-ivory' : 'border-white/10 bg-white/[0.02] text-slate-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={key === 'general'}
                        onChange={() => toggleChannel(key)}
                        className="h-4 w-4 rounded border-white/20 bg-slate-900"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{t(`createCommunity.channel_${key}`)}</span>
                        <span className="block text-[10px] text-slate-400">{t(`createCommunity.channelHint_${key}`)}</span>
                      </span>
                      {key === 'general' ? (
                        <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-fuchsia-300">{t('ownerDash.requiredChannel')}</span>
                      ) : null}
                    </label>
                  );
                })}
              </div>
              <div>
                <label className="rw-label" htmlFor="cw-rules">{t('communitiesPage.rulesLabel')}</label>
                <textarea
                  id="cw-rules"
                  value={form.rules}
                  onChange={(e) => update({ rules: e.target.value })}
                  maxLength={1000}
                  rows={4}
                  placeholder={t('communitiesPage.rulesPlaceholder')}
                  className="rw-field resize-none"
                />
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="space-y-3">
              <div className="rw-card-inset space-y-2 p-4">
                <div className="flex items-center gap-2">
                  <span className={`h-10 w-14 rounded-lg ${form.cover_key === 'garden' ? 'bg-gradient-to-br from-emerald-500/40 to-teal-800/40'
                    : form.cover_key === 'cafe' ? 'bg-gradient-to-br from-amber-500/40 to-orange-900/40'
                      : form.cover_key === 'library' ? 'bg-gradient-to-br from-cyan-500/40 to-blue-900/40'
                        : form.cover_key === 'studio' ? 'bg-gradient-to-br from-rose-500/40 to-purple-900/40'
                          : 'bg-gradient-to-br from-fuchsia-500/40 to-indigo-700/40'}`} aria-hidden="true" />
                  <div className="min-w-0">
                    <h3 className="rw-display text-lg text-ivory">{form.name}</h3>
                    <p className="text-[10px] uppercase tracking-[0.12em] text-slate-400">
                      {COMMUNITY_CATEGORIES.find((category) => category.slug === form.category_slug)?.label}
                    </p>
                  </div>
                </div>
                <p className="text-[12px] leading-relaxed text-slate-300">{form.description}</p>
                <dl className="grid grid-cols-2 gap-2 text-[11px]">
                  <div><dt className="text-slate-500">{t('createCommunity.reviewAudience')}</dt><dd className="text-slate-200">{t(AGE_BAND_OPTIONS.find((band) => band.key === form.age_group)?.labelKey || 'communities.ageAll')}</dd></div>
                  <div><dt className="text-slate-500">{t('createCommunity.reviewAccess')}</dt><dd className="text-slate-200">{t(`createCommunity.policy_${form.join_policy}`)}</dd></div>
                  <div><dt className="text-slate-500">{t('createCommunity.reviewChannels')}</dt><dd className="text-slate-200">{form.default_channels.length + 1}</dd></div>
                  <div><dt className="text-slate-500">{t('createCommunity.reviewLimit')}</dt><dd className="text-slate-200">{form.max_participants}</dd></div>
                </dl>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-400">{t('createCommunity.reviewNote')}</p>
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-2 border-t border-line/70 p-4 sm:flex-row sm:items-center">
          {step > 0 ? (
            <button type="button" onClick={() => setStep((current) => current - 1)} className="rw-btn rw-btn-quiet min-h-11 px-4 text-xs">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              {t('common.back')}
            </button>
          ) : null}
          <span className="flex-1" />
          {step < STEPS.length - 1 ? (
            <button
              type="button"
              disabled={!canContinue()}
              onClick={() => setStep((current) => current + 1)}
              className="rw-btn rw-btn-primary min-h-11 px-5 text-xs"
            >
              {t('createCommunity.continue')}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              disabled={creating}
              onClick={submit}
              className="rw-btn rw-btn-primary min-h-11 px-5 text-xs"
            >
              {creating ? t('communitiesPage.creating') : t('communitiesPage.createCta')}
              <Check className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
