import { useEffect, useRef, useState } from 'react';
import { BarChart3, Check, ImagePlus, LoaderCircle, Mic, Plus, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';

const RECORD_MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

function extForMime(mime) {
  if (mime.includes('mp4')) return 'm4a';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  if (mime.includes('wav')) return 'wav';
  return 'webm';
}

/** WhatsApp-style poll form: one question and 2 to 4 options. */
export function PollDialog({ open, busy, onClose, onCreate }) {
  const { t } = useI18n();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setQuestion('');
    setOptions(['', '']);
    setError('');
  }, [open]);

  if (!open) return null;

  const cleanOptions = options.map((option) => option.trim()).filter(Boolean);
  const canCreate = Boolean(question.trim()) && cleanOptions.length >= 2 && !busy;

  async function submit(event) {
    event.preventDefault();
    if (!canCreate) return;
    setError('');
    try {
      await onCreate({ question: question.trim(), options: cleanOptions });
      onClose();
    } catch (err) {
      setError(err?.message || '');
    }
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="presentation"
      onClick={onClose}
    >
      <form
        onSubmit={submit}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('room.attachPoll')}
        className="w-full max-w-sm rounded-t-3xl border border-white/10 bg-[#120c1f] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-bold text-white">
            <BarChart3 className="h-4 w-4 text-fuchsia-300" aria-hidden="true" />
            {t('room.attachPoll')}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="grid h-9 w-9 place-items-center rounded-lg bg-white/10 text-white hover:bg-white/20"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <input
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          maxLength={140}
          autoFocus
          placeholder={t('room.pollQuestionPlaceholder')}
          className="mt-3 w-full rounded-xl border border-white/10 bg-[#090612] px-3 py-2.5 text-sm text-white placeholder-slate-500 focus:border-fuchsia-500 focus:outline-none"
        />

        <div className="mt-2.5 space-y-2">
          {options.map((option, idx) => (
            <div key={idx} className="flex items-center gap-1.5">
              <input
                value={option}
                onChange={(event) => setOptions((prev) => prev.map((value, i) => (i === idx ? event.target.value : value)))}
                maxLength={80}
                placeholder={t('room.pollOptionPlaceholder', { n: idx + 1 })}
                className="flex-1 rounded-xl border border-white/10 bg-[#090612] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-fuchsia-500 focus:outline-none"
              />
              {options.length > 2 ? (
                <button
                  type="button"
                  onClick={() => setOptions((prev) => prev.filter((_, i) => i !== idx))}
                  aria-label={t('common.delete')}
                  className="grid h-8 w-8 place-items-center rounded-lg bg-white/5 text-slate-400 hover:text-rose-300"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          ))}
        </div>

        {options.length < 4 ? (
          <button
            type="button"
            onClick={() => setOptions((prev) => [...prev, ''])}
            className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-fuchsia-300 hover:text-fuchsia-200"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" /> {t('room.pollAddOption')}
          </button>
        ) : null}

        {error ? <p role="alert" className="mt-2 text-[11px] text-rose-300">{error}</p> : null}

        <button
          type="submit"
          disabled={!canCreate}
          className="mt-4 w-full rounded-xl bg-gradient-to-br from-fuchsia-500 to-indigo-600 px-4 py-2.5 text-xs font-semibold text-white disabled:opacity-40"
        >
          {busy ? t('room.uploading') : t('room.pollCreate')}
        </button>
      </form>
    </div>
  );
}

/**
 * The "+" button beside the message box. It opens Poll, Photo and Voice note.
 * The same control is used in the room chat and in side chats.
 */
