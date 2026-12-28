import { useMemo, useState } from 'react';
import { Check, Copy, KeyRound, Search, ShieldCheck, SlidersHorizontal, Ticket, UserCheck, UserX, X } from 'lucide-react';
import { apiFetch } from '../../api';
import { useI18n } from '../../i18n/I18nProvider.jsx';
import { enumLabel } from '../../i18n/labels.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { tStatic } from '../../i18n/index';

// An account that an AI runs, not a person. The owner's list holds both, so
// the filter needs one clear rule instead of a guess per row.
function isAiAccount(user) {
  if (!user) return false;
  const role = String(user.role || '').toLowerCase();
  if (role === 'ai' || role === 'ai_npc' || role === 'bot') return true;
  const name = String(user.display_name || user.username || '').trim();
  if (/^ai\b[\s:_-]/i.test(name) || /^(bot|npc)\b[\s:_-]/i.test(name)) return true;
  return /^(ai|bot)[_-]/i.test(String(user.username || ''));
}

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
  // AI-run accounts and real people sit in one list. The owner can show one
  // kind or the other with a single tap.
  const [accountFilter, setAccountFilter] = useState('all');
  const [selectedUserId, setSelectedUserId] = useState(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users.filter((u) => {
      if (accountFilter === 'ai' && !isAiAccount(u)) return false;
      if (accountFilter === 'human' && isAiAccount(u)) return false;
      if (kycFilter !== 'all' && u.payout_kyc_status !== kycFilter) return false;
      if (!q) return true;
      return [u.username, u.display_name, u.role, u.viewer_code]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [users, query, kycFilter, accountFilter]);

  const selectedUser = users.find((u) => u.id === selectedUserId) || null;
  const userDialogRef = useDialogA11y(Boolean(selectedUser), () => setSelectedUserId(null));

  return (
    <div className="space-y-4 text-xs">
      <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-white text-sm">{tStatic('admin.acc.users-kyc')} ({filtered.length})</div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={kycFilter}
              onChange={(e) => setKycFilter(e.target.value)}
              className="rounded-xl border border-white/10 bg-[#090612] px-3 py-1.5 text-white"
            >
              <option value="all">{tStatic('admin.acc.all-kyc-states')}</option>
              <option value="pending">{tStatic('admin.acc.kyc-pending')}</option>
              <option value="approved">{tStatic('admin.acc.kyc-approved')}</option>
              <option value="not_started">{tStatic('admin.acc.not-started')}</option>
              <option value="rejected">{tStatic('admin.acc.rejected')}</option>
            </select>
            <div className="flex overflow-hidden rounded-xl border border-white/10">
              {[
                ['all', tStatic('admin.acc.filter-accounts-all')],
                ['human', tStatic('admin.acc.filter-accounts-human')],
                ['ai', tStatic('admin.acc.filter-accounts-ai')]
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setAccountFilter(value)}
                  aria-pressed={accountFilter === value}
                  className={`min-h-8 px-2.5 text-[11px] font-semibold ${
                    accountFilter === value
                      ? 'bg-fuchsia-600 text-white'
                      : 'bg-white/[0.04] text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="relative w-56">
              <Search className="h-3.5 w-3.5 text-slate-300 absolute left-3 top-2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={tStatic('admin.acc.search-username-name')}
                className="w-full rounded-xl border border-white/10 bg-[#090612] pl-8 pr-3 py-1.5 text-white"
              />
            </div>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-[#090612]/60 p-6 text-center text-slate-300">
            {tStatic('admin.acc.no-accounts-match-your-filter')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] text-slate-300">
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.acc.user')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.acc.role')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.acc.account-status')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.acc.kyc-status')}</th>
                  <th className="py-2 text-right font-medium">{tStatic('admin.acc.actions')}</th>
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
                          	                        <div className="flex items-center gap-1.5 font-semibold text-white truncate">
	                          {u.display_name}
	                          {isAiAccount(u) ? (
	                            <span className="rounded-full bg-cyan-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-cyan-200">
	                              {tStatic('admin.acc.ai-account-badge')}
	                            </span>
	                          ) : null}
	                        </div>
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
                        <SlidersHorizontal className="h-3 w-3" /> {tStatic('admin.acc.manage')}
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
                <label className="block text-[11px] font-semibold text-slate-300">{tStatic('admin.acc.role-assignment')}</label>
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
                  <option value="participant">{tStatic('admin.acc.participant')}</option>
                  <option value="master">{tStatic('admin.acc.master')}</option>
                  <option value="admin">{tStatic('admin.acc.admin')}</option>
                </select>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#0f0b1a] p-3.5 space-y-2">
                <div className="font-semibold text-slate-200 flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-cyan-300" /> {tStatic('admin.acc.creator-payout-kyc')}
                </div>
                <div className="text-[11px] text-slate-300">
                  {tStatic('admin.acc.status')} <span className="text-white font-semibold capitalize">{enumLabel(t, 'admin.kycStatus', selectedUser.payout_kyc_status)}</span>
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
                      {tStatic('admin.acc.reject-kyc')}
                    </button>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-white/10 bg-[#0f0b1a] p-3.5 space-y-2">
                <div className="font-semibold text-slate-200">{tStatic('admin.acc.account-actions')}</div>
                <button
                  type="button"
                  onClick={() => { onQuickBypass(selectedUser); setSelectedUserId(null); }}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-cyan-600/20 border border-cyan-400/35 py-2 font-semibold text-cyan-200 hover:bg-cyan-600/35"
                >
                  <KeyRound className="h-3.5 w-3.5" /> {tStatic('admin.acc.issue-24h-bypass-login')}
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
      onNotice(tStatic('admin.acc.bypass-login-link-created'));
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
              <KeyRound className="h-4 w-4 text-cyan-300" /> {tStatic('admin.acc.generate-bypass-link')}
            </div>
            <div className="flex rounded-lg bg-[#090612] p-0.5 border border-white/10">
              <button
                type="button"
                onClick={() => setBypassMode('existing')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${bypassMode === 'existing' ? 'bg-cyan-600 text-white' : 'text-slate-300'}`}
              >
                {tStatic('admin.acc.existing')}
              </button>
              <button
                type="button"
                onClick={() => setBypassMode('new')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${bypassMode === 'new' ? 'bg-cyan-600 text-white' : 'text-slate-300'}`}
              >
                {tStatic('admin.acc.new-user')}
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
              <input value={bypassNewPhone} onChange={(e) => setBypassNewPhone(e.target.value)} placeholder={tStatic('admin.acc.10-digit-phone')} required className="rounded-xl border border-white/10 bg-[#090612] p-2 text-white" />
              <input value={bypassNewUsername} onChange={(e) => setBypassNewUsername(e.target.value)} placeholder={tStatic('admin.acc.username')} required className="rounded-xl border border-white/10 bg-[#090612] p-2 text-white" />
              <input value={bypassNewDisplay} onChange={(e) => setBypassNewDisplay(e.target.value)} placeholder={tStatic('admin.acc.display-name')} className="rounded-xl border border-white/10 bg-[#090612] p-2 text-white" />
              <select value={bypassNewRole} onChange={(e) => setBypassNewRole(e.target.value)} className="rounded-xl border border-white/10 bg-[#090612] p-2 text-white">
                <option value="participant">{tStatic('admin.acc.participant')}</option>
                <option value="master">{tStatic('admin.acc.master')}</option>
                <option value="admin">{tStatic('admin.acc.admin')}</option>
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[10px] text-slate-300">{tStatic('admin.acc.expires-in')}</label>
              <select value={bypassHours} onChange={(e) => setBypassHours(Number(e.target.value))} className="w-full rounded-xl border border-white/10 bg-[#090612] p-2 text-white">
                <option value={24}>{tStatic('admin.acc.hours24')}</option>
                <option value={72}>{tStatic('admin.acc.days3')}</option>
                <option value={168}>{tStatic('admin.acc.days7')}</option>
                <option value={720}>{tStatic('admin.acc.days30')}</option>
              </select>
            </div>
            <div>
              <label className="text-[10px] text-slate-300">{tStatic('admin.acc.usage-limit')}</label>
              <select value={bypassMaxUses} onChange={(e) => setBypassMaxUses(Number(e.target.value))} className="w-full rounded-xl border border-white/10 bg-[#090612] p-2 text-white">
                <option value={1}>{tStatic('admin.acc.singleUse')}</option>
                <option value={5}>{tStatic('admin.acc.uses5')}</option>
                <option value={25}>{tStatic('admin.acc.uses25')}</option>
              </select>
            </div>
          </div>

          <input
            value={bypassLabel}
            onChange={(e) => setBypassLabel(e.target.value)}
            placeholder={tStatic('admin.acc.label-note-optional')}
            className="w-full rounded-xl border border-white/10 bg-[#090612] p-2 text-white"
          />

          <button type="submit" className="w-full rounded-xl bg-cyan-600 py-2.5 font-semibold text-white hover:bg-cyan-500">
            {tStatic('admin.acc.generate-bypass')}
          </button>
        </form>

        {/* Separate One-Time Result Panel */}
        <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 flex flex-col justify-between space-y-3">
          {createdBypass ? (
            <>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-bold text-cyan-200 text-sm">{tStatic('admin.acc.generated-invite-ready')}</div>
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
                    onClick={() => apiFetch(`/api/admin/bypass-tokens/${createdBypass.token_record.id}/revoke`, { method: 'POST' }).then(() => { onClearCreated(); onNotice(tStatic('admin.acc.bypass-link-revoked')); onReload(); })}
                    className="rounded-xl bg-rose-500/20 px-3 py-2 font-semibold text-rose-200 hover:bg-rose-500/35"
                  >
                    {tStatic('admin.acc.revoke')}
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="m-auto text-center space-y-1.5 py-6">
              <KeyRound className="h-6 w-6 text-slate-600 mx-auto" />
              <div className="font-semibold text-slate-300">{tStatic('admin.acc.one-time-link-output')}</div>
              <p className="text-[11px] text-slate-500 max-w-xs">
                {tStatic('admin.acc.bypass-output-note')}
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Issued Bypass Tokens Compact Table */}
      <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-white text-sm">{tStatic('admin.acc.issued-invites')} ({filteredTokens.length})</div>
          <div className="relative w-56">
            <Search className="h-3.5 w-3.5 text-slate-300 absolute left-3 top-2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tStatic('admin.acc.search-user-or-prefix')}
              className="w-full rounded-xl border border-white/10 bg-[#090612] pl-8 pr-3 py-1.5 text-white"
            />
          </div>
        </div>
        {filteredTokens.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-[#090612]/60 p-6 text-center text-slate-300">
            {tStatic('admin.acc.no-bypass-links-issued-yet')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] text-slate-300">
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.acc.account')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.acc.token-prefix')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.acc.label')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.acc.uses')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.acc.expires')}</th>
                  <th className="py-2 text-right font-medium">{tStatic('admin.acc.action')}</th>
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
                          <span className="text-[10px] font-semibold uppercase text-rose-400">{tStatic('admin.acc.revoked')}</span>
                        ) : exhausted ? (
                          <span className="text-[10px] font-semibold uppercase text-amber-300">{tStatic('admin.acc.used')}</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => apiFetch(`/api/admin/bypass-tokens/${bt.id}/revoke`, { method: 'POST' }).then(() => { onNotice(tStatic('admin.acc.bypass-link-revoked')); onReload(); })}
                            className="rounded-lg bg-rose-500/20 px-2.5 py-1 text-[11px] text-rose-200 hover:bg-rose-500/35"
                          >
                            {tStatic('admin.acc.revoke')}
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
  const [passUserId, setPassUserId] = useState('');
  const [passRoomId, setPassRoomId] = useState('');
  const [passType, setPassType] = useState('spectator_pass');
  const [passHours, setPassHours] = useState('168');
  const [passNote, setPassNote] = useState('VIP complimentary access');
  const [query, setQuery] = useState('');

  const selectedPassUserId = passUserId;

  async function handleGrantPass(e) {
    e.preventDefault();
    onError('');
    if (!selectedPassUserId) {
      onError(tStatic('admin.acc.select-user-first'));
      return;
    }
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
      onNotice(tStatic('admin.acc.complimentary-room-pass-granted'));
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
          <Ticket className="h-4 w-4 text-fuchsia-300" /> {tStatic('admin.acc.grant-complimentary-room-pass')}
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <select value={selectedPassUserId} onChange={(e) => setPassUserId(e.target.value)} className="rounded-xl border border-white/10 bg-[#090612] p-2 text-white">
            <option value="">{tStatic('admin.acc.select-user')}</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>@{u.username} ({u.role})</option>
            ))}
          </select>
          <select value={passRoomId} onChange={(e) => setPassRoomId(e.target.value)} className="rounded-xl border border-white/10 bg-[#090612] p-2 text-white">
            <option value="">{tStatic('admin.acc.all-live-future-rooms')}</option>
            {adminRooms.filter((r) => r.status === 'live').map((rm) => (
              <option key={rm.id} value={rm.id}>{rm.code}: {rm.title}</option>
            ))}
          </select>
          <select value={passType} onChange={(e) => setPassType(e.target.value)} className="rounded-xl border border-white/10 bg-[#090612] p-2 text-white">
            <option value="spectator_pass">{tStatic('admin.acc.spectator-pass-only')}</option>
            <option value="cast_seat">{tStatic('admin.acc.free-cast-seat-pass')}</option>
            <option value="all_access">{tStatic('admin.acc.all-access-cast-spectator')}</option>
          </select>
          <select value={passHours} onChange={(e) => setPassHours(e.target.value)} className="rounded-xl border border-white/10 bg-[#090612] p-2 text-white">
            <option value="168">{tStatic('admin.acc.days7')}</option>
            <option value="24">{tStatic('admin.acc.hours24')}</option>
            <option value="720">{tStatic('admin.acc.days30')}</option>
            <option value="0">{tStatic('admin.acc.permanent-until-revoked')}</option>
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          <input value={passNote} onChange={(e) => setPassNote(e.target.value)} placeholder={tStatic('admin.acc.reason-note')} className="flex-1 min-w-[200px] rounded-xl border border-white/10 bg-[#090612] px-3 py-2 text-white" />
          <button type="submit" disabled={!selectedPassUserId} className="rounded-xl bg-fuchsia-600 px-5 py-2 font-semibold text-white hover:bg-fuchsia-500 disabled:cursor-not-allowed disabled:opacity-45">
            {tStatic('admin.acc.grant-pass')}
          </button>
        </div>
      </form>

      {/* Searchable Compact Passes Table */}
      <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-white text-sm">{tStatic('admin.acc.existing-passes')} ({filtered.length})</div>
          <div className="relative w-56">
            <Search className="h-3.5 w-3.5 text-slate-300 absolute left-3 top-2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tStatic('admin.acc.search-user-room-type')}
              className="w-full rounded-xl border border-white/10 bg-[#090612] pl-8 pr-3 py-1.5 text-white"
            />
          </div>
        </div>
        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-[#090612]/60 p-6 text-center text-slate-300">
            {tStatic('admin.acc.no-room-passes-granted-yet')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] text-slate-300">
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.acc.user')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.acc.pass-type')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.acc.scope')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.acc.note')}</th>
                  <th className="py-2 text-right font-medium">{tStatic('admin.acc.action')}</th>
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
                      {rp.room_title || tStatic('admin.acc.all-rooms')}
                    </td>
                    <td className="py-2 pr-3 text-slate-300 truncate max-w-[180px]">{rp.note || 'VIP'}</td>
                    <td className="py-2 text-right">
                      {rp.revoked ? (
                        <span className="text-[10px] font-semibold uppercase text-rose-400">{tStatic('admin.acc.revoked')}</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => apiFetch(`/api/admin/room-passes/${rp.id}/revoke`, { method: 'POST' }).then(() => { onNotice(tStatic('admin.acc.room-pass-revoked')); onReload(); })}
                          className="rounded-lg bg-rose-500/20 px-2.5 py-1 text-[11px] text-rose-200 hover:bg-rose-500/35"
                        >
                          {tStatic('admin.acc.revoke')}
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
