import { useMemo, useState } from 'react';
import {
  ArrowRight, Brain, Briefcase, Clapperboard, Cpu, Gamepad2, GraduationCap,
  Heart, MessagesSquare, Music, Plane, Plus, Rocket, Trophy,
  UtensilsCrossed, Users, Wallet, X, Coffee
} from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { DISCUSSION_TOPICS, roomMatchesTopic } from '../lib/experience.js';

// One icon and one soft colour per topic, so a topic tile reads before the
// label does. This is a lounge, not a story shelf: no dark art, no posters.
const TOPIC_STYLE = {
  movies: { Icon: Clapperboard, tint: 'bg-[#EDE9FE]', ink: 'text-[#6D28D9]' },
  cricket: { Icon: Trophy, tint: 'bg-[#DCFCE7]', ink: 'text-[#15803D]' },
  career: { Icon: Briefcase, tint: 'bg-[#E0F2FE]', ink: 'text-[#0369A1]' },
  startups: { Icon: Rocket, tint: 'bg-[#FFE4E6]', ink: 'text-[#BE123C]' },
  money: { Icon: Wallet, tint: 'bg-[#FEF3C7]', ink: 'text-[#B45309]' },
  relationships: { Icon: Heart, tint: 'bg-[#FCE7F3]', ink: 'text-[#BE185D]' },
  college: { Icon: GraduationCap, tint: 'bg-[#E0E7FF]', ink: 'text-[#4338CA]' },
  travel: { Icon: Plane, tint: 'bg-[#CCFBF1]', ink: 'text-[#0F766E]' },
  music: { Icon: Music, tint: 'bg-[#F3E8FF]', ink: 'text-[#7E22CE]' },
  gaming: { Icon: Gamepad2, tint: 'bg-[#DBEAFE]', ink: 'text-[#1D4ED8]' },
  food: { Icon: UtensilsCrossed, tint: 'bg-[#FFEDD5]', ink: 'text-[#C2410C]' },
  tech: { Icon: Cpu, tint: 'bg-[#E2E8F0]', ink: 'text-[#334155]' },
  daily: { Icon: Coffee, tint: 'bg-[#FFE4E6]', ink: 'text-[#9F1239]' },
  health: { Icon: Brain, tint: 'bg-[#DCFCE7]', ink: 'text-[#166534]' }
};

