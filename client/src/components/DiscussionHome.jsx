import { useMemo, useState } from 'react';
import {
  ArrowRight, Brain, Briefcase, Clapperboard, Clock, Cpu, Gamepad2, GraduationCap,
  Heart, MessagesSquare, Music, Plane, Plus, Radio, Rocket, Sparkles, Trophy,
  UtensilsCrossed, Users
} from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { DISCUSSION_TOPICS, roomMatchesTopic } from '../lib/experience.js';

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

export function DiscussionHome({
  currentUser,
  rooms = [],
  onOpenRoom,
  onStartGroup,
  onBrowseAll,
  onRequireAuth
}) {
  const { t, formatNumber } = useI18n();
  const [topic, setTopic] = useState('');
  const topicLabel = topic ? t(DISCUSSION_TOPICS.find((item) => item.id === topic)?.labelKey) : '';

  const liveGroups = useMemo(() => {
    if (!topicLabel) return rooms;
    return rooms.filter((room) => roomMatchesTopic(room, topicLabel));
  }, [rooms, topicLabel]);

  const talking = rooms.reduce((sum, room) => sum + Number(room.occupied_participant_seats || 0), 0);

  function start(topicText) {
    if (!currentUser) {
      onRequireAuth?.();
      return;
    }
    onStartGroup?.(topicText || '');
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      {/* Hero: the choice is the topic, not a story. */}
      <section className="rw-card relative overflow-hidden p-6 sm:p-9">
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
          <h1 className="rw-display mt-3 text-3xl leading-[1.05] text-ivory sm:text-5xl">
            {t('discuss.heroTitle')}
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-300 sm:text-base">
            {t('discuss.heroCopy')}
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-2.5">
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
              className="rw-btn rw-btn-quiet min-h-11 w-full justify-center px-5 text-xs sm:w-auto"
            >
              {t('discuss.browseGroups')}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2 text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-3 py-1.5 text-emerald-200">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
              {t('discuss.liveCount', { count: rooms.length })}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-slate-300">
              <Users className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
              {t('discuss.peopleTalking', { count: formatNumber(talking) })}
            </span>
          </div>
        </div>
      </section>

      {/* Popular topics: one tap filters the live list below. */}
      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="rw-display text-xl text-ivory sm:text-2xl">{t('discuss.topicsTitle')}</h2>
            <p className="mt-0.5 text-[11.5px] text-slate-400">{t('discuss.topicsHint')}</p>
          </div>
          {topic ? (
            <button
              type="button"
              onClick={() => setTopic('')}
              className="rw-btn rw-btn-ghost min-h-9 px-3 text-[11px]"
            >
              {t('discuss.topicAll')}
            </button>
          ) : null}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {DISCUSSION_TOPICS.map((item) => {
            const Icon = TOPIC_ICONS[item.id] || MessagesSquare;
            const active = topic === item.id;
            const count = rooms.filter((room) => roomMatchesTopic(room, t(item.labelKey))).length;
            return (
              <div
                key={item.id}
                className={`group relative overflow-hidden rounded-2xl border bg-[#120a22] transition ${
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
                  <span className="relative block aspect-[16/10] overflow-hidden">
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
                          'linear-gradient(180deg, rgba(9,6,17,0.20) 0%, rgba(9,6,17,0.55) 52%, rgba(9,6,17,0.96) 100%)'
                      }}
                    />
                    <span className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-3">
                      <span className="grid h-10 w-10 place-items-center rounded-xl border border-white/25 bg-black/55 text-white shadow-[0_2px_10px_rgba(0,0,0,0.5)] backdrop-blur">
                        <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.1em] ${
                          count > 0
                            ? 'border-emerald-300/40 bg-emerald-500/25 text-emerald-100'
                            : 'border-white/20 bg-black/55 text-slate-100 backdrop-blur'
                        }`}
                      >
                        {count > 0 ? (
                          <>
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                            {t('discuss.liveCount', { count })}
                          </>
                        ) : (
                          t('discuss.noGroup')
                        )}
                      </span>
                    </span>
                    <span className="absolute inset-x-0 bottom-0 block p-3.5">
                      <span className="rw-display block text-xl leading-tight text-ivory drop-shadow-[0_2px_8px_rgba(0,0,0,0.7)] sm:text-2xl">
                        {t(item.labelKey)}
                      </span>
                    </span>
                  </span>
                </button>
                <div className="border-t border-white/10 bg-black/30 p-2.5">
                  <button
                    type="button"
                    onClick={() => start(t(item.labelKey))}
                    className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 text-[11.5px] font-semibold text-slate-200 transition hover:border-fuchsia-400/50 hover:bg-fuchsia-500/10 hover:text-fuchsia-100"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('discuss.startTopic')}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Live groups, filtered by the picked topic. */}
      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <h2 className="rw-display text-xl text-ivory sm:text-2xl">
            {topicLabel ? `${t('discuss.liveTitle')} · ${topicLabel}` : t('discuss.liveTitle')}
          </h2>
          <button type="button" onClick={onBrowseAll} className="text-[11px] font-semibold text-fuchsia-300 hover:text-fuchsia-200">
            {t('discuss.seeAll')} →
          </button>
        </div>

        {liveGroups.length === 0 ? (
          <div className="rw-card-inset flex flex-col items-center gap-3 p-8 text-center">
            <Sparkles className="h-5 w-5 text-fuchsia-300" aria-hidden="true" />
            <div>
              <p className="text-sm font-bold text-ivory">
                {topicLabel ? t('discuss.emptyFilteredTitle') : t('discuss.emptyTitle')}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {topicLabel ? t('discuss.emptyFilteredBody') : t('discuss.emptyBody')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => start(topicLabel || '')}
              className="rw-btn rw-btn-primary min-h-10 px-4 text-xs"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('discuss.startGroup')}
            </button>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {liveGroups.slice(0, 6).map((room) => (
              <GroupCard key={room.id} room={room} onOpenRoom={onOpenRoom} />
            ))}
          </div>
        )}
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
          className="rw-btn rw-btn-primary mt-4 min-h-11 w-full justify-center px-5 text-xs sm:w-auto"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t('discuss.startGroup')}
        </button>
      </section>
    </div>
  );
}
