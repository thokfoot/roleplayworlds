import { useCallback, useEffect, useMemo, useState } from 'react';
import { Clock, Download, LogIn, RefreshCw, Search, Users } from 'lucide-react';
import { apiFetch, getStoredToken } from '../../api';
import { useI18n } from '../../i18n/I18nProvider.jsx';

const API_BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/$/, '');

// A password is never stored, so the report can only say whether one is set.
const METHOD_LABELS = {
  email_password: 'Password',
  email_code: 'Email code',
  google: 'Google',
  passkey: 'Passkey',
  phone_otp: 'Phone code',
  access_code: 'Access code',
  admin_password: 'Admin password',
  password_login: 'Password',
  passkey_login: 'Passkey',
  email_login: 'Email code'
};

function methodLabel(method) {
  return METHOD_LABELS[method] || method || '—';
}

function timeLabel(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  if (total < 60) return `${total}s`;
  const h = Math.floor(total / 3600);
  const m = Math.round((total % 3600) / 60);
  if (!h) return `${m}m`;
  return `${h}h ${m}m`;
}

function dateLabel(value, formatDateTime) {
  if (!value) return '—';
  try {
    return formatDateTime ? formatDateTime(value) : new Date(value).toLocaleString();
  } catch {
    return String(value);
  }
}

