import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import { I18nProvider } from './i18n/I18nProvider.jsx';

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
