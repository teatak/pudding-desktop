const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { hasRunningUpdateWork } = require('../update-activity.cjs');
const { StartupLifecycle } = require('../startup-lifecycle.cjs');
const { UpdateManager } = require('../update-manager.cjs');
const { recoveryModel, createStartupRecovery } = require('../startup-recovery.cjs');
const main = fs.readFileSync(path.join(__dirname, '../main.cjs'), 'utf8');
const stopFunction = main.slice(main.indexOf('function stopManagedDaemonAndWait('), main.indexOf('function themeState()'));
const createWindow = main.slice(main.indexOf('function createMainWindow()'), main.indexOf('function bindEditContextMenu('));
const sessionEnd = main.slice(main.indexOf("function handleWindowsSessionEnd()"), main.indexOf("function createStoreUpdateWindow("));
const quitEvents = main.slice(main.indexOf('app.on("window-all-closed"'), main.indexOf('for (const signal of'));
const shutdownFunctions = main.slice(main.indexOf('async function stopDesktopResources()'), main.indexOf('function themeState()'));

test('managed daemon gets stdin EOF before any forced termination', async () => {
  const child = new EventEmitter();
  child.exitCode = null; child.signalCode = null;
  const calls = [];
  child.stdin = { end() { calls.push('stdin-end'); queueMicrotask(() => { child.exitCode = 0; child.emit('exit', 0); }); } };
  child.kill = signal => { calls.push(signal); queueMicrotask(() => { child.signalCode = signal; child.emit('exit', null, signal); }); };
  const context = { daemonProcess: child, setTimeout, clearTimeout };
  vm.runInNewContext(stopFunction, context);
  await context.stopManagedDaemonAndWait(20);
  assert.deepEqual(calls, ['stdin-end']);
});

test('the Windows sandbox keeps the normal daemon shutdown grace period', async () => {
  for (const [platform, arch, trial, expected] of [
    ['win32', 'x64', '1', 7_000],
    ['win32', 'x64', '0', 7_000],
    ['win32', 'arm64', '1', 7_000],
    ['darwin', 'x64', '1', 7_000],
  ]) {
    const child = new EventEmitter();
    child.exitCode = null;
    child.signalCode = null;
    child.stdin = { end() { queueMicrotask(() => { child.exitCode = 0; child.emit('exit', 0); }); } };
    const delays = [];
    const context = {
      daemonProcess: child, process: { platform, arch, env: { PUDDING_WINDOWS_COMMAND_SANDBOX: trial } },
      setTimeout: (_, ms) => delays.push(ms), clearTimeout() {},
    };
    vm.runInNewContext(stopFunction, context);
    await context.stopManagedDaemonAndWait();
    assert.deepEqual(delays, [expected]);
  }
});

