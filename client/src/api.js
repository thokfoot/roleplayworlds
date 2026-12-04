import { translate } from './i18n/index.js';

const API_BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/$/, '');

export function getStoredToken() {
  return localStorage.getItem('rw_token') || '';
}

export function setStoredToken(token) {
  if (token) {
    localStorage.setItem('rw_token', token);
  } else {
    localStorage.removeItem('rw_token');
  }
}

export function resolveMediaUrl(relativePath) {
  if (!relativePath) return '';
  if (relativePath.startsWith('http')) return relativePath;
  return `${API_BASE}${relativePath}`;
}

export async function apiFetch(path, options = {}) {
  const token = getStoredToken();
  const headers = new Headers(options.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const language = localStorage.getItem('rw_app_language') || 'en';
    const fallbackMessage = translate(language, 'common.requestFailed', { status: res.status }).text
      || `Request failed (${res.status})`;
    const err = new Error(data?.error || fallbackMessage);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export function connectRoomSocket(roomId, onEvent) {
  let wsBase;
  if (API_BASE) {
    wsBase = API_BASE.replace(/^http/, 'ws');
  } else {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    wsBase = `${proto}//${window.location.host}`;
  }

  let ws = null;
  let closed = false;
  apiFetch(`/api/rooms/${encodeURIComponent(roomId)}/ws-ticket`, { method: 'POST' })
    .then(({ ticket }) => {
      if (closed) return;
      const url = `${wsBase}/ws?roomId=${encodeURIComponent(roomId)}`;
      ws = new WebSocket(url, ['rw-ticket', `rw-ticket.${ticket}`]);

      ws.onmessage = (evt) => {
        try {
          onEvent(JSON.parse(evt.data));
        } catch {
          // Ignore malformed server packets.
        }
      };
      ws.onerror = () => onEvent({ type: 'connection_error', payload: { error: 'Room connection failed.' } });
    })
    .catch((err) => {
      if (!closed) onEvent({ type: 'connection_error', payload: { error: err.message } });
    });

  return {
    close() {
      closed = true;
      if (ws && ws.readyState < WebSocket.CLOSING) ws.close();
    }
  };
}
