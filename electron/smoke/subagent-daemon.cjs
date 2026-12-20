// Real source Electron + daemon + SQLite; loopback scripted model and disposable data.
require('../widget-protocol.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { app, BrowserWindow } = require('electron');
const repo = path.resolve(__dirname, '../..');
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-subagent-daemon-')));
const output = process.env.PUDDING_SUBAGENT_REPORT || fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-subagent-report-'));
fs.mkdirSync(output, { recursive: true });
process.env.PUDDING_HOME = home;
require('./background-shell.cjs')();
process.env.PUDDING_ELECTRON_USER_DATA_DIR = path.join(home, 'user-data');
process.env.PUDDING_DAEMON_BIN ||= path.join(repo, 'bin', process.platform === 'win32' ? 'puddingd.exe' : 'puddingd');
process.env.PUDDING_DEV_REGISTER_OAUTH = '0';
process.env.PUDDING_LOCALE = 'en';
delete process.env.PUDDING_DEV_URL;
delete process.env.PUDDING_API_BASE;
let window, apiBase, token, parent, target, provider, finished = false;
let modelCalls = 0, freshCalls = 0;
const checks = [], failures = [];
const q = JSON.stringify;
const js = source => window.webContents.executeJavaScript(source, true);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const frame = () => js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
const check = label => { checks.push(label); console.log('PASS ' + label); };
async function waitFor(predicate, label, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    assert.deepEqual(failures, [], 'scripted provider errors');
    if (await predicate()) return;
    await delay(40);
  }
  throw new Error('Timed out: ' + label);
}
async function api(route, method = 'GET', body) {
  const response = await fetch(apiBase + route, { method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const raw = await response.text();
  assert.ok(response.ok, `${method} ${route}: ${response.status} ${raw}`);
  return raw ? JSON.parse(raw) : undefined;
}
async function click(selector) {
  const point = await js(`(()=>{const e=document.querySelector(${q(selector)});if(!e)throw new Error('missing click target');e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return {x:Math.round(x),y:Math.round(y),hit:e.contains(document.elementFromPoint(x,y))}})()`);
  assert.ok(point.hit, 'native pointer can reach ' + selector);
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) window.webContents.sendInputEvent({ type, x: point.x, y: point.y, button: 'left', clickCount: 1 });
  await frame();
}
async function startProvider() {
  provider = http.createServer(async (request, response) => {
    try {
      let raw = ''; for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      assert.ok(++modelCalls <= 40, 'bounded scripted model calls');
      const lastUser = body.messages.findLastIndex(message => message.role === 'user');
      const input = JSON.stringify(body.messages[lastUser]);
      const phase = input?.match(/SUBAGENT_PARENT_(CREATE|RESET_AGAIN|RESET|FRESH)/)?.[1];
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (delta, finish) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      const call = (id, name, args) => send({ tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, 'tool_calls');
      if (!body.tools?.length) {
        send({ content: 'Subagent fixture title' }, 'stop');
      } else if (input?.includes('SUBAGENT_OLD_TASK')) {
        send({ content: 'SUBAGENT_OLD_RESULT' }, 'stop');
      } else if (input?.includes('SUBAGENT_FRESH_TASK')) {
        assert.ok(!raw.includes('SUBAGENT_OLD_TASK') && !raw.includes('SUBAGENT_OLD_RESULT'), 'new child provider context excludes old work');
        freshCalls++;
        send({ content: 'SUBAGENT_FRESH_RESULT' }, 'stop');
      } else if (phase) {
        const id = 'native-' + phase.toLowerCase();
        const hasResult = body.messages.slice(lastUser + 1).some(message => message.role === 'tool' && message.tool_call_id === id);
        if (hasResult) send({ content: 'Parent phase finished: ' + phase }, 'stop');
        else if (!body.tools.some(tool => tool.function.name === 'builtin_subagent_dispatch')) {
          call('load-' + id, 'builtin_plugin_load', { plugin_id: 'subagent' });
        } else if (phase === 'CREATE') {
          call(id, 'builtin_subagent_dispatch', { title: 'Fixture child', prompt: 'SUBAGENT_OLD_TASK' });
        } else if (phase === 'FRESH') {
          call(id, 'builtin_subagent_send', { session_id: target.session.id, expected_turn_id: target.latestTurnID, reset_context: true, prompt: 'SUBAGENT_FRESH_TASK' });
        } else {
          call(id, 'builtin_subagent_reset', { session_id: target.session.id, expected_turn_id: target.latestTurnID });
        }
      } else send({ content: 'Parent integrated available results' }, 'stop');
      response.end('data: [DONE]\n\n');
    } catch (error) { failures.push(error.stack); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
}
async function phase(name) {
  const submitted = await api(`/sessions/${parent.id}/submit`, 'POST', { clientMessageID: 'native-' + name, text: 'SUBAGENT_PARENT_' + name });
  await waitFor(async () => {
    const turn = await api(`/sessions/${parent.id}/turns/${submitted.turnID}`);
    assert.ok(!['failed', 'cancelled'].includes(turn.status), 'parent phase ' + turn.status);
    return turn.status === 'completed' && !(await api(`/sessions/${parent.id}`)).running;
  }, 'parent phase ' + name);
  await waitFor(async () => {
    const children = (await api(`/sessions/${parent.id}/children`)).children;
    if (children.length !== 1 || children[0].session.running || !children[0].resultCollected) return false;
    target = children[0]; return true;
  }, 'settled child and collected real result');
}
async function assertMaintenanceHasNoReceipt() {
  const messages = (await api(`/sessions/${target.session.id}/messages`)).messages;
  const resets = messages.filter(message => message.role === 'summary' && message.metadata?.subagent_reset?.version === 1);
  const parentMessages = (await api(`/sessions/${parent.id}/messages`)).messages;
  for (const reset of resets) assert.ok(!parentMessages.some(message => message.id === 'collaboration_result_' + reset.turnID), 'no task receipt for maintenance');
  return resets;
}
async function run() {
  const executable = process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : process.platform === 'win32' ? 'electron.exe' : 'electron';
  assert.equal(fs.realpathSync(process.execPath).toLowerCase(), fs.realpathSync(path.join(repo, 'web/node_modules/electron/dist', executable)).toLowerCase());
  assert.ok(fs.existsSync(process.env.PUDDING_DAEMON_BIN), 'build the pinned source daemon first');
  const reservation = http.createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  process.env.PUDDING_DAEMON_ADDR = `127.0.0.1:${reservation.address().port}`;
  apiBase = `http://${process.env.PUDDING_DAEMON_ADDR}`;
  await new Promise(resolve => reservation.close(resolve));
  require('../main.cjs');
  await waitFor(() => fs.existsSync(path.join(home, 'daemon.token')), 'isolated daemon token');
  token = fs.readFileSync(path.join(home, 'daemon.token'), 'utf8').trim();
  await waitFor(() => {
    window = BrowserWindow.getAllWindows().find(candidate => !candidate.isDestroyed() && candidate.webContents.getURL().startsWith(apiBase));
    return Boolean(window);
  }, 'production UI served by the real daemon');
  await waitFor(() => js('Boolean(document.querySelector("#root")?.childElementCount)'), 'React mounted');
  assert.equal((await fetch(apiBase + '/sessions')).status, 401, 'real API retains authentication');
  await startProvider();
  await api('/providers', 'POST', { id: 'subagent-native', displayName: 'Subagent native fixture', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'fixture', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
  parent = await api('/sessions', 'POST', { title: 'Subagent native acceptance', provider: 'subagent-native', model: 'fixture' });
  await api(`/sessions/${parent.id}`, 'PATCH', { activeMode: 'work', modeLease: 'session' });
  await phase('CREATE');
  const oldMessages = (await api(`/sessions/${target.session.id}/messages`)).messages;
  assert.ok(oldMessages.some(message => message.text.includes('SUBAGENT_OLD_RESULT')));
  await api(`/sessions/${parent.id}/children/${target.session.id}/archive`, 'POST');
  check('canonical subagent dispatch, real child execution, result collection and archive');
  const turnsBefore = (await api(`/sessions/${parent.id}/turns`)).turns.length;
  await phase('RESET');
  assert.equal(target.status, 'idle');
  assert.ok(target.archivedAt, 'standalone reset preserves archive');
  assert.equal((await assertMaintenanceHasNoReceipt()).length, 1);
  assert.equal((await api(`/sessions/${parent.id}/turns`)).turns.length, turnsBefore + 1, 'maintenance does not create a parent wake turn');
  check('standalone reset preserves archive and produces neither a task receipt nor a parent wake');
  await phase('FRESH');
  assert.ok(!target.archivedAt, 'atomic reset-and-send restores archive');
  assert.equal(freshCalls, 1, 'the new child task executes exactly once');
  assert.equal((await assertMaintenanceHasNoReceipt()).length, 2);
  const after = (await api(`/sessions/${target.session.id}/messages`)).messages;
  assert.deepEqual(after.slice(0, oldMessages.length), oldMessages, 'canonical old history is unchanged');
  assert.ok(after.some(message => message.text.includes('SUBAGENT_FRESH_RESULT')));
  check('atomic reset-and-send executes once with clean provider context and retains old canonical messages');
  const url = new URL(window.webContents.getURL());
  url.searchParams.set('session', target.session.id);
  await window.loadURL(url.toString());
  await waitFor(() => js('Boolean(document.querySelector("[data-subagent-context-reset] button"))'), 'real reset boundary in the production transcript');
  const button = '[data-subagent-context-reset] button';
  assert.equal(await js(`document.querySelector(${q(button)}).getAttribute('aria-expanded')`), 'false');
  assert.equal(await js('document.body.innerText.includes("SUBAGENT_OLD_TASK")'), false);
  await click(button);
  await waitFor(() => js('document.body.innerText.includes("SUBAGENT_OLD_TASK")'), 'native pointer expands real old history');
  await click(button);
  await waitFor(() => js('!document.body.innerText.includes("SUBAGENT_OLD_TASK")'), 'native pointer collapses old history');
  await click('textarea');
  window.webContents.insertText('PRESERVED_NATIVE_DRAFT');
  await waitFor(() => js('document.querySelector("textarea").value === "PRESERVED_NATIVE_DRAFT"'), 'native draft entry');
  await phase('RESET_AGAIN');
  const resets = await assertMaintenanceHasNoReceipt();
  assert.equal(resets.length, 3);
  await waitFor(() => js(`Boolean(document.querySelector('[data-subagent-context-reset="${resets.at(-1).id}"]'))`), 'live daemon reset reaches the open transcript');
  assert.equal(await js('document.body.innerText.includes("SUBAGENT_FRESH_TASK")'), false);
  assert.equal(await js('document.querySelector("textarea").value'), 'PRESERVED_NATIVE_DRAFT');
  fs.writeFileSync(path.join(output, 'reset-live.png'), (await window.webContents.capturePage()).toPNG());
  check('real Electron expands/collapses history and live subsequent reset preserves the draft');
  await new Promise(resolve => { window.webContents.once('did-finish-load', resolve); window.reload(); });
  await waitFor(() => js('Boolean(document.querySelector("[data-subagent-context-reset] button"))'), 'canonical boundary restored after renderer reload');
  await waitFor(() => js('document.querySelector("textarea")?.value === "PRESERVED_NATIVE_DRAFT"'), 'saved draft restored after renderer reload');
  assert.equal(await js('document.body.innerText.includes("SUBAGENT_OLD_TASK")'), false);
  assert.equal(await js('document.body.innerText.includes("SUBAGENT_FRESH_TASK")'), false);
  assert.equal(await js('document.querySelector("textarea").value'), 'PRESERVED_NATIVE_DRAFT');
  check('renderer reload retains collapsed reset history and the saved draft');
}
async function finish(error) {
  if (finished) return;
  finished = true; clearTimeout(watchdog);
  if (error) console.error(error);
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: !error, error: error?.stack, checks, failures, modelCalls, freshCalls, platform: process.platform, arch: process.arch, coreCommit: JSON.parse(fs.readFileSync(path.join(repo, 'core.lock.json'), 'utf8')).commit, fixture: 'source Electron + real daemon/SQLite + loopback scripted provider' }, null, 2));
  provider?.closeAllConnections(); provider?.close();
  app.exitCode = error ? 1 : 0;
  app.quit();
}
app.once('quit', () => {
  if (process.platform !== 'win32') fs.rmSync(home, { recursive: true, force: true });
  if (app.exitCode) app.exit(app.exitCode);
});
const watchdog = setTimeout(() => void finish(new Error('subagent daemon smoke timed out')), 180000);
run().then(() => finish(), finish);
