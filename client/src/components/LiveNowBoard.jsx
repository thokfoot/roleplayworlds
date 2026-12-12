import { useMemo, useState } from 'react';
import { ArrowRight, Bot, Coins, Play, Plus, Radio, Users } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { storyCopy } from '../i18n/storyCopy.js';

// How many people sit in a room right now, and how many seats it has. AI
// characters are counted apart, because they are not people.
export function roomOccupancy(room) {
  const seats = Array.isArray(room?.seats) ? room.seats : [];
  const occupied = seats.filter((seat) => seat.occupant_type === 'master' || seat.occupant_type === 'participant');
  const humans = seats.length
    ? occupied.length
    : Number(room?.occupied_participant_seats || 0) + 1;
  const ai = seats.filter((seat) => seat.occupant_type === 'ai_npc').length;
  const capacity = Math.max(1, Number(room?.seat_capacity || room?.capacity || 6));
  return { humans: Math.min(humans, capacity), ai, capacity };
}

function LiveRow({ room, kind, appLanguage, onOpenRoom, labels }) {
  const isSample = String(room.id).startsWith('sample-');
  const { humans, ai, capacity } = roomOccupancy(room);
  const isGroup = kind === 'discussion';
  const title = isGroup
    ? room.topic || room.title
    : room.story_title || storyCopy(room.theme?.slug, appLanguage)?.title || room.title || room.theme?.title;
  const world = isGroup
    ? room.master?.display_name || room.master?.username || ''
    : room.theme?.title || '';

  return (
    <button
      type="button"
      onClick={() => onOpenRoom(room.id)}
      className="rw-card rw-card-lift flex w-full min-w-0 items-center gap-3 p-3 text-left transition hover:border-fuchsia-300/40"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-rose-500/15 text-rose-200 ring-1 ring-rose-400/25">
        {isGroup ? <Radio className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
      </span>

      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-semibold text-ivory">{title}</span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-slate-400">
          {world ? <span className="truncate">{world}</span> : null}
          {!isGroup && room.primary_genre === 'roleplay' && room.story_key ? (
            <span className="shrink-0 text-slate-500">{room.story_key}</span>
          ) : null}
          {isSample ? (
            <span className="shrink-0 rounded border border-white/15 px-1.5 py-px text-[10px] uppercase tracking-wide text-slate-400">
              {labels.sample}
            </span>
          ) : null}
        </span>
      </span>

      <span className="flex shrink-0 flex-col items-end gap-1 text-[11px] font-semibold">
        {/* People first: 2/6 means two of six seats are taken by humans. */}
        <span
          className="inline-flex items-center gap-1 rounded-full border border-cyan-300/25 bg-cyan-500/10 px-2 py-0.5 tabular-nums text-cyan-100"
          title={labels.humansTitle}
        >
          <Users className="h-3 w-3" aria-hidden="true" />
          {humans}/{capacity}
        </span>
        {ai > 0 ? (
          <span
            className="inline-flex items-center gap-1 rounded-full border border-fuchsia-300/25 bg-fuchsia-500/10 px-2 py-0.5 tabular-nums text-fuchsia-100"
            title={labels.aiTitle}
          >
            <Bot className="h-3 w-3" aria-hidden="true" />
            {ai}
          </span>
        ) : null}
      </span>

      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
    </button>
  );
}

// Two ways to spend the evening, side by side: live story rooms and live group
// talks. Each row carries the story or the topic, plus the real human count, so
// a visitor knows what is running before the tap.
export function LiveNowBoard({
  roleplayRooms = [],
  discussionRooms = [],
  onOpenRoom,
  onStartRoom,
  onStartEarning,
  defaultTab = 'roleplay',
  className = ''
}) {
  const { t, appLanguage } = useI18n();
  const [tab, setTab] = useState(defaultTab);

  // Two sample story rooms and three sample group talks stand in while nothing
  // is live, so the board shows what a full room looks like. They are marked
  // "Sample" and a tap opens the room maker instead of a room.
  const samples = useMemo(() => ({
    roleplay: [
      { id: 'sample-rp-1', story_title: t('liveNow.sampleStory1'), theme: { title: t('liveNow.sampleTheme1') }, seat_capacity: 6, occupied_participant_seats: 5 },
      { id: 'sample-rp-2', story_title: t('liveNow.sampleStory2'), theme: { title: t('liveNow.sampleTheme2') }, seat_capacity: 6, occupied_participant_seats: 5 }
    ],
    discussion: [
      { id: 'sample-gd-1', topic: t('liveNow.sampleGroup1'), master: { display_name: t('liveNow.sampleHost') }, seat_capacity: 6, occupied_participant_seats: 5 },
      { id: 'sample-gd-2', topic: t('liveNow.sampleGroup2'), master: { display_name: t('liveNow.sampleHost') }, seat_capacity: 6, occupied_participant_seats: 5 },
      { id: 'sample-gd-3', topic: t('liveNow.sampleGroup3'), master: { display_name: t('liveNow.sampleHost') }, seat_capacity: 6, occupied_participant_seats: 5 }
    ]
  }), [t]);

  const live = tab === 'discussion' ? discussionRooms : roleplayRooms;
  const list = live.length ? live : samples[tab];
  const rows = useMemo(() => list.slice(0, 8), [list]);

  const labels = {
    humansTitle: t('liveNow.humansTitle'),
    aiTitle: t('liveNow.aiTitle'),
    sample: t('liveNow.sample')
  };

  const tabButton = (id, label, count, icon) => {
    const ActiveIcon = icon;
    const active = tab === id;
    return (
      <button
        type="button"
        aria-pressed={active}
        onClick={() => setTab(id)}
        className={`flex flex-1 items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-[12.5px] font-semibold transition ${
          active
            ? 'border-fuchsia-300/50 bg-fuchsia-500/15 text-ivory'
            : 'border-white/10 bg-white/[0.03] text-slate-300 hover:border-white/20 hover:text-ivory'
        }`}
      >
        <span className={`relative flex h-2 w-2 ${count ? '' : 'opacity-40'}`} aria-hidden="true">
          {count ? <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400/70" /> : null}
          <span className="relative inline-flex h-2 w-2 rounded-full bg-rose-400" />
        </span>
        <ActiveIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{label}</span>
        <span className="tabular-nums opacity-75">{count}</span>
      </button>
    );
  };

  return (
    <section className={`space-y-3 ${className}`}>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {tabButton('roleplay', t('liveNow.storyRooms'), roleplayRooms.length || samples.roleplay.length, Play)}
        {tabButton('discussion', t('liveNow.groupRooms'), discussionRooms.length || samples.discussion.length, Radio)}
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {rows.map((room) => (
          <LiveRow
            key={room.id}
            room={room}
            kind={tab}
            appLanguage={appLanguage}
            onOpenRoom={String(room.id).startsWith('sample-') ? () => onStartRoom?.() : onOpenRoom}
            labels={labels}
          />
        ))}
      </div>

      {/* Both ways to make money from a room sit right under its list. */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button type="button" onClick={() => onStartRoom?.()} className="rw-btn rw-btn-primary min-h-11 justify-center">
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t('liveNow.startRoom')}
        </button>
        <button
          type="button"
          onClick={() => onStartEarning?.()}
          className="rw-btn rw-btn-quiet min-h-11 justify-center border border-amber-300/35 bg-amber-500/10 text-amber-100 hover:bg-amber-500/20"
        >
          <Coins className="h-4 w-4" aria-hidden="true" />
          {t('liveNow.startEarning')}
        </button>
      </div>
    </section>
  );
}
