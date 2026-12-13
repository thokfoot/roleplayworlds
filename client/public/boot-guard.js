// Runs before the app bundle. If the bundle fails on a weak mobile network the
// page would stay black, so show a retry link instead of a blank screen.
(function () {
  var SHOW_AFTER_MS = 12000;

  function showFallback() {
    if (window.__rwBooted) return;
    var el = document.getElementById('rw-boot-fallback');
    if (el) el.hidden = false;
  }

  window.addEventListener('error', function (event) {
    var target = event && event.target;
    if (target && target.tagName === 'SCRIPT') showFallback();
  }, true);

  setTimeout(showFallback, SHOW_AFTER_MS);

  window.__rwBootGuard = { showFallback: showFallback };
})();
