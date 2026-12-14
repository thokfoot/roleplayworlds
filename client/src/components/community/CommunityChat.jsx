import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell, BellOff, Check, Flag, Hash, MessageSquare, Pencil, Pin, Reply, Search,
  Send, Trash2, X
} from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../../api';
import { useI18n } from '../../i18n/I18nProvider.jsx';

const QUICK_REACTIONS = ['👍', '❤️', '😂'];

export function CommunityChat({ communityId, currentUser, canManage, onToast, onReportMessage }) {
  const { t, formatTime } = useI18n();
  const [channels, setChannels] = useState([]);
  const [activeChannelId, setActiveChannelId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [oldestId, setOldestId] = useState(null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [editDraft, setEditDraft] = useState('');
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState('');
  const lastIdRef = useRef(0);
  const scrollerRef = useRef(null);

  const activeChannel = channels.find((channel) => channel.id === activeChannelId) || null;
  const canPost = Boolean(activeChannel) && (!activeChannel.is_read_only || canManage);

  const loadChannels = useCallback(async () => {
    try {
      const res = await apiFetch(`/api/communities/${communityId}/channels`);
      const list = res.channels || [];
      setChannels(list);
      setActiveChannelId((current) =>
        (current && list.some((channel) => channel.id === current))
          ? current
          : list.find((channel) => channel.kind === 'general')?.id || list[0]?.id || null
      );
    } catch (err) {
      setError(err.message);
      setStatus('error');
    }
  }, [communityId]);

  useEffect(() => { loadChannels(); }, [loadChannels]);

  const markRead = useCallback(async (channelId, messageId) => {
    if (!channelId || !messageId) return;
    try {
      await apiFetch(`/api/communities/channels/${channelId}/read`, {
        method: 'POST',
        body: JSON.stringify({ last_message_id: messageId })
      });
      setChannels((current) => current.map((channel) => (
        channel.id === channelId ? { ...channel, unread_count: 0 } : channel
      )));
    } catch {
      // Read state is best-effort; the next open retries it.
    }
  }, []);

  const loadLatest = useCallback(async (channelId, searchTerm = '') => {
    setStatus('loading');
    setError('');
    try {
      const params = new URLSearchParams({ limit: '30' });
      if (searchTerm) params.set('q', searchTerm);
      const res = await apiFetch(`/api/communities/channels/${channelId}/messages?${params.toString()}`);
      const list = res.messages || [];
      setMessages(list);
      setHasMore(Boolean(res.has_more));
      setOldestId(list[0]?.id || null);
      lastIdRef.current = list[list.length - 1]?.id || 0;
      setStatus('ready');
      if (!searchTerm) markRead(channelId, lastIdRef.current);
    } catch (err) {
      setError(err.message);
      setStatus('error');
    }
  }, [markRead]);

  useEffect(() => {
    if (!activeChannelId) return;
    setMessages([]);
    setReplyTo(null);
    setEditingId(null);
    setSearch('');
    loadLatest(activeChannelId);
  }, [activeChannelId, loadLatest]);

  // Lightweight polling keeps a slow connection caught up. New messages are
  // appended by id, so a message is never duplicated.
  useEffect(() => {
    if (!activeChannelId || searching) return undefined;
    let cancelled = false;
    let timer = null;

    async function pull() {
      try {
        const res = await apiFetch(`/api/communities/channels/${activeChannelId}/messages?after=${lastIdRef.current}`);
        if (cancelled) return;
        const incoming = res.messages || [];
        if (incoming.length) {
          lastIdRef.current = incoming[incoming.length - 1].id;
          setMessages((current) => {
            const seen = new Set(current.map((message) => message.id));
            return [...current, ...incoming.filter((message) => !seen.has(message.id))];
          });
          markRead(activeChannelId, lastIdRef.current);
        }
      } catch {
        // A failed poll is retried on the next tick.
      }
      if (!cancelled) timer = setTimeout(pull, 6000);
    }

    pull();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [activeChannelId, searching, markRead]);

  async function loadEarlier() {
    if (!oldestId || !activeChannelId) return;
    setBusy('earlier');
    try {
      const res = await apiFetch(`/api/communities/channels/${activeChannelId}/messages?before=${oldestId}&limit=30`);
      const older = res.messages || [];
      setMessages((current) => [...older, ...current]);
      setOldestId(older[0]?.id || oldestId);
      setHasMore(Boolean(res.has_more));
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setBusy('');
    }
  }

  async function runSearch(e) {
    e.preventDefault();
    if (!activeChannelId) return;
    const term = search.trim();
    if (!term) { setSearching(false); loadLatest(activeChannelId); return; }
    setSearching(true);
    await loadLatest(activeChannelId, term);
  }

  function clearSearch() {
    setSearch('');
    setSearching(false);
    if (activeChannelId) loadLatest(activeChannelId);
  }

  async function sendMessage(e) {
    e.preventDefault();
    const content = draft.trim();
    if (!content || !activeChannelId || sending) return;
    setSending(true);
    try {
      const res = await apiFetch(`/api/communities/channels/${activeChannelId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content, reply_to_id: replyTo?.id || undefined })
      });
      setDraft('');
      setReplyTo(null);
      setMessages((current) => (
        current.some((message) => message.id === res.message.id)
          ? current
          : [...current, { ...res.message, reactions: [], reply_preview: replyTo }]
      ));
      lastIdRef.current = Math.max(lastIdRef.current, res.message.id);
      scrollerRef.current?.scrollTo({ top: scrollerRef.current.scrollHeight, behavior: 'smooth' });
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setSending(false);
    }
  }

  async function react(message, emoji) {
    setBusy(`react-${message.id}`);
    try {
      const res = await apiFetch(`/api/communities/messages/${message.id}/reactions`, {
        method: 'POST',
        body: JSON.stringify({ emoji })
      });
      setMessages((current) => current.map((row) => (
        row.id === message.id ? { ...row, reactions: res.reactions || [] } : row
      )));
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setBusy('');
    }
  }

  async function saveEdit(message) {
    const content = editDraft.trim();
    if (!content) return;
    setBusy(`edit-${message.id}`);
    try {
      const res = await apiFetch(`/api/communities/messages/${message.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ content })
      });
      setMessages((current) => current.map((row) => (
        row.id === message.id ? { ...row, ...res.message } : row
      )));
      setEditingId(null);
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setBusy('');
    }
  }

  async function removeMessage(message) {
    setBusy(`delete-${message.id}`);
    try {
      await apiFetch(`/api/communities/messages/${message.id}`, { method: 'DELETE' });
      setMessages((current) => current.filter((row) => row.id !== message.id));
      onToast?.(t('communityChat.deletedToast'));
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setBusy('');
    }
  }

  async function togglePin(message) {
    setBusy(`pin-${message.id}`);
    try {
      const res = await apiFetch(`/api/communities/messages/${message.id}/pin`, { method: 'POST' });
      setMessages((current) => current.map((row) => (
        row.id === message.id ? { ...row, pinned_at: res.pinned ? new Date().toISOString() : null } : row
      )));
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setBusy('');
    }
  }

  async function toggleMute() {
    if (!activeChannel) return;
    setBusy('mute');
    try {
      if (activeChannel.muted) {
        await apiFetch(`/api/communities/${communityId}/mute?channel_id=${activeChannel.id}`, { method: 'DELETE' });
      } else {
        await apiFetch(`/api/communities/${communityId}/mute`, {
          method: 'POST',
          body: JSON.stringify({ channel_id: activeChannel.id })
        });
      }
      setChannels((current) => current.map((channel) => (
        channel.id === activeChannel.id ? { ...channel, muted: !channel.muted } : channel
      )));
    } catch (err) {
      onToast?.(err.message);
    } finally {
      setBusy('');
    }
  }

  if (status === 'error') {
    return (
      <div role="alert" className="rw-card p-6 text-center text-sm text-rose-100">
        {error}
        <button type="button" onClick={() => activeChannelId && loadLatest(activeChannelId)} className="rw-btn rw-btn-quiet mx-auto mt-3 min-h-10 px-4 text-xs">
          {t('common.retry')}
        </button>
      </div>
    );
  }

  return (
    <section className="rw-card overflow-hidden" aria-label={t('communityChat.title')}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 p-4">
        <h2 className="flex items-center gap-2 text-sm font-bold text-ivory">
          <MessageSquare className="h-4 w-4 text-fuchsia-300" aria-hidden="true" />
          {t('communityChat.title')}
        </h2>
        <div className="flex items-center gap-2">
          {activeChannel?.muted ? (
            <span className="rw-badge border border-amber-400/25 bg-amber-500/10 text-amber-200">
              {t('communityChat.muted')}
            </span>
          ) : null}
          <button
            type="button"
            onClick={toggleMute}
            disabled={busy === 'mute' || !activeChannel}
            className="rw-btn rw-btn-ghost min-h-8 px-2.5 text-[11px]"
            aria-label={activeChannel?.muted ? t('communityChat.unmute') : t('communityChat.mute')}
          >
            {activeChannel?.muted ? <BellOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Bell className="h-3.5 w-3.5" aria-hidden="true" />}
            {activeChannel?.muted ? t('communityChat.unmute') : t('communityChat.mute')}
          </button>
        </div>
      </div>

      <div className="rw-mask-fade flex gap-1 overflow-x-auto border-b border-line/60 px-2 pt-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label={t('communityChat.channels')}>
        {channels.map((channel) => (
          <button
            key={channel.id}
            type="button"
            role="tab"
            aria-selected={channel.id === activeChannelId}
            onClick={() => setActiveChannelId(channel.id)}
            className={`relative flex shrink-0 items-center gap-1.5 rounded-t-lg border-b-2 px-3 py-2 text-[12px] font-semibold transition ${
              channel.id === activeChannelId
                ? 'border-fuchsia-400 text-ivory'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Hash className="h-3.5 w-3.5" aria-hidden="true" />
            {channel.name}
            {channel.unread_count > 0 ? (
              <span className="rounded-full bg-fuchsia-500 px-1.5 py-0.5 text-[9px] font-bold text-white">
                {channel.unread_count > 99 ? '99+' : channel.unread_count}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {activeChannel?.description ? (
        <p className="border-b border-line/50 px-4 py-2 text-[11px] text-slate-400">{activeChannel.description}</p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 border-b border-line/50 px-4 py-2">
        <form onSubmit={runSearch} className="flex min-w-0 flex-1 items-center gap-1.5">
          <Search className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('communityChat.searchPlaceholder')}
            aria-label={t('communityChat.searchPlaceholder')}
            className="rw-field min-h-8 min-w-0 flex-1 px-2 text-[12px]"
          />
          <button type="submit" className="rw-btn rw-btn-quiet min-h-8 px-2.5 text-[11px]">
            {t('communityChat.search')}
          </button>
        </form>
        {searching ? (
          <button type="button" onClick={clearSearch} className="rw-btn rw-btn-ghost min-h-8 px-2 text-[11px]">
            <X className="h-3 w-3" aria-hidden="true" />
            {t('communityChat.clearSearch')}
          </button>
        ) : null}
        {activeChannel?.is_read_only ? (
          <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-amber-200">
            {t('communityChat.readOnly')}
          </span>
        ) : null}
      </div>

      <div ref={scrollerRef} className="max-h-[26rem] space-y-3 overflow-y-auto p-4">
        {hasMore && !searching ? (
          <button
            type="button"
            onClick={loadEarlier}
            disabled={busy === 'earlier'}
            className="rw-btn rw-btn-quiet mx-auto block min-h-8 px-3 text-[11px]"
          >
            {t('communityChat.loadEarlier')}
          </button>
        ) : null}

        {status === 'loading' ? (
          <div className="space-y-2">
            {[0, 1, 2].map((index) => <div key={index} className="rw-skeleton h-12 w-full rounded-xl" />)}
          </div>
        ) : messages.length === 0 ? (
          <p className="py-8 text-center text-xs text-slate-400">
            {searching ? t('communityChat.noSearchResults') : t('communityChat.empty')}
          </p>
        ) : (
          messages.map((message) => {
            const own = message.sender_user_id === currentUser?.id;
            const canEdit = own;
            return (
              <article key={message.id} className={`flex items-start gap-2 ${own ? 'flex-row-reverse text-right' : ''}`}>
                <img
                  src={resolveMediaUrl(message.sender_avatar_snapshot)}
                  alt=""
                  className="mt-0.5 h-8 w-8 shrink-0 rounded-full bg-slate-800 object-cover ring-1 ring-white/15"
                />
                <div className={`min-w-0 max-w-[86%] rounded-2xl border px-3 py-2 ${
                  message.pinned_at ? 'border-amber-400/30 bg-amber-500/[0.06]' : 'border-white/[0.07] bg-white/[0.03]'
                }`}>
                  <div className={`flex items-center gap-2 text-[10px] ${own ? 'justify-end' : ''}`}>
                    <span className="font-bold uppercase tracking-[0.1em] text-fuchsia-300">{message.sender_name_snapshot}</span>
                    <time className="text-slate-500" dateTime={message.created_at}>{formatTime(message.created_at)}</time>
                    {message.edited_at ? <span className="text-slate-500">({t('communityChat.edited')})</span> : null}
                    {message.pinned_at ? (
                      <span className="inline-flex items-center gap-0.5 text-amber-300">
                        <Pin className="h-2.5 w-2.5" aria-hidden="true" />
                        {t('communityChat.pinned')}
                      </span>
                    ) : null}
                  </div>

                  {message.reply_preview ? (
                    <p className="mt-1 rounded-lg border-l-2 border-fuchsia-400/50 bg-black/20 px-2 py-1 text-[11px] text-slate-400">
                      <span className="font-semibold text-fuchsia-300">{message.reply_preview.sender_name_snapshot}: </span>
                      {message.reply_preview.masked_content}
                    </p>
                  ) : null}

                  {editingId === message.id ? (
                    <div className="mt-1 space-y-1.5 text-left">
                      <textarea
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        maxLength={500}
                        rows={2}
                        className="rw-field w-full resize-none text-[12px]"
                        aria-label={t('communityChat.editLabel')}
                      />
                      <div className="flex gap-1.5">
                        <button type="button" onClick={() => saveEdit(message)} className="rw-btn rw-btn-primary min-h-8 px-2.5 text-[11px]">
                          <Check className="h-3 w-3" aria-hidden="true" /> {t('common.saved')}
                        </button>
                        <button type="button" onClick={() => setEditingId(null)} className="rw-btn rw-btn-ghost min-h-8 px-2.5 text-[11px]">
                          {t('common.cancel')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-0.5 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-slate-200">
                      {message.masked_content}
                    </p>
                  )}

                  {message.reactions?.length ? (
                    <div className={`mt-1 flex flex-wrap gap-1 ${own ? 'justify-end' : ''}`}>
                      {message.reactions.map((reaction) => (
                        <button
                          key={reaction.emoji}
                          type="button"
                          onClick={() => react(message, reaction.emoji)}
                          aria-pressed={reaction.reacted}
                          className={`rounded-full border px-1.5 py-0.5 text-[10px] ${
                            reaction.reacted
                              ? 'border-fuchsia-400/50 bg-fuchsia-500/15 text-fuchsia-100'
                              : 'border-white/10 bg-white/[0.04] text-slate-300'
                          }`}
                        >
                          {reaction.emoji} {reaction.count}
                        </button>
                      ))}
                    </div>
                  ) : null}

                  <div className={`mt-1 flex flex-wrap items-center gap-0.5 ${own ? 'justify-end' : ''}`}>
                    {QUICK_REACTIONS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => react(message, emoji)}
                        disabled={busy === `react-${message.id}`}
                        aria-label={t('communityChat.reactWith', { emoji })}
                        className="rounded-full px-1 py-0.5 text-[11px] opacity-60 transition hover:bg-white/10 hover:opacity-100"
                      >
                        {emoji}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setReplyTo(message)}
                      aria-label={t('communityChat.reply')}
                      title={t('communityChat.reply')}
                      className="rounded-full p-1 text-slate-500 transition hover:bg-white/10 hover:text-slate-200"
                    >
                      <Reply className="h-3 w-3" aria-hidden="true" />
                    </button>
                    {canEdit ? (
                      <button
                        type="button"
                        onClick={() => { setEditingId(message.id); setEditDraft(message.masked_content); }}
                        aria-label={t('communityChat.edit')}
                        title={t('communityChat.edit')}
                        className="rounded-full p-1 text-slate-500 transition hover:bg-white/10 hover:text-slate-200"
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                      </button>
                    ) : null}
                    {(own || canManage) ? (
                      <button
                        type="button"
                        onClick={() => removeMessage(message)}
                        aria-label={t('communityChat.delete')}
                        title={t('communityChat.delete')}
                        className="rounded-full p-1 text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                    ) : null}
                    {canManage ? (
                      <button
                        type="button"
                        onClick={() => togglePin(message)}
                        aria-label={message.pinned_at ? t('communityChat.unpin') : t('communityChat.pin')}
                        title={message.pinned_at ? t('communityChat.unpin') : t('communityChat.pin')}
                        className="rounded-full p-1 text-slate-500 transition hover:bg-amber-500/15 hover:text-amber-300"
                      >
                        <Pin className="h-3 w-3" aria-hidden="true" />
                      </button>
                    ) : null}
                    {!own && onReportMessage ? (
                      <button
                        type="button"
                        onClick={() => onReportMessage(message)}
                        aria-label={t('communityChat.report')}
                        title={t('communityChat.report')}
                        className="rounded-full p-1 text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Flag className="h-3 w-3" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>

      <form onSubmit={sendMessage} className="border-t border-line/70 p-3">
        {replyTo ? (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-fuchsia-400/25 bg-fuchsia-500/[0.07] px-2.5 py-1.5 text-[11px] text-fuchsia-100">
            <span className="min-w-0 truncate">
              {t('communityChat.replyingTo', { name: replyTo.sender_name_snapshot })}
            </span>
            <button type="button" onClick={() => setReplyTo(null)} aria-label={t('common.cancel')} className="shrink-0 text-slate-400 hover:text-white">
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        ) : null}
        {canPost ? (
          <div className="flex items-center gap-2">
            <label className="min-w-0 flex-1">
              <span className="sr-only">{t('communityChat.placeholder')}</span>
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                maxLength={500}
                placeholder={t('communityChat.placeholder')}
                className="rw-field min-h-11 w-full rounded-full px-4 text-[13px]"
              />
            </label>
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              aria-label={t('communityChat.send')}
              className="rw-btn rw-btn-primary min-h-11 min-w-11 shrink-0 p-0"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <p className="text-center text-[11px] text-slate-400">
            {activeChannel?.is_read_only ? t('communityChat.onlyManagersPost') : t('communityChat.joinToPost')}
          </p>
        )}
      </form>
    </section>
  );
}
