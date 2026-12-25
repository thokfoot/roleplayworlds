// Small start-up helper, kept as an external file because the site's Content
// Security Policy blocks inline scripts and inline event handlers.
(function () {
  // Turn on the web fonts once /fonts.css has arrived. The link starts with
  // media="print" so it never blocks the first draw.
  var fontLink = document.querySelector('link[data-rw-fonts]');
  if (fontLink) {
    var enableFonts = function () { fontLink.media = 'all'; };
    if (fontLink.sheet) enableFonts();
    else fontLink.addEventListener('load', enableFonts);
  }

  // Runs before the bundle and does not depend on it. If the app has not
  // drawn after 8 seconds, show a loading screen; after 15 seconds, say the
  // network is slow and offer the retry link. A slow phone network now sees
  // a clear message instead of a black page.
  var SHOW_MS = 8000;
  var SLOW_MS = 15000;
  function show() {
    if (window.__rwBooted) return;
    var el = document.getElementById('rw-boot-fallback');
    if (!el || !el.hidden) return;
    el.hidden = false;
    setTimeout(function () {
      if (window.__rwBooted) return;
      var message = document.getElementById('rw-boot-message');
      if (message) message.textContent = 'The connection is slow. You can wait, or tap Retry.';
    }, SLOW_MS - SHOW_MS);
  }
  window.__rwBootGuard = { show: show };
  window.addEventListener('load', function () {
    setTimeout(show, SHOW_MS);
  });
  // The page itself may never finish loading on a stalled network, so the
  // timer also starts straight away.
  setTimeout(show, SHOW_MS + 2000);
  window.addEventListener('error', function (event) {
    var target = event && event.target;
    if (target && target.tagName === 'SCRIPT') show();
  }, true);
})();
