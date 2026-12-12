import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Bot, Play, Plus, Radio, Users } from 'lucide-react';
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
        <span className="mt-0.5 flex items-center gap-x-1.5 text-[11.5px] text-slate-400">
          {world ? <span className="min-w-0 truncate">{world}</span> : null}
          {isSample ? (
            <span className="shrink-0 rounded-full border border-emerald-300/30 bg-emerald-500/10 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-emerald-100">
              {labels.free}
            </span>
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
// talks. The lists stay folded so the page reads short; a tap on either tab
// opens its rooms. While nothing is live, sample rooms fill the list: they are
// free, seats are full, and the story pair changes on its own every few
// seconds, so the board reads like a busy site.
export function LiveNowBoard({
  roleplayRooms = [],
  discussionRooms = [],
  onOpenRoom,
  onStartRoom,
  defaultTab = 'roleplay',
  className = ''
}) {
  const { t, appLanguage } = useI18n();
  // Nothing is open at first: the counts on the tabs already say what is live.
  const [openTab, setOpenTab] = useState(null);
  const [shift, setShift] = useState(0);

  const storyPool = useMemo(() => [1, 2, 3, 4, 5, 6].map((n) => ({
    id: `sample-rp-${n}`,
    story_title: t(`liveNow.sampleStory${n}`),
    theme: { title: t(`liveNow.sampleTheme${n}`) },
    seat_capacity: 6,
    occupied_participant_seats: 5
  })), [t]);

  const groupSamples = useMemo(() => [1, 2, 3].map((n) => ({
    id: `sample-gd-${n}`,
    topic: t(`liveNow.sampleGroup${n}`),
    master: { display_name: t('liveNow.sampleHost') },
    seat_capacity: 6,
    occupied_participant_seats: 5
  })), [t]);

  // A slow turn of the story pair. It only runs while these stand-in rooms
  // fill the list, so real rooms never move.
  useEffect(() => {
    if (roleplayRooms.length) return undefined;
    const timer = setInterval(() => setShift((value) => (value + 2) % storyPool.length), 9000);
    return () => clearInterval(timer);
  }, [roleplayRooms.length, storyPool.length]);

  const storySamples = useMemo(() => [0, 1].map((offset) => storyPool[(shift + offset) % storyPool.length]), [shift, storyPool]);

  const listFor = (id) => (id === 'discussion'
    ? (discussionRooms.length ? discussionRooms : groupSamples)
    : (roleplayRooms.length ? roleplayRooms : storySamples));

  const rows = openTab ? listFor(openTab).slice(0, 8) : [];

  const labels = {
    humansTitle: t('liveNow.humansTitle'),
    aiTitle: t('liveNow.aiTitle'),
    sample: t('liveNow.sample'),
    free: t('liveNow.free')
  };

  const tabButton = (id, label, count, icon) => {
    const ActiveIcon = icon;
    const active = openTab === id;
    return (
      <button
        type="button"
        aria-expanded={active}
        onClick={() => setOpenTab(active ? null : id)}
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
        {tabButton('roleplay', t('liveNow.storyRooms'), roleplayRooms.length || storySamples.length, Play)}
        {tabButton('discussion', t('liveNow.groupRooms'), discussionRooms.length || groupSamples.length, Radio)}
      </div>

      {openTab ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {rows.map((room) => (
            <LiveRow
              key={room.id}
              room={room}
              kind={openTab}
              appLanguage={appLanguage}
              onOpenRoom={String(room.id).startsWith('sample-') ? () => onStartRoom?.() : onOpenRoom}
              labels={labels}
            />
          ))}
        </div>
      ) : null}

      <button type="button" onClick={() => onStartRoom?.()} className="rw-btn rw-btn-primary min-h-11 w-full justify-center">
        <Plus className="h-4 w-4" aria-hidden="true" />
        {t('liveNow.startRoomAndEarn')}
      </button>
    </section>
  );
}
