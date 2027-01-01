'use strict';

/**
 * `setInterval` for display-only refreshes: skipped while the page is hidden
 * (desktop minimized to the tray, a background browser tab), then run once as
 * soon as it is shown again. Pollers that raise notifications keep
 * `setInterval`, since those must work while hidden.
 * @param {Function} fn
 * @param {number} ms
 * @returns {Function} stop
 */
function visibleInterval (fn, ms) {
  const doc = typeof document !== 'undefined' ? document : null;
  let missed = false;
  const timer = setInterval(() => {
    if (doc && doc.hidden) missed = true;
    else fn();
  }, ms);
  const onChange = () => {
    if (doc.hidden || !missed) return;
    missed = false;
    fn();
  };
  const listens = !!(doc && typeof doc.addEventListener === 'function');
  if (listens) doc.addEventListener('visibilitychange', onChange);
  return function stop () {
    clearInterval(timer);
    if (listens) doc.removeEventListener('visibilitychange', onChange);
  };
}

module.exports = { visibleInterval };