export function SigninsView() {
  const { formatDateTime, formatNumber } = useI18n();
  const [data, setData] = useState(null);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [report, log] = await Promise.all([
        apiFetch('/api/admin/users/signins'),
        apiFetch('/api/admin/login-events?limit=100')
      ]);
      setData(report);
      setEvents(log.events || []);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function downloadCsv() {
    setDownloading(true);
    setError('');
    try {
      const token = getStoredToken();
      const res = await fetch(`${API_BASE}/api/admin/users/signins?format=csv`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error(`Download failed (${res.status}).`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `connecting-rooms-accounts-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err) {
      setError(err.message);
    } finally {
      setDownloading(false);
    }
  }

  const rows = useMemo(() => {
    const list = data?.users || [];
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter((row) => [row.email, row.username, row.display_name]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(q)));
  }, [data, query]);

  const totals = data?.totals;

  return (
    <section className="space-y-3 rounded-2xl border border-white/10 bg-[#0f0b1a]/80 p-4 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/25">
            <LogIn className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-white">Sign-ins and time spent</h3>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
              Every account with its email, password state, sign-in count, last sign-in and
              the total time it spent on the site. Download the list as a CSV file for Excel.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-white/[0.06]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
          <button
            type="button"
            onClick={downloadCsv}
            disabled={downloading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-teal-500 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            {downloading ? 'Preparing…' : 'Download CSV'}
          </button>
        </div>
      </div>

      {error ? (
        <p className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-rose-200">{error}</p>
      ) : null}

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {[
          ['Accounts', totals ? formatNumber(totals.users_total) : '—', Users, 'text-emerald-300'],
          ['Passwords set', totals ? formatNumber(totals.passwords_set) : '—', LogIn, 'text-sky-300'],
          ['Signed in once', totals ? formatNumber(totals.ever_signed_in) : '—', LogIn, 'text-fuchsia-300'],
          ['Total time', totals ? timeLabel(totals.total_seconds) : '—', Clock, 'text-amber-300']
        ].map(([label, value, Icon, tone]) => (
          <div key={label} className="rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2">
            <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-400">
              <span className="truncate">{label}</span>
              <Icon className={`h-3.5 w-3.5 shrink-0 ${tone}`} aria-hidden="true" />
            </div>
            <div className="mt-1 text-lg font-extrabold tabular-nums text-white">{value}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-bold text-white">Accounts ({rows.length})</div>
        <div className="relative w-56">
          <Search className="absolute left-3 top-2 h-3.5 w-3.5 text-slate-300" aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search email, username or name"
            className="w-full rounded-xl border border-white/10 bg-[#090612] py-1.5 pl-8 pr-3 text-white"
          />
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full min-w-[860px] border-collapse text-left">
          <thead>
            <tr className="bg-white/[0.04] text-[11px] text-slate-300">
              <th className="px-2 py-1.5 font-semibold">Account</th>
              <th className="px-2 py-1.5 font-semibold">Email</th>
              <th className="px-2 py-1.5 font-semibold">Password</th>
              <th className="px-2 py-1.5 text-right font-semibold">Sign-ins</th>
              <th className="px-2 py-1.5 font-semibold">Last sign-in</th>
              <th className="px-2 py-1.5 text-right font-semibold">Total time</th>
              <th className="px-2 py-1.5 text-right font-semibold">Visits</th>
              <th className="px-2 py-1.5 text-right font-semibold">Pages</th>
              <th className="px-2 py-1.5 text-right font-semibold">AI time</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-2 py-6 text-center text-slate-400">
                  {loading ? 'Loading…' : 'No accounts yet.'}
                </td>
              </tr>
            ) : rows.map((row) => (
              <tr key={row.id} className="hover:bg-white/[0.02]">
                <td className="px-2 py-1.5">
                  <div className="font-semibold text-white">@{row.username}</div>
                  <div className="text-[10px] text-slate-400">{row.display_name || '—'} · {row.role}</div>
                </td>
                <td className="max-w-[220px] truncate px-2 py-1.5 text-slate-200">{row.email || '—'}</td>
                <td className="px-2 py-1.5">
                  {Number(row.password_set) ? (
                    <span className="rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
                      Set
                    </span>
                  ) : (
                    <span className="rounded-full border border-white/10 bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                      Not set
                    </span>
                  )}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums text-slate-200">{formatNumber(row.login_count)}</td>
                <td className="whitespace-nowrap px-2 py-1.5 text-slate-300">
                  {row.last_login_at ? dateLabel(row.last_login_at, formatDateTime) : '—'}
                  {row.last_login_at ? <span className="ml-1 text-[10px] text-slate-500">{methodLabel(row.last_method)}</span> : null}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums text-amber-200">{timeLabel(row.total_seconds)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-slate-300">{formatNumber(row.visits)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-slate-300">{formatNumber(row.page_views)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-fuchsia-200">{timeLabel(Number(row.ai_ms || 0) / 1000)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="rounded-xl border border-white/10">
        <div className="border-b border-white/10 bg-white/[0.04] px-2 py-1.5 text-[11px] font-semibold text-slate-300">
          Recent sign-ins (latest 100)
        </div>
        <div className="max-h-72 divide-y divide-white/[0.06] overflow-y-auto">
          {events.length === 0 ? (
            <div className="px-2 py-4 text-center text-slate-400">
              {loading ? 'Loading…' : 'No sign-in recorded yet. New sign-ins appear here.'}
            </div>
          ) : events.map((event) => (
            <div key={event.id} className="flex flex-wrap items-center justify-between gap-2 px-2 py-1.5">
              <span className="min-w-0">
                <span className="font-semibold text-white">@{event.username || `user#${event.user_id}`}</span>
                <span className="ml-2 truncate text-[10px] text-slate-400">{event.email || '—'}</span>
              </span>
              <span className="flex items-center gap-2 text-[10px] text-slate-300">
                <span className="rounded bg-white/[0.06] px-1.5 py-0.5">{methodLabel(event.method)}</span>
                <span className="tabular-nums">{dateLabel(event.created_at, formatDateTime)}</span>
              </span>
            </div>
          ))}
        </div>
      </div>

      {totals ? (
        <p className="text-[10px] leading-relaxed text-slate-500">
          Time is counted from the visit heartbeat, so it only covers visits made after the
          tracker started. Guests (not signed in) spent {timeLabel(totals.guest_seconds)} so far.
          Passwords are stored only as a one-way hash, so this report shows whether a password
          is set, never the password.
        </p>
      ) : null}
    </section>
  );
}