export function ChatAttachMenu({ onOpenPoll, onUpload }) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');
  const inputRef = useRef(null);
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const discardRef = useRef(false);
  const timerRef = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDown = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) setMenuOpen(false);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  useEffect(() => () => {
    clearInterval(timerRef.current);
    try { recorderRef.current?.stop(); } catch { /* ignore */ }
    streamRef.current?.getTracks?.().forEach((track) => track.stop());
  }, []);

  function stopStream() {
    streamRef.current?.getTracks?.().forEach((track) => track.stop());
    streamRef.current = null;
  }

  async function startRecording() {
    setError('');
    setMenuOpen(false);
    if (typeof window === 'undefined' || !window.MediaRecorder || !navigator.mediaDevices?.getUserMedia) {
      setError(t('room.voiceNotSupported'));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = RECORD_MIME_CANDIDATES.find((m) => window.MediaRecorder.isTypeSupported?.(m)) || '';
      const recorder = mimeType ? new window.MediaRecorder(stream, { mimeType }) : new window.MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      discardRef.current = false;
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        clearInterval(timerRef.current);
        const discard = discardRef.current;
        const type = recorder.mimeType || mimeType || 'audio/webm';
        const blob = discard ? null : new Blob(chunksRef.current, { type });
        chunksRef.current = [];
        setRecording(false);
        setSeconds(0);
        stopStream();
        recorderRef.current = null;
        if (!blob || !blob.size) return;
        const ext = extForMime(type);
        const file = new File([blob], `voice-note-${Date.now()}.${ext}`, {
          type: type.split(';')[0] || 'audio/webm'
        });
        setBusy('voice');
        try {
          await onUpload(file, 'audio');
        } catch (err) {
          setError(err?.message || '');
        } finally {
          setBusy('');
        }
      };
      recorder.start();
      setRecording(true);
      setSeconds(0);
      timerRef.current = setInterval(() => {
        setSeconds((value) => {
          const next = value + 1;
          if (next >= 120 && recorderRef.current?.state === 'recording') {
            try { recorderRef.current.stop(); } catch { /* ignore */ }
          }
          return next;
        });
      }, 1000);
    } catch {
      stopStream();
      setError(t('room.micDenied'));
    }
  }

  function sendRecording() {
    if (recorderRef.current?.state === 'recording') {
      discardRef.current = false;
      recorderRef.current.stop();
    }
  }

  function cancelRecording() {
    if (recorderRef.current?.state === 'recording') {
      discardRef.current = true;
      recorderRef.current.stop();
    } else {
      setRecording(false);
      stopStream();
    }
  }

  async function handleFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!String(file.type || '').startsWith('image/')) {
      setError(t('room.imageOnly'));
      return;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setError(t('room.fileTooLarge'));
      return;
    }
    setError('');
    setBusy('image');
    try {
      await onUpload(file, 'image');
    } catch (err) {
      setError(err?.message || '');
    } finally {
      setBusy('');
    }
  }

  const clock = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

  return (
    <div ref={menuRef} className="relative shrink-0">
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        onChange={handleFile}
        className="hidden"
      />
      {recording ? (
        <div className="absolute bottom-full left-0 z-40 mb-2 flex items-center gap-2 rounded-xl border border-rose-400/30 bg-[#1a0d14] px-2.5 py-2 shadow-2xl">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-500" aria-hidden="true" />
          <span className="font-mono text-xs text-rose-100">{clock}</span>
          <button
            type="button"
            onClick={cancelRecording}
            aria-label={t('common.cancel')}
            className="grid h-8 w-8 place-items-center rounded-lg bg-white/10 text-slate-200 hover:bg-white/20"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={sendRecording}
            aria-label={t('common.send')}
            className="grid h-8 w-8 place-items-center rounded-lg bg-emerald-500 text-black hover:bg-emerald-400"
          >
            <Check className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}
      <button
        type="button"
        onClick={() => setMenuOpen((value) => !value)}
        disabled={Boolean(busy)}
        aria-label={t('room.attachTitle')}
        title={t('room.attachTitle')}
        aria-expanded={menuOpen}
        className="grid min-h-11 min-w-11 place-items-center rounded-full border border-white/10 bg-white/[0.06] p-2.5 text-fuchsia-200 transition hover:bg-white/15 disabled:opacity-50"
      >
        {busy ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
      </button>
      {menuOpen ? (
        <div className="absolute bottom-full left-0 z-40 mb-2 w-44 space-y-1 rounded-xl border border-white/10 bg-[#120c1f] p-1.5 shadow-2xl">
          <button
            type="button"
            onClick={() => { setMenuOpen(false); onOpenPoll(); }}
            className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs font-semibold text-slate-100 hover:bg-white/10"
          >
            <BarChart3 className="h-4 w-4 text-amber-300" aria-hidden="true" /> {t('room.attachPoll')}
          </button>
          <button
            type="button"
            onClick={() => { setMenuOpen(false); inputRef.current?.click(); }}
            className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs font-semibold text-slate-100 hover:bg-white/10"
          >
            <ImagePlus className="h-4 w-4 text-fuchsia-300" aria-hidden="true" /> {t('room.attachImage')}
          </button>
          <button
            type="button"
            onClick={startRecording}
            className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs font-semibold text-slate-100 hover:bg-white/10"
          >
            <Mic className="h-4 w-4 text-emerald-300" aria-hidden="true" /> {t('room.attachVoice')}
          </button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="absolute bottom-full left-0 z-30 mb-1 w-56 rounded-lg border border-rose-500/30 bg-[#1a0d14] px-2 py-1 text-[10px] text-rose-200">
          {error}
        </p>
      ) : null}
    </div>
  );
}
