import { getStoredToken } from '../api';

/**
 * Anonymous, tiny visit heartbeat for the admin traffic numbers.
 *
 * One ping per minute while the tab is visible (plus one on load and one when
 * the tab is hidden or closed) records how long a human stayed. The key never
 * contains personal data: it is a random ID in localStorage, replaced by the
 * account id on the server once the visitor is signed in.
 */

const KEY = 'rw_visitor_key';
const API_BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/$/, '');
const PING_MS = 60_000;

function readVisitorKey() {
  try {
    let key = localStorage.getItem(KEY);
    if (!key || key.length < 8) {
      key = globalThis.crypto?.randomUUID?.()
        || `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(KEY, key);
    }
    return key;
  } catch {
    return '';
  }
}

export function startVisitTracking() {
  if (typeof window === 'undefined') return () => {};
  if (window.__rwVisitTracking) return window.__rwVisitTracking;

  let pendingSeconds = 0;
  let lastTick = Date.now();
  let visible = document.visibilityState !== 'hidden';
  let lastPath = '';

  const accrue = (wasVisible) => {
    const now = Date.now();
    if (wasVisible) pendingSeconds += Math.min(120, Math.round((now - lastTick) / 1000));
    lastTick = now;
  };

  const send = () => {
    const path = window.location.pathname;
    const seconds = pendingSeconds;
    pendingSeconds = 0;
    if (seconds <= 0 && path === lastPath) return;
    lastPath = path;

    const token = getStoredToken();
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    fetch(`${API_BASE}/api/telemetry/visit`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ visitor_key: readVisitorKey(), path, seconds }),
      keepalive: true
    }).catch(() => {});
  };

  send();

  const timer = setInterval(() => {
    accrue(visible);
    send();
  }, PING_MS);

  const onVisibility = () => {
    accrue(visible);
    visible = document.visibilityState !== 'hidden';
    lastTick = Date.now();
    if (!visible) send();
  };

  const onHide = () => {
    accrue(visible);
    send();
  };

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onHide);

  const stop = () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onHide);
    window.__rwVisitTracking = null;
  };

  window.__rwVisitTracking = stop;
  return stop;
}
