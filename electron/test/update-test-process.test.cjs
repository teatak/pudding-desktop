const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {once} = require('node:events');
const net = require('node:net');
const {installUpdateTestGuard, launchGuardedApp, assertRuntimeSnapshot, daemonOwnsPort} = require('../../scripts/update-test-process.cjs');

function runtimeFixture() {
  const directory = path.join(os.tmpdir(), 'upgrade');
  const executable = path.join(directory, 'Pudding.app', 'Contents', 'MacOS', 'Pudding');
  const env = {PUDDING_HOME:path.join(directory, 'home'), PUDDING_ELECTRON_USER_DATA_DIR:path.join(directory, 'electron'), PUDDING_DAEMON_ADDR:'127.0.0.1:19670'};
  const expected = {pid:101, oldPID:100, executable, version:'0.5.0', env};
  const snapshot = {pid:101, executable, appPath:path.join(directory, 'Pudding.app', 'Contents', 'Resources', 'app.asar'), version:'0.5.0', ready:true,
    home:env.PUDDING_HOME, userData:env.PUDDING_ELECTRON_USER_DATA_DIR, daemonAddr:env.PUDDING_DAEMON_ADDR,
    protocolBlocked:true, automaticRelaunch:false, windows:['http://127.0.0.1:19670/?token=fixture'],
    daemon:{pid:102, executable:path.join(directory, 'puddingd'), home:env.PUDDING_HOME, args:['-addr','127.0.0.1:19670'], running:true}};
  return {expected, snapshot};
}

test('daemon verification checks actual listener ownership, not just requested arguments', {skip:process.platform !== 'darwin'}, async () => {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = `127.0.0.1:${server.address().port}`;
  try {
    assert.equal(daemonOwnsPort(process.pid, address), true);
    assert.equal(daemonOwnsPort(process.ppid, address), false);
  } finally { await new Promise(resolve => server.close(resolve)); }
  assert.equal(daemonOwnsPort(process.pid, address), false);
});

test('runtime acceptance requires a new live app, actual userData, managed daemon and isolated renderer', () => {
  const {expected, snapshot} = runtimeFixture();
  assert.equal(assertRuntimeSnapshot(snapshot, expected), true);
  for (const mutate of [
    value => { value.pid = 100; }, value => { value.version = '0.4.1'; },
    value => { value.executable = '/Applications/Pudding.app/Contents/MacOS/Pudding'; },
    value => { value.appPath = '/Applications/Pudding.app/Contents/Resources/app.asar'; },
    value => { value.home = '/Users/owner/.pudding'; }, value => { value.userData = '/Users/owner/Library/Application Support/Pudding'; },
    value => { value.daemonAddr = '127.0.0.1:9669'; }, value => { value.protocolBlocked = false; },
    value => { value.automaticRelaunch = true; }, value => { value.daemon.running = false; },
    value => { value.daemon.pid = undefined; }, value => { value.daemon.home = '/Users/owner/.pudding'; },
    value => { value.daemon.args = ['-addr', '127.0.0.1:9669']; },
  ]) {
    const bad = structuredClone(snapshot); mutate(bad);
    assert.throws(() => assertRuntimeSnapshot(bad, expected), undefined, String(mutate));
  }
  assert.throws(() => assertRuntimeSnapshot(snapshot, {...expected, oldPID:101}), /old process/);
  assert.equal(assertRuntimeSnapshot({...snapshot, ready:false}, expected), false);
  assert.equal(assertRuntimeSnapshot({...snapshot, daemon:undefined}, expected), false);
  assert.equal(assertRuntimeSnapshot({...snapshot, windows:['http://127.0.0.1:9669/']}, expected), false);
  assert.throws(() => assertRuntimeSnapshot(undefined, expected));
});

test('guard blocks the 0.4.1 registration path even though it ignores the environment switch', () => {
  const registered = [], native = {};
  const app = {isPackaged:true, isReady:() => false,
    setAsDefaultProtocolClient:scheme => {registered.push(scheme); return true;}, removeAsDefaultProtocolClient:() => true};
  const updater = {autoRunAppAfterInstall:true};
  const cp = {spawn:() => ({pid:123, exitCode:null, signalCode:null})};
  const context = {app, oauthReturnScheme:'pudding', console:{warn(){}},
    process:{platform:'darwin', defaultApp:false, env:{PUDDING_DEV_REGISTER_OAUTH:'0'}},
    require:name => {
      if (name === 'electron') return {app, autoUpdater:native, BrowserWindow:{getAllWindows:() => []}};
      if (name === 'electron-updater') return {autoUpdater:updater};
      if (name === 'node:child_process') return cp;
      if (name === 'node:path') return path;
      throw new Error(`unexpected module: ${name}`);
    },
  };
  // The released 0.4.1 packaged branch does not inspect PUDDING_DEV_REGISTER_OAUTH.
  const oldRegistration = `if (!(process.platform === 'darwin' && !app.isPackaged)) app.setAsDefaultProtocolClient(oauthReturnScheme);`;
  vm.runInNewContext(oldRegistration, context);
  assert.deepEqual(registered, ['pudding']);
  registered.length = 0;
  vm.runInNewContext(`(${installUpdateTestGuard.toString()})(require); ${oldRegistration}`, context);
  assert.deepEqual(registered, []);
  assert.equal(app.removeAsDefaultProtocolClient('pudding'), false);
  assert.equal(updater.autoRunAppAfterInstall, false);
  assert.throws(() => native.quitAndInstall(), /automatic relaunch is disabled/);
  assert.throws(() => Object.defineProperty(app, 'setAsDefaultProtocolClient', {value:() => true}));
  app.isReady = () => true;
  assert.throws(() => vm.runInNewContext(`(${installUpdateTestGuard.toString()})(require)`, context), /after app startup/);
});

