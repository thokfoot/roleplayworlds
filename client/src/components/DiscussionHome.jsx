import { useMemo, useState } from 'react';
import {
  ArrowRight, Brain, Briefcase, Clapperboard, Clock, Cpu, Gamepad2, GraduationCap,
  Heart, MessagesSquare, Music, Plane, Plus, Radio, Rocket, Search, Sparkles,
  Trophy, UtensilsCrossed, Users, X
} from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { DISCUSSION_TOPICS, roomMatchesTopic } from '../lib/experience.js';
import { LiveNowBoard } from './LiveNowBoard';

// One icon per topic, so a topic card reads before the label does.
const TOPIC_ICONS = {
  movies: Clapperboard,
  cricket: Trophy,
  career: Briefcase,
  startups: Rocket,
  relationships: Heart,
  college: GraduationCap,
  travel: Plane,
  music: Music,
  gaming: Gamepad2,
  food: UtensilsCrossed,
  tech: Cpu,
  health: Brain
};

function GroupCard({ room, onOpenRoom }) {
  const { t } = useI18n();
  const title = room.topic || room.title;
  const occupied = Number(room.occupied_participant_seats || 0);
  const capacity = Math.max(1, Number(room.cast_capacity || 5));
  const left = Math.max(0, capacity - occupied);
  const full = left === 0;

  return (
    <article className="rw-card rw-card-lift flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/35 bg-emerald-600/25 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-emerald-100">
          <Radio className="h-3 w-3" aria-hidden="true" />
          {t('common.live')}
        </span>
        <span className="inline-flex items-center gap-1 text-[11px] text-slate-300">
          <Clock className="h-3.5 w-3.5 text-ember" aria-hidden="true" />
          {t('rooms.durationShort', { mins: room.duration_minutes })}
        </span>
      </div>

      <div className="min-w-0">
        <h3 className="rw-display line-clamp-2 text-[1.2rem] leading-tight text-ivory">{title}</h3>
        {room.description && room.description !== title ? (
          <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-slate-300">{room.description}</p>
        ) : null}
      </div>

      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300">
        <span className="inline-flex items-center gap-1">
          <MessagesSquare className="h-3.5 w-3.5 text-fuchsia-300" aria-hidden="true" />
          {t('discuss.host', { name: room.master?.display_name || room.master?.username || t('rooms.storyMasterPill') })}
        </span>
        <span className="inline-flex items-center gap-1">
          <Users className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
          {full ? t('discuss.full') : t('discuss.seatsLeft', { count: left })}
        </span>
      </div>

      <button
        type="button"
        onClick={() => onOpenRoom(room.id)}
        className="rw-btn rw-btn-primary min-h-10 w-full justify-center px-4 text-xs"
      >
        {t('discuss.join')}
        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </article>
  );
}

function SkeletonCard() {
  return (
    <div className="rw-card animate-pulse p-4" aria-hidden="true">
      <div className="h-3 w-16 rounded bg-white/10" />
      <div className="mt-3 h-5 w-3/4 rounded bg-white/10" />
      <div className="mt-2 h-3 w-full rounded bg-white/[0.07]" />
      <div className="mt-5 h-10 w-full rounded bg-white/10" />
    </div>
  );
}

