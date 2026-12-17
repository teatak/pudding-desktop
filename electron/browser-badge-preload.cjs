// Electron maps web badges to the whole application's icon, even when
// notifications are denied. Let sites update their own UI without changing it.
function isolateAppBadge() {
  const prototype = Object.getPrototypeOf(navigator);
  for (const method of ['setAppBadge', 'clearAppBadge']) {
    if (typeof prototype[method] === 'function') prototype[method] = async () => {};
  }
}

if (process.type === 'renderer' || process.type === 'service-worker') {
  require('electron').contextBridge.executeInMainWorld({func: isolateAppBadge});
} else {
  // The browser process also installs this function in sandboxed child frames.
  module.exports = {isolateAppBadge};
}
