// Run with Node in the logged-in Windows desktop. Uses real main.cjs + daemon,
// temporary profiles and a minimal renderer; no installed Store app is touched.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const cp = require('node:child_process');
const { promisify } = require('node:util');
const root = path.resolve(__dirname, '../..');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, description, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await check()) return; await wait(100); }
  throw new Error('Timed out: ' + description);
}
function alive(pid) { try { process.kill(pid, 0); return true; } catch (error) { if (error.code === 'ESRCH') return false; throw error; } }
async function send(hwnd, message, wParam) {
  const script = `Add-Type -Namespace PuddingStoreSmoke -Name User32 -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr SendMessageTimeoutW(IntPtr hwnd, uint msg, IntPtr wp, IntPtr lp, uint flags, uint timeout, out UIntPtr result);'
[UIntPtr]$result = [UIntPtr]::Zero
$sent = [PuddingStoreSmoke.User32]::SendMessageTimeoutW([IntPtr]::new(${hwnd}), ${message}, [IntPtr]::new(${wParam}), [IntPtr]::new(1), 2, 5000, [ref]$result)
if ($sent -eq [IntPtr]::Zero) { throw 'Message delivery failed' }
$result.ToUInt64()`;
  const result = await promisify(cp.execFile)('pwsh.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]);
  return Number(result.stdout.trim());
}
async function parent() {
  assert.equal(process.platform, 'win32');
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-store-exit-'));
  console.log('Store exit report: ' + output);
  const scenarios = ['visible', 'tray', 'unsaved', 'install-canceled', 'install-error', 'install-silent',
    'install-busy-child', 'install-late-root', 'install-late-child', 'handoff-late-child'];
  for (const scenario of scenarios) {
    const directory = path.join(output, scenario); fs.mkdirSync(directory);
    const server = http.createServer((_req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end('<!doctype html><title>Update exit acceptance</title><p>Isolated Pudding shutdown test</p>' + (scenario === 'unsaved' ? '<script>addEventListener("beforeunload",e=>e.preventDefault())</script>' : ''));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const probe = net.createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
    const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
    const log = fs.openSync(path.join(directory, 'electron.log'), 'w');
    const env = { ...process.env, PUDDING_HOME: path.join(directory, 'home'), PUDDING_ELECTRON_USER_DATA_DIR: path.join(directory, 'user-data'),
      PUDDING_DAEMON_ADDR: `127.0.0.1:${port}`, PUDDING_API_BASE: `http://127.0.0.1:${port}`,
      PUDDING_DEV_URL: `http://127.0.0.1:${server.address().port}`, PUDDING_DAEMON_BIN: path.join(root, 'bin', 'puddingd.exe'),
      PUDDING_DEV_REGISTER_OAUTH: '0', PUDDING_DISABLE_UPDATE_CHECK: '1', PUDDING_STORE_EXIT_OUTPUT: directory, PUDDING_STORE_EXIT_SCENARIO: scenario,
      PUDDING_THEME: scenario === 'install-canceled' ? 'dark' : 'light', PUDDING_LOCALE: 'zh-CN' };
    delete env.ELECTRON_RUN_AS_NODE; delete env.PUDDING_DEV_LAUNCHER;
    const child = cp.spawn(require(path.join(root, 'web/node_modules/electron')), [__filename, '--child'], { cwd: root, env, stdio: ['ignore', log, log] });
    let exitCode, exited = false;
    child.once('exit', code => { exited = true; exitCode = code; });
    let ready;
    try {
      const readyPath = path.join(directory, 'ready.json');
      await until(() => fs.existsSync(readyPath), 'desktop ready'); ready = JSON.parse(fs.readFileSync(readyPath));
      assert.equal(ready.pid, child.pid); assert.ok(alive(ready.daemonPID));
      if (scenario.startsWith('install-') || scenario.startsWith('handoff-')) {
        const recovered = path.join(directory, 'recovered.json');
        await until(() => {
          const failure = path.join(directory, 'failure.txt');
          if (fs.existsSync(failure)) throw new Error(fs.readFileSync(failure, 'utf8'));
          if (exited) throw new Error(`Recovery fixture exited early (${exitCode}); see ${directory}`);
          return fs.existsSync(recovered);
        }, 'blocked/canceled/rejected installation restores the app', 30000);
        const after = JSON.parse(fs.readFileSync(recovered));
        if (scenario.includes('-busy-') || scenario.includes('-late-')) {
          assert.equal(after.daemonPID, ready.daemonPID, 'busy preflight must retain the existing daemon');
        } else {
          assert.notEqual(after.daemonPID, ready.daemonPID);
          assert.equal(alive(ready.daemonPID), false);
        }
        assert.ok(alive(after.daemonPID));
        ready = after;
      }
      assert.equal(await send(ready.hwnd, 0x11, 0), 1, 'query accepts shutdown');
      await wait(200); assert.equal(exited, false); assert.ok(alive(ready.daemonPID));
      await send(ready.hwnd, 0x16, 0); await wait(200);
      assert.equal(exited, false, 'canceled shutdown keeps app alive'); assert.ok(alive(ready.daemonPID));
      if (scenario === 'tray') {
        await send(ready.hwnd, 0x10, 0); await until(() => fs.existsSync(path.join(directory, 'hidden')), 'window hides');
        assert.equal(exited, false); assert.ok(alive(ready.daemonPID));
      }
      await send(ready.hwnd, 0x16, 1);
      await until(() => exited, 'Electron exits after confirmed update'); assert.equal(exitCode, 0);
      await until(() => !alive(ready.daemonPID), 'daemon exits');
      const text = fs.readFileSync(path.join(directory, 'electron.log'), 'utf8');
      assert.match(text, /Windows confirmed session end/);
      assert.match(text, /managed daemon exited code=0 signal=null/);
      assert.match(text, /\[store-exit-smoke\] quit/);
      assert.ok(text.indexOf('managed daemon exited code=0') < text.indexOf('[store-exit-smoke] quit'));
      const listener = net.createServer(); await new Promise((resolve, reject) => { listener.once('error', reject); listener.listen(port, '127.0.0.1', resolve); });
      await new Promise(resolve => listener.close(resolve));
      console.log('PASS ' + scenario + ': query/cancel preserve daemon; confirmed update drains it before Electron exit');
    } finally {
      if (!exited) child.kill();
      if (ready && alive(ready.daemonPID)) await until(() => !alive(ready.daemonPID), 'test daemon cleanup').catch(() => {});
      await new Promise(resolve => server.close(resolve)); fs.closeSync(log);
    }
  }
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, scenarios }));
}
function child() {
  const { app, BrowserWindow, dialog } = require('electron');
  const scenario = process.env.PUDDING_STORE_EXIT_SCENARIO;
  const activityFixture = scenario.includes('-busy-') || scenario.includes('-late-');
  let activityStarted = scenario === 'install-busy-child', rootReads = 0, childReads = 0, busyDialogs = 0, confirmationDialogs = 0;
  let daemonPID, manager, recoveryStarted = false, installCalls = 0;
  if (activityFixture) {
    // Deterministic activity snapshots exercise the real shutdown boundary.
    // Daemon process, token, window lifecycle and all other HTTP calls are real.
    const originalFetch = global.fetch;
    global.fetch = async (url, options) => {
      let body;
      if (url === `${process.env.PUDDING_API_BASE}/sessions`) {
        rootReads++;
        body = { sessions: [{ id: 'fixture-root', running: activityStarted && scenario.endsWith('-root') }] };
      } else if (url === `${process.env.PUDDING_API_BASE}/sessions/fixture-root/children`) {
        childReads++;
        body = { children: activityStarted && scenario.endsWith('-child')
          ? [{ session: { id: 'fixture-child', running: true }, status: 'running' }] : [] };
      } else return originalFetch(url, options);
      assert.match(options.headers.Authorization, /^Bearer \S+$/);
      return Response.json(body);
    };
  }
  if (scenario.startsWith('install-') || scenario.startsWith('handoff-')) {
    // Replace Store operations, never main.cjs lifecycle or daemon startup.
    Object.defineProperty(process, 'windowsStore', { value: true });
    const updates = require('../windows-store-updates.cjs');
    updates.createStoreUpdates = () => ({ check: async () => true, download: async () => 'completed',
      downloadSilent: async () => 'requires-user',
      prepareInstall: async (owner, onProgress) => {
        // A child can start during the asynchronous Store readiness query too.
        if (scenario === 'install-late-child') activityStarted = true;
        const requiresConfirmation = scenario !== 'install-silent';
        const ownerWindow = BrowserWindow.getAllWindows().find(window => updates.windowOwner(window).hwnd === owner.hwnd);
        assert.equal(ownerWindow.isVisible(), false, 'checking Store policy must not open an update window');
        return { metadata: { packageFamily: 'Isolated.Smoke', installedVersion: '1.0.0.0', requiresConfirmation },
        commit: async () => {
          installCalls++;
          assert.ok(!daemonPID || !alive(daemonPID), 'old daemon must stop before Store installation');
          assert.equal(ownerWindow.isDestroyed(), false, 'native owner must survive main window close');
          assert.equal(ownerWindow.isVisible(), requiresConfirmation);
          if (!requiresConfirmation) {
            onProgress({ state: 'Deploying', percent: 90 });
            assert.equal(ownerWindow.isVisible(), false);
            return 'canceled';
          }
          await until(() => !ownerWindow.webContents.isLoading(), 'Store owner content loaded');
          const appearance = await ownerWindow.webContents.executeJavaScript(`(() => {
            const style = getComputedStyle(document.body);
            return { text: document.body.textContent, color: style.color, background: style.backgroundColor };
          })()`);
          assert.match(appearance.text, /更新已下载。请在 Windows 确认框中继续安装/);
          assert.equal(appearance.color, process.env.PUDDING_THEME === 'dark' ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)');
          assert.notEqual(appearance.background, appearance.color);
          await ownerWindow.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
          fs.writeFileSync(path.join(process.env.PUDDING_STORE_EXIT_OUTPUT, 'owner.png'), (await ownerWindow.webContents.capturePage()).toPNG());
          onProgress({ state: 'Downloading', percent: 80 });
          await until(async () => (await ownerWindow.webContents.executeJavaScript("document.getElementById('status').textContent")) === '等待 Windows 确认', 'download completion is not installation completion');
          onProgress({ state: 'Deploying', percent: 90 });
          await until(async () => (await ownerWindow.webContents.executeJavaScript("document.getElementById('percent').textContent")) === '50%', 'installation progress reaches real owner window');
          await ownerWindow.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
          fs.writeFileSync(path.join(process.env.PUDDING_STORE_EXIT_OUTPUT, 'installing.png'), (await ownerWindow.webContents.capturePage()).toPNG());
          onProgress({ state: 'Completed', percent: 100 });
          await until(async () => (await ownerWindow.webContents.executeJavaScript("document.getElementById('status').textContent")) === '等待 Windows 完成更新', 'package completion still waits for authoritative result');
          if (scenario === 'install-error') throw new Error('fixture: Store rejected installation');
          return 'canceled';
        }, dispose: async () => {} };
      }, open: async () => assert.fail('must not open the Store') });
    const updater = require('../update-manager.cjs'), OriginalManager = updater.UpdateManager;
    updater.UpdateManager = class extends OriginalManager {
      constructor(options) {
        super({ ...options, isPackaged: true, disabled: false, onError: error => {
          options.onError(error);
          if (error.message !== 'fixture: Store rejected installation') {
            fs.writeFileSync(path.join(process.env.PUDDING_STORE_EXIT_OUTPUT, 'failure.txt'), error.stack);
          }
        } });
        manager = this;
      }
    };
    dialog.showMessageBox = async (...args) => {
      const options = args.at(-1);
      if (options.type === 'warning') busyDialogs++;
      if (options.type === 'info') confirmationDialogs++;
      if (options.type === 'info' && scenario === 'handoff-late-child') activityStarted = true;
      return { response: 0 };
    };
  }
  const spawn = cp.spawn;
  cp.spawn = (...args) => { const result = spawn(...args); if (path.basename(args[0]).toLowerCase() === 'puddingd.exe') daemonPID = result.pid; return result; };
  app.on('browser-window-created', (_event, window) => {
    window.on('close', () => {
      // A task can start after the initial check while the main window closes.
      if (scenario === 'install-late-root' && window.webContents.getURL().startsWith(process.env.PUDDING_DEV_URL)) activityStarted = true;
    });
    window.on('hide', () => fs.writeFileSync(path.join(process.env.PUDDING_STORE_EXIT_OUTPUT, 'hidden'), 'yes'));
    window.webContents.once('did-finish-load', () => {
      if (!window.webContents.getURL().startsWith(process.env.PUDDING_DEV_URL)) return;
      const handle = window.getNativeWindowHandle();
      const snapshot = { pid: process.pid, daemonPID, hwnd: (handle.length === 8 ? handle.readBigUInt64LE() : BigInt(handle.readUInt32LE())).toString() };
      if (recoveryStarted) return;
      fs.writeFileSync(path.join(process.env.PUDDING_STORE_EXIT_OUTPUT, 'ready.json'), JSON.stringify(snapshot));
      if (manager) {
        recoveryStarted = true;
        void (async () => {
          await wait(300);
          await manager.check(false); await manager.download();
          if (scenario.startsWith('handoff-')) await manager.openStore();
          else await manager.install();
          assert.equal(confirmationDialogs, scenario.startsWith('handoff-') ? 1 : 0, 'in-app installation must not add a Pudding confirmation');
          assert.equal(installCalls, activityFixture ? 0 : 1, 'only idle preflight may reach Store installation');
          assert.equal(manager.getState().status, 'downloaded', 'canceled/rejected install remains retryable');
          if (activityFixture) {
            assert.equal(daemonPID, snapshot.daemonPID);
            assert.equal(busyDialogs, 1, 'busy activity must be reported');
            assert.ok(rootReads >= (scenario.includes('-late-') ? 2 : 1));
            assert.ok(childReads >= (scenario === 'install-late-root' ? 1 : rootReads));
          } else assert.notEqual(daemonPID, snapshot.daemonPID);
          const restored = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith(process.env.PUDDING_DEV_URL));
          assert.ok(restored);
          assert.equal(fs.existsSync(path.join(process.env.PUDDING_HOME, 'config', 'store-update.json')), false);
          const owner = require('../windows-store-updates.cjs').windowOwner(restored);
          fs.writeFileSync(path.join(process.env.PUDDING_STORE_EXIT_OUTPUT, 'recovered.json'), JSON.stringify({ pid: process.pid, daemonPID, hwnd: owner.hwnd, installCalls, rootReads, childReads, busyDialogs, confirmationDialogs }));
        })().catch(error => {
          console.error(error);
          const failure = path.join(process.env.PUDDING_STORE_EXIT_OUTPUT, 'failure.txt');
          if (!fs.existsSync(failure)) fs.writeFileSync(failure, error.stack);
          app.quit();
        });
      }
    });
  });
  app.on('quit', () => console.info('[store-exit-smoke] quit'));
  require('../main.cjs');
}
if (process.argv.includes('--child')) child();
else parent().catch(error => { console.error(error); process.exitCode = 1; });