function desktopLifecycle({ isPackaged = false, env = {} } = {}) {
  const calls = [];
  const child = new EventEmitter();
  child.exitCode = null; child.signalCode = null;
  child.stdin = { end() { calls.push('stdin-end'); } };
  child.kill = signal => assert.fail(`unexpected forced daemon termination: ${signal}`);
  const app = new EventEmitter();
  app.isPackaged = isPackaged;
  let exited = false;
  const event = () => ({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } });
  function finishQuit() {
    const e = event();
    app.emit('will-quit', e);
    if (!e.defaultPrevented) exited = true;
  }
  class Window extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = () => {};
      this.webContents.send = channel => calls.push(channel);
      this.destroyed = false;
    }
    setMenuBarVisibility() {}
    isDestroyed() { return this.destroyed; }
    isFullScreen() { return false; }
    hide() { calls.push('hide'); }
    close() {
      const e = event();
      this.emit('close', e);
      if (!e.defaultPrevented) queueMicrotask(() => {
        this.destroyed = true;
        this.emit('closed');
        finishQuit();
      });
    }
  }
  const stop = () => Promise.resolve();
  const context = {
    app, BrowserWindow: Window, process: { platform: 'win32', env }, path, __dirname,
    readWindowState: () => ({}), minWindowBounds: { width: 100, height: 100 },
    nativeAppName: () => 'Pudding', themeBackgroundColor: () => '#fff',
    mainWindowChrome: () => ({}), nativeTheme: {}, macTrafficLightPosition: {},
    bindEditContextMenu() {}, session: { fromPartition: () => ({}) }, widgetPartition: 'widget',
    bindWindowState() {}, bindShellState() {}, saveWindowState() {},
    hidesMainWindowOnClose: require('../window-chrome.cjs').hidesMainWindowOnClose,
    mainWindow: null, windowsSessionEnding: false, storeUpdateActive: false, storeUpdateClosing: false, quitting: false, shutdownComplete: false, shutdownPromise: null,
    daemonProcess: child, scheduledTaskNotifier: null, updateManager: { stop() {} },
    projectFileWatcher: { closeAll() {} }, computerUsePreview: { stop() {} },
    localMedia: require('../local-media.cjs').createLocalMedia(),
    remoteAccess: { stop }, browserBridgeServer: { stop }, widgetMCPBridge: { stop }, computerUseBridgeServer: { stop },
    computerUseHost: { stop }, pluginCredentialBridge: { stop }, setTimeout, clearTimeout, console,
  };
  context.startup = new StartupLifecycle({ start: async () => {}, cleanup: () => context.stopDesktopResources() });
  context.startup.state = 'ready';
  context.getMainWindow = () => context.mainWindow;
  app.quit = () => {
    calls.push('quit');
    app.emit('before-quit');
    if (context.mainWindow && !context.mainWindow.isDestroyed()) context.mainWindow.close();
    else finishQuit();
  };
  vm.runInNewContext(`${createWindow}\n${sessionEnd}\n${quitEvents}\n${shutdownFunctions}`, context);
  const window = context.createMainWindow();
  return {
    app, window, calls, context, exited: () => exited,
    finishDaemon() { child.exitCode = 0; child.emit('exit', 0); },
  };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test('only opted-in development smoke windows start hidden and unthrottled', () => {
  const env = { PUDDING_SMOKE_BACKGROUND: '1' };
  for (const [config, visible] of [[{}, true], [{ env }, false], [{ isPackaged: true, env }, true]]) {
    const { options } = desktopLifecycle(config).window;
    assert.equal(options.show, visible);
    assert.equal(options.webPreferences.backgroundThrottling, visible);
  }
});

test('Windows close still hides to the tray; a shutdown query alone does not stop the daemon', () => {
  const f = desktopLifecycle();
  f.window.emit('query-session-end', { reasons: ['close-app'], preventDefault() { assert.fail('must not veto the update'); } });
  f.window.close();
  assert.deepEqual(f.calls, ['pudding:desktop:window-closing', 'hide']);
  assert.equal(f.window.isDestroyed(), false);
  assert.equal(f.exited(), false);
});

test('confirmed Windows update requests quit immediately and waits for its daemon before exiting', async () => {
  const f = desktopLifecycle();
  try {
    f.window.emit('session-end', { reasons: ['close-app'] });
    assert.deepEqual(f.calls, ['quit'], 'session-end must start app.quit synchronously before Electron force-exits');
    assert.equal(f.context.quitting, true);
    await settle();
    assert.deepEqual(f.calls, ['quit', 'stdin-end']);
    assert.equal(f.exited(), false, 'the shell must stay alive until its daemon exits');
    const repeatedQuit = { preventDefault() {} };
    f.app.emit('will-quit', repeatedQuit);
    assert.equal(f.calls.filter(call => call === 'stdin-end').length, 1);
    f.finishDaemon();
    await settle();
    assert.equal(f.exited(), true);
    assert.deepEqual(f.calls, ['quit', 'stdin-end', 'quit']);
  } finally {
    f.finishDaemon();
    await settle();
  }
});

test('a failed remote shutdown still stops the managed daemon', async () => {
  const f = desktopLifecycle();
  f.context.remoteAccess.stop = async () => { throw new Error('remote shutdown failed'); };
  const stopping = f.context.stopDesktopResources();
  assert.ok(f.calls.includes('stdin-end'));
  f.finishDaemon();
  await assert.rejects(stopping, /remote shutdown failed/);
});

