import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Plus, Scale, Search, Trash2, Upload, X } from 'lucide-react';
import { apiFetch, getStoredToken, resolveMediaUrl } from '../../api';
import { useI18n } from '../../i18n/I18nProvider.jsx';
import { enumLabel } from '../../i18n/labels.js';
import { useDialogA11y } from '../../hooks/useDialogA11y.js';
import { tStatic } from '../../i18n/index';

function AdminProfileImageThumb({ requestId, alt }) {
  const [blobUrl, setBlobUrl] = useState('');

  useEffect(() => {
    let active = true;
    let createdUrl = '';
    const token = getStoredToken();
    fetch(resolveMediaUrl(`/api/admin/profile-images/${requestId}/preview`), {
      headers: token ? { Authorization: `Bearer ${token}` } : {}
    })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!active || !blob) return;
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
      })
      .catch(() => {});

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [requestId]);

  if (!blobUrl) return <div className="h-24 w-24 rounded-xl bg-slate-800 animate-pulse shrink-0" />;
  return <img src={blobUrl} alt={alt || tStatic('admin.saf.pending-profile-upload')} className="h-24 w-24 rounded-xl object-cover ring-1 ring-white/15 shrink-0" />;
}

export function ReportsSection({ reports, onReload, onNotice, onError }) {
  const { t } = useI18n();
  const [selectedCase, setSelectedCase] = useState(null);
  const caseDialogRef = useDialogA11y(Boolean(selectedCase), () => setSelectedCase(null));
  const [actionType, setActionType] = useState('warning');
  const [actionReason, setActionReason] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const filtered = useMemo(() => {
    if (statusFilter === 'all') return reports;
    return reports.filter((r) => r.status === statusFilter);
  }, [reports, statusFilter]);

  async function openReport(id) {
    try {
      const res = await apiFetch(`/api/admin/reports/${id}`);
      setSelectedCase(res);
    } catch (err) {
      onError(err.message);
    }
  }

  async function applyAction(e) {
    e.preventDefault();
    if (!selectedCase || !actionReason.trim()) return;
    try {
      await apiFetch(`/api/admin/reports/${selectedCase.report.id}/action`, {
        method: 'POST',
        body: JSON.stringify({ action_type: actionType, reason: actionReason })
      });
      setActionReason('');
      setSelectedCase(null);
      onNotice(tStatic('admin.saf.moderation-action-recorded'));
      onReload();
    } catch (err) {
      onError(err.message);
    }
  }

  return (
    <div className="space-y-4 text-xs">
      <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-white text-sm">{tStatic('admin.saf.safety-reports')} ({filtered.length})</div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-white/10 bg-[#090612] px-3 py-1.5 text-white"
          >
            <option value="all">{tStatic('admin.saf.all-statuses')}</option>
            <option value="received">{tStatic('admin.saf.new-received')}</option>
            <option value="closed">{tStatic('admin.saf.closed')}</option>
          </select>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-[#090612]/60 p-6 text-center text-slate-300">
            {t('admin.noReports')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] text-slate-300">
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.saf.case')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.saf.target')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.saf.reason')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.saf.priority')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.saf.status')}</th>
                  <th className="py-2 text-right font-medium">{tStatic('admin.saf.review')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filtered.map((r) => (
                  <tr key={r.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-3 font-mono font-semibold text-white">{r.report_number}</td>
                    <td className="py-2.5 pr-3 text-slate-200">
                      @{r.reported_username || t('common.notAvailable')}
                      {r.character_name_snapshot ? <span className="text-slate-300"> ({r.character_name_snapshot})</span> : ''}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-300">
                      {enumLabel(t, 'report.reason', r.report_category)} • {enumLabel(t, 'report.entity', r.reported_entity_type)}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className={`rounded px-2 py-0.5 text-[10px] uppercase font-semibold ${
                        r.priority === 'critical' ? 'bg-rose-500/30 text-rose-200' :
                        r.priority === 'high' ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-800 text-slate-300'
                      }`}>{enumLabel(t, 'report.priority', r.priority)}</span>
                    </td>
                    <td className="py-2.5 pr-3 uppercase text-fuchsia-300">{enumLabel(t, 'report.status', r.status)}</td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => openReport(r.id)}
                        className="rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/[0.1]"
                      >
                        {tStatic('admin.saf.inspect')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Case Review Drawer */}
      {selectedCase && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs">
          <div
            ref={caseDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-case-drawer-title"
            tabIndex={-1}
            className="h-full max-h-dvh w-full max-w-lg bg-[#090612] border-l border-white/10 p-5 overflow-y-auto space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 id="admin-case-drawer-title" className="font-bold text-white text-base">{t('admin.caseReviewTitle', { id: selectedCase.report.report_number })}</h3>
              <button type="button" data-dialog-initial-focus onClick={() => setSelectedCase(null)} aria-label={t('common.close')} className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="rounded-xl bg-[#0f0b1a] border border-white/10 p-3 space-y-1">
              <div><span className="text-slate-300">{t('admin.reportedAccount')}:</span> @{selectedCase.report.reported_username || t('common.notAvailable')} ({enumLabel(t, 'safety.accountStatus', selectedCase.report.reported_account_status)})</div>
              <div><span className="text-slate-300">{t('admin.characterSnapshot')}:</span> {selectedCase.report.character_name_snapshot || t('admin.none')}</div>
              <div><span className="text-slate-300">{t('admin.descriptionLabel')}:</span> {selectedCase.report.description || '—'}</div>
            </div>

            {selectedCase.surrounding_messages.length > 0 && (
              <div className="rounded-xl bg-[#0f0b1a] border border-white/10 p-3 max-h-56 overflow-y-auto space-y-1.5">
                <div className="font-semibold text-amber-300">{t('admin.surroundingContext')}</div>
                {selectedCase.surrounding_messages.map((m) => (
                  <div key={m.id} className="border-b border-white/5 pb-1">
                    <span className="font-semibold text-white">{m.character_name_snapshot}: </span>
                    <span className="text-slate-200">{m.original_content}</span>
                    {m.original_content !== m.masked_content && (
                      <span className="ml-2 text-[10px] text-fuchsia-300">[{t('admin.shownAs', { masked: m.masked_content })}]</span>
                    )}
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={applyAction} className="space-y-2.5 border-t border-white/10 pt-3">
              <select value={actionType} onChange={(e) => setActionType(e.target.value)} className="w-full rounded-xl border border-white/10 bg-[#0f0b1a] p-2.5 text-white">
                <option value="no_violation">{t('admin.action.noViolation')}</option>
                <option value="warning">{t('admin.action.warning')}</option>
                <option value="remove_media">{t('admin.action.removeMedia')}</option>
                <option value="mute">{t('admin.action.mute')}</option>
                <option value="temp_suspend">{t('admin.action.tempSuspend')}</option>
                <option value="perm_ban">{t('admin.action.permBan')}</option>
              </select>
              <input
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder={t('admin.reasonPlaceholder')}
                required
                className="w-full rounded-xl border border-white/10 bg-[#0f0b1a] p-2.5 text-white"
              />
              <button type="submit" className="w-full rounded-xl bg-fuchsia-600 py-2.5 font-semibold text-white hover:bg-fuchsia-500">
                {t('admin.recordDecision')}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export function ProfilePhotosSection({ profileImageQueue, onReload, onNotice, onError }) {
  const { formatDateTime } = useI18n();
  const [reviewNotes, setReviewNotes] = useState({});

  return (
    <div className="space-y-3 text-xs">
      <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/10 p-3 text-cyan-100">
        {tStatic('admin.saf.pending-photo-note-pre')} <strong>{tStatic('admin.saf.account-profile-only')}</strong> {tStatic('admin.saf.pending-photo-note-post')}
      </div>
      {profileImageQueue.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/10 bg-[#0f0b1a] p-6 text-center text-slate-300">
          {tStatic('admin.saf.no-pending-profile-photos-waiting-for')}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {profileImageQueue.map((p) => (
            <div key={p.id} className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 space-y-3">
              <div className="flex gap-3">
                <AdminProfileImageThumb requestId={p.id} alt={`@${p.username}`} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white truncate">{p.display_name} (@{p.username})</span>
                    <span className="rounded-full bg-fuchsia-500/15 border border-fuchsia-500/30 px-2 py-0.5 text-[10px] uppercase text-fuchsia-200">{p.role}</span>
                  </div>
                  <div className="text-slate-300 truncate">{p.original_filename} ({Math.max(1, Math.round((p.size_bytes || 0) / 1024))} KB)</div>
                  <div className="text-[11px] text-slate-300">Submitted: {formatDateTime(p.created_at)}</div>
                </div>
              </div>
              <input
                value={reviewNotes[p.id] || ''}
                onChange={(e) => setReviewNotes((prev) => ({ ...prev, [p.id]: e.target.value }))}
                placeholder={tStatic('admin.saf.optional-review-note')}
                className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-1.5 text-[11px] text-white"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => apiFetch(`/api/admin/profile-images/${p.id}/decision`, {
                    method: 'POST',
                    body: JSON.stringify({ approve: true, notes: reviewNotes[p.id] || 'Approved for profile only' })
                  }).then(() => { onNotice(`Approved @${p.username} profile photo`); onReload(); }).catch((err) => onError(err.message))}
                  className="flex-1 rounded-xl bg-emerald-600 py-2 font-semibold text-white hover:bg-emerald-500"
                >
                  {tStatic('admin.saf.approve-profile-only')}
                </button>
                <button
                  type="button"
                  onClick={() => apiFetch(`/api/admin/profile-images/${p.id}/decision`, {
                    method: 'POST',
                    body: JSON.stringify({ approve: false, notes: reviewNotes[p.id] || 'Rejected by moderator' })
                  }).then(() => { onNotice(`Rejected @${p.username} profile photo`); onReload(); }).catch((err) => onError(err.message))}
                  className="flex-1 rounded-xl bg-rose-600 py-2 font-semibold text-white hover:bg-rose-500"
                >
                  {tStatic('admin.saf.reject-delete')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function MediaQueueSection({ mediaQueue, onReload, onNotice, onError }) {
  const { t } = useI18n();
  return (
    <div className="text-xs">
      {mediaQueue.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/10 bg-[#0f0b1a] p-6 text-center text-slate-300">
          {t('admin.noPendingMedia')}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {mediaQueue.map((m) => (
            <div key={m.id} className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 space-y-2.5">
              <div className="flex justify-between gap-2">
                <span className="font-semibold text-white truncate">{m.original_filename}</span>
                <span className="text-amber-300 uppercase shrink-0">{enumLabel(t, 'admin.moderationStatus', m.moderation_status)}</span>
              </div>
              <div className="text-slate-300">{t('admin.mediaMeta', { room: m.room_title, user: m.uploader_username })}</div>
              <div className="text-[11px] text-slate-300">{m.moderation_notes}</div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => apiFetch(`/api/admin/media/${m.id}/decision`, { method: 'POST', body: JSON.stringify({ approve: true }) }).then(() => { onNotice(tStatic('admin.saf.media-approved')); onReload(); }).catch((err) => onError(err.message))}
                  className="flex-1 rounded-xl bg-emerald-600 py-2 font-semibold text-white"
                >
                  {t('admin.approve')}
                </button>
                <button
                  type="button"
                  onClick={() => apiFetch(`/api/admin/media/${m.id}/decision`, { method: 'POST', body: JSON.stringify({ approve: false }) }).then(() => { onNotice(tStatic('admin.saf.media-rejected')); onReload(); }).catch((err) => onError(err.message))}
                  className="flex-1 rounded-xl bg-rose-600 py-2 font-semibold text-white"
                >
                  {t('admin.rejectDelete')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function WordDictionarySection({ words, wordAudit, onReload, onNotice, onError }) {
  const { t, formatDateTime } = useI18n();
  const [query, setQuery] = useState('');
  const [langFilter, setLangFilter] = useState('all');
  const [enabledFilter, setEnabledFilter] = useState('all');
  const [newWord, setNewWord] = useState('');
  const [newLang, setNewLang] = useState('hinglish');
  const [auditOpen, setAuditOpen] = useState(false);
  const importInputRef = useRef(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return words.filter((w) => {
      if (langFilter !== 'all' && w.language !== langFilter) return false;
      if (enabledFilter === 'enabled' && !w.enabled) return false;
      if (enabledFilter === 'disabled' && Boolean(w.enabled)) return false;
      if (q && !String(w.word).toLowerCase().includes(q)) return false;
      return true;
    });
  }, [words, query, langFilter, enabledFilter]);

  async function addWord(e) {
    e.preventDefault();
    if (!newWord.trim()) return;
    try {
      await apiFetch('/api/admin/word-dictionary', {
        method: 'POST',
        body: JSON.stringify({ word: newWord.trim(), language: newLang })
      });
      setNewWord('');
      onNotice(tStatic('admin.saf.dictionary-term-added'));
      onReload();
    } catch (err) {
      onError(err.message);
    }
  }

  function exportDictionary() {
    const blob = new Blob(
      [JSON.stringify(words.map((w) => ({ word: w.word, language: w.language, enabled: Boolean(w.enabled) })), null, 2)],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'word-dictionary.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleImportJson(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.words) ? parsed.words : []);
      const res = await apiFetch('/api/admin/word-dictionary/import', {
        method: 'POST',
        body: JSON.stringify({ words: list })
      });
      onNotice(`Imported ${res.added || 0} new word(s).`);
      onReload();
    } catch (err) {
      onError(err.message || tStatic('admin.saf.invalid-json-file'));
    } finally {
      if (importInputRef.current) importInputRef.current.value = '';
    }
  }

  return (
    <div className="space-y-4 text-xs">
      <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] p-4 space-y-3">
        {/* Toolbar: Search + Filters + Import/Export */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <div className="relative w-48 sm:w-56">
              <Search className="h-3.5 w-3.5 text-slate-300 absolute left-3 top-2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={tStatic('admin.saf.search-words')}
                className="w-full rounded-xl border border-white/10 bg-[#090612] pl-8 pr-3 py-1.5 text-white"
              />
            </div>
            <select value={langFilter} onChange={(e) => setLangFilter(e.target.value)} className="rounded-xl border border-white/10 bg-[#090612] px-2.5 py-1.5 text-white">
              <option value="all">{tStatic('admin.saf.all-languages')}</option>
              <option value="hinglish">{t('admin.langHinglish')}</option>
              <option value="en">{t('admin.langEn')}</option>
              <option value="hi">{t('admin.langHi')}</option>
            </select>
            <select value={enabledFilter} onChange={(e) => setEnabledFilter(e.target.value)} className="rounded-xl border border-white/10 bg-[#090612] px-2.5 py-1.5 text-white">
              <option value="all">{tStatic('admin.saf.all-status')}</option>
              <option value="enabled">{tStatic('admin.saf.enabled-only')}</option>
              <option value="disabled">{tStatic('admin.saf.disabled-only')}</option>
            </select>
          </div>
          <div className="flex items-center gap-1.5">
            <input ref={importInputRef} type="file" accept="application/json" onChange={handleImportJson} className="hidden" />
            <button type="button" onClick={() => importInputRef.current?.click()} className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-[#090612] px-3 py-1.5 text-slate-200 hover:bg-white/[0.06]">
              <Upload className="h-3.5 w-3.5" /> {tStatic('admin.saf.import-json')}
            </button>
            <button type="button" onClick={exportDictionary} className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-[#090612] px-3 py-1.5 text-slate-200 hover:bg-white/[0.06]">
              <Download className="h-3.5 w-3.5" /> {t('admin.exportJson')}
            </button>
          </div>
        </div>

        {/* Add Word Row */}
        <form onSubmit={addWord} className="flex flex-wrap gap-2 border-t border-white/10 pt-3">
          <input
            value={newWord}
            onChange={(e) => setNewWord(e.target.value)}
            placeholder={t('admin.wordPlaceholder')}
            className="flex-1 min-w-[180px] rounded-xl border border-white/10 bg-[#090612] px-3 py-1.5 text-white"
          />
          <select value={newLang} onChange={(e) => setNewLang(e.target.value)} className="rounded-xl border border-white/10 bg-[#090612] px-3 py-1.5 text-white">
            <option value="hinglish">{t('admin.langHinglish')}</option>
            <option value="en">{t('admin.langEn')}</option>
            <option value="hi">{t('admin.langHi')}</option>
          </select>
          <button type="submit" className="inline-flex items-center gap-1 rounded-xl bg-fuchsia-600 px-3.5 py-1.5 font-semibold text-white hover:bg-fuchsia-500">
            <Plus className="h-3.5 w-3.5" /> {t('admin.addWord')}
          </button>
        </form>

        {/* Compact Rows */}
        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-[#090612]/60 p-6 text-center text-slate-300">
            {tStatic('admin.saf.no-matching-dictionary-terms')}
          </div>
        ) : (
          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            <table className="w-full min-w-[680px] text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-[11px] text-slate-300">
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.saf.term')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.saf.language')}</th>
                  <th className="py-2 pr-3 font-medium">{tStatic('admin.saf.state')}</th>
                  <th className="py-2 text-right font-medium">{tStatic('admin.saf.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filtered.map((w) => (
                  <tr key={w.id} className="hover:bg-white/[0.02]">
                    <td className={`py-2 pr-3 font-mono ${w.enabled ? 'text-white' : 'text-slate-500 line-through'}`}>{w.word}</td>
                    <td className="py-2 pr-3 text-slate-300">{w.language}</td>
                    <td className="py-2 pr-3">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${w.enabled ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-800 text-slate-300'}`}>
                        {w.enabled ? tStatic('admin.saf.enabled') : tStatic('admin.saf.disabled')}
                      </span>
                    </td>
                    <td className="py-2 text-right space-x-2">
                      <button
                        type="button"
                        onClick={() => apiFetch(`/api/admin/word-dictionary/${w.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: !w.enabled }) }).then(onReload)}
                        className="text-amber-300 hover:underline"
                      >
                        {w.enabled ? t('admin.disable') : t('admin.enable')}
                      </button>
                      <button
                        type="button"
                        onClick={() => apiFetch(`/api/admin/word-dictionary/${w.id}`, { method: 'DELETE' }).then(onReload)}
                        aria-label={t('common.delete')}
                        className="text-rose-400 hover:text-rose-300 align-middle"
                      >
                        <Trash2 className="h-3.5 w-3.5 inline" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Collapsible Dictionary Audit Panel */}
      <div className="rounded-2xl border border-white/10 bg-[#0f0b1a] overflow-hidden">
        <button
          type="button"
          onClick={() => setAuditOpen((v) => !v)}
          className="w-full flex items-center justify-between px-4 py-3 text-left font-semibold text-slate-200 hover:bg-white/[0.03]"
        >
          <span>{t('admin.recentDictAudit')} ({wordAudit.length})</span>
          {auditOpen ? <ChevronDown className="h-4 w-4 text-slate-300" /> : <ChevronRight className="h-4 w-4 text-slate-300" />}
        </button>
        {auditOpen && (
          <div className="border-t border-white/10 p-3 max-h-48 overflow-y-auto space-y-1 text-[11px] text-slate-300">
            {wordAudit.length === 0 ? (
              <div>{tStatic('admin.saf.no-dictionary-audit-entries-yet')}</div>
            ) : wordAudit.map((a) => (
              <div key={a.id}>{formatDateTime(a.created_at)} • <span className="text-white">{a.action}</span> "{a.word}" — {a.details}</div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const APPEAL_STATUS_TONE = {
  pending: 'border-amber-400/30 bg-amber-500/10 text-amber-200',
  under_review: 'border-cyan-400/30 bg-cyan-500/10 text-cyan-200',
  approved: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200',
  rejected: 'border-rose-400/30 bg-rose-500/10 text-rose-200'
};

export function AppealsSection({ appeals = [], onDecide }) {
  const [notes, setNotes] = useState({});
  return (
    <div className="space-y-4 text-xs">
      <div className="space-y-3 rounded-2xl border border-white/10 bg-[#0f0b1a] p-4">
        <div className="text-sm font-bold text-white">{tStatic('admin.saf.account-appeals')} ({appeals.length})</div>
        <p className="text-[11px] leading-relaxed text-slate-400">
          {tStatic('admin.saf.appeals-intro')}
        </p>
        {appeals.length === 0 ? (
          <p className="rounded-xl border border-white/10 bg-white/[0.02] p-4 text-center text-slate-400">
            {tStatic('admin.saf.no-account-appeals-yet')}
          </p>
        ) : (
          <div className="space-y-2">
            {appeals.map((appeal) => {
              const decided = appeal.status === 'approved' || appeal.status === 'rejected';
              return (
                <div key={appeal.id} className="space-y-2 rounded-xl border border-white/10 bg-white/[0.02] p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${APPEAL_STATUS_TONE[appeal.status] || APPEAL_STATUS_TONE.pending}`}>
                      {String(appeal.status).replace(/_/g, ' ')}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">#APL-{appeal.id}</span>
                    <span className="min-w-0 flex-1 truncate text-xs font-semibold text-white">
                      {appeal.display_name || appeal.username}
                    </span>
                    <span className="text-[10px] uppercase tracking-wide text-amber-200">
                      {appeal.account_status_now}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-400">
                    <span>@{appeal.username}</span>
                    <span>{appeal.phone}</span>
                    <span>{appeal.created_at}</span>
                  </div>
                  <p className="rounded-lg bg-black/20 px-2 py-1 text-[11px] text-slate-300">{appeal.message}</p>
                  {decided ? (
                    <p className="text-[11px] text-slate-400">{appeal.decision_note || tStatic('admin.saf.no-decision-note')}</p>
                  ) : (
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        value={notes[appeal.id] || ''}
                        onChange={(e) => setNotes((prev) => ({ ...prev, [appeal.id]: e.target.value }))}
                        placeholder={tStatic('admin.saf.decision-note-optional')}
                        maxLength={500}
                        aria-label={`Decision note for appeal APL-${appeal.id}`}
                        className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#090612] px-3 py-2 text-xs text-white"
                      />
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => onDecide?.(appeal, 'approve', notes[appeal.id] || '')}
                          className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                        >
                          {tStatic('admin.saf.approve-lift')}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDecide?.(appeal, 'reject', notes[appeal.id] || '')}
                          className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/25"
                        >
                          {tStatic('admin.saf.reject')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
