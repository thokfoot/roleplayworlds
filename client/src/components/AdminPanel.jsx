import { useCallback, useEffect, useState } from 'react';
import { Shield } from 'lucide-react';
import { apiFetch } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { AdminNav } from './admin/AdminNav';
import { BypassLinksSection, RoomPassesSection, UsersKycSection } from './admin/AccountsAccessViews';
import {
  AppealsSection, MediaQueueSection, ProfilePhotosSection, ReportsSection
} from './admin/SafetyModerationViews';
import { RoomsManagementView } from './admin/RoomsManagementView';
import { SpecialAccessPassManager } from './admin/SpecialAccessPassManager';
import { StatsExportView } from './admin/StatsExportView';
import { LiveActivityView } from './admin/LiveActivityView';
import { AuditLogsSection, FinancesSection } from './admin/FinanceAuditViews';
import { tStatic } from '../i18n/index';
import { PlatformCommunitiesSection } from './admin/PlatformManagementViews';
import { SigninsView } from './admin/SigninsView';

export function AdminPanel() {
  const { t, formatNumber } = useI18n();
  const [section, setSection] = useState('rooms_live');
  const [summary, setSummary] = useState(null);
  const [reports, setReports] = useState([]);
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
  const [appeals, setAppeals] = useState([]);
  const [createdBypass, setCreatedBypass] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  function flashNotice(msg) {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3500);
  }

  const loadAll = useCallback(async () => {
    try {
      const [sumRes, repRes, medRes, profImgRes, usrRes, finRes, bpRes, passRes, rmRes, audRes,
        platCommRes, appRes, accessPassRes, accessPassAuditRes] = await Promise.all([
        apiFetch('/api/admin/summary'),
        apiFetch('/api/admin/reports'),
        apiFetch('/api/admin/media-queue'),
        apiFetch('/api/admin/profile-images'),
        apiFetch('/api/admin/users'),
        apiFetch('/api/admin/finances'),
        apiFetch('/api/admin/bypass-tokens'),
        apiFetch('/api/admin/room-passes'),
        apiFetch('/api/admin/rooms'),
        apiFetch('/api/admin/audit-logs'),
        apiFetch('/api/admin/communities').catch(() => ({ communities: [] })),
        apiFetch('/api/admin/appeals').catch(() => ({ appeals: [] })),
        apiFetch('/api/admin/passes').catch(() => ({ passes: [], can_issue_admin_pass: false })),
        apiFetch('/api/admin/passes/audit').catch(() => null)
      ]);
      setSummary(sumRes.summary);
      setReports(repRes.reports || []);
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
      setAppeals(appRes.appeals || []);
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
    <div className="space-y-4">
      {/* One thin strip of numbers instead of four big cards. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-white/10 bg-[#0f0b1a]/70 px-3 py-2 text-[11px] text-slate-300">
        <span className="inline-flex items-center gap-1.5">
          <Shield className="h-3.5 w-3.5 text-fuchsia-300" aria-hidden="true" />
          <strong className="font-semibold text-white">{t('admin.consoleTitle')}</strong>
        </span>
        <span>{tStatic('admin.adm.live-rooms')} <b className="tabular-nums text-emerald-300">{formatNumber(liveRoomsCount)}</b></span>
        <span>{tStatic('admin.adm.pending-reports')} <b className="tabular-nums text-amber-300">{formatNumber(pendingReportsCount)}</b></span>
        <span>{tStatic('admin.adm.pending-media')} <b className="tabular-nums text-cyan-300">{formatNumber(pendingMediaCount + profileImageQueue.length)}</b></span>
        <span>{tStatic('admin.adm.pending-kyc')} <b className="tabular-nums text-fuchsia-300">{formatNumber(pendingKycCount)}</b></span>
        <button
          type="button"
          onClick={loadAll}
          className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-slate-400 hover:bg-white/[0.06] hover:text-white"
        >
          {t('common.refresh')}
        </button>
      </div>

      {error && <div className="rounded-xl border border-rose-500/30 bg-rose-500/15 p-3 text-xs text-rose-200">{error}</div>}
      {notice && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/15 p-3 text-xs text-emerald-200">{notice}</div>}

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

          {section === 'signins' && (
            <SigninsView />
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

          {section === 'appeals' && (
            <AppealsSection appeals={appeals} onDecide={decideAppeal} />
          )}

          {section === 'rooms_live_activity' && (
            <LiveActivityView />
          )}

          {section === 'platform_stats' && (
            <StatsExportView />
          )}

        </div>
      </div>
    </div>
  );
}
