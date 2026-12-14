import { translate } from './i18n/index.js';
import { localizeServerMessage } from './i18n/serverMessages.js';

const API_BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/$/, '');
const REQUEST_TIMEOUT_MS = 20000;

const TOKEN_KEY = 'rw_token';

export function getStoredToken() {
  try {
    // A remembered sign-in lives in localStorage; a sign-in without "Remember
    // me" lives in sessionStorage and ends with the browser window.
    return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

// remember = true (default): keep the sign-in on this device for a week.
// remember = false: forget it when the browser window closes.
// An empty token always signs out of both stores.
export function setStoredToken(token, remember = true) {
  try {
    if (!token) {
      localStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(TOKEN_KEY);
      return;
    }
    if (remember) {
      localStorage.setItem(TOKEN_KEY, token);
      sessionStorage.removeItem(TOKEN_KEY);
    } else {
      sessionStorage.setItem(TOKEN_KEY, token);
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // Private mode can refuse storage. The session still works on this page.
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

  // A stalled connection used to leave the request pending forever, so the
  // page kept its spinner for good. Give up after 20 s, and tell the user.
  // A caller can pass a shorter wait with options.timeoutMs.
  const waitMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), waitMs);
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  let res;
  try {
    const { timeoutMs, ...fetchOptions } = options;
    res = await fetch(`${API_BASE}${path}`, {
      ...fetchOptions,
      headers,
      signal: controller.signal
    });
  } catch (error) {
    clearTimeout(timer);
    if (controller.signal.aborted && !options.signal?.aborted) {
      const err = new Error('The connection is too slow. Check your network and try again.');
      err.status = 0;
      err.timeout = true;
      throw err;
    }
    throw error;
  }
  clearTimeout(timer);

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const language = localStorage.getItem('rw_app_language') || 'en';
    const fallbackMessage = translate(language, 'common.requestFailed', { status: res.status }).text
      || `Request failed (${res.status})`;
    const err = new Error(localizeServerMessage(data?.error, language) || fallbackMessage);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function resolveWsBase() {
  if (API_BASE) return API_BASE.replace(/^http/, 'ws');
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}`;
}

function connectTicketSocket({ ticketPath, query, onEvent, errorMessage }) {
  let ws = null;
  let closed = false;
  apiFetch(ticketPath, { method: 'POST' })
    .then(({ ticket }) => {
      if (closed) return;
      ws = new WebSocket(`${resolveWsBase()}/ws?${query}`, ['rw-ticket', `rw-ticket.${ticket}`]);

      ws.onmessage = (evt) => {
        try {
          onEvent(JSON.parse(evt.data));
        } catch {
          // Ignore malformed server packets.
        }
      };
      ws.onerror = () => onEvent({ type: 'connection_error', payload: { error: errorMessage } });
      // The server closes a socket when room access changes (for example a
      // kicked seat). Let the screen refresh instead of freezing on old data.
      ws.onclose = () => {
        if (!closed) onEvent({ type: 'socket_closed' });
      };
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

export function connectRoomSocket(roomId, onEvent) {
  return connectTicketSocket({
    ticketPath: `/api/rooms/${encodeURIComponent(roomId)}/ws-ticket`,
    query: `roomId=${encodeURIComponent(roomId)}`,
    onEvent,
    errorMessage: 'Room connection failed.'
  });
}

export function connectSessionSocket(sessionId, onEvent) {
  return connectTicketSocket({
    ticketPath: `/api/communities/sessions/${encodeURIComponent(sessionId)}/ws-ticket`,
    query: `sessionId=${encodeURIComponent(sessionId)}`,
    onEvent,
    errorMessage: 'Session connection failed.'
  });
}
