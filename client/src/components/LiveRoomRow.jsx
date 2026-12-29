import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Eye, Play, Plus, Users, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { storyCopy } from '../i18n/storyCopy.js';
import { roomDisplayTitle } from '../lib/roomTitle.js';
import { imgUrl } from '../lib/art.js';

// Two stand-in rooms always sit in the live list, so the home page never looks
// empty. A real room joins them and raises the count by one.
export const DEFAULT_LIVE_ROOMS = 2;
const SAMPLE_POOL_SIZE = 6;
// The pair changes on its own every 90 seconds. Both the home live list and
// the Live Rooms page read the clock, so they always show the same pair.
const SAMPLE_HOLD_MS = 90_000;

// A room is full when every seat has a person in it. Stand-in rooms are always
// full, so nobody reads them as joinable.
export function isRoomFull(room) {
  const seats = Array.isArray(room?.seats) ? room.seats : [];
  const occupied = seats.filter((seat) => seat.occupant_type === 'master' || seat.occupant_type === 'participant');
  const humans = seats.length
    ? occupied.length
    : Number(room?.occupied_participant_seats || 0) + 1;
  const capacity = Math.max(1, Number(room?.seat_capacity || room?.capacity || 6));
  return humans >= capacity;
}

const sampleShiftNow = () => Math.floor(Date.now() / SAMPLE_HOLD_MS) % SAMPLE_POOL_SIZE;

// The shared pair of stand-in live rooms. Every caller gets the same two rooms
// with the same names, and they all change at the same moment.
export function useSampleLiveRooms() {
  const { t } = useI18n();
  const [shift, setShift] = useState(sampleShiftNow);
  useEffect(() => {
    let timer = null;
    const waitMs = SAMPLE_HOLD_MS - (Date.now() % SAMPLE_HOLD_MS) + 50;
    const tick = () => {
      setShift(sampleShiftNow());
      timer = setTimeout(tick, SAMPLE_HOLD_MS + 50);
    };
    timer = setTimeout(tick, waitMs);
    return () => clearTimeout(timer);
  }, []);
  return useMemo(() => {
    const pool = Array.from({ length: SAMPLE_POOL_SIZE }, (_, i) => {
      const n = i + 1;
      return {
        id: `sample-rp-${n}`,
        story_title: t(`liveNow.sampleStory${n}`),
        theme: { title: t(`liveNow.sampleTheme${n}`) },
        seat_capacity: 6,
        occupied_participant_seats: 5
      };
    });
    return Array.from({ length: DEFAULT_LIVE_ROOMS }, (_, offset) => pool[(shift + offset) % pool.length]);
  }, [shift, t]);
}

// One live room row: a red light means full, a green light means free to join.
export function LiveRoomRow({ room, isSample, appLanguage, onOpen, onWatch }) {
  const { t } = useI18n();
  const full = isSample || isRoomFull(room);
  // Live rows follow the same rule as room headers: a curated story shows the
  // reader's language name, and a Master's own name stays as written.
  const localized = isSample ? '' : (storyCopy(room.theme?.slug, appLanguage)?.title || '');
  const title = isSample
    ? (room.story_title || room.theme?.title || '')
    : (roomDisplayTitle(room, appLanguage) || room.story_title || room.title || room.theme?.title || '');
  const rawWorld = room.theme?.title || '';
  const worldLabel = isSample ? rawWorld : (localized || rawWorld);
  const world = worldLabel === title ? '' : worldLabel;
  const cover = room.theme?.thumbnail_url ? imgUrl(room.theme.thumbnail_url, 160) : '';
  const spectators = Number(room.spectator_count || 0);
  const seats = Math.max(1, Number(room.cast_capacity || room.seat_capacity || 6));
  const occupied = room.seats?.length
    ? room.seats.filter((seat) => seat.occupant_type === 'master' || seat.occupant_type === 'participant').length
    : Math.min(seats, Number(room.occupied_participant_seats || 0) + 1);
  return (
    <button
      type="button"
      onClick={() => onOpen(room, isSample)}
      className="rw-card rw-card-lift flex w-full min-w-0 items-center gap-3 p-2.5 pr-3 text-left transition hover:border-fuchsia-300/40"
    >
      <span
        className="relative block h-14 w-20 shrink-0 overflow-hidden rounded-xl ring-1 ring-white/15"
        style={{ background: room.theme?.backdrop_gradient || 'linear-gradient(135deg,#3b1c63,#0f0b1a)' }}
      >
        {cover ? (
          <img
            src={cover}
            alt=""
            loading="lazy"
            onError={(event) => { const img = event.currentTarget; if (img.dataset.fb) return; img.dataset.fb = '1'; img.style.display = 'none'; }}
            className="h-full w-full object-cover"
          />
        ) : null}
        <span className={`absolute inset-0 grid place-items-center ${full ? 'bg-rose-950/35 text-rose-100' : 'bg-emerald-950/30 text-emerald-100'}`}>
          <Play className="h-4 w-4" aria-hidden="true" />
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${full ? 'bg-rose-400' : 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]'}`}
            aria-hidden="true"
          />
          <span className="truncate text-[13.5px] font-semibold text-ivory">{title}</span>
        </span>
        {world ? <span className="mt-0.5 block truncate text-[11.5px] text-slate-300">{world}</span> : null}
        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10.5px] text-slate-300">
          <span className="inline-flex items-center gap-1">
            <Users className="h-3 w-3" aria-hidden="true" />
            {occupied}/{seats}
          </span>
          {spectators > 0 ? (
            <span className="inline-flex items-center gap-1">
              <Eye className="h-3 w-3" aria-hidden="true" />
              {spectators}
            </span>
          ) : null}
          <span className={full ? 'text-rose-200' : 'text-emerald-200'}>{full ? t('discuss.full') : t('liveNow.free')}</span>
        </span>
      </span>
      {full && !isSample && onWatch ? (
        <span
          role="button"
          tabIndex={0}
          onClick={(event) => { event.stopPropagation(); onWatch(); }}
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onWatch(); } }}
          className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full bg-fuchsia-500 px-3 text-[11px] font-bold text-white"
        >
          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          {t('room.watchFullRoom')}
        </span>
      ) : (
        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
      )}
    </button>
  );
}

// A full room says so in the middle of the screen, offers a new room, and goes
// away on its own.
export function RoomFullNotice({ onClose, onOpenStudio, onWatch }) {
  const { t } = useI18n();
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('liveNow.roomFullNotice')}
      onClick={onClose}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="rw-card relative w-full max-w-sm p-6 text-center shadow-2xl"
      >
        <button
          type="button"
          aria-label={t('common.close')}
          onClick={onClose}
          className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full border border-white/10 text-slate-400 transition hover:bg-white/10 hover:text-ivory"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-rose-500/15 text-rose-200 ring-1 ring-rose-400/30">
          <Users className="h-5 w-5" aria-hidden="true" />
        </span>
        <p className="mt-4 text-[14px] font-semibold text-ivory">{t('liveNow.roomFullNotice')}</p>
        <div className="mt-5 flex flex-col gap-2">
          {onWatch ? (
            <button
              type="button"
              onClick={() => { onClose(); onWatch(); }}
              className="rw-btn rw-btn-primary min-h-11 w-full justify-center text-[13px]"
            >
              {t('room.watchFullRoom')}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => { onClose(); onOpenStudio?.(); }}
            className="rw-btn rw-btn-primary min-h-11 w-full justify-center text-[13px]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t('liveNow.startRoomAndEarn')}
          </button>
        </div>
      </div>
    </div>
  );
}
