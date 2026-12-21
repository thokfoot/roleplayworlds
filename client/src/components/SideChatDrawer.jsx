import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, BarChart3, BellRing, Check, MessageSquarePlus, Plus, Send, Users, X } from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../api';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { ChatAttachMenu, PollDialog } from './ChatAttachMenu.jsx';

/**
 * Off-story side chat inside a live room.
 *
 * Anyone in the room can open a private window with the Master, a cast member or
 * another viewer — one-to-one, or a small group with "add more". Nothing here is
 * posted into the story feed.
 */
// AI characters have no user account: their seat number is their key.
function personKey(person) {
  return person.kind === 'ai' || !person.user_id ? `s${person.seat_number}` : `u${person.user_id}`;
}

export function SideChatDrawer({ roomId, currentUser, open, onClose, eventRef, initialUserId, initialSeatNumber = null, startComposing = false, buzz = null, onBuzz = null }) {
  const { t } = useI18n();
  const [threads, setThreads] = useState([]);
  const [people, setPeople] = useState([]);
  const [activeThreadId, setActiveThreadId] = useState(null);
  const [activeThread, setActiveThread] = useState(null);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [composing, setComposing] = useState(false);
  const [picked, setPicked] = useState([]);
  const [groupTitle, setGroupTitle] = useState('');
  const [addingMore, setAddingMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showPollDialog, setShowPollDialog] = useState(false);
  const [pollBusy, setPollBusy] = useState(false);
  const endRef = useRef(null);
  const seededRef = useRef(null);
  const openRef = useRef(open);
  const activeThreadIdRef = useRef(activeThreadId);
  const onBuzzRef = useRef(onBuzz);
  openRef.current = open;
  activeThreadIdRef.current = activeThreadId;
  onBuzzRef.current = onBuzz;

  const loadThreads = useCallback(async () => {
    try {
      const res = await apiFetch(`/api/rooms/${roomId}/side-threads`);
      setThreads(res.threads || []);
    } catch (err) {
      // A room that just ended refuses the call; the drawer closes on its own.
      if (err.status === 403) return;
      setError(err.message);
    }
  }, [roomId]);

  const loadPeople = useCallback(async () => {
    try {
      const res = await apiFetch(`/api/rooms/${roomId}/side-people`);
      setPeople(res.people || []);
    } catch (err) {
      if (err.status === 403) return;
      setError(err.message);
    }
  }, [roomId]);

  const openThread = useCallback(async (threadId) => {
    try {
      const res = await apiFetch(`/api/rooms/${roomId}/side-threads/${threadId}/messages`);
      setActiveThreadId(threadId);
      setActiveThread(res.thread);
      setMessages(res.messages || []);
      setComposing(false);
      setAddingMore(false);
      setError('');
      onBuzzRef.current?.(null);
    } catch (err) {
      setError(err.message);
    }
  }, [roomId]);

  useEffect(() => {
    if (!open) return;
    setError('');
    loadThreads();
    loadPeople();
  }, [open, loadThreads, loadPeople]);

  // Opened from a cast member: pre-pick them. The server reuses an existing 1:1 window.
  useEffect(() => {
    if (!open) {
      seededRef.current = null;
      return;
    }
    if (initialUserId || initialSeatNumber) {
      const seed = initialUserId ? `u${Number(initialUserId)}` : `s${Number(initialSeatNumber)}`;
      if (seededRef.current === seed) return;
      seededRef.current = seed;
      setActiveThreadId(null);
      setActiveThread(null);
      setMessages([]);
      setAddingMore(false);
      setError('');
      setGroupTitle('');
      setComposing(true);
      setPicked([seed]);
      loadPeople();
      return;
    }
    if (startComposing) {
      if (seededRef.current === 'compose') return;
      seededRef.current = 'compose';
      setActiveThreadId(null);
      setActiveThread(null);
      setMessages([]);
      setAddingMore(false);
      setError('');
      setGroupTitle('');
      setComposing(true);
      setPicked([]);
      loadPeople();
    }
  }, [open, initialUserId, initialSeatNumber, startComposing, loadPeople]);

  // Realtime packets for this thread arrive on the room socket.
  useEffect(() => {
    if (!eventRef) return undefined;
    eventRef.current = (payload) => {
      if (!payload) return;
      if (payload.poll_id) {
        if (Number(payload.thread_id) === Number(activeThreadId)) {
          apiFetch(`/api/rooms/${roomId}/side-threads/${activeThreadId}/messages`)
            .then((res) => setMessages(res.messages || []))
            .catch(() => {});
        }
        return;
      }
      if (payload.thread_id && payload.message) {
        const mine = Number(payload.message.sender_user_id) === Number(currentUser?.id);
        const viewing = openRef.current && Number(payload.thread_id) === Number(activeThreadIdRef.current);
        if (!mine && !viewing) {
          onBuzzRef.current?.({
            threadId: Number(payload.thread_id),
            senderName: payload.message.display_name || '',
            preview: payload.message.body || '',
            userIds: payload.thread_user_ids || [],
            seatNumbers: payload.thread_seat_numbers || [],
            senderSeatNumber: payload.message.sender_seat_number || null
          });
        }
        if (Number(payload.thread_id) === Number(activeThreadId)) {
          setMessages((prev) => (prev.some((m) => m.id === payload.message.id) ? prev : [...prev, payload.message]));
        }
        loadThreads();
        return;
      }
      if (payload.thread) loadThreads();
    };
    return () => {
      eventRef.current = null;
    };
  }, [eventRef, activeThreadId, loadThreads, roomId]);

  // Quiet fallback so the window still updates if the socket is unavailable.
  useEffect(() => {
    if (!open) return undefined;
    const timer = setInterval(() => {
      // Someone new may have joined the room; keep "Add more" honest.
      loadPeople();
      if (activeThreadId) {
        apiFetch(`/api/rooms/${roomId}/side-threads/${activeThreadId}/messages`)
          .then((res) => setMessages(res.messages || []))
          .catch(() => {});
      } else {
        loadThreads();
      }
    }, 8000);
    return () => clearInterval(timer);
  }, [open, activeThreadId, roomId, loadThreads, loadPeople]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, activeThreadId]);

  async function startThreadWith(memberKeys) {
    if (!memberKeys.length || busy) return;
    const member_user_ids = memberKeys.filter((key) => String(key).startsWith('u')).map((key) => Number(String(key).slice(1)));
    const member_seat_numbers = memberKeys.filter((key) => String(key).startsWith('s')).map((key) => Number(String(key).slice(1)));
    if (!member_user_ids.length && !member_seat_numbers.length) return;
    setBusy(true);
    try {
      const res = await apiFetch(`/api/rooms/${roomId}/side-threads`, {
        method: 'POST',
        body: JSON.stringify({ member_user_ids, member_seat_numbers, title: groupTitle.trim() || undefined })
      });
      setPicked([]);
      setGroupTitle('');
      setComposing(false);
      setThreads((prev) => [res.thread, ...prev.filter((thread) => thread.id !== res.thread.id)]);
      await openThread(res.thread.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function startThread() {
    return startThreadWith(picked);
  }

  function startThreadWithAll() {
    return startThreadWith(people.map(personKey));
  }

  async function sendMessage(e) {
    e.preventDefault();
    if (!text.trim() || !activeThreadId || busy) return;
    const body = text.trim();
    setBusy(true);
    try {
      const res = await apiFetch(`/api/rooms/${roomId}/side-threads/${activeThreadId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body })
      });
      setText('');
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function uploadSideAttachment(file) {
    if (!activeThreadId) return;
    const form = new FormData();
    form.append('room_id', String(roomId));
    form.append('file', file);
    const uploaded = await apiFetch('/api/media/chat-upload', { method: 'POST', body: form });
    const res = await apiFetch(`/api/rooms/${roomId}/side-threads/${activeThreadId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ media_id: uploaded.media.id })
    });
    setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
  }

  async function createSidePoll(poll) {
    if (!activeThreadId) return;
    setPollBusy(true);
    try {
      const res = await apiFetch(`/api/rooms/${roomId}/side-threads/${activeThreadId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ poll })
      });
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
    } finally {
      setPollBusy(false);
    }
  }

  async function voteSidePoll(pollId, optionIndex) {
    if (!activeThreadId) return;
    try {
      await apiFetch(`/api/rooms/${roomId}/side-threads/${activeThreadId}/polls/${pollId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ option_index: optionIndex })
      });
      const res = await apiFetch(`/api/rooms/${roomId}/side-threads/${activeThreadId}/messages`);
      setMessages(res.messages || []);
    } catch (err) {
      setError(err.message);
    }
  }

  async function addMember(person) {
    if (!activeThreadId || busy) return;
    const payload = person.kind === 'ai' || !person.user_id
      ? { seat_number: person.seat_number }
      : { user_id: person.user_id };
    setBusy(true);
    try {
      const res = await apiFetch(`/api/rooms/${roomId}/side-threads/${activeThreadId}/members`, {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      setActiveThread(res.thread);
      setAddingMore(false);
      loadThreads();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  const memberIds = new Set((activeThread?.members || []).map((member) => Number(member.user_id)));
  const memberSeatNumbers = new Set((activeThread?.seat_numbers || []).map(Number));
  const availablePeople = people.filter((person) => (
    person.kind === 'ai' || !person.user_id
      ? !memberSeatNumbers.has(Number(person.seat_number))
      : !memberIds.has(Number(person.user_id))
  ));

  return (
    <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-end p-2.5 sm:p-5">
      <aside
        role="dialog"
        aria-modal="false"
        aria-label={t('room.sideChatTitle')}
        className="pointer-events-auto flex max-h-[80dvh] w-[min(22rem,88vw)] flex-col overflow-hidden rounded-[2.5rem] rounded-tl-[3.25rem] rounded-br-[1rem] border border-fuchsia-300/35 bg-[#120a22]/95 shadow-[0_24px_60px_-18px_rgba(217,70,239,0.55)] backdrop-blur-xl sm:w-[23rem]"
      >
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            {activeThreadId || composing ? (
              <button
                type="button"
                onClick={() => {
                  setActiveThreadId(null);
                  setActiveThread(null);
                  setMessages([]);
                  setComposing(false);
                  setAddingMore(false);
                  setPicked([]);
                }}
                aria-label={t('room.backToSideChats')}
                className="grid h-9 w-9 place-items-center rounded-lg bg-white/10 text-white hover:bg-white/20"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            ) : null}
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-cyan-300">{t('room.sideChatOffStory')}</p>
              <h3 className="truncate text-sm font-bold text-white">
                {activeThread ? activeThread.title : composing ? t('room.newSideChat') : t('room.sideChatTitle')}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            title={t('room.closeSideChat')}
            aria-label={t('room.closeSideChat')}
            className="grid h-10 w-10 place-items-center rounded-lg bg-white/10 text-white hover:bg-white/20"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {error ? (
          <p className="shrink-0 border-b border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-200">{error}</p>
        ) : null}

        {/* Thread list */}
        {!activeThreadId && !composing && (
          <div className="flex min-h-0 flex-1 flex-col">
            <button
              type="button"
              onClick={() => {
                setComposing(true);
                setPicked([]);
                loadPeople();
              }}
              className="m-3 flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-fuchsia-600 px-3 py-2 text-xs font-semibold text-white hover:bg-fuchsia-500"
            >
              <MessageSquarePlus className="h-4 w-4" /> {t('room.newSideChat')}
            </button>
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 pb-3">
              {threads.length === 0 ? (
                <p className="px-1 py-6 text-center text-[11px] leading-relaxed text-slate-400">
                  {t('room.sideChatIntro')}
                </p>
              ) : (
                threads.map((thread) => {
                  const isBuzz = Boolean(buzz) && Number(buzz.threadId) === Number(thread.id);
                  return (
                  <button
                    key={thread.id}
                    type="button"
                    onClick={() => openThread(thread.id)}
                    className={`flex w-full items-start justify-between gap-2 rounded-xl border px-2.5 py-2 text-left transition ${
                      isBuzz
                        ? 'border-rose-400/80 bg-rose-500/15 ring-2 ring-rose-400/60 animate-pulse'
                        : 'border-white/10 bg-white/[0.03] hover:border-fuchsia-400/40 hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="flex items-center gap-1 truncate text-xs font-semibold text-white">
                        {thread.is_group ? <Users className="h-3 w-3 shrink-0 text-cyan-300" /> : null}
                        {thread.title}
                        {isBuzz ? <BellRing className="h-3.5 w-3.5 shrink-0 animate-bounce text-rose-300" aria-hidden="true" /> : null}
                      </p>
                      {isBuzz ? (
                        <p className="truncate text-[10px] font-semibold text-rose-200">
                          {t('room.sideChatBuzzShort', { name: buzz.senderName || thread.title })}
                        </p>
                      ) : null}
                      <p className="truncate text-[10px] text-slate-400">
                        {thread.last_message
                          ? (thread.last_message.body
                            || (thread.last_message.poll_id
                              ? `📊 ${t('room.attachPoll')}`
                              : thread.last_message.media_id
                                ? `📎 ${t('room.attachTitle')}`
                                : t('room.sideChatNoMessages')))
                          : t('room.sideChatNoMessages')}
                      </p>
                    </div>
                    {thread.unread_count > 0 ? (
                      <span className="shrink-0 rounded-full bg-fuchsia-500 px-1.5 py-0.5 text-[9px] font-bold text-white">
                        {thread.unread_count}
                      </span>
                    ) : null}
                  </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* New thread: pick people, then create */}
        {composing && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="shrink-0 space-y-2 px-3 pt-3">
              <p className="text-[11px] text-slate-300">
                {t('room.sideChatPickPeople')}
              </p>
              <button
                type="button"
                onClick={startThreadWithAll}
                disabled={!people.length || busy}
                className="flex min-h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-3 text-[11px] font-bold text-cyan-100 transition hover:bg-cyan-500/25 disabled:opacity-40"
              >
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                {t('room.sideChatSendAll')}
              </button>
              <input
                value={groupTitle}
                onChange={(event) => setGroupTitle(event.target.value)}
                maxLength={60}
                placeholder={t('room.sideChatWindowName')}
                className="w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 py-2">
              {people.length === 0 ? (
                <p className="py-6 text-center text-[11px] text-slate-400">{t('room.sideChatNobody')}</p>
              ) : (
                people.map((person) => {
                  const key = personKey(person);
                  const isPicked = picked.includes(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() =>
                        setPicked((prev) =>
                          prev.includes(key)
                            ? prev.filter((item) => item !== key)
                            : [...prev, key]
                        )
                      }
                      className={`flex w-full items-center gap-2 rounded-xl border px-2.5 py-2 text-left ${
                        isPicked
                          ? 'border-fuchsia-400/60 bg-fuchsia-500/15'
                          : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'
                      }`}
                    >
                      <img src={person.avatar_url} alt="" className="h-7 w-7 rounded-full bg-slate-800 object-cover" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-white">{person.display_name}</span>
                        <span className="block truncate text-[10px] text-slate-400">
                          {person.kind === 'ai' ? `${person.role} · ${t('room.castAiTag')}` : person.role}
                        </span>
                      </span>
                      {isPicked ? <Check className="h-4 w-4 shrink-0 text-fuchsia-300" /> : null}
                    </button>
                  );
                })
              )}
            </div>
            <div className="shrink-0 border-t border-white/10 p-3">
              <button
                type="button"
                onClick={startThread}
                disabled={!picked.length || busy}
                className="w-full rounded-xl bg-fuchsia-600 px-3 py-2 text-xs font-semibold text-white hover:bg-fuchsia-500 disabled:opacity-40"
              >
                {picked.length > 1
                  ? t('room.sideChatStartGroup', { count: picked.length })
                  : t('room.sideChatStart')}
              </button>
            </div>
          </div>
        )}

        {/* Thread view */}
        {activeThreadId && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-white/10 px-3 py-2">
              {(activeThread?.members || []).map((member) => (
                <span
                  key={member.user_id}
                  className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[10px] text-slate-200"
                >
                  {member.display_name}
                  {Number(member.user_id) === Number(currentUser?.id) ? ` ${t('room.sideChatYou')}` : ''}
                </span>
              ))}
              {(activeThread?.ai_members || []).map((member) => (
                <span
                  key={`ai-${member.seat_number}`}
                  className="inline-flex items-center gap-1 rounded-full border border-cyan-400/25 bg-cyan-500/10 px-2 py-0.5 text-[10px] text-cyan-100"
                >
                  {member.display_name}
                </span>
              ))}
              {availablePeople.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setAddingMore((value) => !value);
                    loadPeople();
                  }}
                  className="ml-auto inline-flex items-center gap-1 rounded-full border border-cyan-400/30 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-semibold text-cyan-200 hover:bg-cyan-500/25"
                >
                  <Plus className="h-3 w-3" /> {t('room.sideChatAddMore')}
                </button>
              ) : null}
            </div>

            {addingMore ? (
              <div className="max-h-40 shrink-0 space-y-1 overflow-y-auto border-b border-white/10 px-3 py-2">
                {availablePeople.map((person) => (
                  <button
                    key={personKey(person)}
                    type="button"
                    onClick={() => addMember(person)}
                    disabled={busy}
                    className="flex w-full items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1.5 text-left hover:bg-white/[0.07]"
                  >
                    <img src={person.avatar_url} alt="" className="h-6 w-6 rounded-full bg-slate-800 object-cover" />
                    <span className="min-w-0 flex-1 truncate text-[11px] text-white">{person.display_name}</span>
                    <span className="shrink-0 text-[9px] text-slate-400">
                      {person.kind === 'ai' ? `${person.role} · ${t('room.castAiTag')}` : person.role}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}

            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3">
              {messages.length === 0 ? (
                <p className="py-6 text-center text-[11px] text-slate-400">
                  {t('room.sideChatPrivateHint')}
                </p>
              ) : (
                messages.map((message) => {
                  const isMine = message.is_mine
                    || Number(message.sender_user_id) === Number(currentUser?.id);
                  return (
                    <div key={message.id} className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                      <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-left text-xs ${
                        isMine
                          ? 'bg-fuchsia-600/30 text-white'
                          : 'border border-white/10 bg-white/[0.06] text-slate-100'
                      }`}>
                        {!isMine ? (
                          <p className="mb-0.5 text-[10px] font-semibold text-cyan-200">{message.display_name}</p>
                        ) : null}
                        {message.poll ? (
                          <div className="min-w-[200px] space-y-1.5">
                            <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-fuchsia-300">
                              <BarChart3 className="h-3 w-3" aria-hidden="true" /> {t('room.attachPoll')}
                            </p>
                            <p className="text-xs font-bold text-white">{message.poll.question}</p>
                            {(message.poll.options || []).map((option, idx) => {
                              const total = (message.poll.counts || []).reduce((sum, count) => sum + Number(count || 0), 0);
                              const count = Number(message.poll.counts?.[idx] || 0);
                              const pct = total > 0 ? Math.round((count / total) * 100) : 0;
                              const picked = message.poll.my_vote === idx;
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() => voteSidePoll(message.poll.id, idx)}
                                  className={`relative w-full overflow-hidden rounded-lg border px-2 py-1.5 text-left text-[11px] transition ${
                                    picked
                                      ? 'border-fuchsia-400 bg-fuchsia-500/15 text-white'
                                      : 'border-white/10 bg-black/25 text-slate-200 hover:border-fuchsia-400/50'
                                  }`}
                                >
                                  <span className="absolute inset-y-0 left-0 bg-white/10" style={{ width: `${pct}%` }} />
                                  <span className="relative flex items-center justify-between gap-2">
                                    <span className="truncate font-medium">{option}</span>
                                    <span className="shrink-0 font-mono text-[10px] text-fuchsia-200">{count} · {pct}%</span>
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        ) : null}
                        {message.media ? (
                          message.media.media_type === 'audio' ? (
                            <audio
                              src={resolveMediaUrl(message.media.url)}
                              controls
                              onContextMenu={(e) => e.preventDefault()}
                              className="w-56 max-w-full"
                            />
                          ) : (
                            <img
                              src={resolveMediaUrl(message.media.url)}
                              alt=""
                              onContextMenu={(e) => e.preventDefault()}
                              className="max-h-56 rounded-xl object-contain"
                            />
                          )
                        ) : null}
                        {message.body && !message.poll ? (
                          <p className="whitespace-pre-wrap break-words">{message.body}</p>
                        ) : null}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={endRef} />
            </div>

            <form onSubmit={sendMessage} className="shrink-0 border-t border-white/10 p-2.5">
              <div className="flex items-center gap-2">
                <ChatAttachMenu
                  onOpenPoll={() => setShowPollDialog(true)}
                  onUpload={uploadSideAttachment}
                />
                <input
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  placeholder={t('room.sideChatPlaceholder')}
                  maxLength={800}
                  className="flex-1 rounded-xl border border-white/10 bg-[#090612] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-fuchsia-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy || !text.trim()}
                  aria-label={t('room.sideChatSend')}
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-fuchsia-500 to-indigo-600 text-white disabled:opacity-40"
                >
                  <Send className="h-4 w-4" />
                </button>
              </div>
            </form>
            <PollDialog
              open={showPollDialog}
              busy={pollBusy}
              onClose={() => setShowPollDialog(false)}
              onCreate={createSidePoll}
            />
          </div>
        )}
      </aside>
    </div>
  );
}
