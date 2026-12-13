import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import { I18nProvider } from './i18n/I18nProvider.jsx';
import { preloadSavedLocale } from './i18n/index.js';

// A reload of the front page should start at the top, not at the scroll
// position the browser remembers from the last visit.
if (typeof window !== 'undefined' && 'scrollRestoration' in window.history) {
  window.history.scrollRestoration = 'manual';
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

function boot() {
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <I18nProvider><App /></I18nProvider>
    </StrictMode>
  );

  // Tell the boot guard in index.html that the app started, and drop its retry
  // screen if it was already shown.
  window.__rwBooted = true;
  const bootFallback = document.getElementById('rw-boot-fallback');
  if (bootFallback) bootFallback.remove();

  // Download the room screen and the sign-in dialog while the device is idle,
  // so the first tap on a room opens without a wait.
  const warm = () => {
    import('./components/RoomView').catch(() => {});
    import('./components/AuthModal').catch(() => {});
  };
  if ('requestIdleCallback' in window) window.requestIdleCallback(warm, { timeout: 5000 });
  else setTimeout(warm, 2500);
}

// A saved language is its own file. Load it before the first render, so the
// page does not show English first.
preloadSavedLocale().finally(boot);
