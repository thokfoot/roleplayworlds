import { useCallback, useEffect, useState } from 'react';
import { DoorOpen, FileWarning, Image, RotateCcw, Shield, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { AdminNav } from './admin/AdminNav';
import { BypassLinksSection, RoomPassesSection, UsersKycSection } from './admin/AccountsAccessViews';
import {
  AppealsSection, MediaQueueSection, ProfilePhotosSection, ReportsSection, WordDictionarySection
} from './admin/SafetyModerationViews';
import { RoomsManagementView } from './admin/RoomsManagementView';
import { SpecialAccessPassManager } from './admin/SpecialAccessPassManager';
import { UsageAnalyticsView } from './admin/UsageAnalyticsView';
import { StatsExportView } from './admin/StatsExportView';
import { LiveActivityView } from './admin/LiveActivityView';
import { AuditLogsSection, FinancesSection } from './admin/FinanceAuditViews';
import { tStatic } from '../i18n/index';
import {
  PlatformAnalyticsSection, PlatformCategoriesSection, PlatformCommunitiesSection,
  PlatformCommunityReportsSection, PlatformFlagsSection, PlatformSessionsSection
} from './admin/PlatformManagementViews';

export function AdminPanel() {
  const { t, formatNumber } = useI18n();
  const [section, setSection] = useState('rooms_live');
  const [summary, setSummary] = useState(null);
  const [reports, setReports] = useState([]);
  const [words, setWords] = useState([]);
  const [wordAudit, setWordAudit] = useState([]);
  const [mediaQueue, setMediaQueue] = useState([]);
  const [profileImageQueue, setProfileImageQueue] = useState([]);
  const [users, setUsers] = useState([]);
  const [payments, setPayments] = useState([]);
  const [bypassTokens, setBypassTokens] = useState([]);
  const [accessPasses, setAccessPasses] = useState([]);
  const [accessPassAudit, setAccessPassAudit] = useState(null);
  const [accessPassMeta, setAccessPassMeta] = useState(null);
  const [roomPasses, setRoomPasses] = useState([]);
  const [adminRooms, setAdminRooms] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [platformCommunities, setPlatformCommunities] = useState([]);
  const [platformCommunityReports, setPlatformCommunityReports] = useState([]);
  const [appeals, setAppeals] = useState([]);
  const [platformCategories, setPlatformCategories] = useState([]);
  const [platformFlags, setPlatformFlags] = useState([]);
  const [platformSessions, setPlatformSessions] = useState([]);
  const [platformAnalytics, setPlatformAnalytics] = useState(null);
  const [createdBypass, setCreatedBypass] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  function flashNotice(msg) {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3500);
  }

  const loadAll = useCallback(async () => {
    try {
      const [sumRes, repRes, dictRes, medRes, profImgRes, usrRes, finRes, bpRes, passRes, rmRes, audRes,
        platCommRes, platCatRes, platFlagRes, platSesRes, platRepRes, appRes, platAnaRes,
        accessPassRes, accessPassAuditRes] = await Promise.all([
        apiFetch('/api/admin/summary'),
        apiFetch('/api/admin/reports'),
        apiFetch('/api/admin/word-dictionary'),
        apiFetch('/api/admin/media-queue'),
        apiFetch('/api/admin/profile-images'),
        apiFetch('/api/admin/users'),
        apiFetch('/api/admin/finances'),
        apiFetch('/api/admin/bypass-tokens'),
        apiFetch('/api/admin/room-passes'),
        apiFetch('/api/admin/rooms'),
        apiFetch('/api/admin/audit-logs'),
        apiFetch('/api/admin/communities').catch(() => ({ communities: [] })),
        apiFetch('/api/admin/categories').catch(() => ({ categories: [] })),
        apiFetch('/api/admin/feature-flags').catch(() => ({ flags: [] })),
        apiFetch('/api/admin/sessions').catch(() => ({ sessions: [] })),
        apiFetch('/api/admin/community-reports').catch(() => ({ reports: [] })),
        apiFetch('/api/admin/appeals').catch(() => ({ appeals: [] })),
        apiFetch('/api/admin/analytics').catch(() => null),
        apiFetch('/api/admin/passes').catch(() => ({ passes: [], can_issue_admin_pass: false })),
        apiFetch('/api/admin/passes/audit').catch(() => null)
      ]);
      setSummary(sumRes.summary);
      setReports(repRes.reports || []);
      setWords(dictRes.words || []);
      setWordAudit(dictRes.audit || []);
      setMediaQueue(medRes.items || []);
      setProfileImageQueue(profImgRes.items || []);
      setUsers(usrRes.users || []);
      setPayments(finRes.payments || []);
      setBypassTokens(bpRes.tokens || []);
      setAccessPasses(accessPassRes.passes || []);
      setAccessPassMeta(accessPassRes);
      setAccessPassAudit(accessPassAuditRes);
      setRoomPasses(passRes.passes || []);
      setAdminRooms(rmRes.rooms || []);
      setAuditLogs(audRes.logs || []);
      setPlatformCommunities(platCommRes.communities || []);
      setPlatformCommunityReports(platRepRes.reports || []);
      setAppeals(appRes.appeals || []);
      setPlatformCategories(platCatRes.categories || []);
      setPlatformFlags(platFlagRes.flags || []);
      setPlatformSessions(platSesRes.sessions || []);
      setPlatformAnalytics(platAnaRes || null);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function handleQuickBypassForUser(user) {
    setError('');
    try {
      const res = await apiFetch('/api/admin/bypass-tokens', {
        method: 'POST',
        body: JSON.stringify({
          target_user_id: user.id,
          label: `Quick bypass for @${user.username}`,
          expires_in_hours: 24,
          max_uses: 1
        })
      });
      setCreatedBypass(res);
      setSection('bypass');
      flashNotice(`Bypass link created for @${user.username}.`);
      loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function changeCommunityStatus(community, status) {
    try {
      await apiFetch(`/api/admin/communities/${community.id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status, reason: 'Admin console moderation' })
      });
      flashNotice(`Community #${community.id} set to ${status}.`);
      loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function changeCommunityReportStatus(report, status) {
    try {
      await apiFetch(`/api/admin/community-reports/${report.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, reason: 'Admin console community review' })
      });
      flashNotice(`Community report ${report.report_number} set to ${status}.`);
      loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function decideAppeal(appeal, decision, note) {
    try {
      await apiFetch(`/api/admin/appeals/${appeal.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ decision, note })
      });
      flashNotice(`Appeal #APL-${appeal.id} ${decision === 'approve' ? 'approved; the restriction was lifted.' : 'rejected.'}`);
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function addCategory(label) {
    try {
      await apiFetch('/api/admin/categories', {
        method: 'POST',
        body: JSON.stringify({ label })
      });
      flashNotice(`Category "${label}" added.`);
      loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function toggleCategory(category) {
    try {
      await apiFetch(`/api/admin/categories/${category.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: category.is_active ? 0 : 1 })
      });
      loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function toggleFlag(flag) {
    try {
      await apiFetch(`/api/admin/feature-flags/${encodeURIComponent(flag.key)}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !flag.enabled, reason: 'Admin console toggle' })
      });
      flashNotice(`Flag ${flag.key} ${flag.enabled ? 'disabled' : 'enabled'}.`);
      loadAll();
    } catch (err) {
      setError(err.message);
    }
  }

  const liveRoomsCount = summary?.live_rooms ?? adminRooms.filter((r) => r.status === 'live').length;
  const endedRoomsCount = adminRooms.filter((r) => r.status !== 'live').length;
  const pendingReportsCount = summary?.new_reports ?? reports.filter((r) => r.status === 'received').length;
  const pendingMediaCount = summary?.pending_media ?? mediaQueue.length;
  const pendingKycCount = summary?.pending_kyc ?? 0;

  const navCounts = {
    users: pendingKycCount,
    bypass: bypassTokens.filter((b) => !b.revoked && b.use_count < b.max_uses).length,
    passes: roomPasses.filter((p) => !p.revoked).length,
    reports: pendingReportsCount,
    profile_photos: profileImageQueue.length,
    media: pendingMediaCount,
    rooms_live: liveRoomsCount,
    rooms_ended: endedRoomsCount
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="rounded-xl bg-fuchsia-500/15 border border-fuchsia-500/30 p-2 text-fuchsia-300">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">{t('admin.consoleTitle')}</h2>
            <p className="text-[11px] text-slate-300">{tStatic('admin.adm.manage-access-safety-and-rooms')}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadAll}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-slate-200 hover:bg-white/[0.08]"
        >
          <RotateCcw className="h-3.5 w-3.5" /> {t('common.refresh')}
        </button>
      </div>

      {error && <div className="rounded-xl border border-rose-500/30 bg-rose-500/15 p-3 text-xs text-rose-200">{error}</div>}
      {notice && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/15 p-3 text-xs text-emerald-200">{notice}</div>}

      {/* 4 Essential Dashboard KPI Cards Only */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setSection('rooms_live')}
          className="text-left rounded-2xl border border-white/10 bg-[#0f0b1a]/90 p-4 hover:border-emerald-400/40 transition"
        >
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span>{tStatic('admin.adm.live-rooms')}</span>
            <DoorOpen className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-extrabold text-emerald-300 tabular-nums">{formatNumber(liveRoomsCount)}</div>
        </button>

        <button
          type="button"
          onClick={() => setSection('reports')}
          className="text-left rounded-2xl border border-white/10 bg-[#0f0b1a]/90 p-4 hover:border-amber-400/40 transition"
        >
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span>{tStatic('admin.adm.pending-reports')}</span>
            <FileWarning className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-extrabold text-amber-300 tabular-nums">{formatNumber(pendingReportsCount)}</div>
        </button>

        <button
          type="button"
          onClick={() => setSection(profileImageQueue.length > 0 && pendingMediaCount === 0 ? 'profile_photos' : 'media')}
          className="text-left rounded-2xl border border-white/10 bg-[#0f0b1a]/90 p-4 hover:border-cyan-400/40 transition"
        >
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span>{tStatic('admin.adm.pending-media')}</span>
            <Image className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-cyan-300 tabular-nums">{formatNumber(pendingMediaCount)}</span>
            {profileImageQueue.length > 0 && (
              <span className="text-[11px] text-slate-300">+{formatNumber(profileImageQueue.length)} photo(s)</span>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSection('users')}
          className="text-left rounded-2xl border border-white/10 bg-[#0f0b1a]/90 p-4 hover:border-fuchsia-400/40 transition"
        >
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span>{tStatic('admin.adm.pending-kyc')}</span>
            <ShieldCheck className="h-4 w-4 text-fuchsia-400" />
          </div>
          <div className="mt-2 text-2xl font-extrabold text-fuchsia-300 tabular-nums">{formatNumber(pendingKycCount)}</div>
        </button>
      </div>

      {/* Main Split Dashboard Layout: Sidebar Nav + Active View */}
      <div className="flex flex-col lg:flex-row gap-5 items-start">
        <AdminNav activeSection={section} onSelect={setSection} counts={navCounts} />

        <div className="flex-1 min-w-0 w-full">
          {section === 'users' && (
            <UsersKycSection
              users={users}
              onReload={loadAll}
              onQuickBypass={handleQuickBypassForUser}
              onNotice={flashNotice}
              onError={setError}
            />
          )}

          {section === 'bypass' && (
            <BypassLinksSection
              users={users}
              bypassTokens={bypassTokens}
              createdBypass={createdBypass}
              onClearCreated={() => setCreatedBypass(null)}
              onCreated={setCreatedBypass}
              onReload={loadAll}
              onNotice={flashNotice}
              onError={setError}
            />
          )}

          {section === 'passes' && (
            <RoomPassesSection
              users={users}
              adminRooms={adminRooms}
              roomPasses={roomPasses}
              onReload={loadAll}
              onNotice={flashNotice}
              onError={setError}
            />
          )}

          {section === 'special_passes' && (
            <SpecialAccessPassManager
              passes={accessPasses}
              audit={accessPassAudit}
              meta={accessPassMeta}
              onReload={loadAll}
              onNotice={flashNotice}
              onError={setError}
            />
          )}

          {section === 'reports' && (
            <ReportsSection reports={reports} onReload={loadAll} onNotice={flashNotice} onError={setError} />
          )}

          {section === 'profile_photos' && (
            <ProfilePhotosSection profileImageQueue={profileImageQueue} onReload={loadAll} onNotice={flashNotice} onError={setError} />
          )}

          {section === 'media' && (
            <MediaQueueSection mediaQueue={mediaQueue} onReload={loadAll} onNotice={flashNotice} onError={setError} />
          )}

          {section === 'dictionary' && (
            <WordDictionarySection words={words} wordAudit={wordAudit} onReload={loadAll} onNotice={flashNotice} onError={setError} />
          )}

          {section === 'rooms_live' && (
            <RoomsManagementView adminRooms={adminRooms} showEnded={false} onReload={loadAll} onNotice={flashNotice} onError={setError} />
          )}

          {section === 'rooms_ended' && (
            <RoomsManagementView adminRooms={adminRooms} showEnded={true} onReload={loadAll} onNotice={flashNotice} onError={setError} />
          )}

          {section === 'finances' && (
            <FinancesSection summary={summary} payments={payments} />
          )}

          {section === 'audit' && (
            <AuditLogsSection auditLogs={auditLogs} />
          )}

          {section === 'platform_communities' && (
            <PlatformCommunitiesSection communities={platformCommunities} onStatus={changeCommunityStatus} />
          )}

          {section === 'platform_community_reports' && (
            <PlatformCommunityReportsSection
              reports={platformCommunityReports}
              onStatus={changeCommunityReportStatus}
            />
          )}

          {section === 'appeals' && (
            <AppealsSection appeals={appeals} onDecide={decideAppeal} />
          )}

          {section === 'platform_categories' && (
            <PlatformCategoriesSection
              categories={platformCategories}
              onCreate={addCategory}
              onToggle={toggleCategory}
            />
          )}

          {section === 'platform_flags' && (
            <PlatformFlagsSection flags={platformFlags} onToggle={toggleFlag} />
          )}

          {section === 'platform_sessions' && (
            <PlatformSessionsSection sessions={platformSessions} />
          )}

          {section === 'rooms_live_activity' && (
            <LiveActivityView />
          )}

          {section === 'platform_stats' && (
            <StatsExportView />
          )}

          {section === 'platform_usage' && (
            <UsageAnalyticsView />
          )}

          {section === 'platform_analytics' && (
            <PlatformAnalyticsSection analytics={platformAnalytics} />
          )}
        </div>
      </div>
    </div>
  );
}
