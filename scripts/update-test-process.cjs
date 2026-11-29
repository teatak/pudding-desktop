// Main-process inspection for temporary upgrade-test apps only. The entry point
// stays paused until the guard is installed; failure never resumes an unguarded app.
const assert = require('node:assert/strict');
const {spawn, spawnSync} = require('node:child_process');
const path = require('node:path');
const {fileURLToPath} = require('node:url');

// Serialized into the paused CommonJS entry frame. Keep dependencies local.
function installUpdateTestGuard(require) {
  const {app, autoUpdater: nativeUpdater, BrowserWindow} = require('electron');
  if (app.isReady()) throw new Error('upgrade guard arrived after app startup');
  const block = () => false;
  for (const method of ['setAsDefaultProtocolClient', 'removeAsDefaultProtocolClient']) {
    Object.defineProperty(app, method, {value:block, writable:false, configurable:false});
  }
  const updater = require('electron-updater').autoUpdater;
  // Squirrel's relaunch environment is not under our control. Let it install on
  // quit, then have the runner launch the new version with the same isolation.
  Object.defineProperty(updater, 'autoRunAppAfterInstall', {value:false, writable:false, configurable:false});
  Object.defineProperty(nativeUpdater, 'quitAndInstall', {value:() => {
    throw new Error('native automatic relaunch is disabled in upgrade tests');
  }, writable:false, configurable:false});
  const cp = require('node:child_process');
  const originalSpawn = cp.spawn;
  let daemon;
  cp.spawn = function(command, args, options) {
    const child = originalSpawn.apply(this, arguments);
    if (require('node:path').basename(command) === 'puddingd') {
      daemon = {child, executable:command, args:[...args], home:options?.env?.PUDDING_HOME};
    }
    return child;
  };
  globalThis.__puddingUpgradeSnapshot = () => ({
    pid:process.pid, executable:process.execPath, version:app.getVersion(), appPath:app.getAppPath(),
    ready:app.isReady(), home:process.env.PUDDING_HOME, userData:app.getPath('userData'),
    daemonAddr:process.env.PUDDING_DAEMON_ADDR,
    protocolBlocked:app.setAsDefaultProtocolClient === block && app.removeAsDefaultProtocolClient === block,
    automaticRelaunch:updater.autoRunAppAfterInstall,
    windows:BrowserWindow.getAllWindows().map(window => window.webContents.getURL().split('?')[0]),
    daemon:daemon && {pid:daemon.child.pid, executable:daemon.executable, args:daemon.args,
      home:daemon.home, running:daemon.child.exitCode === null && daemon.child.signalCode === null},
  });
  globalThis.__puddingUpgradeQuit = () => app.quit();
  return {protocolBlocked:true, automaticRelaunch:false};
}

function checkedValue(result) {
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result?.value;
}

async function connectInspector(url) {
  const socket = new WebSocket(url);
  let sequence = 0;
  const pending = new Map(), events = new Map(), scripts = new Map();
  const request = (map, key, send) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { map.delete(key); reject(new Error(`inspector timeout: ${key}`)); }, 10000);
    map.set(key, {resolve, reject, timer});
    if (send) send();
  });
  const finish = (map, key, error, value) => {
    const item = map.get(key);
    if (!item) return;
    map.delete(key); clearTimeout(item.timer);
    error ? item.reject(new Error(error)) : item.resolve(value);
  };
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Debugger.scriptParsed') scripts.set(message.params.scriptId, message.params.url);
    if (message.id) finish(pending, message.id, message.error?.message, message.result);
    else finish(events, message.method, null, message.params);
  });
  socket.addEventListener('close', () => {
    for (const map of [pending, events]) for (const key of map.keys()) finish(map, key, 'inspector disconnected');
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.close(); reject(new Error('inspector connection timed out')); }, 10000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, {once:true});
    socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('inspector connection failed')); }, {once:true});
  });
  return {
    call(method, params = {}) {
      const id = ++sequence;
      return request(pending, id, () => socket.send(JSON.stringify({id, method, params})));
    },
    event:method => request(events, method),
    scriptURL:id => scripts.get(id),
    close:() => socket.close(),
  };
}

