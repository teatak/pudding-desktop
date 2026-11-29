// Run with source Electron. Real production main/preload/local HTML and lifecycle;
// fake only the updater transport/installer. No downloads, installation or real data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const net = require('node:net');
const childProcesses = require('node:child_process');
const { EventEmitter } = require('node:events');
const electron = require('electron');
const { app, BrowserWindow } = electron;
const { UpdateManager } = require('../update-manager.cjs');
const mode = process.argv[2] || 'exit';
assert.ok(['exit', 'timeout', 'cancel-startup', 'install-failure', 'normal', 'normal-quit', 'recover-success'].includes(mode));
const realCore = process.env.PUDDING_STARTUP_SMOKE_CORE;
if (['normal', 'normal-quit', 'recover-success'].includes(mode)) {
  assert.ok(realCore && path.isAbsolute(realCore) && fs.statSync(realCore).isFile(), 'set PUDDING_STARTUP_SMOKE_CORE to a built Core binary');
}
const home = fs.mkdtempSync(path.join(os.tmpdir(), `pudding-startup-${mode}-`));
const calls = [];
const ownedChildren = [];
let quittingExpected = false;
// Never relaunch a second real app from a fixture.
app.relaunch = () => calls.push('relaunch');
const windows = new Set();
app.on('browser-window-created', (_event, window) => {
  windows.add(window);
  window.once('closed', () => windows.delete(window));
  window.webContents.on('did-fail-load', (_event, code, description, url) => console.error('SMOKE_LOAD_FAILED', code, description, url));
  window.webContents.on('did-finish-load', () => console.info('SMOKE_PAGE_LOADED', window.webContents.getURL()));
  window.webContents.on('preload-error', (_event, file, error) => finish(error));
});
let manager;
let failure;
let finished = false;
const deadline = setTimeout(() => finish(new Error('startup recovery smoke timed out')), 45000);
process.on('uncaughtException', finish);
process.on('unhandledRejection', finish);

// Keep windows real/rendered but invisible: this smoke does not take user focus.
function HiddenWindow(options) {
  const window = new BrowserWindow({ ...options, show: false });
  window.show = () => {}; window.focus = () => {};
  return window;
}
for (const method of ['getAllWindows', 'getFocusedWindow', 'fromWebContents']) HiddenWindow[method] = BrowserWindow[method].bind(BrowserWindow);
const updater = new EventEmitter();
const nativeUpdater = new EventEmitter();
updater.checkForUpdates = async () => { calls.push('check'); updater.emit('update-available', { version: '99.0.0' }); };
updater.downloadUpdate = async () => {
  calls.push('download'); updater.emit('download-progress', { percent: 50 }); updater.emit('update-downloaded', { version: '99.0.0' });
  assert.equal(manager.getState().status, 'downloading', 'ZIP alone is not an install-ready native update');
  nativeUpdater.emit('update-downloaded');
};
updater.quitAndInstall = () => {
  assert.ok(ownedChildren.every(child => child.exitCode !== null || child.signalCode !== null), 'Core must stop before installer handoff');
  calls.push('install');
  if (mode === 'install-failure' && calls.filter(call => call === 'install').length === 1) throw new Error('fixture-install-failed');
};