test('Windows forced termination targets the managed process tree rather than only its parent', async () => {
  const child = new EventEmitter(); child.pid = 1234; child.exitCode = null; child.signalCode = null;
  child.stdin = { end() {} }; child.kill = () => assert.fail('must not orphan children');
  const killer = new EventEmitter(); killer.exitCode = null;
  let spawned; const launched = new Promise(resolve => { spawned = resolve; });
  const context = { daemonProcess: child, process: { platform: 'win32', env: { SystemRoot: 'C:\\Windows' } }, path: path.win32, console,
    setTimeout, clearTimeout, spawn(file, args, options) {
      assert.equal(file, 'C:\\Windows\\System32\\taskkill.exe');
      assert.deepEqual(Array.from(args), ['/PID', '1234', '/T', '/F']); assert.equal(options.windowsHide, true);
      queueMicrotask(() => { child.exitCode = 1; child.emit('exit', 1); });
      spawned(); return killer;
    } };
  vm.runInNewContext(stopFunction, context);
  let stopped = false;
  const stopping = context.stopManagedDaemonAndWait(1).then(() => { stopped = true; });
  await launched; await settle();
  assert.equal(stopped, false, 'wait for descendant termination after the parent exits');
  killer.exitCode = 0; killer.emit('exit', 0);
  await stopping;
});

test('Windows timeout cleanup actually removes a managed descendant', { skip: process.platform !== 'win32' }, async () => {
  const { spawn } = require('node:child_process');
  const child = spawn(process.execPath, ['-e', `const {spawn}=require('node:child_process'); const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'}); console.log(c.pid); setInterval(()=>{},1000);`], { stdio: ['pipe', 'pipe', 'pipe'] });
  const descendant = await new Promise((resolve, reject) => { child.once('error', reject); child.stdout.once('data', bytes => resolve(Number(bytes.toString().trim()))); });
  const context = { daemonProcess: child, process, spawn, path, console, setTimeout, clearTimeout };
  vm.runInNewContext(stopFunction, context);
  try {
    await context.stopManagedDaemonAndWait(50);
    assert.throws(() => process.kill(descendant, 0), { code: 'ESRCH' });
  } finally {
    // Both PIDs belong exclusively to this fixture.
    try { process.kill(descendant); } catch {}
    if (child.exitCode === null) child.kill();
  }
});

const storePreflight = main.slice(main.indexOf('async function checkStoreShutdown('), main.indexOf('async function closeMainWindowForUpdate('));
function storePreflightFixture(status = 200, sessions = []) {
  const dialogs = [];
  const context = {
    startup: { state: 'ready' }, daemonAvailable: true, daemonProcess: null,
    apiBase: 'http://127.0.0.1:9678', readDaemonToken: async () => 'test-token', AbortSignal,
    fetch: async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:9678/sessions', 'daemon API routes have no /api prefix');
      assert.equal(options.headers.Authorization, 'Bearer test-token');
      return { ok: status === 200, status, json: async () => ({ sessions }) };
    },
    nativeMenuText: key => key,
    showUpdateMessage: async options => { dialogs.push(options); return { response: 0 }; },
  };
  context.hasRunningUpdateWork = options => hasRunningUpdateWork({ ...options, fetchImpl: context.fetch });
  context.startup.stop = () => context.stopDesktopResources();
  vm.runInNewContext(storePreflight, context);
  return { run: (handoff = false) => context.checkStoreShutdown(handoff), dialogs, context };
}
test('Store installation checks the authenticated daemon session route without a Pudding confirmation', async () => {
  const f = storePreflightFixture();
  assert.equal(await f.run(), true);
  assert.equal(f.dialogs.length, 0);
});
test('explicit Store handoff retains its Pudding confirmation', async () => {
  const f = storePreflightFixture();
  assert.equal(await f.run(true), true);
  assert.equal(f.dialogs.length, 1);
  assert.equal(f.dialogs[0].message, 'storeHandoffMessage');
});
test('a running conversation prevents Store installation', async () => {
  const f = storePreflightFixture(200, [{ id: 'busy', running: true }]);
  assert.equal(await f.run(), false);
  assert.equal(f.dialogs[0].message, 'storeUpdateBusyMessage');
});
test('an idle root with an active child prevents Store installation', async () => {
  const f = storePreflightFixture();
  f.context.fetch = async url => ({ ok: true, json: async () => url.endsWith('/children')
    ? { children: [{ session: { id: 'child', running: true }, status: 'running' }] }
    : { sessions: [{ id: 'root', running: false }] } });
  assert.equal(await f.run(), false);
  assert.equal(f.dialogs[0].message, 'storeUpdateBusyMessage');
});
test('Store preflight reports HTTP failures without authorizing installation', async () => {
  const f = storePreflightFixture(404);
  await assert.rejects(f.run(), /HTTP 404/);
  assert.equal(f.dialogs.length, 0);
});

