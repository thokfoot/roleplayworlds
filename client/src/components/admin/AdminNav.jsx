import {
  BookOpen, Camera, ClipboardList, DoorOpen, FileWarning,
  Image, KeyRound, Receipt, ShieldAlert, Ticket, Users
} from 'lucide-react';

export const ADMIN_NAV_GROUPS = [
  {
    id: 'accounts',
    label: 'Accounts & Access',
    items: [
      { id: 'users', label: 'Users & KYC', icon: Users },
      { id: 'bypass', label: 'Bypass Links', icon: KeyRound },
      { id: 'passes', label: 'Room Passes', icon: Ticket }
    ]
  },
  {
    id: 'safety',
    label: 'Safety & Moderation',
    items: [
      { id: 'reports', label: 'Reports', icon: FileWarning },
      { id: 'profile_photos', label: 'Profile Photo Review', icon: Camera },
      { id: 'media', label: 'Media Queue', icon: Image },
      { id: 'dictionary', label: 'Word Dictionary', icon: BookOpen }
    ]
  },
  {
    id: 'rooms',
    label: 'Room Management',
    items: [
      { id: 'rooms_live', label: 'Live Rooms', icon: DoorOpen },
      { id: 'rooms_ended', label: 'Ended Rooms', icon: ShieldAlert }
    ]
  },
  {
    id: 'finance',
    label: 'Finance & Audit',
    items: [
      { id: 'finances', label: 'Finances', icon: Receipt },
      { id: 'audit', label: 'Audit Logs', icon: ClipboardList }
    ]
  }
];

export function AdminNav({ activeSection, onSelect, counts = {} }) {
  const flatItems = ADMIN_NAV_GROUPS.flatMap((g) => g.items);
  const currentItem = flatItems.find((i) => i.id === activeSection) || flatItems[0];

  return (
    <>
      {/* Mobile / Tablet Compact Selector */}
      <div className="lg:hidden rounded-2xl border border-white/10 bg-slate-900/90 p-3 space-y-2 text-xs">
        <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Console Section
        </label>
        <select
          value={currentItem.id}
          onChange={(e) => onSelect(e.target.value)}
          className="w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs font-semibold text-white"
        >
          {ADMIN_NAV_GROUPS.map((group) => (
            <optgroup key={group.id} label={group.label}>
              {group.items.map((item) => {
                const count = counts[item.id];
                const badgeText = count > 0 ? ` (${count})` : '';
                return (
                  <option key={item.id} value={item.id}>
                    {item.label}{badgeText}
                  </option>
                );
              })}
            </optgroup>
          ))}
        </select>
      </div>

      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 space-y-4">
        <div className="rounded-2xl border border-white/10 bg-slate-900/80 p-3 space-y-4">
          {ADMIN_NAV_GROUPS.map((group) => (
            <div key={group.id} className="space-y-1">
              <div className="px-2.5 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeSection === item.id;
                  const count = counts[item.id];
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelect(item.id)}
                      className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-medium transition ${
                        active
                          ? 'bg-fuchsia-600 text-white shadow-sm shadow-fuchsia-950/50'
                          : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-white' : 'text-slate-400'}`} />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {typeof count === 'number' && count > 0 && (
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                            active ? 'bg-black/25 text-white' : 'bg-white/10 text-slate-200'
                          }`}
                        >
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </aside>
    </>
  );
}