test('real inspector pauses before entry, installs guard, and supplies fresh snapshots for both launches', {timeout:30000}, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-inspector-test-')));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const moduleDir = path.join(root, 'node_modules');
  for (const name of ['electron', 'electron-updater']) fs.mkdirSync(path.join(moduleDir, name), {recursive:true});
  // A Node fixture exercises real pause/resume and IPC without opening a GUI,
  // launching a daemon, changing system protocols or writing application data.
  fs.writeFileSync(path.join(moduleDir, 'electron', 'index.js'), `
    let ready = false;
    exports.app = {isReady:() => ready, getVersion:() => process.env.TEST_VERSION,
      getAppPath:() => '/fixture/app.asar', getPath:() => process.env.PUDDING_ELECTRON_USER_DATA_DIR,
      quit:() => process.exit(0),
      setAsDefaultProtocolClient:() => {throw new Error('real protocol mutation must not run');},
      removeAsDefaultProtocolClient:() => {throw new Error('real protocol mutation must not run');}};
    exports.BrowserWindow = {getAllWindows:() => []}; exports.autoUpdater = {};
    exports.ready = () => {ready = true;};
  `);
  fs.writeFileSync(path.join(moduleDir, 'electron-updater', 'index.js'), 'exports.autoUpdater = {autoRunAppAfterInstall:true};');
  const entry = path.join(root, 'main.cjs');
  fs.writeFileSync(entry, `const electron = require('electron');
    if (electron.app.setAsDefaultProtocolClient('pudding') !== false) throw new Error('guard absent');
    electron.ready(); setInterval(() => {}, 1000);
  `);
  const env = {...process.env, PUDDING_HOME:root, PUDDING_ELECTRON_USER_DATA_DIR:path.join(root, 'electron')};
  delete env.NODE_OPTIONS; delete env.ELECTRON_RUN_AS_NODE;
  const snapshots = [];
  for (const version of ['0.4.1','0.5.0']) {
    const app = await launchGuardedApp(process.execPath, {...env, TEST_VERSION:version}, {entryFile:entry, entryArgs:[entry]});
    try {
      const snapshot = await app.snapshot();
      assert.equal(snapshot.protocolBlocked, true);
      assert.equal(snapshot.automaticRelaunch, false);
      assert.equal(snapshot.version, version);
      assert.equal(snapshot.home, root);
      assert.equal(snapshot.pid, app.process.pid);
      snapshots.push(snapshot);
      const exited = once(app.process, 'exit', {signal:AbortSignal.timeout(5000)});
      exited.catch(() => {});
      await app.quit();
      await exited;
      assert.equal(app.process.exitCode, 0);
    } finally {
      app.disconnect();
      if (app.process.exitCode === null && app.process.signalCode === null) app.process.kill();
    }
  }
  assert.notEqual(snapshots[0].pid, snapshots[1].pid);
});

const electronExecutable = process.env.PUDDING_TEST_ELECTRON_EXECUTABLE;
test('Electron main entry is guarded before packaged-style protocol registration', {skip:!electronExecutable, timeout:30000}, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-electron-guard-')));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const updaterDir = path.join(root, 'node_modules', 'electron-updater');
  fs.mkdirSync(updaterDir, {recursive:true});
  fs.writeFileSync(path.join(updaterDir, 'index.js'), `module.exports = require(${JSON.stringify(require.resolve('electron-updater'))});`);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name:'pudding-upgrade-guard-fixture', version:'0.4.1', main:'main.cjs'}));
  fs.writeFileSync(path.join(root, 'main.cjs'), `
    const {app} = require('electron');
    app.setPath('userData', process.env.PUDDING_ELECTRON_USER_DATA_DIR);
    if (app.setAsDefaultProtocolClient('pudding') !== false) throw new Error('protocol guard absent');
    if (app.removeAsDefaultProtocolClient('pudding') !== false) throw new Error('protocol removal guard absent');
    app.whenReady().then(() => {setInterval(() => {}, 1000);});
  `);
  const env = {...process.env, PUDDING_HOME:root, PUDDING_ELECTRON_USER_DATA_DIR:path.join(root, 'electron')};
  delete env.NODE_OPTIONS; delete env.ELECTRON_RUN_AS_NODE;
  const app = await launchGuardedApp(electronExecutable, env, {entryFile:path.join(root, 'main.cjs'), entryArgs:[root]});
  try {
    let snapshot;
    for (let attempt = 0; attempt < 50; attempt++) {
      snapshot = await app.snapshot();
      if (snapshot.ready) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(snapshot.ready, true);
    assert.equal(snapshot.protocolBlocked, true);
    assert.equal(snapshot.automaticRelaunch, false);
    assert.equal(snapshot.userData, env.PUDDING_ELECTRON_USER_DATA_DIR);
    const exited = once(app.process, 'exit', {signal:AbortSignal.timeout(5000)});
    exited.catch(() => {});
    await app.quit();
    await exited;
    assert.equal(app.process.exitCode, 0);
  } finally {
    app.disconnect();
    if (app.process.exitCode === null && app.process.signalCode === null) app.process.kill();
  }
});