const storePreparation = main.slice(main.indexOf('async function prepareStoreResources('), main.indexOf('async function restoreStoreResources('));
const storeHandoff = main.slice(main.indexOf('async function openStoreAndQuit('), main.indexOf('async function prepareForUpdateInstall('));

for (const kind of ['root', 'child', 'unreadable']) {
  for (const boundary of ['confirmation', 'window-close']) {
    test(`Store shutdown rechecks ${kind} work that appears during ${boundary}`, async () => {
      const f = storePreflightFixture();
      let changed = false;
      const calls = [];
      const change = () => { changed = true; };
      f.context.fetch = async url => ({ ok: !(changed && kind === 'unreadable'), status: 503,
        json: async () => url.endsWith('/children')
          ? { children: changed && kind === 'child' ? [{ session: { id: 'child', running: true }, status: 'running' }] : [] }
          : { sessions: [{ id: 'root', running: changed && kind === 'root' }] } });
      f.context.showUpdateMessage = async options => { f.dialogs.push(options); if (boundary === 'confirmation') change(); return { response: 0 }; };
      Object.assign(f.context, {
        closeMainWindowForUpdate: async () => { calls.push('close'); if (boundary === 'window-close') change(); return true; },
        showStoreUpdateMessage: async options => { f.dialogs.push(options); },
        updateManager: { stop: () => calls.push('stop-polling') },
        stopDesktopResources: async () => calls.push('stop-daemon'), shutdownPromise: null, shutdownComplete: false,
        createStoreUpdateWindow() {}, closeStoreUpdateWindow() {},
        restoreStoreResources: async () => calls.push('restore'), windowsSessionEnding: false,
        nativeStoreUpdates: { open: async () => calls.push('open-store') }, app: { quit: () => calls.push('quit') },
      });
      vm.runInNewContext(storePreparation + '\n' + storeHandoff, f.context);
      // Exercise the explicit Store handoff too: it shares installation's
      // shutdown boundary and must restore the window without touching services.
      if (kind === 'unreadable') await assert.rejects(f.context.openStoreAndQuit(), /HTTP 503/);
      else {
        assert.equal(await f.context.openStoreAndQuit(), false);
        assert.equal(f.dialogs.at(-1).message, 'storeUpdateBusyMessage');
      }
      assert.deepEqual(calls, ['close', 'restore']);
      assert.equal(f.context.shutdownPromise, null);
      assert.equal(f.context.shutdownComplete, false);
    });
  }
}

test('idle final preflight stops services only after the window closes and marks shutdown complete', async () => {
  const f = storePreflightFixture();
  const calls = [];
  Object.assign(f.context, {
    closeMainWindowForUpdate: async () => { calls.push('close'); return true; },
    updateManager: { stop: () => calls.push('stop-polling') },
    stopDesktopResources: async () => calls.push('stop-daemon'), shutdownPromise: null, shutdownComplete: false,
  });
  vm.runInNewContext(storePreparation, f.context);
  assert.equal(await f.context.prepareStoreResources(), true);
  assert.deepEqual(calls, ['close', 'stop-polling', 'stop-daemon']);
  assert.equal(f.context.shutdownComplete, true);
});

