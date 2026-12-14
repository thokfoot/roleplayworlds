import { useState } from 'react';
import { BarChart3, Flag, Radio, Tags, ToggleLeft, Users } from 'lucide-react';
import { tStatic } from '../../i18n/index';

function Panel({ title, note, icon: Icon, children }) {
  return (
    <section className="space-y-3 rounded-2xl border border-white/10 bg-[#0f0b1a]/80 p-4">
      <div className="flex items-start gap-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-fuchsia-500/15 text-fuchsia-300 ring-1 ring-fuchsia-500/25">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <div>
          <h3 className="text-sm font-bold text-white">{title}</h3>
          {note ? <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">{note}</p> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

const STATUS_TONE = {
  active: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200',
  suspended: 'border-amber-400/30 bg-amber-500/10 text-amber-200',
  archived: 'border-rose-400/30 bg-rose-500/10 text-rose-200'
};

export function PlatformCommunitiesSection({ communities = [], onStatus }) {
  return (
    <Panel
      title={tStatic('admin.pla.communities')}
      note={tStatic('admin.pla.hosts-and-moderators-never-reach-this')}
      icon={Users}
    >
      {communities.length === 0 ? (
        <p className="rounded-xl border border-white/10 bg-white/[0.02] p-4 text-center text-xs text-slate-400">
          {tStatic('admin.pla.no-communities-yet')}
        </p>
      ) : (
        <div className="space-y-2">
          {communities.map((community) => (
            <div key={community.id} className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${STATUS_TONE[community.status] || STATUS_TONE.active}`}>
                  {community.status}
                </span>
                <span className="min-w-0 flex-1 truncate text-xs font-semibold text-white">{community.name}</span>
                <span className="text-[10px] text-slate-400">#{community.id}</span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-400">
                <span>{community.category_slug}</span>
                <span>{tStatic('admin.pla.memberCount', { count: community.member_count })}</span>
                <span>{community.live_session_count} {tStatic('common.live')}</span>
                <span>@{community.host_username || tStatic('admin.pla.unknownUser')}</span>
                <span>{community.visibility}</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {['active', 'suspended', 'archived'].map((status) => (
                  <button
                    key={status}
                    type="button"
                    disabled={community.status === status}
                    onClick={() => onStatus?.(community, status)}
                    className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[10px] font-semibold text-slate-200 hover:bg-white/[0.08] disabled:opacity-40"
                  >
                    {status === 'active' ? tStatic('admin.pla.restore') : status === 'suspended' ? tStatic('admin.pla.suspend') : tStatic('admin.pla.archive')}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

export function PlatformCategoriesSection({ categories = [], onCreate, onToggle }) {
  const [label, setLabel] = useState('');
  return (
    <Panel
      title={tStatic('admin.pla.categories')}
      note={tStatic('admin.pla.categories-feed-community-discovery-and-interest')}
      icon={Tags}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!label.trim()) return;
          onCreate?.(label.trim());
          setLabel('');
        }}
        className="flex gap-2"
      >
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={tStatic('admin.pla.new-category-label')}
          className="min-w-0 flex-1 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-white outline-none focus:border-fuchsia-400/50"
        />
        <button
          type="submit"
          className="shrink-0 rounded-xl border border-fuchsia-500/30 bg-fuchsia-500/15 px-3 py-2 text-xs font-semibold text-fuchsia-100 hover:bg-fuchsia-500/25"
        >
          {tStatic('admin.pla.add')}
        </button>
      </form>
      <div className="grid gap-2 sm:grid-cols-2">
        {categories.map((category) => (
          <div key={category.id} className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-white">{category.label}</div>
              <div className="text-[10px] text-slate-400">{category.slug}</div>
            </div>
            <button
              type="button"
              onClick={() => onToggle?.(category)}
              className={`rounded-lg border px-2.5 py-1 text-[10px] font-semibold ${
                category.is_active
                  ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-200'
                  : 'border-white/10 bg-white/[0.03] text-slate-400'
              }`}
            >
              {category.is_active ? tStatic('admin.pla.active') : tStatic('admin.pla.hidden')}
            </button>
          </div>
        ))}
      </div>
    </Panel>
  );
}

const PROTECTED_FLAGS = ['monetization', 'media_uploads', 'direct_messages', 'explicit_adult_roleplay'];

export function PlatformFlagsSection({ flags = [], onToggle }) {
  return (
    <Panel
      title={tStatic('admin.pla.feature-flags')}
      note={tStatic('admin.pla.monetization-media-uploads-direct-messages-and')}
      icon={ToggleLeft}
    >
      <div className="space-y-2">
        {flags.map((flag) => {
          const locked = PROTECTED_FLAGS.includes(flag.key);
          return (
            <div key={flag.key} className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2">
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-white">{flag.key}</div>
                {flag.rollout_note ? (
                  <div className="text-[10px] text-slate-400">{flag.rollout_note}</div>
                ) : null}
              </div>
              <button
                type="button"
                disabled={locked}
                onClick={() => onToggle?.(flag)}
                title={locked ? 'Protected flag: separate approval required.' : undefined}
                className={`shrink-0 rounded-lg border px-2.5 py-1 text-[10px] font-semibold ${
                  flag.enabled
                    ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-200'
                    : 'border-white/10 bg-white/[0.03] text-slate-400'
                } disabled:cursor-not-allowed disabled:opacity-50`}
              >
                {flag.enabled ? tStatic('admin.pla.enabled') : tStatic('admin.pla.disabled')}
              </button>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

export function PlatformSessionsSection({ sessions = [] }) {
  return (
    <Panel
      title={tStatic('admin.pla.community-sessions')}
      note={tStatic('admin.pla.live-and-scheduled-conversation-sessions-across')}
      icon={Radio}
    >
      {sessions.length === 0 ? (
        <p className="rounded-xl border border-white/10 bg-white/[0.02] p-4 text-center text-xs text-slate-400">
          {tStatic('admin.pla.no-community-sessions-yet')}
        </p>
      ) : (
        <div className="space-y-2">
          {sessions.map((session) => (
            <div key={session.id} className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                  session.status === 'live'
                    ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                    : session.status === 'scheduled'
                      ? 'border-cyan-400/30 bg-cyan-500/10 text-cyan-200'
                      : 'border-white/10 bg-white/[0.03] text-slate-400'
                }`}>
                  {session.status}
                </span>
                <span className="min-w-0 flex-1 truncate text-xs font-semibold text-white">{session.title}</span>
                <span className="text-[10px] text-slate-400">{session.format}</span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-400">
                <span>{session.community_name}</span>
                <span>@{session.host_display_name || tStatic('admin.pla.unknownUser')}</span>
                <span>{tStatic('admin.pla.minShort', { count: session.duration_minutes })}</span>
                <span>{session.started_at || session.scheduled_for || tStatic('admin.pla.notScheduled')}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

const COMMUNITY_REPORT_STATUS_TONE = {
  received: 'border-amber-400/30 bg-amber-500/10 text-amber-200',
  under_review: 'border-cyan-400/30 bg-cyan-500/10 text-cyan-200',
  action_taken: 'border-rose-400/30 bg-rose-500/10 text-rose-200',
  no_violation: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200',
  closed: 'border-white/10 bg-white/[0.03] text-slate-400'
};

export function PlatformCommunityReportsSection({ reports = [], onStatus }) {
  return (
    <Panel
      title={tStatic('admin.pla.community-reports')}
      note={tStatic('admin.pla.reports-filed-against-a-community-reporter')}
      icon={Flag}
    >
      {reports.length === 0 ? (
        <p className="rounded-xl border border-white/10 bg-white/[0.02] p-4 text-center text-xs text-slate-400">
          {tStatic('admin.pla.no-community-reports-yet')}
        </p>
      ) : (
        <div className="space-y-2">
          {reports.map((report) => (
            <div key={report.id} className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${COMMUNITY_REPORT_STATUS_TONE[report.status] || COMMUNITY_REPORT_STATUS_TONE.received}`}>
                  {report.status.replace(/_/g, ' ')}
                </span>
                <span className="min-w-0 flex-1 truncate text-xs font-semibold text-white">{report.community_name}</span>
                <span className="text-[10px] text-slate-400">{report.report_number}</span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-400">
                <span>{report.report_category.replace(/_/g, ' ')}</span>
                <span>{tStatic('admin.pla.priorityLine', { priority: report.priority })}</span>
                <span>@{report.reporter_username || tStatic('admin.pla.deletedAccount')}</span>
                <span>{report.created_at}</span>
              </div>
              {report.description ? (
                <p className="mt-1.5 rounded-lg bg-black/20 px-2 py-1 text-[11px] text-slate-300">{report.description}</p>
              ) : null}
              <div className="mt-2 flex flex-wrap gap-1.5">
                {['under_review', 'action_taken', 'no_violation', 'closed'].map((status) => (
                  <button
                    key={status}
                    type="button"
                    disabled={report.status === status}
                    onClick={() => onStatus?.(report, status)}
                    className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[10px] font-semibold text-slate-200 hover:bg-white/[0.08] disabled:opacity-40"
                  >
                    {status.replace(/_/g, ' ')}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

export function PlatformAnalyticsSection({ analytics }) {
  if (!analytics) {
    return (
      <Panel title={tStatic('admin.pla.analytics')} note={tStatic('admin.pla.platform-wide-counters-no-personal-data')} icon={BarChart3}>
        <p className="rounded-xl border border-white/10 bg-white/[0.02] p-4 text-center text-xs text-slate-400">
          {tStatic('admin.pla.analytics-are-unavailable-right-now')}
        </p>
      </Panel>
    );
  }

  const groups = [
    { key: 'users', label: tStatic('admin.pla.usersMetric') },
    { key: 'communities', label: tStatic('admin.pla.communities') },
    { key: 'sessions', label: tStatic('admin.pla.community-sessions') },
    { key: 'story_worlds', label: tStatic('admin.pla.storyWorlds') },
    { key: 'safety', label: tStatic('admin.pla.safety') }
  ];

  return (
    <Panel title={tStatic('admin.pla.analytics')} note={tStatic('admin.pla.platform-wide-counters-no-personal-data')} icon={BarChart3}>
      <div className="grid gap-3 sm:grid-cols-2">
        {groups.map((group) => (
          <div key={group.key} className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
            <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400">{group.label}</div>
            <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1.5">
              {Object.entries(analytics[group.key] || {}).map(([key, value]) => (
                <div key={key} className="min-w-0">
                  <dt className="truncate text-[10px] text-slate-500">{tStatic(`admin.metric.${key}`) || key.replace(/_/g, ' ')}</dt>
                  <dd className="text-sm font-bold tabular-nums text-white">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
      {analytics.monetization ? (
        <p className="text-[11px] text-slate-400">
          {tStatic('admin.pla.payments')} <span className="font-semibold text-white">{analytics.monetization.payment_mode}</span>
        </p>
      ) : null}
    </Panel>
  );
}
