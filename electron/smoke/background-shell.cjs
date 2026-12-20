const { app } = require('electron');

// Configure before Electron becomes ready. Hiding the first window alone
// doesn't prevent macOS from activating the app during startup.
module.exports = function configureSmokeShell({ show = false, nativeFocus = false } = {}) {
  process.env.PUDDING_SMOKE_BACKGROUND = show ? '0' : '1';
  if (!show && !nativeFocus && process.platform === 'darwin') {
    app.setActivationPolicy('prohibited');
  }
};