const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
for (const reason of ['binary missing', 'managed daemon exited', 'daemon readiness timeout']) {
  test(`Core failure (${reason}) retains update checking, download and installation`, async () => {
    const calls = [];
    const startup = new StartupLifecycle({
      start: async () => { throw new Error(reason); }, cleanup: async () => calls.push('cleanup'),
      onState: (state, error) => { if (state === 'failed') calls.push(error.message); },
    });
    const updater = new EventEmitter();
    updater.checkForUpdates = async () => { calls.push('check'); updater.emit('update-available', { version: '0.12.0' }); };
    updater.downloadUpdate = async () => { calls.push('download'); updater.emit('update-downloaded', { version: '0.12.0' }); };
    updater.quitAndInstall = () => { assert.equal(startup.state, 'stopped'); calls.push('install'); };
    const manager = new UpdateManager({ updater, isPackaged: true, beforeInstall: () => startup.stop() });
    try {
      manager.start();
      assert.equal(await startup.start(), false);
      assert.equal(startup.state, 'failed');
      assert.equal(manager.started, true);
      await manager.check(false);
      assert.equal(manager.getState().status, 'downloaded');
      assert.equal(calls.includes('install'), false, 'Core failure cannot trigger automatic installation');
      assert.equal(await manager.install(), true);
      assert.deepEqual(calls, ['cleanup', reason, 'check', 'download', 'cleanup', 'install']);
    } finally { manager.stop(); }
  });
}

test('startup retries serialize, recover successfully, and do not stop the updater', async () => {
  const gate = deferred(); let count = 0; let cleaned = 0;
  const startup = new StartupLifecycle({ start: async () => { if (++count === 1) throw new Error('first'); await gate.promise; }, cleanup: async () => { cleaned++; } });
  await startup.start();
  const retry = startup.start();
  assert.equal(startup.start(), retry);
  await settle(); assert.equal(count, 2);
  gate.resolve(); assert.equal(await retry, true);
  assert.equal(startup.state, 'ready'); assert.equal(cleaned, 1);
});

test('shutdown waits for late startup then cleans, without creating a window or restarting', async () => {
  const gate = deferred(); const calls = [];
  const startup = new StartupLifecycle({
    start: async signal => { calls.push('begin'); await gate.promise; signal.throwIfAborted(); calls.push('window'); },
    cleanup: async () => calls.push('cleanup'),
  });
  const starting = startup.start(); await settle();
  const stopping = startup.stop();
  assert.equal(startup.stop(), stopping);
  assert.equal(await startup.start(), false);
  assert.deepEqual(calls, ['begin']);
  gate.resolve(); await stopping;
  assert.equal(await starting, false);
  assert.deepEqual(calls, ['begin', 'cleanup']);
  assert.equal(startup.state, 'stopped');
  assert.equal(await startup.start(), false);
});

test('failed cleanup must succeed before retry can create new resources', async () => {
  let starts = 0; let cleanFails = true;
  const startup = new StartupLifecycle({ start: async () => { starts++; throw new Error('Core failed'); },
    cleanup: async () => { if (cleanFails) throw new Error('still alive'); } });
  await startup.start(); await startup.start(); assert.equal(starts, 1);
  await assert.rejects(startup.stop(), /still alive/);
  cleanFails = false;
  await startup.resume(); assert.equal(starts, 2);
});

test('Store recovery skips only a known failed and absent Core, not an attached or starting Core', async () => {
  const f = storePreflightFixture(503);
  f.context.startup.state = 'failed'; f.context.daemonAvailable = false;
  assert.equal(await f.run(), true);
  f.context.daemonAvailable = true;
  await assert.rejects(f.run(), /HTTP 503/);
  f.context.daemonAvailable = false; f.context.startup.state = 'starting';
  await assert.rejects(f.run(), /HTTP 503/);
  f.context.startup.state = 'failed'; f.context.daemonProcess = {};
  await assert.rejects(f.run(), /HTTP 503/);
});

