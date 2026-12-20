require("../widget-protocol.cjs");
// Real Electron + external production UI + pinned daemon, with disposable data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { app, BrowserWindow } = require('electron');

const repo = path.resolve(__dirname, '../..');
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-split-smoke-')));
process.env.PUDDING_HOME = home;
require('./background-shell.cjs')();
process.env.PUDDING_ELECTRON_USER_DATA_DIR = path.join(home, 'user-data');
delete process.env.PUDDING_DEV_URL;
delete process.env.PUDDING_API_BASE;
const binary = path.join(repo, 'bin/puddingd');
const wrapper = path.join(home, 'mock-daemon');
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
fs.writeFileSync(wrapper, `#!/bin/sh\nexec ${quote(binary)} -mock "$@"\n`, { mode: 0o755 });
process.env.PUDDING_DAEMON_BIN = wrapper;
let exitCode = 0, finished = false, apiBase, token, window;
const timeout = setTimeout(() => finish(new Error('repository split smoke timed out')), 90_000);
app.once('quit', () => {
  fs.rmSync(home, { recursive: true, force: true });
  if (exitCode) app.exit(exitCode);
});
run().then(() => finish(), finish);

async function waitFor(predicate, label) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out: ${label}`);
}
async function api(route, method = 'GET', body) {
  const response = await fetch(apiBase + route, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.ok(response.ok, `${method} ${route}: ${response.status}`);
  const raw = await response.text();
  return raw ? JSON.parse(raw) : undefined;
}
async function run() {
  assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
  assert.ok(fs.existsSync(binary), 'run make desktop first');
  const reservation = http.createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  process.env.PUDDING_DAEMON_ADDR = `127.0.0.1:${reservation.address().port}`;
  await new Promise(resolve => reservation.close(resolve));
  apiBase = `http://${process.env.PUDDING_DAEMON_ADDR}`;
  require('../main.cjs');
  await waitFor(() => fs.existsSync(path.join(home, 'daemon.token')), 'daemon token');
  token = fs.readFileSync(path.join(home, 'daemon.token'), 'utf8').trim();
  await waitFor(() => {
    window = BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w.webContents.getURL().startsWith(apiBase));
    return Boolean(window);
  }, 'production UI from daemon origin');
  const js = source => window.webContents.executeJavaScript(source, true);
  await waitFor(() => js('Boolean(document.querySelector("#root")?.childElementCount)'), 'React mount');
  assert.equal(await require('../daemon-health.cjs').probePuddingDaemon(apiBase, token), true);
  await require('../daemon-health.cjs').requireDaemonUI(apiBase);
  assert.equal((await fetch(apiBase + '/sessions')).status, 401);
  assert.match(await (await fetch(apiBase + '/')).text(), /<div id="root"><\/div>/);
  assert.equal((await fetch(apiBase + '/assets/')).status, 404);
  console.info('PASS external UI, shared origin, protocol handshake and API authentication');

  // Mock replaces the provider client; request estimation still needs its wire protocol.
  await api('/providers', 'POST', {
    id: 'mock', displayName: 'Repository split mock', protocol: 'openai-compatible',
    baseURL: 'http://127.0.0.1:9/v1', models: [{ id: 'mock' }],
  });
  const session = await api('/sessions', 'POST', { title: 'Repository split smoke', provider: 'mock', model: 'mock' });
  const url = new URL(window.webContents.getURL());
  url.searchParams.set('session', session.id);
  await window.loadURL(url.toString());
  await waitFor(() => js('Boolean(document.querySelector("textarea"))'), 'session composer');
  const message = 'pudding repository split acceptance';
  const submitted = await api(`/sessions/${session.id}/submit`, 'POST', {
    clientMessageID: 'split-smoke-1', parts: [{ type: 'text', text: message }],
  });
  assert.ok(submitted.turnID, `submit starts a turn: ${JSON.stringify(submitted)}`);
  await waitFor(async () => {
    const turn = await api(`/sessions/${session.id}/turns/${submitted.turnID}`);
    if (turn.status === 'running') return false;
    assert.equal(turn.status, 'completed', `mock turn ${turn.id}: ${turn.error || turn.status}`);
    return true;
  }, 'mock turn completion');
  await waitFor(() => js(`document.body.innerText.includes(${JSON.stringify(message)})`), 'live transcript');
  const messages = (await api(`/sessions/${session.id}/messages`)).messages;
  assert.ok(messages.some(m => m.role === 'assistant'), 'canonical assistant message');
  await window.reload();
  await waitFor(() => js(`document.body.innerText.includes(${JSON.stringify(message)})`), 'restored transcript');
  console.info('PASS session submit, live transcript and canonical history after reload');
}
function finish(error) {
  if (finished) return;
  finished = true;
  clearTimeout(timeout);
  if (error) { exitCode = 1; console.error(error); }
  else console.info('PASS repository split desktop smoke');
  app.quit();
}
