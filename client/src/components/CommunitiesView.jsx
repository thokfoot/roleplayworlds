import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight, Check, Compass, Globe2, Lock, Plus, Radio, Search, ShieldCheck, Sparkles, Users, X
} from 'lucide-react';
import { apiFetch } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import {
  AGE_BAND_OPTIONS, ALL_CATEGORIES, ALL_LANGUAGES, ALL_VISIBILITIES,
  COMMUNITY_CATEGORIES, ageBandLabel, categoryLabel, membershipLabel
} from '../lib/social';
import { PageHeader } from './ui';

function CommunityCard({ community, onOpen, onJoin, joining }) {
  const { t } = useI18n();
  const label = membershipLabel(community);
  const isMember = community.membership_status === 'active';

  return (
    <article className="rw-card rw-card-lift flex h-full flex-col gap-3 p-5">
      <div className="flex items-start justify-between gap-2">
        <span className="rw-badge border border-fuchsia-400/25 bg-fuchsia-500/10 text-fuchsia-200">
          {categoryLabel(community.category_slug)}
        </span>
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400">
          {community.visibility === 'private'
            ? <Lock className="h-3 w-3" aria-hidden="true" />
            : <Globe2 className="h-3 w-3" aria-hidden="true" />}
          {community.visibility === 'private' ? t('communities.private') : t('communities.public')}
        </span>
      </div>

      <button type="button" onClick={() => onOpen(community.id)} className="text-left">
        <h3 className="rw-display text-[1.35rem] leading-tight text-ivory line-clamp-2">{community.name}</h3>
        <p className="mt-1 line-clamp-3 text-[13px] leading-relaxed text-slate-300">{community.description}</p>
      </button>

      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-medium text-slate-300">
        <span className="inline-flex items-center gap-1">
          <Users className="h-3.5 w-3.5 text-fuchsia-300" aria-hidden="true" />
          {t('communities.memberCount', { count: community.member_count })}
        </span>
        {community.live_session_count > 0 ? (
          <span className="inline-flex items-center gap-1 text-emerald-200">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
            {t('communities.liveNow', { count: community.live_session_count })}
          </span>
        ) : null}
        {community.language_code ? (
          <span className="inline-flex items-center gap-1">
            <Globe2 className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
            {community.language_code.toUpperCase()}
          </span>
        ) : null}
        <span className="inline-flex items-center gap-1 text-amber-200">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          {ageBandLabel(community.age_group, t)}
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3">
        <span className="min-w-0 truncate text-[11px] text-slate-400">
          {community.host ? `${t('communities.hostedBy')} ${community.host.display_name}` : ''}
        </span>
        {isMember ? (
          <button type="button" onClick={() => onOpen(community.id)} className="rw-btn rw-btn-quiet min-h-9 px-3 text-[11px]">
            <Check className="h-3 w-3" aria-hidden="true" />
            {label}
          </button>
        ) : community.membership_status === 'pending' ? (
          <span className="rw-badge border border-amber-400/25 bg-amber-500/10 text-amber-200">
            {t('communities.requestPending')}
          </span>
        ) : (
          <button
            type="button"
            disabled={joining}
            onClick={() => onJoin(community)}
            className="rw-btn rw-btn-primary min-h-9 px-3.5 text-[11px]"
          >
            {community.visibility === 'private' ? t('communities.requestJoin') : t('communities.join')}
          </button>
        )}
      </div>
    </article>
  );
}

