import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import { PageErrorBoundary } from './components/PageErrorBoundary.jsx';
import { I18nProvider } from './i18n/I18nProvider.jsx';
import { AmbientSoundProvider } from './components/AmbientSound.jsx';
import { preloadSavedLocale } from './i18n/index.js';
import { BUILD } from './lib/build.js';

// Keep the last few page errors so the display check can show them on a phone
// where the developer console is not available.
const rwErrors = [];
if (typeof window !== 'undefined') {
  window.addEventListener('error', (event) => {
    if (rwErrors.length < 8) rwErrors.push(String(event.message || event.error || 'error'));
  });
  window.addEventListener('unhandledrejection', (event) => {
    if (rwErrors.length < 8) rwErrors.push(String(event.reason?.message || event.reason || 'rejection'));
  });
}

// A reload of the front page should start at the top, not at the scroll
// position the browser remembers from the last visit.
if (typeof window !== 'undefined' && 'scrollRestoration' in window.history) {
  window.history.scrollRestoration = 'manual';
}

// The site no longer uses a service worker. Earlier builds registered one, and
// on some phones it kept an old page alive for days. Remove any worker and
// cache left behind, so every load comes from the network. /sw.js is now a
// cleanup script that deletes itself.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.getRegistrations?.()
      .then((regs) => Promise.all(regs.map((reg) => reg.unregister())))
      .catch(() => {});
  });
}
if (typeof caches !== 'undefined') {
  window.addEventListener('load', () => {
    caches.keys()
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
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
// missing or does not match this build, clear every cache, drop the service
// worker and reload once with a fresh URL. A short timer stops a reload loop
// if the stylesheet still does not arrive.
const CSS_BUILD = BUILD;
document.documentElement.dataset.rwBuild = CSS_BUILD;

// When the fresh page still gets the wrong stylesheet, a silent reload did not
// help. Show a clear banner so the visitor knows the page is old and can tap to
// load it again.
function showStaleBanner() {
  if (document.getElementById('rw-stale-banner')) return;
  const el = document.createElement('button');
  el.id = 'rw-stale-banner';
  el.type = 'button';
  el.textContent = 'New version available. Tap to refresh.';
  el.style.cssText = 'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:2147483647;padding:12px 18px;border-radius:999px;border:0;background:#7c3aed;color:#fff;font:600 14px system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35);cursor:pointer;max-width:90vw;';
  el.addEventListener('click', async () => {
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
    const url = new URL(window.location.href);
    url.searchParams.set('v', String(Date.now()));
    window.location.replace(url.toString());
  });
  document.body.appendChild(el);
}

function healStaleStylesheet() {
  try {
    const probe = document.createElement('div');
    probe.className = 'rw-build-check';
    probe.style.cssText = 'position:absolute;width:0;height:0;visibility:hidden';
    document.body.appendChild(probe);
    const build = getComputedStyle(probe).getPropertyValue('--rw-build').trim();
    probe.remove();
    if (build === CSS_BUILD) {
      try { sessionStorage.removeItem('rw_css_heal'); } catch { /* ignore */ }
      return;
    }
    try {
      const last = Number(sessionStorage.getItem('rw_css_heal') || 0);
      if (Date.now() - last < 20000) { showStaleBanner(); return; }
      sessionStorage.setItem('rw_css_heal', String(Date.now()));
    } catch {
      return;
    }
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

// A small read-only panel for support: open the site with ?rwdiag=1 (the
// "Check display" link in the footer does this) and send a screenshot. It shows
// which build and browser the phone uses, plus what the index sheet and covers
// actually receive from the browser.
function showDiagnostics() {
  if (document.getElementById('rw-diag')) return;
  const readBuild = () => {
    const probe = document.createElement('div');
    probe.className = 'rw-build-check';
    probe.style.cssText = 'position:absolute;width:0;height:0;visibility:hidden';
    document.body.appendChild(probe);
    const value = getComputedStyle(probe).getPropertyValue('--rw-build').trim();
    probe.remove();
    return value || 'missing';
  };
  const ua = navigator.userAgent || '';
  const ios = ua.match(/OS (\d+[_.]\d+)/);
  const cssFiles = [...document.querySelectorAll('link[rel="stylesheet"]')]
    .map((link) => link.href.split('/').pop()).join(', ');
  const sheet = document.querySelector('.rw-index-single');
  const sheetStyle = sheet ? getComputedStyle(sheet) : null;
  const book = document.querySelector('.rw-index-book');
  const bookStyle = book ? getComputedStyle(book) : null;
  const images = [...document.images];
  const broken = images.filter((img) => img.complete && img.naturalWidth === 0)
    .map((img) => (img.currentSrc || img.src || '').split('/').pop());
  const loaded = images.filter((img) => img.complete && img.naturalWidth > 0).length;
  const webp = (() => {
    try { return document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp'); } catch { return false; }
  })();
  const standalone = Boolean(navigator.standalone)
    || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  const lines = [
    `Build JS: ${BUILD} / data: ${document.documentElement.dataset.rwBuild || '-'} / CSS: ${readBuild()}`,
    `Browser: ${ua}`,
    `iOS: ${ios ? ios[1].replace('_', '.') : '-'} | standalone: ${standalone ? 'yes' : 'no'} | lang: ${navigator.language || '-'}`,
    `Viewport: ${window.innerWidth}x${window.innerHeight} | screen: ${screen.width}x${screen.height} | DPR: ${window.devicePixelRatio}`,
    `Dark mode: ${window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'yes' : 'no'}`,
    `CSS files: ${cssFiles || '-'}`,
    `Support: @layer ${typeof CSSLayerBlockRule !== 'undefined' ? 'yes' : 'no'} | color-mix ${CSS.supports?.('color', 'color-mix(in oklab, red, blue)') ? 'yes' : 'no'} | oklch ${CSS.supports?.('color', 'oklch(50% 0.1 50)') ? 'yes' : 'no'} | WebP ${webp ? 'yes' : 'no'}`,
    `Index sheet: ${sheet ? 'found' : 'not on screen'} | bg-color: ${sheetStyle?.backgroundColor || '-'} | ink: ${sheetStyle?.color || '-'} | bg-image: ${sheetStyle?.backgroundImage ? `${sheetStyle.backgroundImage.length} chars` : 'none'}`,
    `Index book: ${book ? 'found' : '-'} | bg-color: ${bookStyle?.backgroundColor || '-'} | bg-image: ${bookStyle?.backgroundImage ? `${bookStyle.backgroundImage.length} chars` : 'none'}`,
    `Images: ${images.length} total | loaded: ${loaded} | broken: ${broken.length}${broken.length ? ` (${broken.slice(0, 4).join(', ')})` : ''}`,
    `Errors: ${rwErrors.length ? rwErrors.join(' || ') : 'none'}`
  ];

  const panel = document.createElement('div');
  panel.id = 'rw-diag';
  panel.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:#0b0714;color:#f7f3ea;padding:14px;overflow:auto;font:12px/1.45 ui-monospace,Menlo,Consolas,monospace;';

  const bar = document.createElement('div');
  bar.style.cssText = 'display:flex;gap:8px;align-items:center;justify-content:space-between;margin-bottom:10px;font:600 14px system-ui,sans-serif;';
  const title = document.createElement('span');
  title.textContent = `Display check · Build ${BUILD}`;
  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:8px;';
  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.textContent = 'Copy';
  copyBtn.style.cssText = 'padding:8px 14px;border-radius:999px;border:0;background:#7c3aed;color:#fff;font:600 13px system-ui,sans-serif;';
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      copyBtn.textContent = 'Copied';
      setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1500);
    } catch {
      copyBtn.textContent = 'Select text';
    }
  });
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = 'Close';
  closeBtn.style.cssText = 'padding:8px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.3);background:transparent;color:#fff;font:600 13px system-ui,sans-serif;';
  closeBtn.addEventListener('click', () => panel.remove());
  actions.append(copyBtn, closeBtn);
  bar.append(title, actions);

  const pre = document.createElement('pre');
  pre.textContent = lines.join('\n\n');
  pre.style.cssText = 'margin:0;white-space:pre-wrap;word-break:break-word;user-select:text;-webkit-user-select:text;';

  panel.append(bar, pre);
  document.body.appendChild(panel);
}

// Check the loaded stylesheet before anything is fetched. A stalled locale
// request must not delay this check, or an old cached page would never heal.
healStaleStylesheet();
// A page kept in the back-forward cache, or a tab opened from the background,
// can be an old build. Check it again when it becomes visible.
window.addEventListener('pageshow', (event) => { if (event.persisted) healStaleStylesheet(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') healStaleStylesheet(); });

// A saved language is its own file. Load it before the first render, so the
// page does not show English first. The saved file can be missing after a
// deploy, so boot anyway: English is rendered now and the translated strings
// appear when the file arrives.
preloadSavedLocale().finally(boot);

// The footer "Check display" link opens the site with ?rwdiag=1. Wait for the
// first render and the cover images before drawing the panel.
if (new URLSearchParams(window.location.search).has('rwdiag')) {
  const openDiag = () => setTimeout(showDiagnostics, 1800);
  if (document.readyState === 'complete') openDiag();
  else window.addEventListener('load', openDiag);
}

// Second line of defence for a new deploy: a code chunk that cannot load is
// reloaded once. This is the "page opens on the laptop but not on the phone"
// case where the phone still holds an old index.html.
window.addEventListener('unhandledrejection', (event) => {
  if (isChunkLoadError(event?.reason?.message)) reloadOnceForNewBuild();
});
