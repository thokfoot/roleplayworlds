import { useEffect, useState } from 'react';
import { Sparkles, Wand2, X } from 'lucide-react';
import { apiFetch } from '../api';
import { genreLabel } from '../lib/genres.js';
import { useI18n } from '../i18n/I18nProvider.jsx';

export function AvatarStudioModal({ character, themes = [], onClose, onApplied }) {
  const { t, appLanguage } = useI18n();
  const [themeId, setThemeId] = useState('');
  const [status, setStatus] = useState('idle');
  const [options, setOptions] = useState([]);
  const [gallery, setGallery] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    // The modal sits in the tree even when closed, so wait for a character.
    // A visitor who is not signed in must not send this request.
    if (!character) return undefined;
    let active = true;
    apiFetch('/api/characters/avatar-options')
      .then((res) => {
        if (active) setGallery(res.avatars || []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [character]);

  useEffect(() => {
    if (!character) return;
    const first = themes[0];
    setThemeId(first ? String(first.id) : '');
    setStatus('idle');
    setOptions([]);
    setError('');
    setNotice('');
  }, [character, themes]);

  if (!character) return null;

  const chosenTheme = themes.find((theme) => String(theme.id) === String(themeId));

  async function generate() {
    if (!themeId) return;
    setStatus('loading');
    setError('');
    setNotice('');
    try {
      const res = await apiFetch(`/api/themes/${themeId}/avatar-options`, {
        method: 'POST',
        body: JSON.stringify({ role_name: character.name, count: 3 })
      });
      setOptions(res.options || []);
      setStatus('ready');
      if (res.partial) setNotice(t('avatarStudio.partial'));
    } catch (err) {
      setError(err.message);
      setStatus('error');
    }
  }

  async function apply(url) {
    setStatus('applying');
    setError('');
    try {
      await apiFetch(`/api/characters/${character.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ avatar_url: url })
      });
      onApplied?.();
      onClose?.();
    } catch (err) {
      setError(err.message);
      setStatus('ready');
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={t('avatarStudio.dialogAria', { name: character.name })}>
      <div className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-t-3xl border border-white/10 bg-[#0f0b1a] p-5 shadow-2xl sm:rounded-3xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="rw-eyebrow">
              <span className="rw-eyebrow-rule" aria-hidden="true" />
              {t('avatarStudio.eyebrow')}
            </p>
            <h2 className="rw-display mt-1.5 text-2xl text-ivory">{t('avatarStudio.title', { name: character.name })}</h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              {t('avatarStudio.subtitle')}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label={t('common.close')} className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/[0.05] text-slate-300 hover:bg-white/10">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {error ? (
          <p className="mt-3 rounded-xl border border-rose-400/25 bg-rose-500/[0.08] px-3 py-2 text-[11px] leading-relaxed text-rose-200">{error}</p>
        ) : null}

        <div className="mt-4 space-y-3">
          {gallery.length > 0 ? (
            <div>
              <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">{t('avatarStudio.readyMade')}</p>
              <div className="grid max-h-64 grid-cols-4 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-6">
                {gallery.map((face) => {
                  const selected = String(character.avatar_url || '').startsWith(face.url);
                  return (
                    <button
                      key={face.url}
                      type="button"
                      onClick={() => apply(face.url)}
                      disabled={status === 'applying' || selected}
                      title={face.label}
                      aria-label={t('avatarStudio.useAria', { label: face.label })}
                      aria-pressed={selected}
                      className={`overflow-hidden rounded-xl border transition disabled:opacity-70 ${
                        selected
                          ? 'border-fuchsia-400/80 ring-2 ring-fuchsia-400/60'
                          : 'border-white/10 hover:ring-2 hover:ring-fuchsia-400/50'
                      }`}
                    >
                      <img src={face.url} alt={face.label} className="aspect-square w-full object-cover" />
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[10px] leading-relaxed text-slate-400">{t('avatarStudio.tapToUse')}</p>
            </div>
          ) : null}

          <div className="flex items-center gap-3 pt-1">
            <span className="h-px flex-1 bg-white/10" aria-hidden="true" />
            <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">{t('avatarStudio.orGenerate')}</span>
            <span className="h-px flex-1 bg-white/10" aria-hidden="true" />
          </div>

          <label className="block text-[11px] font-bold uppercase tracking-[0.16em] text-slate-400">
            {t('avatarStudio.themeLabel')}
            <select
              value={themeId}
              onChange={(event) => { setThemeId(event.target.value); setOptions([]); setStatus('idle'); }}
              className="rw-field mt-1.5 min-h-11 w-full text-[14px] font-semibold normal-case tracking-normal text-ivory"
            >
              {themes.map((theme) => (
                <option key={theme.id} value={theme.id}>
                  {theme.title} — {genreLabel(theme.genre || 'general', appLanguage)}
                </option>
              ))}
            </select>
          </label>

          {chosenTheme?.thumbnail_url ? (
            <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-2.5">
              <img src={chosenTheme.thumbnail_url} alt="" className="h-12 w-20 rounded-lg object-cover" />
              <p className="text-[11px] leading-relaxed text-slate-300">
                {t('avatarStudio.style', {
                  genre: genreLabel(chosenTheme.genre || 'general', appLanguage),
                  ambient: chosenTheme.ambient_label || t('avatarStudio.cinematic')
                })}
              </p>
            </div>
          ) : null}

          <button
            type="button"
            onClick={generate}
            disabled={status === 'loading' || !themeId}
            className="rw-btn rw-btn-primary min-h-11 w-full text-xs disabled:opacity-60"
          >
            <Wand2 className={`h-4 w-4 ${status === 'loading' ? 'animate-pulse' : ''}`} aria-hidden="true" />
            {status === 'loading'
              ? t('avatarStudio.generating')
              : options.length ? t('avatarStudio.generateMore') : t('avatarStudio.generate')}
          </button>

          {status === 'loading' ? (
            <p className="rounded-xl border border-fuchsia-400/20 bg-fuchsia-500/[0.07] px-3 py-2 text-[11px] leading-relaxed text-fuchsia-100">
              {t('avatarStudio.generatingNote')}
            </p>
          ) : null}

          {notice ? (
            <p className="rounded-xl border border-amber-400/25 bg-amber-500/[0.08] px-3 py-2 text-[11px] leading-relaxed text-amber-200">{notice}</p>
          ) : null}

          {options.length > 0 ? (
            <div>
              <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">{t('avatarStudio.pickOne')}</p>
              <div className="grid grid-cols-3 gap-2.5">
                {options.map((option) => (
                  <button
                    key={option.url}
                    type="button"
                    onClick={() => apply(option.url)}
                    disabled={status === 'applying'}
                    className="group relative overflow-hidden rounded-2xl border border-white/10 ring-fuchsia-400/0 transition hover:ring-2 hover:ring-fuchsia-400/70 disabled:opacity-60"
                  >
                    <img src={option.url} alt={t('avatarStudio.optionAlt')} className="aspect-square w-full object-cover" />
                    <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-black/65 py-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-white">
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      AI
                    </span>
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[10px] leading-relaxed text-slate-400">
                {t('avatarStudio.provider', { provider: options[0]?.provider || '', model: options[0]?.model || '' })}
              </p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