export function CommunitiesView({
  currentUser,
  onOpenCommunity,
  onRequireAuth,
  onToast,
  openCreate = false,
  onConsumeOpenCreate = () => {}
}) {
  const { t } = useI18n();
  const [communities, setCommunities] = useState([]);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState(ALL_CATEGORIES);
  const [language, setLanguage] = useState(ALL_LANGUAGES);
  const [visibility, setVisibility] = useState(ALL_VISIBILITIES);
  const [ageGroup, setAgeGroup] = useState('all');
  const [liveOnly, setLiveOnly] = useState(false);
  const [mineOnly, setMineOnly] = useState(false);
  const [joiningId, setJoiningId] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    name: '', description: '', category_slug: 'books', language_code: '',
    visibility: 'public', rules: '', max_participants: 50, age_group: 'all_adults'
  });
  const [creating, setCreating] = useState(false);

  // The Home "Create a community" action lands here with openCreate=true, so
  // the create form opens immediately instead of another list screen.
  useEffect(() => {
    if (!openCreate) return;
    if (!currentUser) {
      onRequireAuth();
      onConsumeOpenCreate();
      return;
    }
    setShowCreate(true);
    onConsumeOpenCreate();
  }, [openCreate, currentUser, onRequireAuth, onConsumeOpenCreate]);

  const load = useCallback(async () => {
    setStatus('loading');
    setError('');
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (category !== ALL_CATEGORIES) params.set('category', category);
      if (language !== ALL_LANGUAGES) params.set('language', language);
      if (visibility !== ALL_VISIBILITIES) params.set('visibility', visibility);
      if (ageGroup !== 'all') params.set('age_group', ageGroup);
      if (liveOnly) params.set('live', '1');
      if (mineOnly) params.set('mine', '1');
      const res = await apiFetch(`/api/communities?${params.toString()}`);
      setCommunities(res.communities || []);
      setStatus('ready');
    } catch (err) {
      setError(err.message);
      setStatus('error');
    }
  }, [query, category, language, visibility, ageGroup, liveOnly, mineOnly]);

  useEffect(() => {
    const timer = setTimeout(load, 220);
    return () => clearTimeout(timer);
  }, [load]);

  async function handleJoin(community) {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    setJoiningId(community.id);
    try {
      const res = await apiFetch(`/api/communities/${community.id}/join`, { method: 'POST' });
      onToast?.(res.membership_status === 'pending'
        ? t('communities.requestedToast')
        : t('communities.joinedToast'));
      await load();
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setJoiningId(null);
    }
  }

  async function handleCreate(e) {
    e.preventDefault();
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    setCreating(true);
    try {
      const res = await apiFetch('/api/communities', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          max_participants: Number(form.max_participants) || 50
        })
      });
      onToast?.(t('communities.createdToast'));
      setShowCreate(false);
      setForm({
        name: '', description: '', category_slug: 'books', language_code: '',
        visibility: 'public', rules: '', max_participants: 50, age_group: 'all_adults'
      });
      onOpenCommunity(res.community.id);
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        eyebrow={t('communitiesPage.eyebrow')}
        title={t('communitiesPage.title')}
        subtitle={t('communitiesPage.subtitle')}
        action={(
          <button
            type="button"
            onClick={() => {
              if (!currentUser) { onRequireAuth(); return; }
              setShowCreate(true);
            }}
            className="rw-btn rw-btn-primary min-h-11 px-5 text-xs"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('communitiesPage.createCta')}
          </button>
        )}
      />

      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">{t('communitiesPage.searchPlaceholder')}</span>
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('communitiesPage.searchPlaceholder')}
            className="rw-field min-h-12 w-full rounded-full pl-11 pr-4 text-[14px]"
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-[11px] text-slate-300">
            <Compass className="h-3.5 w-3.5 text-fuchsia-300" aria-hidden="true" />
            <select
              aria-label={t('communitiesPage.categoryFilter')}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="max-w-[10rem] bg-transparent text-[11px] font-semibold text-slate-300 outline-none"
            >
              <option value={ALL_CATEGORIES}>{t('communitiesPage.allCategories')}</option>
              {COMMUNITY_CATEGORIES.map((item) => (
                <option key={item.slug} value={item.slug}>{item.label}</option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-[11px] text-slate-300">
            <Globe2 className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
            <select
              aria-label={t('communitiesPage.languageFilter')}
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="max-w-[9rem] bg-transparent text-[11px] font-semibold text-slate-300 outline-none"
            >
              <option value={ALL_LANGUAGES}>{t('communitiesPage.allLanguages')}</option>
              {['en', 'hi', 'es', 'pt-BR', 'fr', 'de', 'ar', 'id', 'ja', 'ko', 'bn', 'ta'].map((code) => (
                <option key={code} value={code}>{code.toUpperCase()}</option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-[11px] text-slate-300">
            <ShieldCheck className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
            <select
              aria-label={t('communities.ageFilterLabel')}
              value={ageGroup}
              onChange={(e) => setAgeGroup(e.target.value)}
              className="max-w-[9rem] bg-transparent text-[11px] font-semibold text-slate-300 outline-none"
            >
              <option value="all">{t('communitiesPage.allAges')}</option>
              {AGE_BAND_OPTIONS.map((band) => (
                <option key={band.key} value={band.key}>{t(band.labelKey)}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            aria-pressed={liveOnly}
            onClick={() => setLiveOnly((value) => !value)}
            className="rw-chip"
          >
            <Radio className="h-3.5 w-3.5" aria-hidden="true" />
            {t('communitiesPage.liveOnly')}
          </button>
          {currentUser ? (
            <button
              type="button"
              aria-pressed={mineOnly}
              title={t('communitiesPage.mineHint')}
              onClick={() => setMineOnly((value) => !value)}
              className="rw-chip"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {t('communitiesPage.mineOnly')}
            </button>
          ) : null}
        </div>
      </div>

      {status === 'loading' && communities.length === 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <div key={index} className="rw-card overflow-hidden p-5">
              <div className="rw-skeleton h-5 w-2/3 rounded" />
              <div className="rw-skeleton mt-3 h-16 w-full rounded" />
              <div className="rw-skeleton mt-4 h-9 w-1/2 rounded-full" />
            </div>
          ))}
        </div>
      ) : status === 'error' ? (
        <div role="alert" className="rw-card p-8 text-center">
          <p className="text-sm font-semibold text-rose-100">{error}</p>
          <button type="button" onClick={load} className="rw-btn rw-btn-quiet mx-auto mt-4 min-h-10 px-4 text-xs">
            {t('common.retry')}
          </button>
        </div>
      ) : communities.length === 0 ? (
        <div className="rw-glass flex flex-col items-center gap-3 rounded-3xl px-5 py-10 text-center">
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-fuchsia-500/25 to-indigo-600/25 ring-1 ring-white/15">
            <Users className="h-6 w-6 text-fuchsia-200" aria-hidden="true" />
          </span>
          <div>
            <h3 className="rw-display text-[1.5rem] text-ivory">{t('communitiesPage.emptyTitle')}</h3>
            <p className="mx-auto mt-1.5 max-w-sm text-[13px] leading-relaxed text-slate-300">
              {t('communitiesPage.emptyBody')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!currentUser) { onRequireAuth(); return; }
              setShowCreate(true);
            }}
            className="rw-btn rw-btn-primary min-h-11 px-5 text-xs"
          >
            {t('communitiesPage.createCta')}
          </button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {communities.map((community) => (
            <CommunityCard
              key={community.id}
              community={community}
              joining={joiningId === community.id}
              onOpen={onOpenCommunity}
              onJoin={handleJoin}
            />
          ))}
        </div>
      )}

      <p className="mt-6 text-center text-[11px] leading-relaxed text-slate-500">
        {t('communitiesPage.audienceNote')}
      </p>

      {showCreate ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center" role="dialog" aria-modal="true" aria-label={t('communitiesPage.createTitle')}>
          <form onSubmit={handleCreate} className="rw-panel max-h-[88vh] w-full max-w-xl overflow-y-auto space-y-4 p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="rw-eyebrow">
                  <span className="rw-eyebrow-rule" aria-hidden="true" />
                  {t('communitiesPage.createEyebrow')}
                </p>
                <h2 className="rw-display mt-1.5 text-2xl text-ivory">{t('communitiesPage.createTitle')}</h2>
              </div>
              <button type="button" onClick={() => setShowCreate(false)} aria-label={t('common.close')} className="rw-btn rw-btn-ghost min-h-9 px-2">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div>
              <label className="rw-label" htmlFor="community-name">{t('communitiesPage.nameLabel')}</label>
              <input
                id="community-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                minLength={3}
                maxLength={60}
                required
                placeholder={t('communitiesPage.namePlaceholder')}
                className="rw-field"
              />
            </div>

            <div>
              <label className="rw-label" htmlFor="community-description">{t('communitiesPage.descriptionLabel')}</label>
              <textarea
                id="community-description"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                minLength={10}
                maxLength={280}
                rows={3}
                required
                placeholder={t('communitiesPage.descriptionPlaceholder')}
                className="rw-field resize-none"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="rw-label" htmlFor="community-category">{t('communitiesPage.categoryLabel')}</label>
                <select
                  id="community-category"
                  value={form.category_slug}
                  onChange={(e) => setForm({ ...form, category_slug: e.target.value })}
                  className="rw-field"
                >
                  {COMMUNITY_CATEGORIES.map((item) => (
                    <option key={item.slug} value={item.slug}>{item.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="rw-label" htmlFor="community-language">{t('communitiesPage.languageLabel')}</label>
                <select
                  id="community-language"
                  value={form.language_code}
                  onChange={(e) => setForm({ ...form, language_code: e.target.value })}
                  className="rw-field"
                >
                  <option value="">{t('communitiesPage.anyLanguage')}</option>
                  {['en', 'hi', 'es', 'pt-BR', 'fr', 'de', 'ar', 'id', 'ja', 'ko', 'bn', 'ta'].map((code) => (
                    <option key={code} value={code}>{code.toUpperCase()}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="rw-label" htmlFor="community-visibility">{t('communitiesPage.visibilityLabel')}</label>
                <select
                  id="community-visibility"
                  value={form.visibility}
                  onChange={(e) => setForm({ ...form, visibility: e.target.value })}
                  className="rw-field"
                >
                  <option value="public">{t('communities.public')}</option>
                  <option value="private">{t('communities.private')}</option>
                </select>
              </div>
              <div>
                <label className="rw-label" htmlFor="community-age">{t('communitiesPage.ageLabel')}</label>
                <select
                  id="community-age"
                  value={form.age_group}
                  onChange={(e) => setForm({ ...form, age_group: e.target.value })}
                  className="rw-field"
                >
                  {AGE_BAND_OPTIONS.map((band) => (
                    <option key={band.key} value={band.key}>{t(band.labelKey)}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="rw-label" htmlFor="community-max">{t('communitiesPage.maxLabel')}</label>
                <input
                  id="community-max"
                  type="number"
                  min={5}
                  max={200}
                  value={form.max_participants}
                  onChange={(e) => setForm({ ...form, max_participants: e.target.value })}
                  className="rw-field"
                />
              </div>
            </div>

            <div>
              <label className="rw-label" htmlFor="community-rules">{t('communitiesPage.rulesLabel')}</label>
              <textarea
                id="community-rules"
                value={form.rules}
                onChange={(e) => setForm({ ...form, rules: e.target.value })}
                maxLength={1000}
                rows={3}
                placeholder={t('communitiesPage.rulesPlaceholder')}
                className="rw-field resize-none"
              />
            </div>

            <p className="rounded-xl border border-cyan-500/25 bg-cyan-500/[0.07] px-3 py-2.5 text-[11px] leading-relaxed text-cyan-100/85">
              {t('communitiesPage.ageHint')}
            </p>

            <div className="flex flex-col gap-2 sm:flex-row">
              <button type="submit" disabled={creating} className="rw-btn rw-btn-primary min-h-11 flex-1 text-xs">
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
                {creating ? t('communitiesPage.creating') : t('communitiesPage.createCta')}
              </button>
              <button type="button" onClick={() => setShowCreate(false)} className="rw-btn rw-btn-quiet min-h-11 px-4 text-xs">
                {t('common.cancel')}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
