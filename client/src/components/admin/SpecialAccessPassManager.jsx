import { useState } from 'react';
import { Check, Copy, KeyRound, ShieldCheck, Ticket, UserX } from 'lucide-react';
import { apiFetch } from '../../api';

const EXPIRY_OPTIONS = [
  { value: 24, label: '24 hours' },
  { value: 24 * 7, label: '7 days' },
  { value: 24 * 30, label: '30 days' },
  { value: 24 * 90, label: '90 days' },
  { value: 0, label: 'Never expires' }
];

export function SpecialAccessPassManager({
  passes = [], audit = null, meta = null, onReload, onNotice, onError
}) {
  const [passType, setPassType] = useState('master');
  const [expiresInHours, setExpiresInHours] = useState(24 * 30);
  const [maxRedemptions, setMaxRedemptions] = useState(1);
  const [note, setNote] = useState('');
  const [permissions, setPermissions] = useState(['admin.view']);
  const [created, setCreated] = useState(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revokeUserId, setRevokeUserId] = useState('');
  const [revokeReason, setRevokeReason] = useState('');

  const canIssueAdmin = Boolean(meta?.can_issue_admin_pass);
  const availablePermissions = meta?.available_permissions || [];

  function togglePermission(permission) {
    setPermissions((prev) => (prev.includes(permission)
      ? prev.filter((item) => item !== permission)
      : [...prev, permission]));
  }

  async function generate(e) {
    e.preventDefault();
    setBusy(true);
    onError?.('');
    try {
      const res = await apiFetch('/api/admin/passes', {
        method: 'POST',
        body: JSON.stringify({
          pass_type: passType,
          expires_in_hours: Number(expiresInHours),
          max_redemptions: Number(maxRedemptions) || 1,
          note,
          ...(passType === 'admin' ? { admin_permissions: permissions } : {})
        })
      });
      setCreated(res.pass);
      setCopied(false);
      onNotice?.(`${res.pass.pass_type === 'admin' ? 'Admin' : 'Master'} pass created (${res.pass.pass_number}).`);
      onReload?.();
    } catch (err) {
      onError?.(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function copyCode() {
    if (!created?.code) return;
    try {
      await navigator.clipboard.writeText(created.code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  async function revoke(pass) {
    setBusy(true);
    onError?.('');
    try {
      await apiFetch(`/api/admin/passes/${pass.id}/revoke`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Revoked from the pass manager' })
      });
      onNotice?.(`Pass ${pass.pass_number} revoked.`);
      onReload?.();
    } catch (err) {
      onError?.(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function revokeRole(e) {
    e.preventDefault();
    setBusy(true);
    onError?.('');
    try {
      const res = await apiFetch(`/api/admin/passes/users/${encodeURIComponent(revokeUserId)}/revoke-role`, {
        method: 'POST',
        body: JSON.stringify({ reason: revokeReason || 'Elevated role revoked by Root Admin' })
      });
      onNotice?.(`Revoked ${res.revoked_role} from @${res.user.username}. Their sessions were signed out.`);
      setRevokeUserId('');
      setRevokeReason('');
      onReload?.();
    } catch (err) {
      onError?.(err.message);
    } finally {
      setBusy(false);
    }
  }

  const statusStyle = (status) => {
    if (status === 'active') return 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200';
    if (status === 'revoked') return 'border-rose-400/30 bg-rose-500/15 text-rose-200';
    return 'border-white/15 bg-white/5 text-slate-300';
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-white/10 bg-[#0f0b1a]/90 p-4">
        <h3 className="flex items-center gap-2 text-sm font-bold text-white">
          <Ticket className="h-4 w-4 text-amber-300" /> Special Access Pass Manager
        </h3>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
          Master passes unlock Story Master Studio only. Admin passes grant a delegated admin role with exactly the
          permissions you tick — never Root. Only a Root Admin can issue or revoke an Admin Pass.
        </p>
      </div>

      <form onSubmit={generate} className="space-y-3 rounded-2xl border border-white/10 bg-[#0f0b1a]/90 p-4 text-xs">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="rw-label" htmlFor="pass-type">Pass type</label>
            <select
              id="pass-type"
              value={passType}
              onChange={(e) => setPassType(e.target.value)}
              className="rw-field"
            >
              <option value="master">Master Pass (Story Master)</option>
              <option value="admin" disabled={!canIssueAdmin}>
                Admin Pass {canIssueAdmin ? '' : '(Root Admin only)'}
              </option>
            </select>
          </div>
          <div>
            <label className="rw-label" htmlFor="pass-expiry">Expiry</label>
            <select
              id="pass-expiry"
              value={expiresInHours}
              onChange={(e) => setExpiresInHours(e.target.value)}
              className="rw-field"
            >
              {EXPIRY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="rw-label" htmlFor="pass-uses">Maximum redemptions</label>
            <input
              id="pass-uses"
              type="number"
              min={1}
              max={1000}
              value={maxRedemptions}
              onChange={(e) => setMaxRedemptions(e.target.value)}
              className="rw-field"
            />
            <p className="mt-1 text-[10px] text-slate-400">Single-use by default.</p>
          </div>
          <div>
            <label className="rw-label" htmlFor="pass-note">Note (audit trail)</label>
            <input
              id="pass-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={200}
              placeholder="e.g. Beta host cohort"
              className="rw-field"
            />
          </div>
        </div>

        {passType === 'admin' ? (
          <div className="rounded-xl border border-amber-400/25 bg-amber-500/[0.07] p-3">
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-amber-100">
              <ShieldCheck className="h-3.5 w-3.5" /> Assigned admin permissions
            </div>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {availablePermissions.map((permission) => (
                <label key={permission} className="flex items-center gap-2 text-[11px] text-slate-200">
                  <input
                    type="checkbox"
                    checked={permissions.includes(permission)}
                    onChange={() => togglePermission(permission)}
                    className="accent-amber-400"
                  />
                  <span className="font-mono text-[10px]">{permission}</span>
                </label>
              ))}
            </div>
            <p className="mt-2 text-[10px] text-amber-100/80">
              Nothing is granted beyond these permissions. Root-level actions stay unavailable to pass holders.
            </p>
          </div>
        ) : null}

        <button type="submit" disabled={busy} className="rw-btn rw-btn-primary w-full text-xs disabled:opacity-50">
          <KeyRound className="h-3.5 w-3.5" /> {busy ? 'Generating…' : 'Generate pass'}
        </button>
      </form>

      {created ? (
        <div className="space-y-2 rounded-2xl border border-emerald-400/30 bg-emerald-500/[0.08] p-4">
          <div className="text-[11px] font-semibold text-emerald-100">
            {created.pass_type === 'admin' ? 'Admin' : 'Master'} pass {created.pass_number} created
          </div>
          <p className="text-[11px] leading-relaxed text-emerald-100/85">
            Copy this code now. Only a hash is stored, so it can never be shown again.
          </p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-xl border border-emerald-400/30 bg-[#04140d] px-3 py-2 font-mono text-xs text-emerald-100">
              {created.code}
            </code>
            <button
              type="button"
              onClick={copyCode}
              className="rw-btn rw-btn-quiet px-3 text-[10px]"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <button
            type="button"
            onClick={() => setCreated(null)}
            className="text-[10px] text-emerald-200/80 underline-offset-2 hover:underline"
          >
            I have saved the code
          </button>
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-2xl border border-white/10 bg-[#0f0b1a]/90">
        <table className="w-full min-w-[640px] text-left text-[11px]">
          <thead className="bg-white/[0.04] text-[10px] uppercase tracking-wider text-slate-300">
            <tr>
              <th className="px-3 py-2">Pass</th>
              <th className="px-3 py-2">Type</th>
              <th className="px-3 py-2">Code</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Used</th>
              <th className="px-3 py-2">Expires</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {passes.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-slate-400">No passes issued yet.</td>
              </tr>
            ) : passes.map((pass) => (
              <tr key={pass.id} className="border-t border-white/5">
                <td className="px-3 py-2 font-mono text-[10px] text-slate-200">{pass.pass_number}</td>
                <td className="px-3 py-2 text-slate-200">
                  {pass.pass_type === 'admin' ? 'Admin' : 'Master'}
                  {pass.pass_type === 'admin' && pass.admin_permissions?.length ? (
                    <div className="text-[9px] text-slate-400">{pass.admin_permissions.join(', ')}</div>
                  ) : null}
                </td>
                <td className="px-3 py-2 font-mono text-[10px] text-slate-400">{pass.code_prefix}…</td>
                <td className="px-3 py-2">
                  <span className={`rw-badge border ${statusStyle(pass.status)}`}>{pass.status.replace('_', ' ')}</span>
                </td>
                <td className="px-3 py-2 tabular-nums text-slate-200">{pass.redeemed_count}/{pass.max_redemptions}</td>
                <td className="px-3 py-2 text-slate-300">
                  {pass.expires_at ? new Date(pass.expires_at).toLocaleDateString() : 'Never'}
                </td>
                <td className="px-3 py-2 text-right">
                  {pass.status === 'active' ? (
                    <button
                      type="button"
                      onClick={() => revoke(pass)}
                      disabled={busy}
                      className="rounded-lg border border-white/10 px-2 py-1 text-[10px] text-slate-300 hover:border-rose-400/40 hover:text-rose-200"
                    >
                      Revoke
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-2xl border border-white/10 bg-[#0f0b1a]/90 p-4">
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-300">Redemptions</h4>
          <ul className="mt-2 space-y-1.5 text-[11px]">
            {(audit?.redemptions || []).length === 0 ? (
              <li className="text-slate-400">No redemptions yet.</li>
            ) : audit.redemptions.slice(0, 12).map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-2 border-b border-white/5 pb-1.5">
                <span className="min-w-0 truncate text-slate-200">
                  @{row.username || `user#${row.user_id}`} · {row.pass_type}
                </span>
                <span className="shrink-0 text-[10px] text-slate-400">
                  {new Date(row.redeemed_at).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#0f0b1a]/90 p-4">
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-300">Creation & revocation log</h4>
          <ul className="mt-2 space-y-1.5 text-[11px]">
            {(audit?.security_log || []).length === 0 ? (
              <li className="text-slate-400">No pass events yet.</li>
            ) : audit.security_log.slice(0, 12).map((row) => (
              <li key={row.id} className="border-b border-white/5 pb-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] text-slate-200">{row.action}</span>
                  <span className="text-[10px] text-slate-400">{new Date(row.created_at).toLocaleString()}</span>
                </div>
                <div className="truncate text-[10px] text-slate-400">
                  {row.actor_username ? `@${row.actor_username}` : 'system'} · {row.target} {row.reason}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {canIssueAdmin ? (
        <form onSubmit={revokeRole} className="space-y-2 rounded-2xl border border-rose-400/25 bg-rose-500/[0.06] p-4 text-xs">
          <h4 className="flex items-center gap-1.5 text-[11px] font-bold text-rose-100">
            <UserX className="h-3.5 w-3.5" /> Revoke an elevated role
          </h4>
          <p className="text-[10px] leading-relaxed text-rose-100/80">
            Downgrades the account to participant, clears delegated permissions and signs out every existing session.
          </p>
          <div className="grid gap-2 sm:grid-cols-[140px_1fr_auto]">
            <input
              aria-label="User id"
              value={revokeUserId}
              onChange={(e) => setRevokeUserId(e.target.value.replace(/\D/g, ''))}
              placeholder="User id"
              className="rw-field"
              required
            />
            <input
              aria-label="Revocation reason"
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
              placeholder="Reason (audited)"
              className="rw-field"
            />
            <button type="submit" disabled={busy} className="rw-btn rw-btn-quiet px-3 text-[10px]">
              Revoke role
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
