import { useMemo, useState } from 'react';
import { Check, Copy, KeyRound, Search, ShieldCheck, SlidersHorizontal, Ticket, UserCheck, UserX, X } from 'lucide-react';
import { apiFetch } from '../../api';
import { useI18n } from '../../i18n/I18nProvider.jsx';
import { enumLabel } from '../../i18n/labels.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';

function statusPillClass(status) {
  if (status === 'active' || status === 'approved') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  if (status === 'pending' || status === 'muted') return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  if (status === 'suspended' || status === 'banned' || status === 'rejected') return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
  return 'bg-slate-800 text-slate-300 border-white/10';
}

export function UsersKycSection({ users, onReload, onQuickBypass, onNotice, onError }) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [kycFilter, setKycFilter] = useState('all');
  const [selectedUserId, setSelectedUserId] = useState(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users.filter((u) => {
      if (kycFilter !== 'all' && u.payout_kyc_status !== kycFilter) return false;
      if (!q) return true;
      return [u.username, u.display_name, u.role, u.viewer_code]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [users, query, kycFilter]);

  const selectedUser = users.find((u) => u.id === selectedUserId) || null;
  const userDialogRef = useDialogA11y(Boolean(selectedUser), () => setSelectedUserId(null));

  return (
    <div className="space-y-4 text-xs">
      <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-white text-sm">Users & KYC ({filtered.length})</div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={kycFilter}
              onChange={(e) => setKycFilter(e.target.value)}
              className="rounded-xl border border-white/10 bg-[#090612] px-3 py-1.5 text-white"
            >
              <option value="all">All KYC States</option>
              <option value="pending">KYC Pending</option>
              <option value="approved">KYC Approved</option>
              <option value="not_started">Not Started</option>
              <option value="rejected">Rejected</option>
            </select>
            <div className="relative w-56">
              <Search className="h-3.5 w-3.5 text-slate-300 absolute left-3 top-2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search @username, name..."
                className="w-full rounded-xl border border-white/10 bg-[#090612] pl-8 pr-3 py-1.5 text-white"
              />
            </div>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-[#090612]/60 p-6 text-center text-slate-300">
            No accounts match your filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] text-slate-300">
                  <th className="py-2 pr-3 font-medium">User</th>
                  <th className="py-2 pr-3 font-medium">Role</th>
                  <th className="py-2 pr-3 font-medium">Account Status</th>
                  <th className="py-2 pr-3 font-medium">KYC Status</th>
                  <th className="py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filtered.map((u) => (
                  <tr key={u.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-2.5">
                        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-fuchsia-600/25 border border-fuchsia-400/30 font-bold uppercase text-fuchsia-200">
                          {(u.display_name || u.username || '?')[0]}
                        </span>
                        <div className="min-w-0">
                          <div className="font-semibold text-white truncate">{u.display_name}</div>
                          <div className="text-[11px] text-slate-300 truncate">@{u.username}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 capitalize text-slate-200">{enumLabel(t, 'role', u.role)}</td>
                    <td className="py-2.5 pr-3">
                      <span className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold capitalize ${statusPillClass(u.account_status)}`}>
                        {enumLabel(t, 'safety.accountStatus', u.account_status)}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold capitalize ${statusPillClass(u.payout_kyc_status)}`}>
                        {enumLabel(t, 'admin.kycStatus', u.payout_kyc_status)}
                      </span>
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedUserId(u.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-ivory hover:bg-white/[0.1]"
                      >
                        <SlidersHorizontal className="h-3 w-3" /> Manage
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Contextual User & KYC Drawer */}
      {selectedUser && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs">
          <div
            ref={userDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-user-drawer-title"
            tabIndex={-1}
            className="h-full max-h-dvh w-full max-w-md bg-[#090612] border-l border-white/10 p-5 overflow-y-auto space-y-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-2 border-b border-white/10 pb-3">
              <div>
                <h3 id="admin-user-drawer-title" className="text-base font-bold text-white">{selectedUser.display_name}</h3>
                <div className="text-xs text-slate-300">@{selectedUser.username} • {selectedUser.viewer_code}</div>
              </div>
              <button type="button" data-dialog-initial-focus onClick={() => setSelectedUserId(null)} aria-label={t('common.close')} className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="rounded-xl border border-white/10 bg-[#0f0b1a] p-3.5 space-y-2">
                <label className="block text-[11px] font-semibold text-slate-300">Role Assignment</label>
                <select
                  value={selectedUser.role}
                  onChange={(e) =>
                    apiFetch(`/api/admin/users/${selectedUser.id}/role`, {
                      method: 'POST',
                      body: JSON.stringify({ role: e.target.value })
                    })
                      .then(() => { onNotice(`Updated @${selectedUser.username} role`); onReload(); })
                      .catch((err) => onError(err.message))
                  }
                  className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2 text-white"
                >
                  <option value="participant">Participant</option>
                  <option value="master">Master</option>
                  <option value="admin">Admin</option>
                </select>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#0f0b1a] p-3.5 space-y-2">
                <div className="font-semibold text-slate-200 flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-cyan-300" /> Creator Payout KYC
                </div>
                <div className="text-[11px] text-slate-300">
                  Status: <span className="text-white font-semibold capitalize">{enumLabel(t, 'admin.kycStatus', selectedUser.payout_kyc_status)}</span>
                  {selectedUser.payout_bank_last4 ? ` • Bank ****${selectedUser.payout_bank_last4}` : ''}
                </div>
                {selectedUser.payout_kyc_status === 'pending' && (
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => apiFetch(`/api/admin/users/${selectedUser.id}/kyc`, { method: 'POST', body: JSON.stringify({ approve: true }) }).then(() => { onNotice(`Approved KYC for @${selectedUser.username}`); onReload(); })}
                      className="flex-1 rounded-lg bg-emerald-600 py-2 font-semibold text-white hover:bg-emerald-500"
                    >
                      {t('admin.approveKyc')}
                    </button>
                    <button
                      type="button"
                      onClick={() => apiFetch(`/api/admin/users/${selectedUser.id}/kyc`, { method: 'POST', body: JSON.stringify({ approve: false }) }).then(() => { onNotice(`Rejected KYC for @${selectedUser.username}`); onReload(); })}
                      className="flex-1 rounded-lg bg-rose-600/80 py-2 font-semibold text-white hover:bg-rose-600"
                    >
                      Reject KYC
                    </button>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-white/10 bg-[#0f0b1a] p-3.5 space-y-2">
                <div className="font-semibold text-slate-200">Account Actions</div>
                <button
                  type="button"
                  onClick={() => { onQuickBypass(selectedUser); setSelectedUserId(null); }}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-cyan-600/20 border border-cyan-400/35 py-2 font-semibold text-cyan-200 hover:bg-cyan-600/35"
                >
                  <KeyRound className="h-3.5 w-3.5" /> Issue 24h Bypass Login
                </button>
                {selectedUser.account_status !== 'active' ? (
                  <button
                    type="button"
                    onClick={() => apiFetch(`/api/admin/users/${selectedUser.id}/status`, { method: 'POST', body: JSON.stringify({ account_status: 'active' }) }).then(() => { onNotice(`Reactivated @${selectedUser.username}`); onReload(); })}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 py-2 font-semibold text-white hover:bg-indigo-500"
                  >
                    <UserCheck className="h-3.5 w-3.5" /> {t('admin.reactivate')}
                  </button>
                ) : selectedUser.role !== 'admin' && (
                  <button
                    type="button"
                    onClick={() => apiFetch(`/api/admin/users/${selectedUser.id}/status`, { method: 'POST', body: JSON.stringify({ account_status: 'suspended' }) }).then(() => { onNotice(`Suspended @${selectedUser.username}`); onReload(); })}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600/85 py-2 font-semibold text-white hover:bg-rose-600"
                  >
                    <UserX className="h-3.5 w-3.5" /> {t('admin.suspend')}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function BypassLinksSection({
  users, bypassTokens, createdBypass, onClearCreated, onCreated, onReload, onError, onNotice
}) {
  const { formatDateTime } = useI18n();
  const [bypassMode, setBypassMode] = useState('existing');
  const [bypassUserId, setBypassUserId] = useState(users[0]?.id ? String(users[0].id) : '');
  const [bypassNewPhone, setBypassNewPhone] = useState('');
  const [bypassNewUsername, setBypassNewUsername] = useState('');
  const [bypassNewDisplay, setBypassNewDisplay] = useState('');
  const [bypassNewRole, setBypassNewRole] = useState('participant');
  const [bypassLabel, setBypassLabel] = useState('');
  const [bypassHours, setBypassHours] = useState(24);
  const [bypassMaxUses, setBypassMaxUses] = useState(1);
  const [copiedId, setCopiedId] = useState('');
  const [query, setQuery] = useState('');

  const selectedTargetId = bypassUserId || (users[0]?.id ? String(users[0].id) : '');

  function copyText(text, key) {
    navigator.clipboard?.writeText(text);
    setCopiedId(key);
    setTimeout(() => setCopiedId(''), 1800);
  }

  async function handleCreateBypass(e) {
    e.preventDefault();
    onError('');
    try {
      const payload = {
        label: bypassLabel.trim(),
        expires_in_hours: Number(bypassHours),
        max_uses: Number(bypassMaxUses)
      };
      if (bypassMode === 'new') {
        payload.create_user = {
          phone: bypassNewPhone,
          username: bypassNewUsername,
          display_name: bypassNewDisplay,
          role: bypassNewRole
        };
      } else {
        payload.target_user_id = Number(selectedTargetId);
      }
      const res = await apiFetch('/api/admin/bypass-tokens', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      onCreated(res);
      setBypassLabel('');
      setBypassNewPhone('');
      setBypassNewUsername('');
      setBypassNewDisplay('');
      onNotice('Bypass login link created.');
      onReload();
    } catch (err) {
      onError(err.message);
    }
  }

  const filteredTokens = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return bypassTokens;
    return bypassTokens.filter((bt) =>
      [bt.target_username, bt.label, bt.token_prefix]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [bypassTokens, query]);

  return (
    <div className="space-y-4 text-xs">
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Compact Bypass Generator Form */}
        <form onSubmit={handleCreateBypass} className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-white text-sm">
              <KeyRound className="h-4 w-4 text-cyan-300" /> Generate Bypass Link
            </div>
            <div className="flex rounded-lg bg-[#090612] p-0.5 border border-white/10">
              <button
                type="button"
                onClick={() => setBypassMode('existing')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${bypassMode === 'existing' ? 'bg-cyan-600 text-white' : 'text-slate-300'}`}
              >
                Existing
              </button>
              <button
                type="button"
                onClick={() => setBypassMode('new')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${bypassMode === 'new' ? 'bg-cyan-600 text-white' : 'text-slate-300'}`}
              >
                New User
              </button>
            </div>
          </div>

          {bypassMode === 'existing' ? (
            <select
              value={selectedTargetId}
              onChange={(e) => setBypassUserId(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-[#090612] p-2.5 text-white"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  @{u.username} — {u.display_name} ({u.role})
                </option>
              ))}
            </select>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <input value={bypassNewPhone} onChange={(e) => setBypassNewPhone(e.target.value)} placeholder="10-digit phone" required className="rounded-xl border border-white/10 bg-[#090612] p-2 text-white" />
              <input value={bypassNewUsername} onChange={(e) => setBypassNewUsername(e.target.value)} placeholder="username" required className="rounded-xl border border-white/10 bg-[#090612] p-2 text-white" />
              <input value={bypassNewDisplay} onChange={(e) => setBypassNewDisplay(e.target.value)} placeholder="Display name" className="rounded-xl border border-white/10 bg-[#090612] p-2 text-white" />
              <select value={bypassNewRole} onChange={(e) => setBypassNewRole(e.target.value)} className="rounded-xl border border-white/10 bg-[#090612] p-2 text-white">
                <option value="participant">Participant</option>
                <option value="master">Master</option>
                <option value="admin">Admin</option>
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[10px] text-slate-300">Expires In</label>
              <select value={bypassHours} onChange={(e) => setBypassHours(Number(e.target.value))} className="w-full rounded-xl border border-white/10 bg-[#090612] p-2 text-white">
                <option value={24}>24 Hours</option>
                <option value={72}>3 Days</option>
                <option value={168}>7 Days</option>
                <option value={720}>30 Days</option>
              </select>
            </div>
            <div>
              <label className="text-[10px] text-slate-300">Usage Limit</label>
              <select value={bypassMaxUses} onChange={(e) => setBypassMaxUses(Number(e.target.value))} className="w-full rounded-xl border border-white/10 bg-[#090612] p-2 text-white">
                <option value={1}>1 Use (Single)</option>
                <option value={5}>5 Uses</option>
                <option value={25}>25 Uses</option>
              </select>
            </div>
          </div>

          <input
            value={bypassLabel}
            onChange={(e) => setBypassLabel(e.target.value)}
            placeholder="Label / Note (optional)"
            className="w-full rounded-xl border border-white/10 bg-[#090612] p-2 text-white"
          />

          <button type="submit" className="w-full rounded-xl bg-cyan-600 py-2.5 font-semibold text-white hover:bg-cyan-500">
            Generate Bypass
          </button>
        </form>

        {/* Separate One-Time Result Panel */}
        <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 flex flex-col justify-between space-y-3">
          {createdBypass ? (
            <>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-bold text-cyan-200 text-sm">Generated Invite Ready</div>
                  <div className="text-[11px] text-slate-300">
                    For @{createdBypass.token_record?.target_username} • Paste in the Admin login modal • Copy now (hidden after leaving)
                  </div>
                </div>
                <button type="button" onClick={onClearCreated} className="text-slate-300 hover:text-white">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="break-all font-mono text-[11px] rounded-xl border border-cyan-500/30 bg-[#090612] p-3 text-cyan-100">
                {createdBypass.raw_token}
              </div>
              <div className="break-all font-mono text-[10px] text-slate-400">
                {`Login URL (no code): ${window.location.origin}/`}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => copyText(createdBypass.raw_token, 'code')}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-cyan-600 py-2 font-semibold text-white"
                >
                  {copiedId === 'code' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} Copy Code
                </button>
                <button
                  type="button"
                  onClick={() => copyText(`${window.location.origin}/`, 'link')}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl border border-white/15 bg-[#090612] py-2 font-semibold text-ivory"
                >
                  {copiedId === 'link' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} Copy Login URL
                </button>
                {createdBypass.token_record?.id && (
                  <button
                    type="button"
                    onClick={() => apiFetch(`/api/admin/bypass-tokens/${createdBypass.token_record.id}/revoke`, { method: 'POST' }).then(() => { onClearCreated(); onNotice('Bypass link revoked.'); onReload(); })}
                    className="rounded-xl bg-rose-500/20 px-3 py-2 font-semibold text-rose-200 hover:bg-rose-500/35"
                  >
                    Revoke
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="m-auto text-center space-y-1.5 py-6">
              <KeyRound className="h-6 w-6 text-slate-600 mx-auto" />
              <div className="font-semibold text-slate-300">One-Time Link Output</div>
              <p className="text-[11px] text-slate-500 max-w-xs">
                Generated access codes appear here once for copying and are never included in URLs. Codes are hashed on the server and never shown again.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Issued Bypass Tokens Compact Table */}
      <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-white text-sm">Issued Invites ({filteredTokens.length})</div>
          <div className="relative w-56">
            <Search className="h-3.5 w-3.5 text-slate-300 absolute left-3 top-2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search user or prefix..."
              className="w-full rounded-xl border border-white/10 bg-[#090612] pl-8 pr-3 py-1.5 text-white"
            />
          </div>
        </div>
        {filteredTokens.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-[#090612]/60 p-6 text-center text-slate-300">
            No bypass links issued yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] text-slate-300">
                  <th className="py-2 pr-3 font-medium">Account</th>
                  <th className="py-2 pr-3 font-medium">Token Prefix</th>
                  <th className="py-2 pr-3 font-medium">Label</th>
                  <th className="py-2 pr-3 font-medium">Uses</th>
                  <th className="py-2 pr-3 font-medium">Expires</th>
                  <th className="py-2 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filteredTokens.map((bt) => {
                  const exhausted = bt.use_count >= bt.max_uses;
                  return (
                    <tr key={bt.id} className="hover:bg-white/[0.02]">
                      <td className="py-2 pr-3 font-semibold text-white">@{bt.target_username}</td>
                      <td className="py-2 pr-3 font-mono text-cyan-300">{bt.token_prefix}</td>
                      <td className="py-2 pr-3 text-slate-300 truncate max-w-[160px]">{bt.label}</td>
                      <td className="py-2 pr-3 tabular-nums text-slate-300">{bt.use_count}/{bt.max_uses}</td>
                      <td className="py-2 pr-3 text-slate-300 whitespace-nowrap">{formatDateTime(bt.expires_at)}</td>
                      <td className="py-2 text-right">
                        {bt.revoked ? (
                          <span className="text-[10px] font-semibold uppercase text-rose-400">Revoked</span>
                        ) : exhausted ? (
                          <span className="text-[10px] font-semibold uppercase text-amber-300">Used</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => apiFetch(`/api/admin/bypass-tokens/${bt.id}/revoke`, { method: 'POST' }).then(() => { onNotice('Bypass link revoked.'); onReload(); })}
                            className="rounded-lg bg-rose-500/20 px-2.5 py-1 text-[11px] text-rose-200 hover:bg-rose-500/35"
                          >
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function RoomPassesSection({ users, adminRooms, roomPasses, onReload, onError, onNotice }) {
  const [passUserId, setPassUserId] = useState(users[0]?.id ? String(users[0].id) : '');
  const [passRoomId, setPassRoomId] = useState('');
  const [passType, setPassType] = useState('all_access');
  const [passHours, setPassHours] = useState('0');
  const [passNote, setPassNote] = useState('VIP complimentary access');
  const [query, setQuery] = useState('');

  const selectedPassUserId = passUserId || (users[0]?.id ? String(users[0].id) : '');

  async function handleGrantPass(e) {
    e.preventDefault();
    onError('');
    try {
      await apiFetch('/api/admin/room-passes', {
        method: 'POST',
        body: JSON.stringify({
          user_id: Number(selectedPassUserId),
          room_id: passRoomId ? Number(passRoomId) : null,
          pass_type: passType,
          expires_in_hours: Number(passHours) > 0 ? Number(passHours) : null,
          note: passNote
        })
      });
      onNotice('Complimentary room pass granted.');
      onReload();
    } catch (err) {
      onError(err.message);
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return roomPasses;
    return roomPasses.filter((rp) =>
      [rp.username, rp.room_code, rp.room_title, rp.pass_type, rp.note]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [roomPasses, query]);

  return (
    <div className="space-y-4 text-xs">
      {/* Separate Grant Form */}
      <form onSubmit={handleGrantPass} className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 space-y-3">
        <div className="flex items-center gap-2 font-bold text-white text-sm">
          <Ticket className="h-4 w-4 text-fuchsia-300" /> Grant Complimentary Room Pass
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <select value={selectedPassUserId} onChange={(e) => setPassUserId(e.target.value)} className="rounded-xl border border-white/10 bg-[#090612] p-2 text-white">
            {users.map((u) => (
              <option key={u.id} value={u.id}>@{u.username} ({u.role})</option>
            ))}
          </select>
          <select value={passRoomId} onChange={(e) => setPassRoomId(e.target.value)} className="rounded-xl border border-white/10 bg-[#090612] p-2 text-white">
            <option value="">All Live & Future Rooms</option>
            {adminRooms.filter((r) => r.status === 'live').map((rm) => (
              <option key={rm.id} value={rm.id}>{rm.code}: {rm.title}</option>
            ))}
          </select>
          <select value={passType} onChange={(e) => setPassType(e.target.value)} className="rounded-xl border border-white/10 bg-[#090612] p-2 text-white">
            <option value="all_access">All Access (Cast + Spectator)</option>
            <option value="cast_seat">Free Cast Seat Pass</option>
            <option value="spectator_pass">Spectator Pass Only</option>
          </select>
          <select value={passHours} onChange={(e) => setPassHours(e.target.value)} className="rounded-xl border border-white/10 bg-[#090612] p-2 text-white">
            <option value="0">Permanent (Until Revoked)</option>
            <option value="24">24 Hours</option>
            <option value="168">7 Days</option>
            <option value="720">30 Days</option>
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          <input value={passNote} onChange={(e) => setPassNote(e.target.value)} placeholder="Reason / Note" className="flex-1 min-w-[200px] rounded-xl border border-white/10 bg-[#090612] px-3 py-2 text-white" />
          <button type="submit" className="rounded-xl bg-fuchsia-600 px-5 py-2 font-semibold text-white hover:bg-fuchsia-500">
            Grant Pass
          </button>
        </div>
      </form>

      {/* Searchable Compact Passes Table */}
      <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-white text-sm">Existing Passes ({filtered.length})</div>
          <div className="relative w-56">
            <Search className="h-3.5 w-3.5 text-slate-300 absolute left-3 top-2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search user, room, type..."
              className="w-full rounded-xl border border-white/10 bg-[#090612] pl-8 pr-3 py-1.5 text-white"
            />
          </div>
        </div>
        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-[#090612]/60 p-6 text-center text-slate-300">
            No room passes granted yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] text-slate-300">
                  <th className="py-2 pr-3 font-medium">User</th>
                  <th className="py-2 pr-3 font-medium">Pass Type</th>
                  <th className="py-2 pr-3 font-medium">Scope</th>
                  <th className="py-2 pr-3 font-medium">Note</th>
                  <th className="py-2 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filtered.map((rp) => (
                  <tr key={rp.id} className="hover:bg-white/[0.02]">
                    <td className="py-2 pr-3 font-semibold text-white">@{rp.username}</td>
                    <td className="py-2 pr-3">
                      <span className="rounded bg-fuchsia-500/20 px-2 py-0.5 text-[10px] font-medium text-fuchsia-200">{rp.pass_type}</span>
                    </td>
                    <td className="py-2 pr-3 text-slate-300">
                      {rp.room_title ? `${rp.room_code}: ${rp.room_title}` : 'All Rooms'}
                    </td>
                    <td className="py-2 pr-3 text-slate-300 truncate max-w-[180px]">{rp.note || 'VIP'}</td>
                    <td className="py-2 text-right">
                      {rp.revoked ? (
                        <span className="text-[10px] font-semibold uppercase text-rose-400">Revoked</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => apiFetch(`/api/admin/room-passes/${rp.id}/revoke`, { method: 'POST' }).then(() => { onNotice('Room pass revoked.'); onReload(); })}
                          className="rounded-lg bg-rose-500/20 px-2.5 py-1 text-[11px] text-rose-200 hover:bg-rose-500/35"
                        >
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
