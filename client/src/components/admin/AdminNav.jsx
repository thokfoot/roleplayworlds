import {
  Activity, BarChart3, BookOpen, Camera, ClipboardList, DoorOpen, FileSpreadsheet, FileWarning, Flag,
  Image, KeyRound, Radio, Receipt, Scale, ShieldAlert, ShieldCheck, Tags, Ticket, ToggleLeft, Users
} from 'lucide-react';
import { tStatic } from '../../i18n/index';

export const ADMIN_NAV_GROUPS = [
  {
    id: 'accounts',
    labelKey: 'admin.nav.groupAccounts',
    items: [
      { id: 'users', labelKey: 'admin.nav.usersKyc', icon: Users },
      { id: 'bypass', labelKey: 'admin.nav.bypassLinks', icon: KeyRound },
      { id: 'passes', labelKey: 'admin.nav.roomPasses', icon: Ticket },
      { id: 'special_passes', labelKey: 'admin.nav.specialPasses', icon: ShieldCheck }
    ]
  },
  {
    id: 'safety',
    labelKey: 'admin.nav.groupSafety',
    items: [
      { id: 'reports', labelKey: 'admin.nav.reports', icon: FileWarning },
      { id: 'profile_photos', labelKey: 'admin.nav.profilePhotos', icon: Camera },
      { id: 'media', labelKey: 'admin.nav.mediaQueue', icon: Image },
      { id: 'dictionary', labelKey: 'admin.nav.dictionary', icon: BookOpen },
      { id: 'appeals', labelKey: 'admin.nav.appeals', icon: Scale }
    ]
  },
  {
    id: 'rooms',
    labelKey: 'admin.nav.groupRooms',
    items: [
      { id: 'rooms_live', labelKey: 'admin.nav.roomsLive', icon: DoorOpen },
      { id: 'rooms_live_activity', labelKey: 'admin.nav.liveActivity', icon: Activity },
      { id: 'rooms_ended', labelKey: 'admin.nav.roomsEnded', icon: ShieldAlert }
    ]
  },
  {
    id: 'platform',
    labelKey: 'admin.nav.groupPlatform',
    items: [
      { id: 'platform_communities', labelKey: 'admin.nav.communities', icon: Users },
      { id: 'platform_community_reports', labelKey: 'admin.nav.communityReports', icon: Flag },
      { id: 'platform_categories', labelKey: 'admin.nav.categories', icon: Tags },
      { id: 'platform_flags', labelKey: 'admin.nav.featureFlags', icon: ToggleLeft },
      { id: 'platform_sessions', labelKey: 'admin.nav.sessions', icon: Radio },
      { id: 'platform_stats', labelKey: 'admin.nav.statsExport', icon: FileSpreadsheet },
      { id: 'platform_usage', labelKey: 'admin.nav.usage', icon: Activity },
      { id: 'platform_analytics', labelKey: 'admin.nav.analytics', icon: BarChart3 }
    ]
  },
  {
    id: 'finance',
    labelKey: 'admin.nav.groupFinance',
    items: [
      { id: 'finances', labelKey: 'admin.nav.finances', icon: Receipt },
      { id: 'audit', labelKey: 'admin.nav.audit', icon: ClipboardList }
    ]
  }
];

export function AdminNav({ activeSection, onSelect, counts = {} }) {
  const flatItems = ADMIN_NAV_GROUPS.flatMap((g) => g.items);
  const currentItem = flatItems.find((i) => i.id === activeSection) || flatItems[0];

  return (
    <>
      {/* Mobile / Tablet Compact Selector */}
      <div className="lg:hidden rounded-2xl border border-white/10 bg-[#0f0b1a]/90 p-3 space-y-2 text-xs">
        <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-300">
          {tStatic('admin.nav.consoleSection')}
        </label>
        <select
          value={currentItem.id}
          onChange={(e) => onSelect(e.target.value)}
          className="w-full rounded-xl border border-white/15 bg-[#090612] px-3 py-2 text-xs font-semibold text-white"
        >
          {ADMIN_NAV_GROUPS.map((group) => (
            <optgroup key={group.id} label={tStatic(group.labelKey)}>
              {group.items.map((item) => {
                const count = counts[item.id];
                const badgeText = count > 0 ? ` (${count})` : '';
                return (
                  <option key={item.id} value={item.id}>
                    {tStatic(item.labelKey)}{badgeText}
                  </option>
                );
              })}
            </optgroup>
          ))}
        </select>
      </div>

      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 space-y-4">
        <div className="rounded-2xl border border-white/10 bg-[#0f0b1a]/80 p-3 space-y-4">
          {ADMIN_NAV_GROUPS.map((group) => (
            <div key={group.id} className="space-y-1">
              <div className="px-2.5 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-300">
                {tStatic(group.labelKey)}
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
                        <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-white' : 'text-slate-300'}`} />
                        <span className="truncate">{tStatic(item.labelKey)}</span>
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
