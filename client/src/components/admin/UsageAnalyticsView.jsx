import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, ArrowDown, ArrowUp, Bot, Clock, RefreshCw, Search, Users, Wallet } from 'lucide-react';
import { apiFetch } from '../../api';

function hoursLabel(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  if (total < 60) return `${total}s`;
  const h = Math.floor(total / 3600);
  const m = Math.round((total % 3600) / 60);
  if (!h) return `${m}m`;
  return `${h}h ${m}m`;
}

function shortDate(value) {
  if (!value) return '—';
  const date = new Date(String(value).includes('T') ? value : `${value}Z`);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

const COLUMNS = [
  { key: 'name', label: 'Customer', align: 'left' },
  { key: 'visits', label: 'Visits', align: 'right' },
  { key: 'human_seconds', label: 'Human time', align: 'right' },
  { key: 'ai_seconds', label: 'AI chat', align: 'right' },
  { key: 'ai_messages', label: 'AI msgs', align: 'right' },
  { key: 'messages', label: 'Human msgs', align: 'right' },
  { key: 'paid', label: 'Paid', align: 'right' },
  { key: 'last_seen', label: 'Last seen', align: 'right' }
];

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

export function UsageAnalyticsView() {
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [sort, setSort] = useState('human_seconds');
  const [dir, setDir] = useState('desc');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 350);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [query, perPage, sort, dir]);

  const load = useCallback(async () => {
    const params = new URLSearchParams({
      page: String(page),
      per_page: String(perPage),
      sort,
      dir
    });
    if (query) params.set('q', query);
    setLoading(true);
    try {
      const res = await apiFetch(`/api/admin/analytics/usage?${params.toString()}`);
      setData(res);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [page, perPage, sort, dir, query]);

  useEffect(() => {
    load();
  }, [load]);

  function toggleSort(key) {
    if (sort === key) {
      setDir(dir === 'desc' ? 'asc' : 'desc');
    } else {
      setSort(key);
      setDir(key === 'name' ? 'asc' : 'desc');
    }
  }

  const summary = data?.summary;
  const rows = data?.rows || [];
  const totalPages = data?.total_pages || 1;
  const rangeLabel = useMemo(() => {
    if (!data?.total) return 'No customers yet';
    const from = (page - 1) * perPage + 1;
    const to = Math.min(data.total, page * perPage);
    return `${from}–${to} of ${data.total}`;
  }, [data, page, perPage]);

  return (
    <section className="space-y-3 rounded-2xl border border-white/10 bg-[#0f0b1a]/80 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-fuchsia-500/15 text-fuchsia-300 ring-1 ring-fuchsia-500/25">
            <Activity className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-white">Traffic &amp; Usage</h3>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
              Humans, hours, AI chat time and payments per customer — one page at a time.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-white/[0.06]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {error ? (
        <p className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-xs text-rose-200">{error}</p>
      ) : null}

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
        <Kpi
          label="Humans"
          value={summary ? summary.humans_total.toLocaleString() : '—'}
          hint={summary ? `${summary.humans_24h} today · ${summary.humans_7d} in 7 days` : ''}
          icon={Users}
          tone="text-emerald-300"
        />
        <Kpi
          label="Human hours"
          value={summary ? hoursLabel(summary.human_seconds) : '—'}
          hint={summary ? `${summary.page_views.toLocaleString()} page views` : ''}
          icon={Clock}
          tone="text-sky-300"
        />
        <Kpi
          label="AI chat time"
          value={summary ? hoursLabel((summary.ai_ms || 0) / 1000) : '—'}
          hint={summary ? `${summary.ai_messages.toLocaleString()} AI replies` : ''}
          icon={Bot}
          tone="text-fuchsia-300"
        />
        <Kpi
          label="Human messages"
          value={summary ? summary.messages.toLocaleString() : '—'}
          hint={summary ? `${summary.visits.toLocaleString()} visits` : ''}
          icon={Activity}
          tone="text-amber-300"
        />
        <Kpi
          label="Paid total"
          value={summary ? `₹${summary.paid_inr.toLocaleString()}` : '—'}
          hint={summary ? `${summary.paying_customers} paying customers` : ''}
          icon={Wallet}
          tone="text-emerald-300"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-[180px]">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" aria-hidden="true" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search username, name or email"
            className="w-full rounded-lg border border-white/15 bg-[#090612] py-1.5 pl-8 pr-2.5 text-[11px] text-white placeholder:text-slate-500"
          />
        </label>
        <select
          value={perPage}
          onChange={(e) => setPerPage(Number(e.target.value))}
          className="rounded-lg border border-white/15 bg-[#090612] px-2 py-1.5 text-[11px] font-semibold text-white"
          aria-label="Rows per page"
        >
          {[10, 20, 50, 100].map((size) => (
            <option key={size} value={size}>{size} / page</option>
          ))}
        </select>
        <span className="text-[11px] text-slate-400 tabular-nums">{rangeLabel}</span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full min-w-[720px] border-collapse text-[11px]">
          <thead>
            <tr className="bg-white/[0.04] text-slate-300">
              {COLUMNS.map((column) => {
                const active = sort === column.key;
                return (
                  <th key={column.key} className={`px-2 py-1.5 font-semibold ${column.align === 'right' ? 'text-right' : 'text-left'}`}>
                    <button
                      type="button"
                      onClick={() => toggleSort(column.key)}
                      className={`inline-flex items-center gap-1 ${active ? 'text-white' : 'hover:text-white'}`}
                    >
                      {column.label}
                      {active ? (
                        dir === 'asc'
                          ? <ArrowUp className="h-3 w-3" aria-hidden="true" />
                          : <ArrowDown className="h-3 w-3" aria-hidden="true" />
                      ) : null}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={COLUMNS.length} className="px-2 py-6 text-center text-xs text-slate-400">
                  {loading ? 'Loading…' : 'No customers match this view yet.'}
                </td>
              </tr>
            ) : rows.map((row) => (
              <tr key={row.id} className="border-t border-white/[0.06] hover:bg-white/[0.03]">
                <td className="px-2 py-1.5">
                  <div className="font-semibold text-white truncate max-w-[200px]">@{row.username}</div>
                  <div className="text-[10px] text-slate-500 truncate max-w-[200px]">
                    {row.email || row.display_name || row.role}
                  </div>
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums text-slate-200">{row.visits}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-slate-200">{hoursLabel(row.human_seconds)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-slate-200">{hoursLabel((row.ai_ms || 0) / 1000)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-slate-400">{row.ai_messages}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-slate-400">{row.messages}</td>
                <td className="px-2 py-1.5 text-right tabular-nums font-semibold text-emerald-200">
                  ₹{Number(row.paid_inr || 0).toLocaleString()}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums text-slate-400">{shortDate(row.last_seen)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
        <span>
          {summary?.tracking_since ? `Tracking since ${shortDate(summary.tracking_since)}` : 'Tracking starts with the first visit.'}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1}
            className="rounded-lg border border-white/15 px-2 py-1 font-semibold text-slate-200 disabled:opacity-40"
          >
            Prev
          </button>
          <span className="tabular-nums">{page} / {totalPages}</span>
          <button
            type="button"
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={page >= totalPages}
            className="rounded-lg border border-white/15 px-2 py-1 font-semibold text-slate-200 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>
    </section>
  );
}