const closeForUpdate = main.slice(main.indexOf('async function closeMainWindowForUpdate('), main.indexOf('async function prepareStoreResources('));
const prepareUpdate = main.slice(main.indexOf('async function prepareForUpdateInstall('), main.indexOf('async function stopDesktopResources('));
test('beforeunload veto preserves Core and updater; absent window can still install', async () => {
  const window = new EventEmitter(); window.webContents = new EventEmitter();
  window.close = () => window.webContents.emit('will-prevent-unload');
  const calls = [];
  const context = { getMainWindow: () => window, saveWindowState() {}, quitting: false, shutdownPromise: null, shutdownComplete: false,
    updateManager: { stop: () => calls.push('stop-updater') }, startup: { stop: async () => calls.push('stop-startup') } };
  vm.runInNewContext(closeForUpdate + '\n' + prepareUpdate, context);
  assert.equal(await context.prepareForUpdateInstall(), false);
  assert.equal(context.quitting, false); assert.deepEqual(calls, []);
  context.getMainWindow = () => null;
  assert.equal(await context.prepareForUpdateInstall(), true);
  assert.equal(context.shutdownComplete, true); assert.equal(context.quitting, true);
  assert.deepEqual(calls, ['stop-updater', 'stop-startup']);
});

test('recovery updates button state for download/install and localizes all supported languages', () => {
  const registry = require('../locales.json');
  const { nativeText } = require('../native-i18n.cjs');
  for (const locale of Object.keys(registry)) {
    const options = { locale, error: new Error('<script>failure</script>'), phase: 'failed', logsDir: 'logs', update: { status: 'downloaded', version: '1.0' } };
    const model = recoveryModel(options);
    assert.equal(model.updateDisabled, false); assert.equal(model.retryDisabled, false);
    assert.ok(model.detail.includes('<script>failure</script>'), 'renderer must use textContent, not HTML');
    assert.notEqual(model.hint, 'startupRecoveryHint'); assert.notEqual(model.retry, 'startupRetry');
    assert.equal(recoveryModel({ ...options, phase: 'starting' }).retryDisabled, true);
    assert.equal(recoveryModel({ ...options, update: { status: 'installing' } }).updateDisabled, true);
    for (const source of ['self','store']) {
      for (const downloadMode of ['automatic','manual']) {
        const downloading = recoveryModel({ ...options, update: { source, status: 'downloading', version: '1.0', percent: 37, downloadMode } });
        assert.equal(downloading.status, downloadMode === 'manual' ? '1.0 · 37%' : '1.0');
        assert.equal(downloading.updateDisabled, true);
      }
      const update = { source, status: 'downloaded' };
      assert.equal(recoveryModel({ ...options, update }).update, nativeText(locale, source === 'store' ? 'storeInstallUpdate' : 'restartToUpdate'));
      for (const status of ['preparing','installing']) {
        const pending = recoveryModel({ ...options, update: { source, status } });
        assert.equal(pending.updateDisabled, true);
        assert.equal(pending.update, nativeText(locale, source === 'self' ? 'restartingToUpdate' : status === 'preparing' ? 'storePreparingTitle' : 'storeInstallingTitle'));
      }
    }
  }
});

test('recovery IPC accepts only its own main frame and exposes only recovery actions', async () => {
  let invoke; const calls = [];
  const model = { title: 'recovery', retryDisabled: false, updateDisabled: false };
  class Window extends EventEmitter {
    constructor(options) { super(); this.options = options; this.webContents = new EventEmitter();
      this.webContents.mainFrame = {}; this.webContents.send = () => {}; this.webContents.setWindowOpenHandler = () => {}; }
    setMenuBarVisibility() {} loadFile() { return Promise.resolve(); } isDestroyed() { return false; }
  }
  const recovery = createStartupRecovery({ BrowserWindow: Window, ipcMain: { handle: (_name, handler) => { invoke = handler; } },
    getModel: () => model, actions: { update: async () => calls.push('update'), retry: async () => calls.push('retry') }, onError: assert.fail });
  const window = recovery.show();
  const sender = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
  await invoke(sender, 'update'); assert.deepEqual(calls, ['update']);
  model.retryDisabled = true; model.updateDisabled = true;
  await invoke(sender, 'retry'); await invoke(sender, 'update');
  assert.deepEqual(calls, ['update'], 'queued clicks respect the current lifecycle state');
  await assert.rejects(invoke({ ...sender, senderFrame: {} }, 'update'), /untrusted/);
  await assert.rejects(invoke({ ...sender, sender: {} }, 'update'), /untrusted/);
  await assert.rejects(invoke(sender, 'constructor'), /unknown/);
  await assert.rejects(invoke(sender, 'delete-files'), /unknown/);
  assert.equal(window.options.webPreferences.sandbox, true);
});

