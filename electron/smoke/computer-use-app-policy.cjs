// Run with the source Electron executable and a freshly built helper path.
// Isolated data, no input delivery, no permission prompts or real Pudding sessions.
const { app, BrowserWindow, desktopCapturer, systemPreferences } = require('electron');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ComputerUseHost } = require('../computer-use-host.cjs');

const [helper, role = 'host', parentDirectory] = process.argv.slice(2);
assert.ok(helper && path.isAbsolute(helper), 'provide an absolute helper executable path');
const directory = parentDirectory || fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-app-policy-smoke-'));
const dataPath = path.join(directory, role);
fs.mkdirSync(dataPath, { recursive: true });
app.setPath('userData', dataPath);
app.setPath('sessionData', dataPath);
// Closing the test window must not exit with status 0 before assertions and
// child cleanup determine the actual result.
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  if (role === 'target') {
    process.on('message', message => { if (message === 'quit') app.quit(); });
    process.on('disconnect', () => app.quit());
    process.send({ ready: true });
    return;
  }
  const client = new ComputerUseHost({ binaryPath: helper });
  let target;
  let win;
  const deadline = setTimeout(() => {
    target?.kill();
    void client.stop().finally(() => app.exit(1));
  }, 30000);
  let status = 0;
  try {
    assert.equal(systemPreferences.getMediaAccessStatus('screen'), 'granted', 'existing Electron screen permission required');
    assert.equal((await client.permissions()).screenRecording, true, 'existing helper screen permission required');
    target = spawn(process.execPath, [__filename, helper, 'target', directory], {
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    });
    const [ready] = await once(target, 'message');
    assert.equal(ready.ready, true);
    const inventory = await client.listApps();
    const own = inventory.apps.find(item => item.instances.some(instance => instance.pid === process.pid));
    assert.ok(own, 'host appears in native inventory');
    assert.ok(own.instances.some(instance => instance.pid === target.pid), 'same-bundle sibling is discovered');
    assert.equal(own.controllable, true, 'host must not veto independent siblings');
    await assert.rejects(client.useApp({ bundleID: own.bundleID, pid: process.pid }), { code: 'computer_action_blocked' });
    await assert.rejects(client.quitApp({ bundleID: own.bundleID, pid: process.pid }), { code: 'computer_action_blocked' });
    await assert.rejects(client.useApp({ bundleID: own.bundleID }), { code: 'computer_app_ambiguous' });
    const used = await client.useApp({ bundleID: own.bundleID, pid: target.pid });
    assert.equal(used.pid, target.pid);

    const title = `Pudding policy smoke ${process.pid}`;
    win = new BrowserWindow({ width: 280, height: 120, title, show: false });
    await win.loadURL('data:text/html,' + encodeURIComponent(`<title>${title}</title><p>App policy test; no input.</p>`));
    win.showInactive();
    let source;
    for (let attempt = 0; attempt < 20 && !source; attempt++) {
      source = (await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } }))
        .find(item => item.name === title);
      if (!source) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(source, 'own test window is discoverable');
    const params = { bundleID: own.bundleID, windowID: Number(source.id.split(':')[1]) };
    const output = path.join(directory, 'forbidden-self-capture.png');
    // Must reject the entire request before starting the activity stream or
    // collecting an image, not return success containing channel errors.
    await assert.rejects(client.observeCapture({ ...params, includeAccessibility: false, output }),
      { code: 'computer_action_blocked' });
    assert.equal(fs.existsSync(output), false);
    await assert.rejects(client.observe(params), { code: 'computer_action_blocked' });
    await assert.rejects(client.act({ ...params, elementID: 'not-an-element', action: 'press' }),
      { code: 'computer_action_blocked' });
    await assert.rejects(client.keyboard({ ...params, action: 'press_key', key: 'a' }),
      { code: 'computer_action_blocked' });
    await assert.rejects(client.request('reveal_window', { ...params, pid: process.pid }),
      { code: 'computer_action_blocked' });
    for (const pointer of [
      { action: 'click' }, { action: 'click', button: 'right' }, { action: 'click', clickCount: 2 },
      { action: 'drag', toX: 0.6, toY: 0.6 }, { action: 'scroll', deltaY: 10 },
    ]) {
      await assert.rejects(client.pointer({ ...params, ...pointer, x: 0.5, y: 0.5, delivery: 'background' }),
        { code: 'computer_action_blocked' });
    }
    console.log(JSON.stringify({ passed: true, hostPID: process.pid, siblingPID: target.pid,
      selectedSibling: used.pid, protectedWindow: params.windowID, directory }));
  } catch (error) {
    status = 1;
    console.error(error);
  } finally {
    await client.stop();
    win?.destroy();
    if (target?.connected) target.send('quit');
    if (target && target.exitCode === null) await once(target, 'exit');
    clearTimeout(deadline);
    app.exit(status);
  }
});