async function run() {
  const reservation = net.createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const fixture = path.join(home, 'daemon-fixture');
  fs.writeFileSync(fixture, ['exit', 'install-failure', 'recover-success'].includes(mode) ? '#!/bin/sh\necho fixture-Core-failed >&2\nexit 1\n' : '#!/bin/sh\nwhile read -r line; do :; done\n', { mode: 0o700 });
  Object.assign(process.env, { PUDDING_HOME: path.join(home, 'core'), PUDDING_ELECTRON_USER_DATA_DIR: path.join(home, 'user-data'),
    PUDDING_DAEMON_BIN: mode.startsWith('normal') ? realCore : fixture, PUDDING_DAEMON_ADDR: `127.0.0.1:${port}`, PUDDING_API_BASE: `http://127.0.0.1:${port}`,
    PUDDING_DEV_REGISTER_OAUTH: '0', PUDDING_DISABLE_UPDATE_CHECK: '0', PUDDING_UPDATE_TEST_STATE: '', PUDDING_DEV_URL: '' });
  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (parent?.filename === path.resolve(__dirname, '../main.cjs')) {
      if (request === 'electron') return { ...electron, autoUpdater: nativeUpdater, BrowserWindow: HiddenWindow,
        dialog: { ...electron.dialog, showMessageBox: async () => ({ response: 0 }) },
      };
      if (request === 'electron-updater') return { autoUpdater: updater };
      if (request === 'node:child_process') return { ...childProcesses, spawn: (...args) => {
        const child = childProcesses.spawn(...args);
        if (args[1]?.includes('-addr')) ownedChildren.push(child);
        return child;
      } };
      if (request === './update-manager.cjs') return { ...originalLoad.call(this, request, parent, isMain), UpdateManager: class extends UpdateManager {
        constructor(options) { super({ ...options, updater, isPackaged: true, disabled: false, initialDelayMs: 25 }); manager = this; }
      } };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try { require('../main.cjs'); } finally { Module._load = originalLoad; }
  await app.whenReady();
  if (mode.startsWith('normal')) return healthyFlow();
  if (mode === 'cancel-startup') {
    await until(() => manager.getState().status === 'downloaded');
    assert.equal(windows.size, 0);
    assert.deepEqual(calls, ['check', 'download']);
    assert.equal(await manager.install(), true);
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.equal(windows.size, 0, 'canceled startup cannot open main/recovery windows');
    assert.equal(manager.started, false);
    console.info('STARTUP_RECOVERY_SMOKE_OK', JSON.stringify({ mode, home, calls }));
    return;
  }
  const window = await until(() => [...windows].find(w => w.webContents.getURL().endsWith('/startup-recovery.html')));
  await until(async () => window.webContents.executeJavaScript("document.querySelector('[data-action=retry]')?.textContent"));
  assert.equal(manager.started, true);
  assert.ok(calls.includes('check'), 'updater started independently, before Core failure');
  const detail = await window.webContents.executeJavaScript('document.getElementById("detail").textContent');
  assert.match(detail, mode === 'timeout' ? /daemon did not become ready/ : /fixture-Core-failed/);
  assert.equal(window.isVisible(), false);
  const image = await window.webContents.capturePage();
  fs.writeFileSync(path.join(home, 'recovery.png'), image.toPNG());
  if (mode === 'recover-success') {
    process.env.PUDDING_DAEMON_BIN = realCore;
    await window.webContents.executeJavaScript('document.getElementById("retry").click()');
    await healthyFlow();
    return;
  }
  if (mode === 'exit') {
    await window.webContents.executeJavaScript('document.getElementById("retry").click()');
    await until(async () => !(await window.webContents.executeJavaScript('document.getElementById("retry").disabled')));
    assert.equal(windows.size, 1, 'retry keeps one recovery window');
  }
  await until(() => manager.getState().status === 'downloaded');
  assert.deepEqual(calls, ['check', 'download'], 'Core failure leaves the downloaded update pending for user action');
  if (mode === 'install-failure') expectQuit(['check', 'download', 'install', 'relaunch']);
  await window.webContents.executeJavaScript('document.getElementById("update").click()');
  if (mode === 'install-failure') return new Promise(() => {}); // app.quit ends the process after assertions below.
  await until(() => calls.includes('install'));
  assert.equal(manager.started, false);
  assert.deepEqual(calls, ['check', 'download', 'install']);
  console.info('STARTUP_RECOVERY_SMOKE_OK', JSON.stringify({ mode, home, calls, visible: window.isVisible() }));
}

async function healthyFlow() {
  const window = await until(() => [...windows].find(w => w.webContents.getURL().startsWith(process.env.PUDDING_API_BASE)));
  await until(() => window.webContents.executeJavaScript('Boolean(document.querySelector("#root")?.childElementCount && window.puddingElectronDesktop)'));
  await until(() => manager.getState().status === 'downloaded');
  const update = await window.webContents.executeJavaScript('window.puddingElectronDesktop.getUpdateState()');
  assert.equal(update.status, 'downloaded', 'normal renderer can reach trusted update IPC');
  assert.deepEqual(calls, ['check', 'download'], 'normal idle startup does not automatically install');
  assert.equal(windows.size, 1, 'successful startup has no lingering recovery window');
  assert.equal(window.isVisible(), false);
  assert.ok(ownedChildren.at(-1).pid && ownedChildren.at(-1).exitCode === null);
  window.close();
  assert.equal(window.isDestroyed(), false, 'ordinary close retains the main window');
  app.emit('second-instance', {}, []);
  assert.equal(windows.size, 1);
  if (mode === 'normal-quit') {
    await window.webContents.executeJavaScript('window.onbeforeunload = () => false; void 0');
    const prevented = new Promise(resolve => window.webContents.once('will-prevent-unload', resolve));
    app.quit(); await prevented;
    assert.equal(window.isDestroyed(), false, 'canceled quit preserves the normal window');
    assert.equal(manager.started, true);
    assert.equal(ownedChildren.at(-1).exitCode, null);
    await window.webContents.executeJavaScript('window.onbeforeunload = null');
  }
  if (mode === 'normal') {
    await window.webContents.executeJavaScript('window.onbeforeunload = () => false; void 0');
    assert.equal(await manager.install(), false, 'beforeunload can cancel update');
    assert.equal(manager.started, true);
    assert.equal(ownedChildren.at(-1).exitCode, null);
    assert.equal(window.isDestroyed(), false);
    await window.webContents.executeJavaScript('window.onbeforeunload = null');
    assert.equal(await manager.install(), true);
    assert.equal(window.isDestroyed(), true);
  }
  expectQuit(mode === 'normal' ? ['check', 'download', 'install'] : ['check', 'download']);
  app.quit();
  return new Promise(() => {});
}

function expectQuit(expectedCalls) {
  quittingExpected = true;
  app.once('quit', () => {
    try {
      assert.equal(manager.started, false);
      assert.ok(ownedChildren.length > 0);
      assert.ok(ownedChildren.every(child => child.exitCode !== null || child.signalCode !== null));
      assert.equal(windows.size, 0);
      assert.deepEqual(calls, expectedCalls);
      clearTimeout(deadline);
      console.info('STARTUP_RECOVERY_SMOKE_OK', JSON.stringify({ mode, home, calls, ownedChildren: ownedChildren.length, quit: true }));
    } catch (error) { console.error('STARTUP_RECOVERY_SMOKE_FAILED', home, error); app.exit(1); }
  });
}

async function until(predicate) {
  for (let i = 0; i < 400; i++) { const result = await predicate(); if (result) return result; await new Promise(resolve => setTimeout(resolve, 50)); }
  throw new Error('condition not reached');
}
function finish(error) {
  if (finished) return;
  finished = true;
  if (error) { failure = error; console.error('STARTUP_RECOVERY_SMOKE_FAILED', home, error); }
  clearTimeout(deadline);
  if (failure) for (const child of ownedChildren) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  if (!failure && quittingExpected) return;
  app.exit(failure ? 1 : 0);
}
void run().then(() => finish(), finish);
