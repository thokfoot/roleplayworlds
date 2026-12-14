import { useCallback, useEffect, useState } from 'react';
import {
  Activity, BarChart3, Bot, Clock, Download, Users, Wallet, RefreshCw, DoorOpen, Flag
} from 'lucide-react';
import { apiFetch, getStoredToken } from '../../api';

function hoursLabel(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  if (total < 60) return `${total}s`;
  const h = Math.floor(total / 3600);
  const m = Math.round((total % 3600) / 60);
  if (!h) return `${m}m`;
  return `${h}h ${m}m`;
}

function money(value) {
  return `₹${Number(value || 0).toLocaleString('en-IN')}`;
}

function Kpi({ label, value, hint, icon: Icon, tone }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2">
      <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-400">
        <span className="truncate">{label}</span>
        <Icon className={`h-3.5 w-3.5 shrink-0 ${tone}`} aria-hidden="true" />
      </div>
      <div className="mt-1 text-lg font-extrabold tabular-nums text-white">{value}</div>
      {hint ? <div className="text-[10px] text-slate-500">{hint}</div> : null}
    </div>
  );
}

const API_BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/$/, '');

export function StatsExportView() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`/api/admin/stats?days=${days}`);
      setData(res);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    load();
  }, [load]);

  async function downloadExcel() {
    setDownloading(true);
    setError('');
    setNotice('');
    try {
      const token = getStoredToken();
      const res = await fetch(`${API_BASE}/api/admin/stats/export.xlsx?days=${days}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error(`Download failed (${res.status}).`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `connecting-rooms-stats-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setNotice('Excel file downloaded. It has 8 sheets: Overview, Daily, Users, Rooms, Themes, Payments, Communities, Safety.');
    } catch (err) {
      setError(err.message);
    } finally {
      setDownloading(false);
    }
  }

  const o = data?.overview;
  const daily = (data?.daily || []).slice(-10).reverse();
  const topUsers = data?.top_users || [];
  const topThemes = data?.top_themes || [];

  return (
    <section className="space-y-3 rounded-2xl border border-white/10 bg-[#0f0b1a]/80 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-teal-500/15 text-teal-300 ring-1 ring-teal-500/25">
            <BarChart3 className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-white">Stats and Excel export</h3>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
              Every number on the site in one place. Download it as an Excel file to study and plan the next change.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
            aria-label="Report window"
            className="rounded-lg border border-white/15 bg-[#090612] px-2 py-1.5 text-[11px] font-semibold text-white"
          >
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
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
            onClick={downloadExcel}
            disabled={downloading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-teal-500 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            {downloading ? 'Preparing…' : 'Download Excel'}
          </button>
        </div>
      </div>

      {error ? (
        <p className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-xs text-rose-200">{error}</p>
      ) : null}
      {notice ? (
        <p className="rounded-xl border border-teal-400/30 bg-teal-500/10 p-3 text-xs text-teal-100">{notice}</p>
      ) : null}

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Kpi label="Users" value={o ? o.users_total.toLocaleString('en-IN') : '—'}
          hint={o ? `${o.users_new_7d} new in 7 days` : ''} icon={Users} tone="text-emerald-300" />
        <Kpi label="Humans seen" value={o ? o.humans_total.toLocaleString('en-IN') : '—'}
          hint={o ? `${o.humans_24h} today · ${o.humans_7d} this week` : ''} icon={Activity} tone="text-sky-300" />
        <Kpi label="Human time" value={o ? hoursLabel(o.human_seconds) : '—'}
          hint={o ? `${o.page_views.toLocaleString('en-IN')} page views` : ''} icon={Clock} tone="text-amber-300" />
        <Kpi label="AI chat time" value={o ? hoursLabel((o.ai_ms || 0) / 1000) : '—'}
          hint={o ? `${o.ai_messages.toLocaleString('en-IN')} AI replies` : ''} icon={Bot} tone="text-fuchsia-300" />
        <Kpi label="Live rooms" value={o ? o.rooms_live.toLocaleString('en-IN') : '—'}
          hint={o ? `${o.rooms_total} rooms all time` : ''} icon={DoorOpen} tone="text-teal-300" />
        <Kpi label="Messages" value={o ? o.messages.toLocaleString('en-IN') : '—'}
          hint={o ? `${o.seat_joins} seat joins` : ''} icon={Activity} tone="text-indigo-300" />
        <Kpi label="Revenue" value={o ? money(o.revenue_gross_inr) : '—'}
          hint={o ? `${o.paying_customers} paying customers` : ''} icon={Wallet} tone="text-emerald-300" />
        <Kpi label="Open reports" value={o ? o.reports_open.toLocaleString('en-IN') : '—'}
          hint={o ? `${o.reports_new} new · ${o.appeals_open} appeals` : ''} icon={Flag} tone="text-rose-300" />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="overflow-x-auto rounded-xl border border-white/10">
          <table className="w-full min-w-[380px] border-collapse text-[11px]">
            <thead>
              <tr className="bg-white/[0.04] text-slate-300">
                <th className="px-2 py-1.5 text-left font-semibold">Day</th>
                <th className="px-2 py-1.5 text-right font-semibold">New users</th>
                <th className="px-2 py-1.5 text-right font-semibold">Visitors</th>
                <th className="px-2 py-1.5 text-right font-semibold">Human min</th>
                <th className="px-2 py-1.5 text-right font-semibold">Messages</th>
                <th className="px-2 py-1.5 text-right font-semibold">Revenue</th>
              </tr>
            </thead>
            <tbody>
              {daily.length === 0 ? (
                <tr><td colSpan={6} className="px-2 py-5 text-center text-xs text-slate-400">
                  {loading ? 'Loading…' : 'No activity yet.'}
                </td></tr>
              ) : daily.map((day) => (
                <tr key={day.date} className="border-t border-white/[0.06]">
                  <td className="px-2 py-1.5 tabular-nums text-slate-200">{day.date}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-slate-200">{day.new_users}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-slate-200">{day.visitors}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-slate-200">{day.human_minutes}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-slate-400">{day.messages}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-emerald-200">{money(day.revenue_inr)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="space-y-3">
          <div className="rounded-xl border border-white/10">
            <div className="border-b border-white/10 bg-white/[0.04] px-2 py-1.5 text-[11px] font-semibold text-slate-300">
              Most active people
            </div>
            <table className="w-full border-collapse text-[11px]">
              <tbody>
                {topUsers.length === 0 ? (
                  <tr><td className="px-2 py-4 text-center text-xs text-slate-400">No data yet.</td></tr>
                ) : topUsers.slice(0, 5).map((row) => (
                  <tr key={row.username} className="border-t border-white/[0.06]">
                    <td className="px-2 py-1.5 font-semibold text-white">@{row.username}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-slate-300">{row.human_minutes}m</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-slate-400">{row.role}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="rounded-xl border border-white/10">
            <div className="border-b border-white/10 bg-white/[0.04] px-2 py-1.5 text-[11px] font-semibold text-slate-300">
              Top themes
            </div>
            <table className="w-full border-collapse text-[11px]">
              <tbody>
                {topThemes.length === 0 ? (
                  <tr><td className="px-2 py-4 text-center text-xs text-slate-400">No data yet.</td></tr>
                ) : topThemes.slice(0, 5).map((row) => (
                  <tr key={row.title} className="border-t border-white/[0.06]">
                    <td className="max-w-[180px] truncate px-2 py-1.5 text-slate-200">{row.title}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-slate-400">{row.rooms} rooms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <p className="text-[10px] leading-relaxed text-slate-500">
        The Excel file has 8 sheets. Users sheet lists up to 2000 people, Rooms up to 1000 rooms,
        Payments up to 2000 records. Open it in Excel, LibreOffice or Google Sheets.
      </p>
    </section>
  );
}
