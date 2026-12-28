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
import { STORY_LANGUAGES } from '../lib/discoveryFilters';
import { CreateCommunityWizard } from './CreateCommunityWizard';
import { PageHeader } from './ui';

export const COVER_STYLES = {
  starlight: 'from-fuchsia-500/35 via-purple-600/25 to-indigo-700/30',
  garden: 'from-emerald-500/35 via-teal-600/25 to-teal-900/30',
  cafe: 'from-amber-500/35 via-orange-600/25 to-orange-900/30',
  library: 'from-cyan-500/35 via-blue-600/25 to-blue-900/30',
  studio: 'from-rose-500/35 via-pink-600/25 to-purple-900/30'
};

function policyLabel(community, t) {
  if (community.join_policy === 'invite') return t('createCommunity.policyInvite');
  if (community.join_policy === 'approval' || (!community.join_policy && community.visibility === 'private')) {
    return t('createCommunity.policyApproval');
  }
  return t('createCommunity.policyOpen');
}

function CommunityCard({ community, onOpen, onJoin, joining }) {
  const { t } = useI18n();
  const isMember = community.membership_status === 'active';
  const cover = COVER_STYLES[community.cover_key] || COVER_STYLES.starlight;

  return (
    <article className="rw-card rw-card-lift flex h-full flex-col overflow-hidden">
      <div className={`relative h-24 bg-gradient-to-br ${cover}`} aria-hidden="true">
        <span className="absolute left-4 top-3 rounded-full bg-black/35 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-ivory backdrop-blur">
          {categoryLabel(community.category_slug)}
        </span>
        <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-black/35 px-2 py-1 text-[10px] font-semibold text-slate-100 backdrop-blur">
          {community.visibility === 'private'
            ? <Lock className="h-3 w-3" aria-hidden="true" />
            : <Globe2 className="h-3 w-3" aria-hidden="true" />}
          {community.visibility === 'private' ? t('communities.private') : t('communities.public')}
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-3 p-5">
        <button type="button" onClick={() => onOpen(community.id)} className="text-left">
          <h3 className="rw-display text-[1.35rem] leading-tight text-ivory line-clamp-2">{community.name}</h3>
          <p className="mt-1 line-clamp-3 text-[13px] leading-relaxed text-slate-300">{community.description}</p>
        </button>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-medium text-slate-300">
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

        <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">
          {policyLabel(community, t)}
          {community.host ? ` · ${t('communities.hostedBy')} ${community.host.display_name}` : ''}
        </p>

        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3">
          <button type="button" onClick={() => onOpen(community.id)} className="rw-btn rw-btn-quiet min-h-9 px-3 text-[11px]">
            {t('communities.viewCommunity')}
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </button>
          {isMember ? (
            <span className="rw-badge border border-emerald-400/25 bg-emerald-500/10 text-emerald-200">
              <Check className="h-3 w-3" aria-hidden="true" />
              {membershipLabel(community)}
            </span>
          ) : community.membership_status === 'pending' ? (
            <span className="rw-badge border border-amber-400/25 bg-amber-500/10 text-amber-200">
              {t('communities.requestPending')}
            </span>
          ) : community.membership_status === 'invited' ? (
            <button
              type="button"
              disabled={joining}
              onClick={() => onJoin(community)}
              className="rw-btn rw-btn-primary min-h-9 px-3.5 text-[11px]"
            >
              {t('communities.acceptInvite')}
            </button>
          ) : (
            <button
              type="button"
              disabled={joining}
              onClick={() => onJoin(community)}
              className="rw-btn rw-btn-primary min-h-9 px-3.5 text-[11px]"
            >
              {community.join_policy === 'approval' || community.visibility === 'private'
                ? t('communities.requestJoin')
                : t('communities.join')}
            </button>
          )}
        </div>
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

  function openWizard() {
    if (!currentUser) { onRequireAuth(); return; }
    setShowCreate(true);
  }

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title={t('communitiesPage.title')}
        subtitle={t('communitiesPage.subtitle')}
        action={(
          <button type="button" onClick={openWizard} className="rw-btn rw-btn-primary min-h-11 px-5 text-xs">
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
              {STORY_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>{lang.label}</option>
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
              <option value="all">{t('common.all')}</option>
              {AGE_BAND_OPTIONS.map((band) => (
                <option key={band.key} value={band.key}>{t(band.labelKey)}</option>
              ))}
            </select>
          </label>
          <button type="button" aria-pressed={liveOnly} onClick={() => setLiveOnly((value) => !value)} className="rw-chip">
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
            <div key={index} className="rw-card overflow-hidden">
              <div className="rw-skeleton h-24 w-full" />
              <div className="p-5"><div className="rw-skeleton h-5 w-2/3 rounded" /><div className="rw-skeleton mt-3 h-16 w-full rounded" /></div>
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
        <div className="rw-glass mx-auto flex max-w-xl flex-col items-center gap-3 rounded-3xl px-5 py-10 text-center">
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-fuchsia-500/25 to-indigo-600/25 ring-1 ring-white/15">
            <Users className="h-6 w-6 text-fuchsia-200" aria-hidden="true" />
          </span>
          <div>
            <h3 className="rw-display text-[1.5rem] text-ivory">{t('communitiesPage.emptyTitle')}</h3>
            <p className="mx-auto mt-1.5 max-w-sm text-[13px] leading-relaxed text-slate-300">{t('communitiesPage.emptyBody')}</p>
          </div>
          {query || category !== ALL_CATEGORIES || language !== ALL_LANGUAGES || visibility !== ALL_VISIBILITIES || ageGroup !== 'all' || liveOnly || mineOnly ? (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setCategory(ALL_CATEGORIES);
                setLanguage(ALL_LANGUAGES);
                setVisibility(ALL_VISIBILITIES);
                setAgeGroup('all');
                setLiveOnly(false);
                setMineOnly(false);
              }}
              className="rw-btn rw-btn-primary min-h-10 px-5 text-xs"
            >
              {t('explore.clear')}
            </button>
          ) : null}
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
        <CreateCommunityWizard
          currentUser={currentUser}
          onClose={() => setShowCreate(false)}
          onRequireAuth={onRequireAuth}
          onToast={onToast}
          onCreated={(id) => {
            setShowCreate(false);
            onOpenCommunity(id);
          }}
        />
      ) : null}
    </div>
  );
}