export function GroupCard({ room, onOpenRoom }) {
  const { t } = useI18n();
  const title = room.topic || room.title;
  const occupied = Number(room.occupied_participant_seats || 0);
  const capacity = Math.max(1, Number(room.cast_capacity || 5));
  const left = Math.max(0, capacity - occupied);
  const style = TOPIC_STYLE[room.topic_id] || { Icon: MessagesSquare, tint: 'bg-[#EDE9FE]', ink: 'text-[#6D28D9]' };
  const Icon = style.Icon;

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_10px_30px_-24px_rgba(49,26,94,0.45)] transition hover:-translate-y-0.5 hover:shadow-[0_18px_40px_-24px_rgba(49,26,94,0.45)]">
      <div className="flex items-center gap-2">
        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl ${style.tint} ${style.ink}`}>
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEE2E2] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[#B91C1C]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#EF4444]" aria-hidden="true" />
          {t('discuss.liveShort')}
        </span>
        <span className="ml-auto text-[11px] font-medium text-slate-500">
          {Math.max(occupied, 1) === 1
            ? (t('discuss.peopleInOne') || '1 person')
            : t('discuss.peopleIn', { count: Math.max(occupied, 1) })}
        </span>
      </div>

      <div className="min-w-0">
        <h3 className="line-clamp-2 text-[15px] font-bold leading-snug text-[#221B3A]">{title}</h3>
        {room.description && room.description !== title ? (
          <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-slate-500">{room.description}</p>
        ) : null}
      </div>

      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-slate-600">
        <span className="inline-flex items-center gap-1">
          <MessagesSquare className="h-3.5 w-3.5 text-violet-500" aria-hidden="true" />
          {t('discuss.masterName', { name: room.master?.display_name || room.master?.username || t('rooms.storyMasterPill') })}
        </span>
        <span className={`inline-flex items-center gap-1 ${left === 0 ? 'text-slate-400' : 'text-emerald-700'}`}>
          <Users className="h-3.5 w-3.5" aria-hidden="true" />
          {left === 0
            ? t('discuss.full')
            : left === 1
              ? t('discuss.seatsLeftOne')
              : t('discuss.seatsLeft', { count: left })}
        </span>
      </div>

      <button
        type="button"
        onClick={() => onOpenRoom(room.id)}
        className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-4 text-[12.5px] font-semibold text-white transition hover:bg-violet-700"
      >
        {t('discuss.join')}
        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </article>
  );
}

function SkeletonCard() {
  return (
    <div className="animate-pulse rounded-2xl border border-slate-200/70 bg-white p-4" aria-hidden="true">
      <div className="h-8 w-8 rounded-xl bg-slate-100" />
      <div className="mt-3 h-4 w-3/4 rounded bg-slate-100" />
      <div className="mt-2 h-3 w-full rounded bg-slate-100" />
      <div className="mt-5 h-10 w-full rounded bg-slate-100" />
    </div>
  );
}

export function DiscussionHome({
  currentUser,
  rooms = [],
  loading = false,
  onOpenRoom,
  onStartGroup,
  onBrowseAll,
  onRequireAuth
}) {
  const { t, formatNumber } = useI18n();
  const [topic, setTopic] = useState('');
  const topicLabel = topic ? t(DISCUSSION_TOPICS.find((item) => item.id === topic)?.labelKey) : '';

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

  const liveGroups = useMemo(() => {
    if (!topicLabel) return rooms;
    return rooms.filter((room) => roomMatchesTopic(room, topicLabel));
  }, [rooms, topicLabel]);

  const showSkeleton = loading && rooms.length === 0;

  function start(topicText) {
    if (!currentUser) {
      onRequireAuth?.();
      return;
    }
    onStartGroup?.(topicText || '');
  }

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 pb-2">
      {/* Hero: a welcome, not a poster. One clear pick: the topic. */}
      <section className="relative overflow-hidden rounded-[1.75rem] border border-white/70 bg-white px-5 py-5 shadow-[0_20px_60px_-40px_rgba(49,26,94,0.5)] sm:px-8 sm:py-7">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(90% 120% at 88% -10%, rgba(196,181,253,0.55) 0%, transparent 60%), radial-gradient(80% 110% at 0% 110%, rgba(253,186,196,0.42) 0%, transparent 62%), radial-gradient(60% 90% at 60% 110%, rgba(167,243,208,0.35) 0%, transparent 60%)'
          }}
        />
        <div className="relative max-w-xl rounded-2xl bg-white/90 p-4 shadow-[0_10px_30px_-24px_rgba(49,26,94,0.45)] sm:p-5">
          <p className="inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-white px-3 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-violet-700">
            <span className="h-1.5 w-1.5 rounded-full bg-violet-500" aria-hidden="true" />
            {t('discuss.eyebrow')}
          </p>
          <h1 className="mt-3 text-[1.7rem] font-extrabold leading-[1.14] tracking-[-0.01em] text-[#221B3A] sm:text-[2.45rem]">
            {t('discuss.heroTitle')}
          </h1>
          <p className="mt-2 text-[13.5px] leading-relaxed text-[#4B4563] sm:text-[15px]">
            {t('discuss.heroCopy')}
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => start('')}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-5 text-[13px] font-semibold text-white shadow-[0_12px_24px_-14px_rgba(124,58,237,0.9)] transition hover:bg-violet-700"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('discuss.startGroup')}
            </button>
            <button
              type="button"
              onClick={onBrowseAll}
              className="inline-flex min-h-11 items-center justify-center gap-1 px-2 text-[12.5px] font-semibold text-[#4B4563] transition hover:text-violet-700"
            >
              {t('discuss.browseGroups')}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {rooms.length > 0 ? (
            <p className="mt-4 inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-emerald-700">
              <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
              {t('discuss.liveCount', { count: formatNumber(rooms.length) })}
            </p>
          ) : null}
        </div>
      </section>

      {/* Live talks: real rooms only. No sample cards and no fake counts. */}
      <section id="live-groups" className="scroll-mt-24">
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <h2 className="text-[1.15rem] font-extrabold text-[#221B3A] sm:text-[1.35rem]">
              {topicLabel ? `${t('discuss.liveTitle')} · ${topicLabel}` : t('discuss.liveSection')}
            </h2>
            <p className="mt-0.5 text-[12px] text-slate-500">
              {showSkeleton
                ? t('discuss.loadingGroups')
                : liveGroups.length > 0
                  ? t('discuss.liveHint')
                  : (topicLabel ? t('discuss.emptyFilteredBody') : t('discuss.emptyBody'))}
            </p>
          </div>
          {rooms.length > 0 ? (
            <button
              type="button"
              onClick={onBrowseAll}
              className="shrink-0 text-[12px] font-semibold text-violet-700 transition hover:text-violet-900"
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
        ) : liveGroups.length > 0 ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {liveGroups.slice(0, 6).map((room) => (
              <GroupCard key={room.id} room={room} onOpenRoom={onOpenRoom} />
            ))}
          </div>
        ) : null}
      </section>

      {/* Topic discovery: friendly tiles, one tap to filter. */}
      <section className="rounded-[1.5rem] border border-slate-200/70 bg-[#FBF8FF] p-4 sm:p-6">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 className="text-[1.15rem] font-extrabold text-[#221B3A] sm:text-[1.35rem]">{t('discuss.topicsTitle')}</h2>
            <p className="mt-0.5 text-[12px] text-slate-500">{t('discuss.topicsHint')}</p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 pb-0.5 text-[11px] font-semibold text-violet-600">
            {t('discuss.swipeHint')}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </div>

        {/* Two short rows that slide sideways. All topics stay one tap away,
            and the section no longer pushes the page down. A fade at the right
            edge shows that more topics are waiting there. */}
        <div className="rw-no-scrollbar mt-3 grid auto-cols-[6.75rem] grid-flow-col grid-rows-2 gap-2 overflow-x-auto pb-1 sm:auto-cols-[8rem]">
          {DISCUSSION_TOPICS.map((item) => {
            const style = TOPIC_STYLE[item.id] || { Icon: MessagesSquare, tint: 'bg-[#EDE9FE]', ink: 'text-[#6D28D9]' };
            const Icon = style.Icon;
            const active = topic === item.id;
            const count = stats[item.id]?.count || 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTopic(active ? '' : item.id)}
                aria-pressed={active}
                className={`flex h-[4.75rem] flex-col items-start gap-1 overflow-hidden rounded-xl border bg-white p-2 text-left transition ${
                  active
                    ? 'border-violet-400 shadow-[0_0_0_2px_rgba(167,139,250,0.35)]'
                    : 'border-slate-200/80 hover:-translate-y-0.5 hover:border-violet-200 hover:shadow-[0_14px_30px_-22px_rgba(49,26,94,0.5)]'
                }`}
              >
                <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg ${style.tint} ${style.ink}`}>
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="line-clamp-2 text-[11px] font-bold leading-tight text-[#221B3A]">{t(item.labelKey)}</span>
                {count > 0 ? (
                  <span className="block w-full truncate text-[9.5px] font-semibold text-emerald-700">
                    {t('discuss.liveCount', { count })}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {topicLabel ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-[11.5px] text-slate-500">{t('discuss.topicSelected', { topic: topicLabel })}</span>
            <button
              type="button"
              onClick={() => setTopic('')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 transition hover:text-violet-700"
            >
              <X className="h-3 w-3" aria-hidden="true" />
              {t('discuss.topicAll')}
            </button>
          </div>
        ) : null}
      </section>

      {/* How a talk runs: one compact card, four short steps. */}
      <section className="rounded-[1.5rem] border border-slate-200/70 bg-white/70 p-4 sm:p-5">
        <h2 className="text-[1.05rem] font-extrabold text-[#221B3A] sm:text-[1.2rem]">{t('discuss.howTitle')}</h2>
        <div className="mt-2.5 grid gap-x-5 gap-y-2 sm:grid-cols-2">
          {[
            { n: '01', titleKey: 'discuss.how1Title', copyKey: 'discuss.how1Copy' },
            { n: '02', titleKey: 'discuss.how2Title', copyKey: 'discuss.how2Copy' },
            { n: '03', titleKey: 'discuss.how3Title', copyKey: 'discuss.how3Copy' },
            { n: '04', titleKey: 'discuss.how4Title', copyKey: 'discuss.how4Copy' }
          ].map(({ n, titleKey, copyKey }) => (
            <div key={n} className="flex gap-2.5">
              <span className="mt-0.5 text-[10.5px] font-bold tracking-[0.08em] text-violet-400">{n}</span>
              <div className="min-w-0">
                <p className="text-[12px] font-bold text-[#221B3A]">{t(titleKey)}</p>
                <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-slate-500">{t(copyKey)}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
