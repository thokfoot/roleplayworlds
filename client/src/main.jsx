import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import { PageErrorBoundary } from './components/PageErrorBoundary.jsx';
import { I18nProvider } from './i18n/I18nProvider.jsx';
import { AmbientSoundProvider } from './components/AmbientSound.jsx';
import { preloadSavedLocale } from './i18n/index.js';

// A reload of the front page should start at the top, not at the scroll
// position the browser remembers from the last visit.
if (typeof window !== 'undefined' && 'scrollRestoration' in window.history) {
  window.history.scrollRestoration = 'manual';
}

if ('serviceWorker' in navigator) {
  // A tab opened before a deploy keeps running the old files until it is
  // reloaded. When a new service worker takes over, reload once so every open
  // tab lands on the new build. A first visit has no old controller, so it is
  // left alone.
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloadedForSw = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloadedForSw) return;
    reloadedForSw = true;
    window.location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        const checkForUpdate = () => reg.update().catch(() => {});
        checkForUpdate();
        // An open tab or a home-screen app can stay on an old build for days.
        // Check again when the page comes back to the front and once a minute,
        // so a new deploy lands without the reader clearing site data.
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') checkForUpdate();
        });
        window.addEventListener('focus', checkForUpdate);
        window.setInterval(checkForUpdate, 60000);
      })
      .catch(() => {});
  });
}

// A deploy replaces the file names under /assets. A tab that is still open, or
// a phone that kept the old page, then asks for a chunk that no longer exists
// and the import fails. Reload once to pick up the new build; a second failure
// in a row is left alone so a real error cannot cause a reload loop.
function isChunkLoadError(message) {
  return /dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk/i.test(String(message || ''));
}

function reloadOnceForNewBuild() {
  try {
    const last = Number(sessionStorage.getItem('rw_chunk_reload_at') || 0);
    if (Date.now() - last < 60000) return false;
    sessionStorage.setItem('rw_chunk_reload_at', String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

// A phone that kept an old stylesheet from a stale cache shows dark ink on a
// dark page and black chips. The loaded CSS carries a build value; when it is
// missing, clear every cache, drop the service worker and reload once with a
// fresh URL. A session flag stops a reload loop if the stylesheet never loads.
function healStaleStylesheet() {
  try {
    if (sessionStorage.getItem('rw_css_heal') === '1') return;
    const probe = document.createElement('div');
    probe.className = 'rw-build-check';
    probe.style.cssText = 'position:absolute;width:0;height:0;visibility:hidden';
    document.body.appendChild(probe);
    const build = getComputedStyle(probe).getPropertyValue('--rw-build').trim();
    probe.remove();
    if (build) return;
    sessionStorage.setItem('rw_css_heal', '1');
    (async () => {
      try {
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((key) => caches.delete(key)));
        }
      } catch { /* keep going */ }
      try {
        const regs = await navigator.serviceWorker?.getRegistrations?.() || [];
        await Promise.all(regs.map((reg) => reg.unregister()));
      } catch { /* keep going */ }
    })().finally(() => {
      const url = new URL(window.location.href);
      url.searchParams.set('v', String(Date.now()));
      window.location.replace(url.toString());
    });
  } catch { /* never block the app for this check */ }
}

function boot() {
  healStaleStylesheet();
  // Set before the first render, so the loading screen in index.html hides at
  // once and never covers a page that is already drawn.
  window.__rwBooted = true;
  const bootFallback = document.getElementById('rw-boot-fallback');
  if (bootFallback) bootFallback.remove();

  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <PageErrorBoundary><I18nProvider><AmbientSoundProvider><App /></AmbientSoundProvider></I18nProvider></PageErrorBoundary>
    </StrictMode>
  );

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
// page does not show English first. The saved file can be missing after a
// deploy, so boot anyway: English is rendered now and the translated strings
// appear when the file arrives.
preloadSavedLocale().finally(boot);

// Second line of defence for a new deploy: a code chunk that cannot load is
// reloaded once. This is the "page opens on the laptop but not on the phone"
// case where the phone still holds an old index.html.
window.addEventListener('unhandledrejection', (event) => {
  if (isChunkLoadError(event?.reason?.message)) reloadOnceForNewBuild();
});