const startDesktopFunction = main.slice(main.indexOf('async function startDesktop('), main.indexOf('app.on("second-instance"'));
for (const boundary of ['bridges', 'daemon', 'remote', 'renderer']) {
  test(`production startup canceled during ${boundary} cannot continue or leave a window`, async () => {
    const gate = deferred(); const entered = deferred(); const calls = []; const signal = new AbortController();
    const pause = async point => { calls.push(point); if (point === boundary) { entered.resolve(); await gate.promise; } };
    const window = { destroyed: false, destroy() { this.destroyed = true; } };
    const context = {
      sessionsConfigured: true,
      browserBridgeServer: { start: async () => { await pause('bridges'); return {}; } }, computerUseBridgeServer: { start: async () => ({}) },
      ensureDaemon: async () => { await pause('daemon'); return 'token'; }, widgetMCPBridge: { start: async () => calls.push('widget') },
      remoteAccess: { resume: () => pause('remote') }, createMainWindow: () => { calls.push('window'); return window; }, createTray() {},
      loadRenderer: () => pause('renderer'), flushPendingOAuthReturnURLs: () => calls.push('oauth'), console,
    };
    vm.runInNewContext(startDesktopFunction, context);
    const attempt = context.startDesktop(signal.signal);
    await entered.promise; signal.abort(); gate.resolve();
    await assert.rejects(attempt, { name: 'AbortError' });
    assert.equal(calls.includes('oauth'), false);
    if (boundary === 'renderer') assert.equal(window.destroyed, true);
    else assert.equal(calls.includes('window'), false);
  });
}

test('production retry success loads the regular renderer and flushes pending returns once', async () => {
  const calls = []; const window = {};
  const context = {
    sessionsConfigured: true, browserBridgeServer: { start: async () => ({ name: 'browser' }) }, computerUseBridgeServer: { start: async () => ({ name: 'computer' }) },
    ensureDaemon: async (browser, computer) => { assert.equal(browser.name, 'browser'); assert.equal(computer.name, 'computer'); return 'token'; },
    widgetMCPBridge: { start: async () => calls.push('widget') }, remoteAccess: { resume: async () => calls.push('remote') },
    createMainWindow: () => window, createTray() {}, loadRenderer: async (owner, token) => { assert.equal(owner, window); assert.equal(token, 'token'); calls.push('renderer'); },
    flushPendingOAuthReturnURLs: () => calls.push('oauth'), console,
  };
  vm.runInNewContext(startDesktopFunction, context);
  await context.startDesktop(new AbortController().signal);
  assert.deepEqual(calls, ['widget', 'remote', 'renderer', 'oauth']);
});

test('a confirmed quit cannot be undone by an already waiting update recovery', async () => {
  const gate = deferred(); let starts = 0;
  const startup = new StartupLifecycle({ start: async () => { starts++; }, cleanup: () => gate.promise });
  await startup.start();
  const stopping = startup.stop();
  const recovery = startup.resume();
  startup.stop({ permanent: true });
  gate.resolve(); await stopping;
  assert.equal(await recovery, false);
  assert.equal(await startup.start(), false);
  assert.equal(starts, 1);
});

