import { useMemo, useState } from 'react';
import { DoorOpen, Search, Settings2, X } from 'lucide-react';
import { apiFetch } from '../../api';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { tStatic } from '../../i18n/index';

export function RoomsManagementView({ adminRooms, showEnded = false, onReload, onNotice, onError }) {
  const [query, setQuery] = useState('');
  const [selectedRoomId, setSelectedRoomId] = useState(null);
  const [draft, setDraft] = useState(null);

  const visibleRooms = useMemo(() => {
    const q = query.trim().toLowerCase();
    return adminRooms
      .filter((r) => (showEnded ? r.status !== 'live' : r.status === 'live'))
      .filter((r) => {
        if (!q) return true;
        return [r.code, r.title, r.master_username, r.theme_title]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q));
      });
  }, [adminRooms, showEnded, query]);

  const selectedRoom = adminRooms.find((r) => r.id === selectedRoomId) || null;
  const roomDialogRef = useDialogA11y(Boolean(selectedRoom && draft), () => setSelectedRoomId(null));

  function openRoomDrawer(rm) {
    setSelectedRoomId(rm.id);
    setDraft({
      cast_price_inr: rm.cast_price_inr,
      spectator_price_inr: rm.spectator_price_inr,
      spectator_access: rm.spectator_access,
      spectators_enabled: Number(rm.spectators_enabled ?? 1)
    });
  }

  return (
    <div className="space-y-4 text-xs">
      <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-white text-sm">
            <DoorOpen className="h-4 w-4 text-fuchsia-300" />
            {showEnded ? tStatic('admin.roo.roomHistory') : tStatic('admin.roo.liveRoomQueue')}
          </div>
        <div className="relative w-full sm:w-56">
            <Search className="h-3.5 w-3.5 text-slate-300 absolute left-3 top-2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tStatic('admin.roo.search-code-title-master')}
            className="min-h-11 w-full rounded-xl border border-white/10 bg-[#090612] pl-8 pr-3 py-1.5 text-white"
            />
          </div>
        </div>

        {visibleRooms.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-[#090612]/60 p-6 text-center text-slate-300">
            {showEnded ? tStatic('admin.roo.no-ended-rooms-recorded') : tStatic('admin.roo.no-rooms-are-currently-live')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] text-slate-300">
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.roo.room-id-title')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.roo.master')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.roo.status')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.roo.cast-seats')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.roo.spectators')}</th>
                  <th className="py-2 text-right font-medium">{tStatic('admin.roo.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {visibleRooms.map((rm) => (
                  <tr key={rm.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-3">
                      <button type="button" onClick={() => openRoomDrawer(rm)} className="text-left group">
                        <span className="font-mono font-semibold text-fuchsia-300 mr-2">{rm.code}</span>
                        <span className="font-semibold text-white group-hover:underline">{rm.title}</span>
                        {Number(rm.is_always_on || 0) === 1 ? (
                          <span className="ml-2 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase text-emerald-300">Always on</span>
                        ) : null}
                      </button>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-300">@{rm.master_username}</td>
                    <td className="py-2.5 pr-3">
                      <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        rm.status === 'live' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-800 text-slate-300'
                      }`}>
                        {rm.status === 'live' ? tStatic('admin.roomStatus.live') : tStatic('admin.roomStatus.ended')}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums text-slate-200">{rm.occupied_seats}/5</td>
                    <td className="py-2.5 pr-3 tabular-nums text-slate-300">{rm.spectator_count}</td>
                    <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                      {rm.status === 'live' ? (
                        <a
                          href={`/?room=${rm.id}`}
                          className="min-h-10 inline-flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/20"
                        >
                          <DoorOpen className="h-3 w-3" /> Open room
                        </a>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => openRoomDrawer(rm)}
                        className="min-h-10 inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/[0.1]"
                      >
                        <Settings2 className="h-3 w-3" /> {tStatic('admin.roo.manage')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Room Detail Drawer: Pricing, Access Mode & Seat Management */}
      {selectedRoom && draft && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs">
          <div
            ref={roomDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-room-drawer-title"
            tabIndex={-1}
            className="h-full max-h-dvh w-full max-w-lg bg-[#090612] border-l border-white/10 p-5 overflow-y-auto space-y-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-2 border-b border-white/10 pb-3">
              <div>
                <div className="font-mono text-xs text-fuchsia-300">{selectedRoom.code}</div>
                <h3 id="admin-room-drawer-title" className="text-base font-bold text-white">{selectedRoom.title}</h3>
                <div className="text-[11px] text-slate-300">
                  Master @{selectedRoom.master_username} • {tStatic('admin.roo.status')}: {selectedRoom.status === 'live' ? tStatic('admin.roomStatus.live') : tStatic('admin.roomStatus.ended')}
                </div>
              </div>
              <button type="button" data-dialog-initial-focus onClick={() => setSelectedRoomId(null)} aria-label={tStatic('admin.roo.close-room-details')} className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Room Pricing & Access Settings */}
            <div className="rounded-xl border border-white/10 bg-[#0f0b1a] p-4 space-y-3">
              <div className="font-semibold text-white">{tStatic('admin.roo.room-pricing-access-settings')}</div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[10px] text-slate-300 mb-1">{tStatic('admin.roo.cast')}</label>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={draft.cast_price_inr}
                    onChange={(e) => setDraft((d) => ({ ...d, cast_price_inr: Number(e.target.value) }))}
                    className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-1.5 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-300 mb-1">{tStatic('admin.roo.spectator')}</label>
                  <input
                    type="number"
                    min={0}
                    max={499}
                    value={draft.spectator_price_inr}
                    onChange={(e) => setDraft((d) => ({ ...d, spectator_price_inr: Number(e.target.value) }))}
                    className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-1.5 text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[10px] text-slate-300 mb-1">{tStatic('admin.roo.access-mode')}</label>
                <select
                  value={Number(draft.spectators_enabled ?? 1) === 0 ? 'off' : draft.spectator_access}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value === 'off') setDraft((d) => ({ ...d, spectators_enabled: 0 }));
                    else setDraft((d) => ({ ...d, spectators_enabled: 1, spectator_access: value }));
                  }}
                  className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2 text-white"
                >
                  <option value="open_preview">5-Min Free Preview</option>
                  <option value="approval_only">{tStatic('admin.roo.approval-only')}</option>
                  <option value="off">Spectators off</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => apiFetch(`/api/admin/rooms/${selectedRoom.id}`, { method: 'PATCH', body: JSON.stringify(draft) })
                  .then(() => { onNotice(`Saved settings for ${selectedRoom.code}`); onReload(); })
                  .catch((err) => onError(err.message))}
                className="w-full rounded-xl bg-indigo-600 py-2 font-semibold text-white hover:bg-indigo-500"
              >
                {tStatic('admin.roo.save-room-settings')}
              </button>
            </div>

            {/* Seat Management */}
            <div className="rounded-xl border border-white/10 bg-[#0f0b1a] p-4 space-y-2.5">
              <div className="font-semibold text-white">{tStatic('admin.roo.seat-management')}</div>
              <div className="space-y-1.5">
                {selectedRoom.seats?.filter((s) => s.seat_number > 1).map((s) => (
                  <div key={s.id} className="flex items-center justify-between rounded-xl border border-white/10 bg-[#090612] px-3 py-2">
                    <div>
                      <div className="font-medium text-white">#{s.seat_number} {s.role_name}</div>
                      <div className="text-[11px] text-slate-300">
                        {s.character_name_snapshot || s.occupant_type}
                      </div>
                    </div>
                    {s.occupant_type !== 'empty' && selectedRoom.status === 'live' && (
                      <button
                        type="button"
                        onClick={() => apiFetch(`/api/admin/rooms/${selectedRoom.id}/seats/${s.seat_number}/vacate`, { method: 'POST' })
                          .then(() => { onNotice(`Cleared seat #${s.seat_number}`); onReload(); })
                          .catch((err) => onError(err.message))}
                        className="rounded-lg bg-rose-500/20 px-2.5 py-1 text-[11px] font-medium text-rose-200 hover:bg-rose-500/35"
                      >
                        {tStatic('admin.roo.clear-seat')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {selectedRoom.status === 'live' && (
              <button
                type="button"
                onClick={() => apiFetch(`/api/admin/rooms/${selectedRoom.id}/close`, { method: 'POST', body: JSON.stringify({ reason: 'Closed from Admin Console' }) })
                  .then(() => { onNotice(`Closed room ${selectedRoom.code}`); setSelectedRoomId(null); onReload(); })
                  .catch((err) => onError(err.message))}
                className="w-full rounded-xl bg-rose-600/85 py-2.5 font-semibold text-white hover:bg-rose-600"
              >
                {tStatic('admin.roo.force-close-room')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