export function DiscussionHome({
  currentUser,
  rooms = [],
  roleplayRooms = [],
  loading = false,
  onOpenRoom,
  onStartGroup,
  onStartEarning,
  onBrowseAll,
  onRequireAuth
}) {
  const { t, formatNumber } = useI18n();
  const [topic, setTopic] = useState('');
  const [query, setQuery] = useState('');
  const topicLabel = topic ? t(DISCUSSION_TOPICS.find((item) => item.id === topic)?.labelKey) : '';

  // A topic card shows its live count, so the page reads before a tap.
  const stats = useMemo(() => {
    const out = {};
    for (const item of DISCUSSION_TOPICS) {
      const list = rooms.filter((room) => roomMatchesTopic(room, t(item.labelKey)));
      out[item.id] = {
        count: list.length,
        talking: list.reduce((sum, room) => sum + Number(room.occupied_participant_seats || 0), 0)
      };
    }
    return out;
  }, [rooms, t]);

  const shownTopics = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return DISCUSSION_TOPICS;
    return DISCUSSION_TOPICS.filter((item) => t(item.labelKey).toLowerCase().includes(q));
  }, [query, t]);

  const liveGroups = useMemo(() => {
    if (!topicLabel) return rooms;
    return rooms.filter((room) => roomMatchesTopic(room, topicLabel));
  }, [rooms, topicLabel]);

  const talking = rooms.reduce((sum, room) => sum + Number(room.occupied_participant_seats || 0), 0);
  const showSkeleton = loading && rooms.length === 0;

  function start(topicText) {
    if (!currentUser) {
      onRequireAuth?.();
      return;
    }
    onStartGroup?.(topicText || '');
  }

  const emptyTitle = topicLabel ? t('discuss.emptyFilteredTitle') : t('discuss.emptyTitle');
  const emptyBody = topicLabel ? t('discuss.emptyFilteredBody') : t('discuss.emptyBody');

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5">
      {/* Hero: the choice is the topic, not a story. */}
      <section className="rw-card relative overflow-hidden p-5 sm:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-70"
          style={{
            background:
              'radial-gradient(120% 90% at 85% 0%, rgba(56,189,248,0.20) 0%, transparent 60%), radial-gradient(90% 90% at 10% 100%, rgba(217,70,239,0.20) 0%, transparent 65%)'
          }}
        />
        <div className="relative max-w-2xl">
          <p className="rw-eyebrow">
            <span className="rw-eyebrow-rule" aria-hidden="true" />
            {t('discuss.eyebrow')}
          </p>
          <h1 className="rw-display mt-2.5 text-[1.7rem] leading-[1.08] text-ivory sm:text-5xl">
            {t('discuss.heroTitle')}
          </h1>
          <p className="mt-2 max-w-xl text-[13px] leading-relaxed text-slate-300 sm:mt-3 sm:text-base">
            {t('discuss.heroCopy')}
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-2.5 sm:mt-6">
            <button
              type="button"
              onClick={() => start('')}
              className="rw-btn rw-btn-primary min-h-11 w-full justify-center px-5 text-xs sm:w-auto"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('discuss.startGroup')}
            </button>
            <button
              type="button"
              onClick={onBrowseAll}
              className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl px-4 text-[12.5px] font-semibold text-slate-300 transition hover:text-fuchsia-200 sm:w-auto"
            >
              {t('discuss.browseGroups')}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 text-[11px] font-semibold">
            {loading && rooms.length === 0 ? null : rooms.length > 0 ? (
              <>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-3 py-1.5 text-emerald-200">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                  {t('discuss.liveCount', { count: rooms.length })}
                </span>
                {talking > 0 ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-slate-300">
                    <Users className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
                    {t('discuss.peopleTalking', { count: formatNumber(talking) })}
                  </span>
                ) : null}
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-400/25 bg-fuchsia-500/10 px-3 py-1.5 text-fuchsia-200">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                {t('discuss.beFirst')}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Story rooms and group talks sit side by side, so a visitor can pick a
          seat count to trust before the tap. */}
      <LiveNowBoard
        roleplayRooms={roleplayRooms}
        discussionRooms={rooms}
        onOpenRoom={onOpenRoom}
        onStartRoom={() => onStartGroup?.('')}
        onStartEarning={onStartEarning}
        defaultTab="discussion"
      />

      {/* Picked topic stays in view while the page scrolls. */}
      {topicLabel ? (
        <div className="sticky top-[4.25rem] z-20 flex items-center justify-between gap-2 rounded-xl border border-fuchsia-400/40 bg-[#160b26]/95 px-3 py-2 shadow-[0_10px_30px_-18px_rgba(0,0,0,1)] backdrop-blur lg:top-[4.75rem]">
          <span className="inline-flex min-w-0 items-center gap-2 text-[12px] font-semibold text-ivory">
            <Radio className="h-3.5 w-3.5 shrink-0 text-fuchsia-300" aria-hidden="true" />
            <span className="truncate">{topicLabel}</span>
            {stats[topic]?.count ? (
              <span className="shrink-0 text-slate-400">· {formatNumber(stats[topic].count)}</span>
            ) : null}
          </span>
          <button
            type="button"
            onClick={() => setTopic('')}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-fuchsia-200 transition hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            {t('discuss.topicAll')}
          </button>
        </div>
      ) : null}

      {/* Live groups sit above the topics whenever a group is on. */}
      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <h2 className="rw-display text-xl text-ivory sm:text-2xl">
            {topicLabel
              ? `${t('discuss.liveTitle')} · ${topicLabel}`
              : rooms.length > 0
                ? t('discuss.liveNow')
                : t('discuss.liveTitle')}
          </h2>
          {rooms.length > 0 ? (
            <button
              type="button"
              onClick={onBrowseAll}
              className="text-[11px] font-semibold text-fuchsia-300 transition hover:text-fuchsia-200"
            >
              {t('discuss.seeAll')} →
            </button>
          ) : null}
        </div>

        {showSkeleton ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <p className="sr-only" role="status">{t('discuss.loadingGroups')}</p>
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : liveGroups.length === 0 ? (
          <div className="rw-card-inset flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-[13px] font-bold text-ivory">{emptyTitle}</p>
              <p className="mt-0.5 text-[11.5px] text-slate-400">{emptyBody}</p>
            </div>
            <button
              type="button"
              onClick={() => start(topicLabel || '')}
              className="inline-flex shrink-0 items-center gap-1 self-start rounded-lg px-2 py-1 text-[12px] font-semibold text-fuchsia-300 transition hover:bg-white/10 hover:text-fuchsia-200 sm:self-auto"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {topicLabel ? t('discuss.startWithTopic', { topic: topicLabel }) : t('discuss.startGroup')}
            </button>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {liveGroups.slice(0, 6).map((room) => (
              <GroupCard key={room.id} room={room} onOpenRoom={onOpenRoom} />
            ))}
          </div>
        )}
      </section>

      {/* Popular topics: one tap filters the live list above. */}
      <section>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="rw-display text-xl text-ivory sm:text-2xl">{t('discuss.topicsTitle')}</h2>
            <p className="mt-0.5 text-[11.5px] text-slate-400">{t('discuss.topicsHint')}</p>
          </div>
        </div>

        <div className="relative mt-3">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('discuss.searchTopics')}
            aria-label={t('discuss.searchTopics')}
            className="w-full rounded-xl border border-white/10 bg-white/[0.04] py-2.5 pl-9 pr-9 text-[13px] text-ivory placeholder:text-slate-500 focus:border-fuchsia-400/60 focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={t('discuss.clearSearch')}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 transition hover:text-ivory"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
          {shownTopics.map((item) => {
            const Icon = TOPIC_ICONS[item.id] || MessagesSquare;
            const active = topic === item.id;
            const count = stats[item.id]?.count || 0;
            const topicTalking = stats[item.id]?.talking || 0;
            return (
              <div
                key={item.id}
                className={`group relative overflow-hidden rounded-xl border bg-[#120a22] transition ${
                  active
                    ? 'border-fuchsia-400/70 shadow-[0_0_0_1px_rgba(232,121,249,0.4)]'
                    : 'border-white/10 hover:-translate-y-0.5 hover:border-white/30 hover:shadow-[0_18px_40px_-24px_rgba(0,0,0,0.9)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setTopic(active ? '' : item.id)}
                  aria-pressed={active}
                  className="block w-full text-left"
                >
                  <span className="relative block aspect-square overflow-hidden sm:aspect-[4/3]">
                    <img
                      src={item.image}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="absolute inset-0 h-full w-full object-cover opacity-90 transition duration-500 group-hover:scale-[1.04] group-hover:opacity-100"
                    />
                    <span
                      aria-hidden="true"
                      className="absolute inset-0"
                      style={{
                        background:
                          'linear-gradient(180deg, rgba(9,6,17,0.15) 0%, rgba(9,6,17,0.50) 50%, rgba(9,6,17,0.96) 100%)'
                      }}
                    />
                    <span className="absolute left-2 top-2 grid h-7 w-7 place-items-center rounded-lg border border-white/25 bg-black/60 text-white backdrop-blur">
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                    {count > 0 ? (
                      <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full border border-emerald-300/40 bg-black/70 px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.08em] text-emerald-100">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                        {t('discuss.liveCount', { count })}
                      </span>
                    ) : null}
                    <span className="absolute inset-x-0 bottom-0 block p-2.5 pb-3 pr-9">
                      <span className="rw-display block truncate text-[13px] leading-tight text-ivory drop-shadow-[0_2px_8px_rgba(0,0,0,0.7)] sm:text-base">
                        {t(item.labelKey)}
                      </span>
                      {topicTalking > 0 ? (
                        <span className="mt-0.5 block truncate text-[10px] text-slate-200/90">
                          {t('discuss.peopleTalking', { count: topicTalking })}
                        </span>
                      ) : null}
                    </span>
                  </span>
                </button>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-2 right-2 grid h-6 w-6 place-items-center rounded-full border border-white/25 bg-black/55 text-white opacity-0 transition group-hover:opacity-100"
                >
                  <ArrowRight className="h-3 w-3" />
                </span>
              </div>
            );
          })}
        </div>

        {shownTopics.length === 0 ? (
          <p className="mt-3 text-[12px] text-slate-400">
            {t('discuss.noTopicMatch', { query: query.trim() })}
          </p>
        ) : null}
      </section>

      {/* How a group runs. */}
      <section className="rw-card p-5 sm:p-6">
        <h2 className="rw-display text-xl text-ivory">{t('discuss.howTitle')}</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {[
            { n: 1, titleKey: 'discuss.how1Title', copyKey: 'discuss.how1Copy', Icon: MessagesSquare },
            { n: 2, titleKey: 'discuss.how2Title', copyKey: 'discuss.how2Copy', Icon: Users },
            { n: 3, titleKey: 'discuss.how3Title', copyKey: 'discuss.how3Copy', Icon: Sparkles }
          ].map(({ n, titleKey, copyKey, Icon }) => (
            <div key={n} className="rw-card-inset flex gap-3 p-4">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-fuchsia-500/25 to-cyan-500/20 text-fuchsia-100">
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-[12.5px] font-bold text-ivory">{t(titleKey)}</p>
                <p className="mt-1 text-[11.5px] leading-relaxed text-slate-400">{t(copyKey)}</p>
              </div>
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={() => start('')}
          className="mt-4 inline-flex items-center gap-1.5 text-[12px] font-semibold text-fuchsia-300 transition hover:text-fuchsia-200"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          {t('discuss.startGroup')}
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </section>
    </div>
  );
}
