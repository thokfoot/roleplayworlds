import { useCallback, useEffect, useState } from 'react';
import { Activity, Bot, Clock, RefreshCw, Users } from 'lucide-react';
import { apiFetch } from '../../api';

function minutesSince(value) {
  if (!value) return '';
  const stamp = new Date(value).getTime();
  if (!Number.isFinite(stamp)) return '';
  const mins = Math.max(0, Math.round((Date.now() - stamp) / 60000));
  return `${mins}m`;
}

function Tile({ label, value, hint, icon: Icon, tone }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2">
      <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-400">
        <span className="truncate">{label}</span>
        <Icon className={`h-3.5 w-3.5 shrink-0 ${tone}`} aria-hidden="true" />
      </div>
      <div className="mt-1 text-lg font-extrabold tabular-nums text-white">{value}</div>
      {hint ? <div className="text-[10px] text-slate-500">{hint}</div> : null}
    </div>
  );
}

// What is running at this minute: how many people sit in rooms, which rooms
// they are in, and where AI characters are talking. Refreshes on its own, so
// the owner does not need to reload the panel.
export function LiveActivityView() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/admin/live');
      setData(res);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 20000);
    return () => clearInterval(timer);
  }, [load]);

  const totals = data?.totals || {};
  const rooms = data?.rooms || [];

  return (
    <section className="space-y-3 rounded-2xl border border-white/10 bg-[#0f0b1a]/80 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/25">
            <Activity className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-white">Live activity right now</h3>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
              Humans and AI characters in each live room. This page refreshes every 20 seconds.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-white/[0.06]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {error ? (
        <p className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-xs text-rose-200">{error}</p>
      ) : null}

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Tile label="Humans in rooms" value={totals.humans_in_rooms ?? '—'}
          hint={`${totals.live_rooms ?? 0} live rooms`} icon={Users} tone="text-cyan-300" />
        <Tile label="Humans on site" value={totals.humans_on_site ?? '—'}
          hint="Seen in the last 15 minutes" icon={Activity} tone="text-emerald-300" />
        <Tile label="AI in rooms" value={totals.ai_in_rooms ?? '—'}
          hint="AI character seats" icon={Bot} tone="text-fuchsia-300" />
        <Tile label="AI replies" value={totals.ai_replies_15m ?? '—'}
          hint="In the last 15 minutes" icon={Clock} tone="text-amber-300" />
      </div>

      <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full min-w-[620px] border-collapse text-[11px]">
          <thead>
            <tr className="bg-white/[0.04] text-slate-300">
              <th className="px-2 py-1.5 text-left font-semibold">Room / story or topic</th>
              <th className="px-2 py-1.5 text-left font-semibold">Mode</th>
              <th className="px-2 py-1.5 text-right font-semibold">Humans</th>
              <th className="px-2 py-1.5 text-right font-semibold">AI</th>
              <th className="px-2 py-1.5 text-right font-semibold">Watching</th>
              <th className="px-2 py-1.5 text-right font-semibold">Running</th>
            </tr>
          </thead>
          <tbody>
            {rooms.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-2 py-5 text-center text-xs text-slate-400">
                  {loading ? 'Loading…' : 'No live room right now.'}
                </td>
              </tr>
            ) : rooms.map((room) => (
              <tr key={room.id} className="border-t border-white/[0.06]">
                <td className="max-w-[240px] px-2 py-1.5">
                  <div className="truncate font-semibold text-white">
                    {room.primary_genre === 'discussion'
                      ? room.topic || room.title
                      : room.story_title || room.theme_title || room.title}
                  </div>
                  <div className="truncate text-[10px] text-slate-400">
                    {room.primary_genre === 'discussion' ? room.title : room.theme_title}
                    {room.master_username ? ` · @${room.master_username}` : ''}
                  </div>
                </td>
                <td className="px-2 py-1.5 text-slate-300">
                  {room.primary_genre === 'discussion' ? 'Group talk' : 'Story'}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums font-semibold text-cyan-200">
                  {room.humans}/{room.capacity}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums text-fuchsia-200">{room.ai}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-slate-300">{room.spectators}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-slate-400">{minutesSince(room.started_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
