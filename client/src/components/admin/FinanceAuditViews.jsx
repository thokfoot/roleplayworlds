import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Receipt, Search } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.jsx';
import { tStatic } from '../../i18n/index';

export function FinancesSection({ summary, payments }) {
  const { t, formatCurrency, formatNumber } = useI18n();
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return payments;
    return payments.filter((p) =>
      [p.order_ref, p.room_code, p.buyer_username, p.master_username, p.purchase_type]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [payments, query]);

  return (
    <div className="space-y-4 text-xs">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4">
          <div className="text-[11px] text-slate-300">{tStatic('admin.fin.gross-revenue')}</div>
          <div className="mt-1 text-xl font-bold text-emerald-300">
            {formatCurrency(summary?.gross_revenue_inr || 0, 'INR', 2)}
          </div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4">
          <div className="text-[11px] text-slate-300">{tStatic('admin.fin.platform-share')}</div>
          <div className="mt-1 text-xl font-bold text-fuchsia-300">
            {formatCurrency(summary?.platform_revenue_inr || 0, 'INR', 2)}
          </div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4">
          <div className="text-[11px] text-slate-300">{tStatic('admin.fin.transactions')}</div>
          <div className="mt-1 text-xl font-bold text-white">
            {formatNumber(payments.length)}
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4">
          <div className="text-[11px] text-slate-300">{tStatic('admin.fin.trial-issued')}</div>
          <div className="mt-1 text-xl font-bold text-emerald-300">
            {formatCurrency(summary?.trial_issued_inr || 0, 'INR', 2)}
          </div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4">
          <div className="text-[11px] text-slate-300">{tStatic('admin.fin.trial-spent')}</div>
          <div className="mt-1 text-xl font-bold text-fuchsia-300">
            {formatCurrency(summary?.trial_spent_inr || 0, 'INR', 2)}
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-white text-sm">
            <Receipt className="h-4 w-4 text-emerald-400" />
            {tStatic('admin.fin.ledger-transactions')}
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="h-3.5 w-3.5 text-slate-300 absolute left-3 top-2.5" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tStatic('admin.fin.search-order-ref-room-user')}
              className="w-full rounded-xl border border-white/10 bg-[#090612] pl-8 pr-3 py-1.5 text-white"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-[#090612]/60 p-6 text-center text-slate-300">
            {t('admin.noPayments')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] text-slate-300">
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.fin.order-ref')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.fin.room')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.fin.buyer-master')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.fin.type')}</th>
                  <th className="py-2 pr-3 font-medium text-right">{tStatic('admin.fin.gross')}</th>
                  <th className="py-2 font-medium text-right">{tStatic('admin.fin.split')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filtered.map((p) => (
                  <tr key={p.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-3 font-mono text-white">{p.order_ref}</td>
                    <td className="py-2.5 pr-3 font-mono text-fuchsia-300">{p.room_code}</td>
                    <td className="py-2.5 pr-3 text-slate-200">@{p.buyer_username} → @{p.master_username}</td>
                    <td className="py-2.5 pr-3 text-slate-300">{p.purchase_type}</td>
                    <td className="py-2.5 pr-3 text-right font-semibold text-emerald-300">
                      {formatCurrency(p.gross_inr, 'INR', 2)}
                    </td>
                    <td className="py-2.5 text-right text-[11px] text-slate-300">
                      {t('admin.splitLine', {
                        gst: formatCurrency(p.gst_inr, 'INR', 2),
                        master: formatCurrency(p.master_share_inr, 'INR', 2),
                        platform: formatCurrency(p.platform_share_inr, 'INR', 2)
                      })}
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

const AUDIT_PAGE_SIZE = 15;

export function AuditLogsSection({ auditLogs }) {
  const { formatDateTime } = useI18n();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter((a) =>
      [a.event_type, a.moderator_username, a.old_value, a.new_value, a.reason]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [auditLogs, query]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / AUDIT_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * AUDIT_PAGE_SIZE, safePage * AUDIT_PAGE_SIZE);

  return (
    <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-bold text-white text-sm">{tStatic('admin.fin.admin-audit-history')} ({filtered.length})</div>
        <div className="relative w-full sm:w-72">
          <Search className="h-3.5 w-3.5 text-slate-300 absolute left-3 top-2.5" />
          <input
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPage(1); }}
            placeholder={tStatic('admin.fin.search-admin-action-target-reason')}
            className="w-full rounded-xl border border-white/10 bg-[#090612] pl-8 pr-3 py-1.5 text-white"
          />
        </div>
      </div>

      {pageRows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/10 bg-[#090612]/60 p-6 text-center text-slate-300">
          {tStatic('admin.fin.no-matching-audit-events-found')}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left border-collapse">
            <thead>
              <tr className="border-b border-white/10 text-[11px] text-slate-300">
                <th className="py-2 pr-3 font-medium">{tStatic('admin.fin.date-time')}</th>
                <th className="py-2 pr-3 font-medium">{tStatic('admin.fin.admin')}</th>
                <th className="py-2 pr-3 font-medium">{tStatic('admin.fin.action')}</th>
                <th className="py-2 pr-3 font-medium">{tStatic('admin.fin.affected-resource')}</th>
                <th className="py-2 font-medium">{tStatic('admin.fin.details')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {pageRows.map((a) => (
                <tr key={a.id} className="hover:bg-white/[0.02]">
                  <td className="py-2.5 pr-3 whitespace-nowrap text-slate-300">{formatDateTime(a.created_at)}</td>
                  <td className="py-2.5 pr-3 font-semibold text-white">@{a.moderator_username || 'system'}</td>
                  <td className="py-2.5 pr-3">
                    <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-[10px] text-fuchsia-300">
                      {a.event_type}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-slate-300">
                    {a.old_value || '—'} → <span className="text-cyan-300">{a.new_value || '—'}</span>
                  </td>
                  <td className="py-2.5 text-slate-300 max-w-xs truncate" title={a.reason}>
                    {a.reason || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-2 border-t border-white/10 text-[11px] text-slate-300">
          <span>Page {safePage} of {totalPages}</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#090612] px-2.5 py-1 text-slate-200 disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> {tStatic('admin.fin.prev')}
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#090612] px-2.5 py-1 text-slate-200 disabled:opacity-40"
            >
              {tStatic('admin.fin.next')} <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