async function launchGuardedApp(executable, env, {entryFile, entryArgs = [], onSpawn = () => {}}) {
  assert.ok(path.isAbsolute(entryFile), 'exact app entry file is required');
  const child = spawn(executable, ['--inspect-brk=127.0.0.1:0', ...entryArgs], {env, stdio:['ignore', 'inherit', 'pipe']});
  onSpawn(child);
  let client;
  try {
    const url = await new Promise((resolve, reject) => {
      let tail = '';
      const timer = setTimeout(() => reject(new Error('app did not pause for the upgrade guard')), 10000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', () => { clearTimeout(timer); reject(new Error('app exited before the upgrade guard')); });
      child.stderr.on('data', chunk => {
        process.stderr.write(chunk);
        tail = (tail + chunk).slice(-8192);
        const match = tail.match(/Debugger listening on (ws:\/\/127\.0\.0\.1:\d+\/[^\s]+)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
    });
    client = await connectInspector(url);
    await client.call('Debugger.enable');
    const paused = client.event('Debugger.paused');
    // Attach a rejection handler immediately if the target disappears during setup.
    paused.catch(() => {});
    await client.call('Runtime.runIfWaitingForDebugger');
    let frame = (await paused).callFrames[0];
    const atEntry = () => {
      const url = client.scriptURL(frame.location.scriptId);
      return url && path.resolve(url.startsWith('file:') ? fileURLToPath(url) : url) === path.resolve(entryFile);
    };
    // Development Electron first pauses in default_app's ESM bootstrap, not
    // the requested CJS app. Stop at the exact app entry before installing.
    let breakpoint;
    if (!atEntry()) {
      breakpoint = await client.call('Debugger.setBreakpointByUrl', {
        lineNumber:0, urlRegex:entryFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$',
      });
      const entryPause = client.event('Debugger.paused');
      entryPause.catch(() => {});
      await client.call('Debugger.resume');
      frame = (await entryPause).callFrames[0];
      assert.ok(atEntry(), `debugger did not stop at the exact app entry: ${client.scriptURL(frame.location.scriptId)} (expected ${entryFile})`);
    }
    const installed = checkedValue(await client.call('Debugger.evaluateOnCallFrame', {
      callFrameId:frame.callFrameId,
      expression:`(${installUpdateTestGuard.toString()})(require)`, returnByValue:true,
    }));
    assert.deepEqual(installed, {protocolBlocked:true, automaticRelaunch:false});
    if (breakpoint) await client.call('Debugger.removeBreakpoint', {breakpointId:breakpoint.breakpointId});
    await client.call('Debugger.resume');
    return {process:child, disconnect:() => client.close(),
      snapshot:async () => checkedValue(await client.call('Runtime.evaluate', {
        expression:'globalThis.__puddingUpgradeSnapshot()', returnByValue:true,
      })),
      quit:async () => {
        // Receive acknowledgement before disconnecting; otherwise the WebSocket
        // close can overtake an unsent quit command. Quit on the next event turn.
        await client.call('Runtime.evaluate', {expression:'setImmediate(globalThis.__puddingUpgradeQuit); true', returnByValue:true});
        client.close();
      },
    };
  } catch (error) {
    client?.close();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    throw error;
  }
}

function assertRuntimeSnapshot(snapshot, expected) {
  assert.equal(snapshot.pid, expected.pid, 'unexpected app PID');
  assert.notEqual(snapshot.pid, expected.oldPID, 'old process cannot prove a successful restart');
  assert.equal(snapshot.version, expected.version, 'running app version differs from candidate');
  assert.equal(snapshot.executable, expected.executable, 'running app is not the temporary copy');
  assert.equal(snapshot.appPath, path.resolve(expected.executable, '..', '..', 'Resources', 'app.asar'), 'wrong app resources');
  assert.equal(snapshot.home, expected.env.PUDDING_HOME, 'app escaped the test home');
  if (!snapshot.ready) return false;
  assert.equal(snapshot.userData, expected.env.PUDDING_ELECTRON_USER_DATA_DIR, 'app escaped the test userData');
  assert.equal(snapshot.daemonAddr, expected.env.PUDDING_DAEMON_ADDR, 'app escaped the test port');
  assert.equal(snapshot.protocolBlocked, true, 'protocol registration guard is missing');
  assert.equal(snapshot.automaticRelaunch, false, 'native automatic relaunch must remain disabled');
  if (!snapshot.daemon) return false;
  assert.ok(Number.isInteger(snapshot.daemon.pid) && snapshot.daemon.pid > 0, 'missing managed daemon PID');
  assert.equal(snapshot.daemon.running, true, 'managed daemon is not running');
  assert.equal(snapshot.daemon.home, expected.env.PUDDING_HOME, 'managed daemon escaped the test home');
  const addressIndex = snapshot.daemon.args.indexOf('-addr');
  assert.ok(addressIndex >= 0, 'managed daemon address not explicit');
  assert.equal(snapshot.daemon.args[addressIndex + 1], expected.env.PUDDING_DAEMON_ADDR, 'managed daemon escaped the test port');
  const base = `http://${expected.env.PUDDING_DAEMON_ADDR}/`;
  return snapshot.windows.some(url => url.startsWith(base));
}

function daemonOwnsPort(pid, address) {
  assert.ok(Number.isInteger(pid) && pid > 0, 'invalid daemon PID');
  assert.match(address, /^127\.0\.0\.1:\d+$/, 'test daemon must use loopback');
  const result = spawnSync('/usr/sbin/lsof', ['-nP', '-a', '-p', String(pid), `-iTCP@${address}`, '-sTCP:LISTEN', '-Fp'], {encoding:'utf8'});
  if (result.error || ![0, 1].includes(result.status)) throw new Error('unable to verify daemon listener ownership');
  return result.status === 0 && result.stdout.split('\n').includes(`p${pid}`);
}

module.exports = {installUpdateTestGuard, launchGuardedApp, assertRuntimeSnapshot, daemonOwnsPort};