const interactiveUpdate = main.slice(main.indexOf('async function showInteractiveUpdateResult('), main.indexOf('function showSimulatedUpdateResult('));
test('quitting while the install-error dialog is open never restarts services or polling', async () => {
  const gate = deferred(); const entered = deferred(); const calls = [];
  const context = { windowsSessionEnding: false, storeUpdateClosing: false, quitRequested: false,
    updateManager: { getState: () => ({ source: 'self' }), start: () => calls.push('polling') },
    showUpdateMessage: () => { entered.resolve(); return gate.promise; }, nativeMenuText: key => key,
    startup: { resume: async () => calls.push('resume') }, getMainWindow: () => null, console };
  vm.runInNewContext(interactiveUpdate, context);
  const pending = context.showInteractiveUpdateResult({ kind: 'install-error', error: 'fixture' });
  await entered.promise;
  context.quitRequested = true; context.quitting = true;
  gate.resolve({ response: 0 }); await pending;
  assert.deepEqual(calls, []);
  assert.equal(context.quitting, true);
});

test('a native installer failure requests a fresh shell only after owned resources stop', async () => {
  const gate = deferred(); const calls = [];
  const context = { windowsSessionEnding: false, storeUpdateClosing: false, quitRequested: false,
    updateManager: { getState: () => ({ source: 'self' }), start: () => assert.fail('cannot reuse handed-off updater') },
    showUpdateMessage: async () => ({ response: 0 }), nativeMenuText: key => key,
    startup: { stop: options => { assert.equal(options.permanent, true); calls.push('stop'); return gate.promise; }, resume: () => assert.fail('cannot restart Core in this process') },
    app: { relaunch: () => calls.push('relaunch'), quit: () => calls.push('quit') }, console };
  vm.runInNewContext(interactiveUpdate, context);
  const pending = context.showInteractiveUpdateResult({ kind: 'install-error', restartRequired: true });
  await settle(); assert.deepEqual(calls, ['stop']);
  gate.resolve(); await pending;
  assert.deepEqual(calls, ['stop', 'relaunch', 'quit']);
});

test('closing recovery then reopening the app restores the recovery entry point', () => {
  const activation = main.slice(main.indexOf('function activateApplication()'), main.indexOf('async function refreshComputerUsePermissions()'));
  const secondInstance = main.slice(main.indexOf('app.on("second-instance"'), main.indexOf('function activateApplication()'));
  const app = new EventEmitter(); const calls = [];
  const context = { app, captureOAuthReturnArgs: () => calls.push('args'), refreshComputerUsePermissions() {},
    hasSingleInstanceLock: true, quitting: false, getMainWindow: () => null, startup: { state: 'failed', start: () => assert.fail('retry must be explicit') },
    startupRecovery: { getWindow: () => null, show: () => calls.push('recovery') } };
  vm.runInNewContext(activation + secondInstance, context);
  app.emit('second-instance', {}, []);
  assert.deepEqual(calls, ['args', 'recovery']);
});

const startManaged = main.slice(main.indexOf('async function startOrAttachDaemon('), main.indexOf('async function readUsableToken('));
test('a Core terminated by signal at the readiness boundary is not treated as ready', async () => {
  const child = new EventEmitter(); child.exitCode = null; child.signalCode = null;
  child.stdin = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
  const context = { pluginCredentialBridge: { start: async () => {} }, readUsableToken: async () => '',
    resolveDaemonBinary: () => '/fixture', console, devURL: 'http://fixture', repoRoot: '/fixture', daemonAddr: 'fixture',
    oauthReturnScheme: 'fixture', process: { env: {}, stdout: { write() {} }, stderr: { write() {} } },
    spawn: () => child, daemonProcess: null, daemonAvailable: false, AbortController, AbortSignal,
    waitForDaemon: async () => { child.signalCode = 'SIGTERM'; child.emit('exit', null, 'SIGTERM'); return 'token'; },
    stopManagedDaemonAndWait: async () => assert.fail('already exited'),
  };
  vm.runInNewContext(startManaged, context);
  await assert.rejects(context.startOrAttachDaemon({}, {}, new AbortController().signal), /SIGTERM/);
  assert.equal(context.daemonAvailable, false);
});
