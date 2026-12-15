import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Headphones, Volume2, VolumeX } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider.jsx';
import { AmbientEngine } from '../lib/ambientEngine.js';

// One background-sound graph for the whole app. A screen that shows a story
// registers its ambient label; the sound follows the top screen. The on/off
// choice is saved on the device, so the next story starts with its own sound.

const AmbientContext = createContext(null);
const STORAGE_KEY = 'rw_ambient_sound';

function readSaved() {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

function activeLabel(tokens) {
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    if (tokens[i].label) return tokens[i].label;
  }
  return '';
}

export function AmbientSoundProvider({ children }) {
  const [enabled, setEnabled] = useState(readSaved);
  const [sceneLabel, setSceneLabel] = useState('');
  const [playing, setPlaying] = useState(false);
  const [supported] = useState(() => typeof window !== 'undefined' && Boolean(window.AudioContext || window.webkitAudioContext));
  const engineRef = useRef(null);
  const tokensRef = useRef([]);
  const enabledRef = useRef(enabled);
  const labelRef = useRef(sceneLabel);
  enabledRef.current = enabled;
  labelRef.current = sceneLabel;

  const engine = useCallback(() => {
    if (!engineRef.current) engineRef.current = new AmbientEngine();
    return engineRef.current;
  }, []);

  useEffect(() => {
    if (!supported) return;
    const instance = engine();
    if (enabled && sceneLabel) {
      instance.play(sceneLabel);
      setPlaying(true);
    } else {
      instance.stop();
      setPlaying(false);
    }
  }, [enabled, sceneLabel, supported, engine]);

  // Browsers start audio only after a tap or a key press. While sound is on,
  // wake the audio graph on the first gesture.
  useEffect(() => {
    if (!enabled || !supported) return undefined;
    const wake = () => engine().resume();
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', wake);
    return () => {
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('keydown', wake);
    };
  }, [enabled, supported, engine]);

  useEffect(() => () => {
    engineRef.current?.stop();
  }, []);

  const toggle = useCallback(() => {
    setEnabled((value) => {
      const next = !value;
      try {
        localStorage.setItem(STORAGE_KEY, next ? 'on' : 'off');
      } catch { /* private mode */ }
      return next;
    });
  }, []);

  const pushScene = useCallback((token, label) => {
    tokensRef.current = tokensRef.current.filter((item) => item.token !== token);
    tokensRef.current.push({ token, label: String(label || '').trim() });
    setSceneLabel(activeLabel(tokensRef.current));
  }, []);

  const removeScene = useCallback((token) => {
    tokensRef.current = tokensRef.current.filter((item) => item.token !== token);
    setSceneLabel(activeLabel(tokensRef.current));
  }, []);

  const value = useMemo(
    () => ({ enabled, playing, supported, label: sceneLabel, toggle, pushScene, removeScene }),
    [enabled, playing, supported, sceneLabel, toggle, pushScene, removeScene]
  );
  return <AmbientContext.Provider value={value}>{children}</AmbientContext.Provider>;
}

// Registers the ambient label of the screen that calls it.
export function useAmbientScene(label) {
  const ambient = useContext(AmbientContext);
  const pushScene = ambient?.pushScene;
  const removeScene = ambient?.removeScene;
  const normalized = String(label || '').trim();
  const tokenRef = useRef({});
  useEffect(() => {
    if (!pushScene || !removeScene) return undefined;
    const token = tokenRef.current;
    pushScene(token, normalized);
    return () => removeScene(token);
  }, [pushScene, removeScene, normalized]);
  return ambient;
}

// The pill with the story's ambient label. It is also the play/pause control.
export function AmbientSoundBadge({ label, className = '' }) {
  const { t } = useI18n();
  const ambient = useAmbientScene(label);
  const text = String(label || '').trim();
  if (!text) return null;
  if (!ambient || !ambient.supported) {
    return (
      <span className={className}>
        <Headphones className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {text}
      </span>
    );
  }
  const on = ambient.enabled;
  const title = on ? t('ambient.pause') : t('ambient.play');
  return (
    <button
      type="button"
      onClick={() => ambient.toggle()}
      aria-pressed={on}
      aria-label={`${text} — ${title}`}
      title={title}
      className={`cursor-pointer ${className}`}
    >
      <Headphones className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{text}</span>
      {on
        ? <Volume2 className="h-3.5 w-3.5 shrink-0 animate-pulse text-fuchsia-200" aria-hidden="true" />
        : <VolumeX className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden="true" />}
    </button>
  );
}
