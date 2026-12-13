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
  const { t } = useI18n();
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

        </span>
      </span>

      <span className="flex shrink-0 flex-col items-end gap-1 text-[11px] font-semibold">
        {/* Seats are a status, not a score: a full room says so. 5/6 reads
            "1 seat left", and 6/6 reads "Full". */}
        {isSample ? (
          // An idea shows a full room, so nobody reads it as joinable.
          <span
            className="inline-flex items-center gap-1 rounded-full border border-rose-300/30 bg-rose-500/10 px-2 py-0.5 tabular-nums text-rose-100"
            title={labels.humansTitle}
          >
            <Users className="h-3 w-3" aria-hidden="true" />
            {capacity}/{capacity}
          </span>
        ) : (
        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 tabular-nums ${
            humans >= capacity
              ? 'border-rose-300/30 bg-rose-500/10 text-rose-100'
              : 'border-cyan-300/25 bg-cyan-500/10 text-cyan-100'
          }`}
          title={labels.humansTitle}
        >
          <Users className="h-3 w-3" aria-hidden="true" />
          {humans >= capacity
            ? t('discuss.full')
            : humans + 1 >= capacity
              ? t('discuss.seatsLeftOne')
              : t('discuss.seatsLeft', { count: capacity - humans })}
        </span>
        )}
        {!isSample && ai > 0 ? (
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

// The board shows one kind of room, the kind its page is about: story rooms on
// the story home, group talks on the group home. The list stays folded so the
// page reads short; a tap on the button opens it. While nothing is live, the
// list carries free rooms with full seats, and the story pair changes on its
// own every few seconds, so the board reads like a busy site.
export function LiveNowBoard({
  roleplayRooms = [],
  discussionRooms = [],
  onOpenRoom,
  onStartRoom,
  showStart = true,
  defaultTab = 'roleplay',
  className = ''
}) {
  const { t, appLanguage } = useI18n();
  // One kind per page. The old pair of tabs showed group talks on the story
  // home too, which only made the page longer.
  const kind = defaultTab === 'discussion' ? 'discussion' : 'roleplay';
  const isGroup = kind === 'discussion';
  // Nothing is open at first: the count on the button already says what is live.
  const [open, setOpen] = useState(false);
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

  // A new idea every 1-2 minutes, picked at random. It only runs while these
  // stand-in rooms fill the list, so real rooms never move.
  useEffect(() => {
    if (roleplayRooms.length) return undefined;
    let timer = null;
    const scheduleNext = () => {
      const waitMs = 60_000 + Math.random() * 60_000;
      timer = setTimeout(() => {
        setShift((value) => {
          const step = 1 + Math.floor(Math.random() * Math.max(1, storyPool.length - 1));
          return (value + step) % storyPool.length;
        });
        scheduleNext();
      }, waitMs);
    };
    scheduleNext();
    return () => clearTimeout(timer);
  }, [roleplayRooms.length, storyPool.length]);

  const storySamples = useMemo(() => [0, 1].map((offset) => storyPool[(shift + offset) % storyPool.length]), [shift, storyPool]);

  const live = isGroup ? discussionRooms : roleplayRooms;
  const rows = open ? (live.length ? live : (isGroup ? groupSamples : storySamples)).slice(0, 8) : [];
  const count = live.length || (isGroup ? groupSamples.length : storySamples.length);

  const labels = {
    humansTitle: t('liveNow.humansTitle'),
    aiTitle: t('liveNow.aiTitle'),
    free: t('liveNow.free')
  };

  const KindIcon = isGroup ? Radio : Play;

  return (
    <section className={`space-y-3 ${className}`}>
      {/* On a wide screen the count button and the start button share one row,
          so two full-width bars do not stack. */}
      <div className="flex flex-col gap-2 sm:flex-row">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={`flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-[12.5px] font-semibold transition ${
          open
            ? 'border-fuchsia-300/50 bg-fuchsia-500/15 text-ivory'
            : 'border-white/10 bg-white/[0.03] text-slate-300 hover:border-white/20 hover:text-ivory'
        }`}
      >
        <span className="relative flex h-2 w-2" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400/70" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-rose-400" />
        </span>
        <KindIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{isGroup ? t('liveNow.groupRooms') : t('liveNow.storyRooms')}</span>
        <span className="tabular-nums opacity-75">{count}</span>
      </button>
      {showStart ? (
        <button type="button" onClick={() => onStartRoom?.()} className="rw-btn rw-btn-primary min-h-11 w-full shrink-0 justify-center sm:w-auto sm:px-6">
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t('liveNow.startRoomAndEarn')}
        </button>
      ) : null}
      </div>

      {open ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {rows.map((room) => (
            <LiveRow
              key={room.id}
              room={room}
              kind={kind}
              appLanguage={appLanguage}
              onOpenRoom={String(room.id).startsWith('sample-')
                ? () => onStartRoom?.({ title: room.story_title || room.topic || '', genre: room.theme?.title || '' })
                : onOpenRoom}
              labels={labels}
            />
          ))}
        </div>
      ) : null}

    </section>
  );
}
