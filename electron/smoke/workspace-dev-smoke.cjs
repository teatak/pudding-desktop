require('./content-smoke-compat.cjs').normalizeContentSmokeEnvironment(process.env);
require("../widget-protocol.cjs");
// Exercise the real desktop shell, renderer and daemon with disposable data.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow, webContents, dialog } = require("electron");
const notificationRecorder = ['question-notifications', 'background-notifications', 'assistant-activity'].includes(process.env.PUDDING_SMOKE_SCENARIO)
  ? require('./question-notifications.cjs').observe() : undefined;
// Hidden windows qualify for background delivery. Keep fixture results out of
// the user's notification center and Dock, including during test setup.
if (!notificationRecorder) require('../background-notifications.cjs').deliverNotification = () => {};

const repo = path.resolve(__dirname, "../..");
const widgetScenario = require("./widget-scenarios.cjs")[process.env.PUDDING_SMOKE_SCENARIO];
if (process.env.PUDDING_SMOKE_SCENARIO === 'widget-clipboard') require('./widget-clipboard.cjs').install();
if (process.env.PUDDING_SMOKE_SCENARIO === 'widget-system-notifications') require('./widget-system-notifications.cjs').install();
if (['computer-app-grants', 'approval-failures'].includes(process.env.PUDDING_SMOKE_SCENARIO)) {
  require('./computer-app-grants.cjs').installHostFixture();
}
const windowsScenarios = ['windows-mvp', 'windows-project', 'windows-chrome', 'windows-about', 'windows-widget', 'windows-tray'];
const scenario = process.env.PUDDING_SMOKE_SCENARIO;
require('./background-shell.cjs')({
  // Native menus, captions and the tray require a visible owner window.
  show: ['application-zoom', 'windows-chrome', 'windows-about', 'windows-tray'].includes(scenario),
  // These tests start hidden and activate only for real OS input or focus changes.
  nativeFocus: Boolean(notificationRecorder) || [
    'native-ime', 'native-chrome', 'studio-workspace', 'studio-floating-layers', 'floating-baseline', 'split-focus',
  ].includes(scenario),
});
const restoreHome = process.env.PUDDING_SMOKE_RESTORE_HOME;
if (restoreHome) {
  assert.ok(['windows-widget','widget-pages','session-restart'].includes(process.env.PUDDING_SMOKE_SCENARIO));
  assert.equal(path.dirname(path.resolve(restoreHome)).toLowerCase(), fs.realpathSync(os.tmpdir()).toLowerCase());
  assert.match(path.basename(restoreHome), /^pudding-workspace-smoke-[a-zA-Z0-9]+$/);
}
const home = fs.realpathSync(restoreHome || fs.mkdtempSync(path.join(os.tmpdir(), "pudding-workspace-smoke-")));
const reportDir = process.env.PUDDING_SMOKE_OUTPUT || path.join(os.tmpdir(), "pudding-workspace-smoke-results");
fs.mkdirSync(reportDir, { recursive: true });
process.env.PUDDING_HOME = home;
process.env.PUDDING_ELECTRON_USER_DATA_DIR = path.join(home, "user-data");
if (process.env.PUDDING_SMOKE_SCENARIO === 'computer-use-live') require('./computer-use-live.cjs').install(home);
// Configure Chromium's disk paths before app readiness, which can happen while
// the asynchronous Vite bootstrap runs. Changing userData later is too late for
// the network service's sandbox grants and makes cookies silently memory-only.
fs.mkdirSync(process.env.PUDDING_ELECTRON_USER_DATA_DIR, { recursive: true });
app.setPath("userData", process.env.PUDDING_ELECTRON_USER_DATA_DIR);
process.env.PUDDING_DAEMON_BIN ||= path.join(repo, "bin", process.platform === 'win32' ? 'puddingd.exe' : 'puddingd');
process.env.PUDDING_DEV_REGISTER_OAUTH = '0';
if (['project-markdown', 'project-recovery', 'project-create-file'].includes(process.env.PUDDING_SMOKE_SCENARIO) || (widgetScenario?.mockDaemon || ['session-restart', 'assistant-delete', 'assistant-workspace', 'assistant-setup', 'assistant-halloween', 'conversation-feedback', 'transcript-selection', 'floating-baseline', 'studio-workspace', 'library-search', 'batch-close', 'canvas-migration', 'studio-appearance', 'studio-archive', 'studio', 'catalog-preview', 'extension-compatibility', 'pocket-studio-layout', 'pocket-studio-files', 'conversation-restore', 'conversation-resize', 'conversation-markdown-resize', 'workspace-collapse', 'split-focus', 'native-ime', 'computer-preview', 'project-activity', 'markdown-links', 'chat-image-links', 'browser-local-navigation', 'browser-tab-sizing', 'browser-screenshot', 'browser-link-loading', 'overview'].includes(process.env.PUDDING_SMOKE_SCENARIO))) {
  const wrapper = path.join(home, "mock-daemon");
  const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
  fs.writeFileSync(wrapper, `#!/bin/sh\nexec ${quote(process.env.PUDDING_DAEMON_BIN)} -mock "$@"\n`, { mode: 0o755 });
  process.env.PUDDING_DAEMON_BIN = wrapper;
}
if (["gomoku-live", "pocket-studio-live", "gmail-board-live", "widget-sharing-live", "docx-ai-live", "page-stream-live"].includes(process.env.PUDDING_SMOKE_SCENARIO)) {
  // Copy only the explicitly selected development profile into disposable data.
  // Credentials stay on disk and are never included in the report.
  const yaml = require("../../web/node_modules/yaml");
  const liveMusic = ["pocket-studio-live", "gmail-board-live", "widget-sharing-live"].includes(process.env.PUDDING_SMOKE_SCENARIO);
  const liveDOCX = process.env.PUDDING_SMOKE_SCENARIO === "docx-ai-live";
  const livePage = process.env.PUDDING_SMOKE_SCENARIO === "page-stream-live";
  const profileID = liveMusic ? process.env.PUDDING_MUSIC_PROFILE : livePage ? process.env.PUDDING_PAGE_PROFILE : liveDOCX ? process.env.PUDDING_DOCX_PROFILE : process.env.PUDDING_GOMOKU_PROFILE;
  assert.ok(profileID, "Set the explicit profile for the live model acceptance test");
  const source = liveMusic ? process.env.PUDDING_MUSIC_PROFILES : livePage ? process.env.PUDDING_PAGE_PROFILES : liveDOCX ? process.env.PUDDING_DOCX_PROFILES : process.env.PUDDING_GOMOKU_PROFILES;
  assert.ok(source, "Set the profiles.yaml path for the live model acceptance test");
  const profile = yaml.parse(fs.readFileSync(source, "utf8")).profiles[profileID];
  assert.ok(profile, "Selected development profile exists");
  fs.mkdirSync(path.join(home, "config"), {recursive:true,mode:0o700});
  fs.writeFileSync(path.join(home,"config/profiles.yaml"), yaml.stringify({version:1,profiles:{[profileID]:profile}}), {mode:0o600});
}
if (process.env.PUDDING_SMOKE_SCENARIO === 'code-rename-conflict') {
  require('./code-rename-conflict.cjs').install(home, repo);
}
process.env.PUDDING_LOCALE = "zh-CN";
delete process.env.PUDDING_API_BASE;
let vite, window, apiBase, token, phase = "startup", finished = false, exitCode = 0;
let computerBridgeIdentity, computerPreviewManager;
let documentUpdateManager;
if (process.env.PUDDING_SMOKE_SCENARIO === "documents") {
  // Exercise the real pre-install close guard without downloading/installing.
  const { UpdateManager } = require("../update-manager.cjs");
  const start = UpdateManager.prototype.start;
  UpdateManager.prototype.start = function (...args) {
    documentUpdateManager = this;
    return start.apply(this, args);
  };
}
const previewReveals = [];
const browserFileWarnings = [];
if (['session-restart', 'markdown-links', 'chat-image-links', 'browser-local-navigation', 'browser-link-loading', 'browser-screenshot', 'background-notifications'].includes(process.env.PUDDING_SMOKE_SCENARIO)) {
  // These file-navigation fixtures do not exercise saved passwords. Do not
  // request access to the user's login keychain from a disposable test app.
  require('electron').safeStorage.isEncryptionAvailable = () => false;
}
const leaveChoices = [], leaveWarnings = [];
if (process.env.PUDDING_SMOKE_SCENARIO === 'pending-fixes') {
  const original = dialog.showMessageBoxSync;
  dialog.showMessageBoxSync = (owner, options) => {
    if (options.title !== '离开网页？') return original.call(dialog, owner, options);
    leaveWarnings.push(options);
    assert.ok(leaveChoices.length, 'unexpected beforeunload dialog');
    return leaveChoices.shift();
  };
}
if (process.env.PUDDING_SMOKE_SCENARIO === "computer-preview") {
  // Observe the real native managers without exposing production testing IPC.
  const { ComputerUseBridgeServer } = require('../computer-use-bridge-server.cjs');
  const start = ComputerUseBridgeServer.prototype.start;
  ComputerUseBridgeServer.prototype.start = async function () {
    const identity = await start.call(this); computerBridgeIdentity = identity; return identity;
  };
  const { ComputerUsePreview } = require('../computer-use-preview.cjs');
  const subscribe = ComputerUsePreview.prototype.subscribe;
  ComputerUsePreview.prototype.subscribe = function (...args) { computerPreviewManager = this; return subscribe.apply(this, args); };
  const reveal = ComputerUsePreview.prototype.reveal;
  ComputerUsePreview.prototype.reveal = async function (owner, request) {
    const record = { phase, request, startedAt: Date.now() };
    previewReveals.push(record);
    try { record.result = await reveal.call(this, owner, request); return record.result; }
    catch (error) { record.error = {code:error.code,message:error.message}; throw error; }
    finally { record.finishedAt = Date.now(); console.info('[workspace-smoke] preview reveal', JSON.stringify(record)); }
  };
}
const checks = [], memory = [], rendererErrors = [];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const timeout = setTimeout(() => void finish(new Error(`Timed out: ${phase}`)), ["computer-use-live", "gomoku-live", "pocket-studio-live", "gmail-board-live", "widget-sharing-live", "docx-ai-live", "page-stream-live", "project-git-ime"].includes(process.env.PUDDING_SMOKE_SCENARIO) ? 900_000 : process.env.PUDDING_SMOKE_SCENARIO === "audio-input-recovery" ? 300_000 : 180_000);

app.once("quit", () => {
  // Windows keeps Chromium/log handles open until the process exits. The
  // invoking test runner removes fixtureHome after observing process exit.
  if (process.env.PUDDING_SMOKE_SCENARIO !== 'session-restart' && process.platform !== 'win32' && !(process.env.PUDDING_SMOKE_SCENARIO === 'widget-pages' && !restoreHome && !exitCode)) fs.rmSync(home, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  if (exitCode) app.exit(exitCode);
});
queueMicrotask(() => void run().then(() => finish(), finish));

async function waitFor(predicate, label, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await delay(30);
  }
  throw new Error(`Timed out: ${label}`);
}
function check(label) {
  checks.push(label);
  console.info(`[workspace-smoke] PASS ${label}`);
}
async function api(route, method = "GET", body) {
  const response = await fetch(`${apiBase}${route}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = await response.text();
  assert.ok(response.ok, `${method} ${route}: ${response.status} ${raw}`);
  return raw ? JSON.parse(raw) : undefined;
}
const js = (source) => window.webContents.executeJavaScript(source, true);
const runFile = promisify(execFile);
// Only OS-level gestures need the frontmost app. Ordinary input targets
// webContents directly and works even when the native window is hidden.
async function nativeInput(action, ...args) {
  const helper = path.join(home, "macos-input");
  if (!fs.existsSync(helper)) await runFile("xcrun", ["clang", "-fobjc-arc", "-framework", "AppKit", "-framework", "ApplicationServices", "-framework", "Carbon", path.join(__dirname, "macos-input.m"), "-o", helper]);
  // Several source Electron instances may share one bundle ID; activate this PID.
  if (!window.isFocused()) {
    await runFile(helper, ["activate", String(process.pid)]);
    window.show();
    window.focus();
    await waitFor(() => window.isFocused(), "native input window focused");
  }
  return runFile(helper, [action, String(process.pid), ...args.map(String)]);
}
nativeInput.raw = (action, ...args) => runFile(path.join(home, "macos-input"), [action, String(process.pid), ...args.map(String)]);

function screenPoint(point) {
  const bounds = window.getContentBounds(), zoom = window.webContents.getZoomFactor();
  return { x: Math.round(bounds.x + point.x * zoom), y: Math.round(bounds.y + point.y * zoom) };
}
async function verifyNativeIme(primaryID, secondaryID) {
  assert.equal(process.platform, 'darwin', 'native IME acceptance requires macOS');
  phase = 'native Chinese IME';
  window.setContentSize(1440, 920);
  const status = JSON.parse((await nativeInput('status')).stdout);
  assert.equal(status.inputSource, 'com.apple.inputmethod.SCIM.ITABC', 'select macOS Simplified Chinese Pinyin before this test');
  assert.ok(status.postEventsAllowed, 'native event posting allowed');
  await js(`window.__nativeIme = []; window.__nativeComposing = false;
    for (const type of ['compositionstart','compositionupdate','compositionend','keydown','input']) document.addEventListener(type, event => {
      if (!event.target.matches('textarea,input')) return;
      if(type === 'compositionstart') window.__nativeComposing = true;
      if(type === 'compositionend') window.__nativeComposing = false;
      window.__nativeIme.push({type, key:event.key, code:event.keyCode, data:event.data, trusted:event.isTrusted, composing:event.isComposing, target:event.target.tagName, value:event.target.value});
    }, true);`);
  const requests = [];
  window.webContents.session.webRequest.onBeforeRequest({urls:[`${apiBase}/sessions/*/submit`, `${apiBase}/sessions/*/browser/*`]}, (details, callback) => {
    requests.push({url:details.url, method:details.method});
    callback({});
  });
  const submitted = () => requests.filter(r => r.method === 'POST' && r.url.endsWith('/submit'));
  const selector = 'textarea';
  const value = () => js(`document.querySelector('${selector}').value`);
  const pinyin = async () => { for (const code of [45,34,4,0,31]) await nativeInput('key',code); };
  const navigate = async id => {
    await js(`(async()=>{ const {router}=await import('/src/main.tsx'); await router.navigate({to:'/',search:{session:${JSON.stringify(id)}}}); })()`);
    await waitFor(()=>js(`Boolean(document.querySelector('textarea'))`),'session composer');
    await delay(150);
  };
  try {
    await click(selector);
    await pinyin();
    await waitFor(()=>js('window.__nativeComposing'),'real macOS composition starts');
    await nativeInput('key',49); // Space commits the Chinese candidate.
    await waitFor(()=>js('!window.__nativeComposing'),'candidate committed');
    assert.match(await value(), /[\u3400-\u9fff]/, 'native Pinyin inserts Chinese text');
    assert.equal(submitted().length, 0);
    assert.ok(await js(`!document.querySelector('button[aria-label="发送"]').disabled`), 'send is enabled, so candidate Enter is a meaningful check');
    await pinyin();
    await nativeInput('key',36); // Return commits the current composition.
    await waitFor(()=>js('!window.__nativeComposing'),'Return ends composition');
    assert.equal(submitted().length, 0, 'candidate Return must not submit');
    await nativeInput('key',36);
    await waitFor(()=>submitted().length === 1,'deliberate Return sends once');
    assert.equal(submitted()[0].url, `${apiBase}/sessions/${primaryID}/submit`);
    await waitFor(async()=>!(await api(`/sessions/${primaryID}`)).running,'mock response ends');
    check('native Pinyin composition, Chinese candidate commit, candidate Return suppression and deliberate send');

    await click(selector);
    await pinyin();
    await click('button[aria-label="专注"]');
    await waitFor(()=>js('!window.__nativeComposing'),'focus change ends composition');
    const focusedDraft = await value();
    assert.ok(focusedDraft.length > 0, 'focus change preserves composed draft');
    await click('button[aria-label="退出专注"]');
    assert.equal(await value(), focusedDraft);
    assert.equal(submitted().length, 1);
    await click(selector);
    await pinyin();
    const pendingDraft = await value();
    await navigate(secondaryID);
    assert.equal(await value(), '', 'pending composition does not leak to next session');
    await navigate(primaryID);
    assert.equal(await value(), pendingDraft, 'original session retains the entire pending composition');
    check('native composition survives workspace focus changes and remains isolated across sessions');

    await selectSurface('总览');
    await click('[data-workspace-library] input');
    const recentSearches = () => requests.filter(r => r.method==='GET' && r.url.includes('/browser/history') && new URL(r.url).searchParams.get('q'));
    const previous = recentSearches().length;
    await pinyin();
    await waitFor(()=>js('window.__nativeComposing'),'library real composition starts');
    await delay(250);
    assert.equal(recentSearches().length, previous, 'library waits for real candidate commit');
    await nativeInput('key',36);
    await waitFor(()=>js('!window.__nativeComposing'),'library candidate Return');
    assert.ok(await js(`document.querySelector('[data-workspace-library]')?.getAttribute('aria-hidden') === 'false'`), 'candidate Return does not open a resource');
    await waitFor(()=>recentSearches().length > previous,'committed search requested');
    check('resource search waits for native Chinese composition; candidate Return does not open a result');

    await input('[data-workspace-library] [data-overview-search]', process.env.PUDDING_DEV_URL + '/__workspace_smoke?ime=1');
    await nativeInput('key',36);
    const address = 'input[placeholder="搜索或输入网址"]';
    await waitFor(()=>js(`!!document.querySelector('${address}')?.checkVisibility()`),'website address bar');
    await click(address);
    await pinyin();
    await waitFor(()=>js('window.__nativeComposing'),'browser real composition starts');
    await js(`window.__addressSubmits=0; document.querySelector(${JSON.stringify(address)}).form.addEventListener('submit',()=>window.__addressSubmits++);`);
    const browserContents = () => webContents.getAllWebContents().filter(contents=>contents.getType()==='webview');
    const urls = browserContents().map(contents=>contents.getURL());
    await nativeInput('key',36);
    await waitFor(()=>js('!window.__nativeComposing'),'address candidate Return');
    await delay(200);
    assert.equal(await js('window.__addressSubmits'), 0, 'candidate Return does not submit the address form');
    assert.deepEqual(browserContents().map(contents=>contents.getURL()), urls, 'candidate Return leaves native page URLs unchanged');
    assert.ok(await js(`document.querySelector(${JSON.stringify(address)}).value.length > 0`));
    const localURL = `${process.env.PUDDING_DEV_URL}/__workspace_smoke`;
    await input(address,localURL);
    await nativeInput('key',36);
    await waitFor(()=>browserContents().some(contents=>contents.getURL()===localURL),'deliberate Return navigates to local fixture');
    assert.equal(await js('window.__addressSubmits'), 1);
    check('browser candidate Return leaves the page unchanged; deliberate Return navigates once');
    const trace = await js('window.__nativeIme');
    assert.ok(trace.some(e=>e.type==='compositionstart') && trace.filter(e=>['compositionstart','compositionupdate'].includes(e.type)).every(e=>e.trusted), 'OS-generated trusted composition start/update events');
    assert.ok(trace.some(e=>e.type==='input' && e.trusted && /[\u3400-\u9fff]/.test(e.data)), 'trusted native input inserts Chinese text');
    await screenshot('native-ime');
  } finally {
    fs.writeFileSync(path.join(reportDir,'native-ime-events.json'),JSON.stringify({status,requests,events:await js('window.__nativeIme')},null,2));
    window.webContents.session.webRequest.onBeforeRequest(null);
  }
}
async function verifyNativeWindowChrome(sessionID) {
  assert.equal(process.platform, "darwin", "native chrome acceptance requires macOS");
  phase = "native window chrome";
  window.setBounds({ x: 100, y: 100, width: 1440, height: 820 });
  await js(`(async () => {
    const workspace = await import('/src/state/workspaceStore.ts');
    workspace.openWorkspaceView(${JSON.stringify(sessionID)}, 'project');
    workspace.closeWorkspaceTabs(${JSON.stringify(sessionID)}, workspace.getWorkspaceSessionUI(${JSON.stringify(sessionID)}).tabOrder.filter(key => !['project','studio:smoke-01'].includes(key)));
  })()`);
  await waitFor(() => js(`document.querySelectorAll('.pudding-workspace-tabs-scroll [data-workspace-tab-key]').length === 2`), "two tabs leave a blank titlebar");
  const blank = async () => screenPoint(await js(`(() => {
    const bar = document.querySelector('.pudding-workspace-topbar').getBoundingClientRect();
    const add = document.querySelector('[data-workspace-add]')?.getBoundingClientRect();
    const controls = document.querySelector('[data-focus-toggle]').getBoundingClientRect();
    const left = add ? add.right : bar.left;
    if (controls.left - left < 30) throw new Error('No blank titlebar space');
    const point = {x:(left + controls.left)/2, y:bar.y + bar.height/2};
    if (document.elementFromPoint(point.x, point.y)?.closest('button,[data-workspace-tab-key]')) throw new Error('Titlebar target is interactive');
    return point;
  })()`));
  for (const mode of ['standard', 'focused']) {
    if (mode === 'focused') await click('button[aria-label="专注"]');
    await delay(350);
    const before = window.getBounds(), point = await blank();
    await nativeInput('drag', point.x, point.y, point.x + 60, point.y + 35);
    await delay(150);
    const moved = window.getBounds();
    console.info('[workspace-smoke] native drag', {mode, before, moved, point});
    assert.ok(Math.abs(moved.x - before.x - 60) <= 2 && Math.abs(moved.y - before.y - 35) <= 2, `${mode}: blank area moves the native window`);
    assert.equal(moved.width, before.width);
    assert.equal(moved.height, before.height);
    const zoomPoint = await blank();
    await nativeInput('double-click', zoomPoint.x, zoomPoint.y);
    await waitFor(() => JSON.stringify(window.getBounds()) !== JSON.stringify(moved), `${mode}: native double-click zooms window`);
    await delay(250);
    const restorePoint = await blank();
    await nativeInput('double-click', restorePoint.x, restorePoint.y);
    await waitFor(() => JSON.stringify(window.getBounds()) === JSON.stringify(moved), `${mode}: second double-click restores window`);
    check(`${mode}: native blank-area window drag and double-click zoom/restore`);

    const order = () => js(`Array.from(document.querySelectorAll('.pudding-workspace-tabs-scroll [data-workspace-tab-key]')).map(el => el.dataset.workspaceTabKey)`);
    const originalOrder = await order();
    const points = (await js(`Array.from(document.querySelectorAll('.pudding-workspace-tabs-scroll [data-workspace-tab-key] .pudding-workspace-tab-select')).map(el => { const r=el.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })`)).map(screenPoint);
    await nativeInput('drag', points[0].x, points[0].y, points[1].x, points[1].y);
    await waitFor(async () => (await order())[0] === originalOrder[1], `${mode}: native tab drag reorders`);
    assert.deepEqual(window.getBounds(), moved, `${mode}: tab drag leaves window in place`);
    await selectTopTab('project');
    await selectTopTab('studio:smoke-01');
    await click('[data-workspace-add]');
    await waitFor(() => js(`Boolean(document.querySelector('[data-workspace-start-tab][data-selected=true]'))`), 'add creates and selects a new tab');
    assert.equal(await js(`document.querySelector('[data-workspace-library]')?.getAttribute('aria-hidden')`), 'false');
    assert.ok(await js(`!!document.querySelector('.pudding-workspace-tabs-scroll [data-workspace-start-tab]')`));
    await click('[data-workspace-start-tab] .pudding-workspace-tab-close');
    await waitFor(() => js(`!document.querySelector('[data-workspace-start-tab]')`), 'close the new tab created by plus');
    assert.deepEqual(await order(), originalOrder.slice().reverse(), 'closing the new tab preserves the reordered tabs');
    check(`${mode}: native tab reordering, activation, new tab and close remain interactive`);
  }
  await click('button[aria-label="退出专注"]');
  await click('button[aria-label="收起工作区"]');
  await click('button[aria-label="打开工作区"]');
  await waitFor(() => js(`!Array.from(document.querySelectorAll('.pudding-workspace-stage')).some(el => ['opening','closing'].includes(el.dataset.transition))`), 'workspace toggle settles');
  await js(`(async () => { const workspace=await import('/src/state/workspaceStore.ts'); workspace.closeWorkspaceTabs(${JSON.stringify(sessionID)}, workspace.getWorkspaceSessionUI(${JSON.stringify(sessionID)}).tabOrder); })()`);
  await waitFor(() => js(`!!document.querySelector('button[aria-label="打开工作区"]') && !document.querySelector('.pudding-workspace-stage[data-transition=closing]')`), 'closing all tabs hides the workspace');
  await click('button[aria-label="打开工作区"]');
  await waitFor(() => js(`!!document.querySelector('[data-workspace-start-tab][data-selected=true]') && !document.querySelector('.pudding-workspace-stage[data-transition=opening]')`), 'workspace reopens with a selected start tab');
  assert.equal(await js(`document.querySelectorAll('.pudding-workspace-tabs-scroll [data-workspace-tab-key]').length`), 1);
  const before = window.getBounds(), point = await blank();
  await nativeInput('drag', point.x, point.y, point.x - 40, point.y - 25);
  assert.ok(Math.abs(window.getBounds().x - before.x + 40) <= 2 && Math.abs(window.getBounds().y - before.y + 25) <= 2, 'empty workspace titlebar moves the window');
  check('focus/collapse controls remain clickable; empty workspace titlebar is draggable');
  await screenshot('native-window-chrome');
}
const visible = `(el) => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'`;
async function reloadSmokeDocument() {
  // Wait for the new document rather than accepting the old tree during reload.
  await new Promise(resolve => {
    window.webContents.once('did-finish-load', resolve);
    window.webContents.reload();
  });
  await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
}
async function selectTopTab(key) {
  const source = `document.querySelector('[data-workspace-tab-key="${key}"] .pudding-workspace-tab-select')`;
  await waitFor(() => js(`Boolean(${source})`), `tab ${key}`);
  await js(`${source}.scrollIntoView({block:'nearest',inline:'nearest'})`);
  await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  await clickElement(source);
}
async function clickElement(source) {
  window.webContents.focus();
  const target = await js(`(() => {
    const el = ${source};
    const r = el.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    const strip = el.closest('.pudding-workspace-tabs-scroll');
    return { x, y, reachable: el.contains(hit), obstruction: hit?.outerHTML.slice(0, 500), scroll:strip?.scrollLeft, strip:strip?.getBoundingClientRect().toJSON(), focused:document.hasFocus() };
  })()`);
  assert.ok(target.reachable, `Click blocked: ${source}\n${JSON.stringify(target)}`);
  const zoom = window.webContents.getZoomFactor();
  const point = { x: Math.round(target.x * zoom), y: Math.round(target.y * zoom) };
  await js(`(() => {
    window.__workspaceSmokeClick = null;
    const el = ${source};
    // Radix opens modal dropdowns on pointerdown; their overlay consumes the
    // subsequent click. Verify the event that actually activates the control.
    const activation = el.getAttribute('aria-haspopup') === 'menu' || el.getAttribute('role') === 'combobox' ? 'pointerdown' : el.getAttribute('role') === 'option' ? 'pointerup' : 'click';
    document.addEventListener(activation, event => {
      window.__workspaceSmokeClick = { matched: el.contains(event.target), target: event.target.outerHTML.slice(0, 500) };
    }, { once: true, capture: true });
  })()`);
  window.webContents.sendInputEvent({ type: "mouseMove", ...point });
  window.webContents.sendInputEvent({ type: "mouseDown", ...point, button: "left", clickCount: 1 });
  window.webContents.sendInputEvent({ type: "mouseUp", ...point, button: "left", clickCount: 1 });
  await waitFor(() => js(`window.__workspaceSmokeClick !== null`), `mouse click delivered: ${source}`);
  const delivered = await js(`window.__workspaceSmokeClick`);
  assert.ok(delivered.matched, `Mouse click missed ${source}: ${JSON.stringify({ zoom, point, delivered })}`);
  await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
}
async function click(selector) {
  await waitFor(() => js(`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).some(${visible})`), selector);
  await clickElement(`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(${visible})`);
}
async function input(selector, value) {
  await js(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('Missing input');
    el.focus();
    Object.getOwnPropertyDescriptor(el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
}
const tabNodes = `() => {
  if (document.querySelector('[data-workspace-tab-key="project"][data-selected="true"]')) return Array.from(document.querySelectorAll('[data-project-workspace] .pudding-workspace-content-tab')).filter(${visible});
  const selected = document.querySelector('.pudding-workspace-tabs-scroll [data-workspace-tab-key][data-selected="true"]');
  const prefix = selected?.dataset.workspaceTabKey.split(':')[0];
  return Array.from(document.querySelectorAll('.pudding-workspace-tabs-scroll [data-workspace-tab-key]')).filter(el => !prefix || el.dataset.workspaceTabKey.startsWith(prefix + ':'));
}`;
const tabs = () => js(`(${tabNodes})().map(el => ({title:el.querySelector('.pudding-workspace-tab-select').textContent, selected:el.dataset.selected === 'true'}))`);
async function openTabsMenu() {
  const root = await js(`document.querySelector('[data-workspace-tab-key="project"][data-selected="true"]') ? '[data-project-workspace]' : '.pudding-workspace-topbar'`);
  await click(`${root} button[aria-label^="已打开 "]`);
}
async function selectSurface(label) {
  if (label === "项目" || label === "总览") {
    const source = label === "项目"
      ? `document.querySelector('[data-workspace-tab-key="project"] .pudding-workspace-tab-select')`
      : `document.querySelector('[data-workspace-start-tab] .pudding-workspace-tab-select')`;
    if (!await js(`Boolean(${source})`)) {
      await click('[data-workspace-add]');
      await waitFor(() => js(`!!document.querySelector('[data-workspace-library][aria-hidden=false]')`), 'new tab ready');
      if (label === "项目") await click('[data-workspace-project-open]');
      await waitFor(() => js(`${source}?.getAttribute('aria-pressed') === 'true'`), 'requested workspace tab selected');
      return;
    }
    await js(`${source}.scrollIntoView({block:'nearest',inline:'nearest'})`);
    await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    await clickElement(source);
    return;
  }
  const kind = label === "浏览器" ? "browser" : "studio";
  const source = `document.querySelector('[data-workspace-tab-key^="${kind}:"] .pudding-workspace-tab-select')`;
  await waitFor(() => js(`Boolean(${source})`), `${kind} content tab`);
  await js(`${source}.scrollIntoView({block:'nearest',inline:'nearest'})`);
  await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  await clickElement(source);
  await waitFor(() => js(`Boolean(document.querySelector('[data-workspace-tab-key^="${kind}:"][data-selected="true"]'))`), `mouse selects ${kind}`);
}
async function clickText(text, selector = "button") {
  const source = `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(el => (${visible})(el) && el.textContent.trim() === ${JSON.stringify(text)})`;
  await waitFor(() => js(`Boolean(${source})`), text);
  await clickElement(source);
  if (selector === '[role="menuitem"]') {
    await waitFor(() => js(`!document.querySelector('[role="menu"]')`), `menu closes after ${text}`);
  }
}
async function swapFirstTwoTabs() {
  await delay(250);
  await js(`(${tabNodes})()[0].scrollIntoView({block:'nearest',inline:'start'})`);
  await delay(100);
  const points = await js(`(${tabNodes})().map(el => el.querySelector('.pudding-workspace-tab-select')).slice(0, 2).map(el => {
    const r=el.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2;
    if (!el.contains(document.elementFromPoint(x,y))) throw new Error('Drag handle is obscured');
    return {x:Math.round(x),y:Math.round(y)};
  })`);
  assert.equal(points.length, 2);
  window.webContents.sendInputEvent({ type: "mouseMove", ...points[0] });
  window.webContents.sendInputEvent({ type: "mouseDown", ...points[0], button: "left", clickCount: 1 });
  window.webContents.sendInputEvent({ type: "mouseMove", x: points[0].x + 12, y: points[0].y, button: "left" });
  await delay(50);
  window.webContents.sendInputEvent({ type: "mouseMove", ...points[1], button: "left" });
  await delay(150);
  window.webContents.sendInputEvent({ type: "mouseUp", ...points[1], button: "left", clickCount: 1 });
}
async function verifyWorkspaceToggle() {
  const source = `document.querySelector('.pudding-workspace-focus-control button[aria-expanded]')`;
  const measure = `(() => { const el = ${source}, r = el.getBoundingClientRect(), svg = el.querySelector('svg').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, iconX: svg.x, iconY: svg.y }; })()`;
  for (const size of [[1440, 920], [780, 760]]) {
    window.setContentSize(...size);
    await delay(300);
    const before = await js(measure);
    const header = await js(`(() => {
      const library=document.querySelector('[data-workspace-add]').getBoundingClientRect();
      const tab=document.querySelector('.pudding-workspace-tabs-scroll [data-workspace-tab-key]').getBoundingClientRect();
      return {centre:library.y+library.height/2, tabHeight:tab.height};
    })()`);
    assert.ok(Math.abs(header.centre - before.y - before.height / 2) < .1, 'add button aligns with workspace controls');
    assert.equal(header.tabHeight, 28, 'top-level tabs stay compact');
    await js(`window.__toggleSamples = []; window.__toggleRecording = true; (function frame() { if (!window.__toggleRecording) return; window.__toggleSamples.push(${measure}); requestAnimationFrame(frame); })()`);
    for (const label of ['打开工作区', '收起工作区']) {
      await clickElement(source);
      await waitFor(() => js(`${source}?.getAttribute('aria-label') === ${JSON.stringify(label)}`), `toggle becomes ${label}`);
      await delay(300);
      if (label === '打开工作区') {
        const gap = await js(`(() => {
          const header = document.querySelector('.pudding-chat-pane-header');
          const apps = header.lastElementChild.getBoundingClientRect();
          return ${source}.getBoundingClientRect().left - apps.right;
        })()`);
        assert.ok(Math.abs(gap - 8) < .1, 'session Apps should sit 8px left of the workspace toggle');
      } else {
        assert.equal(await js(`document.querySelector('[data-focus-toggle]').textContent.trim()`), '', 'enter focus stays icon-only');
      }
    }
    const point = { x: Math.round(before.x + before.width / 2), y: Math.round(before.y + before.height / 2) };
    window.webContents.sendInputEvent({ type: 'mouseMove', ...point });
    window.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
    await delay(100);
    window.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
    await delay(300);
    await clickElement(source);
    await delay(300);
    const samples = await js(`window.__toggleRecording = false; window.__toggleSamples`);
    const drift = Object.fromEntries(Object.keys(before).map(key => [key, Math.max(...samples.map(row => Math.abs(row[key] - before[key])))]));
    console.info('[workspace-smoke] TOGGLE GEOMETRY', JSON.stringify({size, before, drift, frames:samples.length}));
    assert.ok(Object.values(drift).every(value => value < .1), 'workspace toggle moves while opening, closing or pressed');
  }
  window.setContentSize(1440, 920);
  await delay(300);
  check('workspace toggle stays fixed, enter focus stays icon-only and session Apps align right, wide and narrow');
}

async function verifyRailDivider() {
  phase = "rail divider stability";
  assert.equal(process.execPath, path.join(repo, "web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"));
  const measure = `(() => {
    const divider = document.querySelector('.pudding-shell-divider');
    const stage = document.querySelector('.pudding-session-stage');
    const chat = document.querySelector('.pudding-agent-console');
    return { x: divider.getBoundingClientRect().x, stageX: stage.getBoundingClientRect().x, chatWidth: chat.getBoundingClientRect().width };
  })()`;
  for (const width of [1440, 1800]) {
    window.setContentSize(width, 920);
    await delay(300);
    await waitFor(() => js(`Boolean(document.querySelector('button[aria-label="收起边栏"]'))`), "expanded sidebar");
    const ratio = await js(`localStorage.getItem('pudding.agentConsoleDockSplitRatio')`);
    for (const label of ["收起边栏", "展开边栏"]) {
      const before = await js(measure);
      await js(`window.__railFrames = []; (function frame() { window.__railFrames.push(${measure}); window.__railFrameID = requestAnimationFrame(frame); })()`);
      await click(`button[aria-label="${label}"]`);
      await delay(400);
      const samples = await js(`cancelAnimationFrame(window.__railFrameID); window.__railFrames`);
      const after = await js(measure);
      const drift = Math.max(...samples.map(frame => Math.abs(frame.x - before.x)));
      fs.writeFileSync(path.join(reportDir, `rail-${width}-${label === "收起边栏" ? "collapse" : "expand"}.json`), JSON.stringify({before, after, drift, samples}, null, 2));
      console.info('[rail-divider]', JSON.stringify({width, label, before, after, drift, frames:samples.length}));
      assert.ok(samples.length > 5, "recorded sidebar transition frames");
      assert.ok(Math.abs(before.x - after.x) < 1, "sidebar toggle retains final divider position");
      assert.ok(drift < 1, "sidebar toggle must not move the divider in intermediate frames");
      assert.equal(await js(`localStorage.getItem('pudding.agentConsoleDockSplitRatio')`), ratio, "sidebar toggle preserves split preference");
    }
    check(`sidebar collapse/expand keeps the divider fixed in every frame at ${width}px`);
  }
  await verifyWorkspaceToggle();
}

async function verifyProjectTabShape(sessionID, browserKey, widgetKey) {
  const original = await js(`import('/src/state/workspaceStore.ts').then(m => m.getWorkspaceSessionUI(${JSON.stringify(sessionID)}))`);
  await js(`import('/src/state/workspaceStore.ts').then(m => {
    m.closeWorkspaceTabs(${JSON.stringify(sessionID)}, ${JSON.stringify(original.tabOrder.filter(key => key.startsWith('studio:') && key !== widgetKey))});
    m.setWorkspaceTabOrder(${JSON.stringify(sessionID)}, ['project',${JSON.stringify(browserKey)},${JSON.stringify(widgetKey)}]);
    m.openWorkspaceView(${JSON.stringify(sessionID)}, 'project');
  })`);
  await delay(250);
  const points = await js(`['project', ${JSON.stringify(browserKey)}].map(key => {
    const el=document.querySelector('[data-workspace-tab-key="'+key+'"]'), r=el.getBoundingClientRect();
    return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),width:r.width,height:r.height};
  })`);
  assert.equal(points[0].width, 112, 'project uses the previous compact tab width');
  const {x,y}=points[0];
  window.webContents.sendInputEvent({type:'mouseMove',x,y});
  window.webContents.sendInputEvent({type:'mouseDown',x,y,button:'left',clickCount:1});
  window.webContents.sendInputEvent({type:'mouseMove',x:x+8,y,button:'left'});
  await delay(100);
  window.webContents.sendInputEvent({type:'mouseMove',x:points[1].x,y:points[1].y+18,button:'left'});
  await delay(150);
  const during = await js(`(() => {const el=document.querySelector('[data-workspace-tab-key="project"]'),r=el.getBoundingClientRect();return {width:r.width,height:r.height,y:r.y,transform:getComputedStyle(el).transform};})()`);
  console.info('[workspace-smoke] PROJECT DRAG', JSON.stringify({before:points[0],during}));
  assert.ok(Math.abs(during.width-points[0].width)<.1, 'project width unchanged while crossing browser');
  assert.ok(Math.abs(during.height-points[0].height)<.1, 'project height unchanged while dragging');
  assert.ok(Math.abs(during.y+points[0].height/2-points[0].y)<.6, 'project drag stays horizontal');
  window.webContents.sendInputEvent({type:'mouseUp',x:points[1].x,y:points[1].y+18,button:'left',clickCount:1});
  await waitFor(() => js(`import('/src/state/workspaceStore.ts').then(m => m.getWorkspaceSessionUI(${JSON.stringify(sessionID)}).tabOrder[1] === 'project')`), 'project reorders with browser');
  await js(`import('/src/state/workspaceStore.ts').then(m => m.replaceWorkspaceSessionUI(${JSON.stringify(sessionID)}, ${JSON.stringify(original)}))`);
  await waitFor(() => js(`document.querySelectorAll('.pudding-workspace-tabs-scroll [data-workspace-tab-key]').length === ${original.tabOrder.length}`), 'restore mixed fixture');
  check('project tab retains the previous compact width without scaling and preserves horizontal position');
}

async function verifyMixedTabs(sessionID) {
  const original = await js(`import('/src/state/workspaceStore.ts').then(m => m.getWorkspaceSessionUI(${JSON.stringify(sessionID)}).tabOrder)`);
  const browser = await api(`/sessions/${sessionID}/browser/tabs`, "POST");
  await waitFor(() => js(`Boolean(document.querySelector('[data-workspace-tab-key="browser:${browser.id}"]'))`), "browser joins widget strip");
  const widgetKey = original.find(key => key.startsWith('studio:')), browserKey = `browser:${browser.id}`;
  await js(`import('/src/state/workspaceStore.ts').then(m => { m.setWorkspaceTabOrder(${JSON.stringify(sessionID)}, [${JSON.stringify(widgetKey)}, ${JSON.stringify(browserKey)}, ...${JSON.stringify(original.filter(key => key !== widgetKey))}]); m.setWorkspaceActiveTab(${JSON.stringify(sessionID)}, ${JSON.stringify(widgetKey)}); })`);
  await delay(250);
  const points = await js(`Array.from(document.querySelectorAll('.pudding-workspace-tabs-scroll [data-workspace-tab-key] .pudding-workspace-tab-select')).slice(0,2).map(el => {const r=el.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2)};})`);
  window.webContents.sendInputEvent({type:"mouseMove",...points[0]});
  window.webContents.sendInputEvent({type:"mouseDown",...points[0],button:"left",clickCount:1});
  window.webContents.sendInputEvent({type:"mouseMove",x:points[0].x+12,y:points[0].y,button:"left"});
  await delay(50);
  window.webContents.sendInputEvent({type:"mouseMove",...points[1],button:"left"});
  await delay(150);
  window.webContents.sendInputEvent({type:"mouseUp",...points[1],button:"left",clickCount:1});
  await waitFor(() => js(`import('/src/state/workspaceStore.ts').then(m => m.getWorkspaceSessionUI(${JSON.stringify(sessionID)}).tabOrder[0] === ${JSON.stringify(browserKey)})`), "widget drags across browser");
  await verifyProjectTabShape(sessionID, browserKey, widgetKey);
  assert.equal(await js(`document.querySelectorAll('.pudding-workspace-topbar').length`), 1);
  assert.equal(await js(`Boolean(document.querySelector('[data-workspace-tab-key="project"] .pudding-workspace-tab-close'))`), true);
  await reloadSmokeDocument();
  await waitFor(() => js(`document.querySelectorAll('.pudding-workspace-tabs-scroll [data-workspace-tab-key]').length === ${original.length + 1}`), "mixed order restores after reload");
  assert.deepEqual(await js(`Array.from(document.querySelectorAll('.pudding-workspace-tabs-scroll [data-workspace-tab-key]')).slice(0,2).map(el => el.dataset.workspaceTabKey)`), [browserKey, widgetKey]);
  assert.equal(await js(`document.querySelectorAll('.pudding-workspace-topbar button[aria-haspopup="dialog"]').length`), 0, "no top-level overflow popup");
  for (const theme of ["light", "dark"]) {
    await js(`window.puddingElectronTheme.setTheme(${JSON.stringify(theme)})`);
    await delay(250);
    await screenshot(`mixed-tabs-${theme}`);
  }
  const source = `document.querySelector('[data-workspace-tab-key="${browserKey}"] .pudding-workspace-tab-select')`;
  await js(`${source}.scrollIntoView({block:'nearest',inline:'nearest'})`);
  await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  await clickElement(source);
  await click(`[data-workspace-tab-key="${browserKey}"] .pudding-workspace-tab-close`);
  await waitFor(() => js(`Boolean(document.querySelector('[data-workspace-tab-key="${widgetKey}"][data-selected="true"]'))`), "closing browser selects its neighbouring widget");
  assert.equal((await api(`/sessions/${sessionID}/studio/mounts`)).items.length, 20);
  check("single strip: mixed mouse drag, persisted order and cross-type close selection");
}

async function verifyTabContextMenu() {
  const point = await js(`(() => {
    const el=(${tabNodes})()[0].querySelector('.pudding-workspace-tab-select');
    const r=el.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};
  })()`);
  window.webContents.sendInputEvent({ type: "mouseDown", ...point, button: "right", clickCount: 1 });
  window.webContents.sendInputEvent({ type: "mouseUp", ...point, button: "right", clickCount: 1 });
  await waitFor(() => js(`Array.from(document.querySelectorAll('[role="menu"]')).some(el => (${visible})(el) && el.textContent.includes('关闭右侧标签'))`), "sortable tab context menu remains available");
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  await waitFor(() => js(`!document.querySelector('[role="menu"]')`), "context menu exit animation finishes");
}
async function verifyTabDrag(label, single = false) {
  const initial = await js(`(() => {
    const tab = (${tabNodes})().find(el => el.dataset.selected === 'true');
    window.__workspaceSmokeDraggedTab = tab;
    const r = tab.getBoundingClientRect(), button = tab.querySelector('.pudding-workspace-tab-select').getBoundingClientRect();
    const strip = tab.parentElement.getBoundingClientRect();
    return { left: r.left, top: r.top, x: button.x + button.width / 2, y: button.y + button.height / 2, stripLeft: strip.left, stripRight: strip.right };
  })()`);
  const point = { x: Math.round(initial.x), y: Math.round(initial.y) };
  window.webContents.sendInputEvent({ type: "mouseMove", ...point });
  window.webContents.sendInputEvent({ type: "mouseDown", ...point, button: "left", clickCount: 1 });
  window.webContents.sendInputEvent({ type: "mouseMove", x: point.x + 12, y: point.y, button: "left" });
  await delay(50);
  for (const destination of [{ x: initial.stripRight + 400, y: initial.y + 150 }, { x: initial.stripLeft - 200, y: initial.y - 80 }]) {
    window.webContents.sendInputEvent({ type: "mouseMove", x: Math.round(destination.x), y: Math.round(destination.y), button: "left" });
    await delay(250);
    const actual = await js(`(() => {
      const tab = window.__workspaceSmokeDraggedTab, r = tab.getBoundingClientRect(), strip = tab.parentElement.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, stripLeft: strip.left, stripRight: strip.right };
    })()`);
    assert.ok(Math.abs(actual.top - initial.top) < 1, `${label}: dragged tab stays on its horizontal row: ${JSON.stringify(actual)}`);
    assert.ok(actual.left >= actual.stripLeft - 1 && actual.right <= actual.stripRight + 1, `${label}: dragged tab stays inside its strip: ${JSON.stringify(actual)}`);
    if (single) assert.ok(Math.abs(actual.left - initial.left) < 1, `${label}: a lone tab does not drag`);
  }
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  window.webContents.sendInputEvent({ type: "mouseUp", ...point, button: "left", clickCount: 1 });
  await delay(250);
  check(`${label}: tab drag is horizontal and bounded${single ? "; single tab stays fixed" : ""}`);
}
async function measureMemory(label) {
  // A renderer may share an OS process with other same-site guests. Count PIDs
  // once via app metrics, and record guests separately from process memory.
  await delay(1500);
  const metrics = app.getAppMetrics();
  const guests = webContents.getAllWebContents().filter(c => c.getType() === "webview");
  const guestPIDs = new Set(guests.map(c => c.getOSProcessId()));
  const sample = {
    label,
    guestCount: guests.length,
    rendererProcesses: metrics.filter(m => m.type === "Tab").length,
    workingSetMiB: Math.round(metrics.reduce((sum, m) => sum + m.memory.workingSetSize, 0) / 1024),
    guestWorkingSetMiB: Math.round(metrics.filter(m => guestPIDs.has(m.pid)).reduce((sum, m) => sum + m.memory.workingSetSize, 0) / 1024),
  };
  memory.push(sample);
  console.info(`[workspace-smoke] MEMORY ${JSON.stringify(sample)}`);
  return sample;
}
async function screenshot(name) {
  fs.writeFileSync(path.join(reportDir, `${name}.png`), (await window.webContents.capturePage()).toPNG());
}

async function answerBrowserFileConfirmation(choice, verifyAppearance = false) {
  const selector = '[data-browser-file-confirmation]';
  await waitFor(() => js(`document.querySelector('${selector}')?.getAttribute('role') === 'alertdialog' && document.activeElement?.textContent === '取消'`), 'in-app file confirmation focuses Cancel');
  browserFileWarnings.push(await js(`({detail: document.querySelector('${selector}').innerText, focused: document.activeElement.textContent})`));
  if (verifyAppearance) {
    const originalTheme = await js('window.puddingElectronTheme.getState()');
    for (const theme of ['light', 'dark']) {
      await js(`window.puddingElectronTheme.setTheme('${theme}')`);
      await waitFor(() => js(`document.documentElement.classList.contains('dark') === ${theme === 'dark'}`), `file confirmation ${theme} theme`);
      await delay(150);
      await screenshot(`browser-file-confirmation-${theme}`);
    }
    await js(`import('/src/i18n/index.ts').then(m => m.setLocale('en'))`);
    await waitFor(() => js(`document.querySelector('${selector}').innerText.includes('Open this file in the built-in browser?')`), 'file confirmation follows application language');
    await js(`import('/src/i18n/index.ts').then(m => m.setLocale('zh-CN'))`);
    await js(`window.puddingElectronTheme.setTheme(${JSON.stringify(originalTheme.theme)})`);
    await waitFor(() => js(`document.querySelector('${selector}').innerText.includes('打开文件')`), 'Chinese confirmation restored');
  }
  if (choice === 'escape' || choice === 'enter') {
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: choice === 'escape' ? 'Escape' : 'Return' });
    if (choice === 'enter') window.webContents.sendInputEvent({ type: 'char', keyCode: '\r' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: choice === 'escape' ? 'Escape' : 'Return' });
  } else if (choice === 'close') {
    await click(`${selector} button[aria-label="Close"]`);
  } else {
    await click(`${selector} [data-slot="alert-dialog-${choice === 'open' ? 'action' : 'cancel'}"]`);
  }
  await waitFor(() => js(`!document.querySelector('${selector}')`), `file confirmation dismissed by ${choice}`);
}

async function verifyEmptyWorkspace(projectID) {
  phase = "empty workspace";
  const emptySession = await api("/sessions", "POST", {title:"Empty workspace",provider:"mock",model:"mock",projectID});
  // The fixture is created outside React's mutation path; refresh its list
  // before using the real sidebar navigation.
  await js(`import('/src/main.tsx').then(({router}) => router.options.context.queryClient.invalidateQueries({queryKey:['sessions']}))`);
  await click(`[data-session-item-id="${emptySession.id}"]`);
  await waitFor(() => js(`new URLSearchParams(location.search).get('session') === ${JSON.stringify(emptySession.id)}`), "empty session selected");
  await click('button[aria-label="打开工作区"]');
  const start = '[data-workspace-start-tab][data-selected=true]';
  const search = '[data-workspace-library][aria-hidden=false] [data-overview-search]';
  const browserTabs = async () => (await api(`/sessions/${emptySession.id}/browser/tabs`)).tabs.map(({ id, url }) => ({ id, url }));
  const submitStart = async value => {
    if (value !== undefined) await input(search, value);
    await js(`document.querySelector('${search}').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
  };
  const [back, forward] = await js(`import('/src/i18n/index.ts').then(({translate}) =>
    ['browser.back', 'browser.forward'].map(key => 'aside:has([data-workspace-add]) button[aria-label="' + translate(key) + '"]'))`);
  const expectHistory = async (tabID, destination) => {
    const blank = destination === 'about:blank';
    await waitFor(() => js(`(async () => {
      const tabs = (await window.puddingElectronBrowser.listTabs({sessionID: ${JSON.stringify(emptySession.id)}})).tabs;
      const tab = tabs.find(tab => tab.tabID === ${JSON.stringify(tabID)});
      return tab?.url === ${JSON.stringify(destination)} && !tab.loading && !tab.loadError
        && !!document.querySelector('[data-workspace-tab-key="browser:${tabID}"][data-selected=true]')
        && !!document.querySelector('${search}') === ${blank}
        && document.querySelector('${blank ? forward : back}')?.disabled === false;
    })()`), 'history reaches ' + destination + ' in ' + tabID);
    assert.equal(await js(`document.querySelector('${blank ? back : forward}').disabled`), true, 'no history beyond this entry');
  };
  const newTab = () => waitFor(() => js(`!!document.querySelector('${start}') && !!document.querySelector('${search}') && !document.querySelector('.pudding-workspace-stage[data-transition=opening]')`), 'new tab and project entry');
  await newTab();
  await click(start + ' .pudding-workspace-tab-close');
  await waitFor(() => js(`!!document.querySelector('button[aria-label="打开工作区"]') && !document.querySelector('[data-workspace-tab-key], .pudding-workspace-stage[data-transition=closing]')`), 'closing the only start tab collapses the workspace');
  await click('button[aria-label="打开工作区"]');
  await newTab();
  assert.equal(await js(`document.querySelector('[data-workspace-add]').getAttribute('aria-label')`), '新建标签页');
  assert.equal(await js(`getComputedStyle(document.querySelector('[data-workspace-library]')).backgroundColor === getComputedStyle(document.querySelector('.pudding-workspace-pane')).backgroundColor`), true, "new tab uses workspace background");
  await waitFor(() => js(`document.querySelector('[data-workspace-library]').getAttribute('aria-busy') === 'false'`), "empty start page loaded");
  const projectTitle = await js("import('/src/i18n/index.ts').then(m => m.translate('project.browserFiles'))");
  assert.ok(await js(`(() => {
    const page=document.querySelector('[data-workspace-library]'), project=page.querySelector('[data-workspace-project-open]');
    const rect=project.getBoundingClientRect(), results=page.querySelector('[data-overview-results]').getBoundingClientRect();
    return project.textContent.includes(${JSON.stringify(projectTitle)}) && rect.bottom <= results.top && rect.width >= results.width - 1;
  })()`), "the current project is a full-width action before the overview results");
  await screenshot("workspace-empty");
  await click('[data-workspace-project-open]');
  await waitFor(() => js(`!!document.querySelector('[data-workspace-tab-key="project"][data-selected=true]') && document.querySelectorAll('[data-workspace-tab-key]').length === 1`), 'the only start tab becomes the project');
  await click('[data-workspace-tab-key="project"] .pudding-workspace-tab-close');
  await waitFor(() => js(`!!document.querySelector('button[aria-label="打开工作区"]') && !document.querySelector('.pudding-workspace-stage[data-transition=closing]')`), 'closing the only project collapses the workspace');
  await click('button[aria-label="打开工作区"]');
  await newTab();
  await click('[data-workspace-add]');
  await click('[data-workspace-add]');
  assert.equal(await js(`document.querySelectorAll('[data-workspace-tab-key]').length`), 1, 'plus reuses an existing new tab');
  assert.ok(await js(`document.activeElement === document.querySelector('${search}')`), 'plus focuses the address field');
  assert.equal((await api(`/sessions/${emptySession.id}/browser/tabs`)).tabs.length, 0, "no idle guest is needed on a fresh start page");
  assert.ok(await js(`document.querySelector('${back}').disabled && document.querySelector('${forward}').disabled`), 'a fresh start page has no history');
  const url = process.env.PUDDING_DEV_URL + '/__workspace_smoke?start=1';
  await input(search, url);
  await js(`document.querySelector('${search}').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,isComposing:true}))`);
  assert.ok(await js(`!!document.querySelector('${start}')`), 'IME confirmation leaves the start page in place');
  await submitStart();
  await waitFor(async () => (await browserTabs()).some(tab => tab.url === url), 'deliberate Return loads the requested address');
  await waitFor(() => js(`!!document.querySelector('[data-workspace-tab-key^="browser:"][data-selected=true]') && document.querySelectorAll('[data-workspace-tab-key]').length === 1`), 'the website replaces the start tab');
  const firstID = (await browserTabs()).find(tab => tab.url === url).id;
  await expectHistory(firstID, url);
  await click(back);
  await expectHistory(firstID, 'about:blank');
  await click(forward);
  await expectHistory(firstID, url);
  check('the first website can go back to the start page and forward in the same tab');
  await click('[data-workspace-add]');
  await newTab();
  await click('[data-workspace-add]');
  assert.equal((await api(`/sessions/${emptySession.id}/browser/tabs`)).tabs.length, 2, 'the existing browser and one reusable new tab coexist');
  assert.equal(await js(`document.querySelector('[data-workspace-add]').getAttribute('aria-pressed')`), null, "plus is an action, not the selected page");
  window.webContents.sendInputEvent({ type: "mouseMove", x: 1, y: 1 });
  await waitFor(() => js(`getComputedStyle(document.querySelector('[data-workspace-add]')).backgroundColor === 'rgba(0, 0, 0, 0)'`), "plus has no active background after the pointer leaves");
  await selectSurface('浏览器');
  await waitFor(() => js(`!document.querySelector('${start}')`), "browser selection leaves the new tab");
  await selectSurface('总览');
  await selectSurface('项目');
  await waitFor(() => js(`!!document.querySelector('[data-workspace-tab-key="project"][data-selected=true]')`), "the new tab opens the project");
  await selectSurface('总览');
  const tabKeys = () => js(`Array.from(document.querySelectorAll('[data-workspace-tab-key]'), el => el.dataset.workspaceTabKey)`);
  const beforeReuse = await tabKeys();
  const beforeBrowsers = await browserTabs();
  assert.deepEqual(beforeBrowsers.map(tab => tab.url).sort(), ['about:blank', url].sort(), 'one website and one blank page are open');
  await input(search, url);
  await waitFor(() => js(`document.querySelector('${search}').getAttribute('aria-expanded') === 'true'`), 'address suggestions are visible');
  await js(`document.querySelector('${search}').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))`);
  await waitFor(() => js(`!document.querySelector('[data-address-matches]')`), 'Escape dismisses the suggestions above the project');
  assert.equal(await js(`document.querySelector('${search}').value`), url, 'Escape retains the address draft');
  await click('[data-workspace-project-open]');
  await waitFor(() => js(`!!document.querySelector('[data-workspace-tab-key="project"][data-selected=true]')`), 'returning to the project selects its tab');
  assert.equal(await js(`document.querySelectorAll('[data-workspace-tab-key="project"]').length`), 1, "existing project is reused");
  assert.deepEqual(await tabKeys(), beforeReuse, 'the new tab keeps its position');
  assert.deepEqual(await browserTabs(), beforeBrowsers, "the original website and blank browser are unchanged");
  check("closing the last tab collapses the workspace; the new tab navigates in place and reuses the project");

  await waitFor(async () => (await api(`/sessions/${emptySession.id}/browser/history`)).history.some(entry => entry.url === url), 'website visit recorded');
  await api(`/sessions/${emptySession.id}/library/favorites`, 'POST', { kind: 'web', url });
  await js("import('/src/main.tsx').then(({router}) => router.options.context.queryClient.invalidateQueries({queryKey:['library']}))");
  await selectSurface('总览');
  assert.equal(await js(`document.querySelector('${search}').value`), url, 'switching to an open project keeps the search draft');
  const otherID = beforeBrowsers.find(tab => tab.url === 'about:blank').id;
  for (const source of ['favorite', 'recent', 'history', 'Enter']) {
    await input(search, '');
    if (source === 'favorite' || source === 'Enter') await input(search, url);
    if (source === 'Enter') {
      await submitStart();
    } else {
      const results = '[data-workspace-overview][aria-hidden=false][aria-busy=false] [data-library-browser]';
      if (source === 'history') await click(`${results} button[aria-expanded=false]`);
      if (source === 'favorite') {
        await waitFor(() => js(`document.querySelectorAll('[data-address-matches] [role=option]').length === 1`), 'favorite and history are deduplicated');
        await click('[data-address-matches] [role=option] button');
      } else await click(`${results} [data-library-open]`);
    }
    await expectHistory(otherID, url);
    assert.deepEqual(await tabKeys(), beforeReuse, `${source} keeps the current tab and tab order`);
    assert.deepEqual(await browserTabs(), beforeBrowsers.map(tab => ({ ...tab, url })), `${source} leaves both tabs on the same URL`);
    await click(back);
    await expectHistory(otherID, 'about:blank');
  }
  assert.deepEqual(await browserTabs(), beforeBrowsers, 'back restores the blank tab without navigating the original');
  check('favorites, recent visits, history results and address submission open duplicate URLs in place');

  const otherURL = url + '&second=1';
  await submitStart(otherURL);
  await expectHistory(otherID, otherURL);
  await click(back);
  await expectHistory(otherID, 'about:blank');
  await submitStart(url);
  await expectHistory(otherID, url);
  await click(back);
  await expectHistory(otherID, 'about:blank');
  await click(forward);
  await expectHistory(otherID, url);
  await click(back);
  await expectHistory(otherID, 'about:blank');
  await submitStart(url + '&third=1');
  await expectHistory(otherID, url + '&third=1');
  assert.deepEqual(await tabKeys(), beforeReuse);
  check('a duplicate URL replaces forward history in the current tab just like a different URL');
}

async function verifyProjectGitScroll() {
  phase = "project git scroll";
  assert.equal(process.execPath, path.join(repo, "web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"));
  await selectSurface("项目");
  await click('[data-project-workspace] nav button[aria-label="源代码管理"]');
  const list = `document.querySelector('[data-project-git-list]')`;
  await waitFor(() => js(`${list}?.querySelectorAll('[class~="group/git-file"]').length === 100`), "100 git changes loaded");
  for (const [width, height] of [[1440, 920], [900, 640], [672, 520]]) {
    window.setContentSize(width, height);
    await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    const before = await js(`(() => {
      const list = ${list}, rect = list.getBoundingClientRect();
      list.scrollTop = 0;
      return {height: list.clientHeight, content: list.scrollHeight, width: list.clientWidth,
        contentWidth: list.scrollWidth, overflow: getComputedStyle(list).overflowY,
        scrollbar: getComputedStyle(list).scrollbarWidth,
        navTop: document.querySelector('[data-project-workspace] nav').getBoundingClientRect().top,
        x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    })()`);
    assert.ok(before.height > 0 && before.content > before.height, "git list has a bounded scroll viewport");
    assert.equal(before.overflow, "auto");
    assert.notEqual(before.scrollbar, "none");
    assert.equal(before.width, before.contentWidth, "long paths must not overflow horizontally");
    const zoom = window.webContents.getZoomFactor();
    const point = {x: Math.round(before.x * zoom), y: Math.round(before.y * zoom)};
    const atBottom = `${list}.scrollTop > 0 && ${list}.scrollHeight - ${list}.clientHeight - ${list}.scrollTop < 2`;
    window.webContents.sendInputEvent({type: "mouseMove", ...point});
    for (let attempt = 0; attempt < 30; attempt++) {
      window.webContents.sendInputEvent({type: "mouseWheel", ...point, deltaX: 0, deltaY: -600});
      await delay(100);
      if (await js(atBottom)) break;
    }
    assert.ok(await js(atBottom), "native wheel reaches last git change");
    const after = await js(`(() => {
      const list = ${list}, rect = list.getBoundingClientRect(), last = list.querySelectorAll('[class~="group/git-file"]');
      const row = last[last.length - 1].getBoundingClientRect();
      return {lastVisible: row.top >= rect.top && row.bottom <= rect.bottom + 1,
        navTop: document.querySelector('[data-project-workspace] nav').getBoundingClientRect().top};
    })()`);
    assert.ok(after.lastVisible, "last change is reachable");
    assert.equal(after.navTop, before.navTop, "view switch stays fixed while git scrolls");
    await screenshot(`git-scroll-${width}`);
    check(`git changes scroll to the last row at ${window.getContentSize().join("x")}, with a fixed view switch`);
  }
}

async function verifyProjectEmpty(sessionID, projectRoot) {
  phase = "project empty viewer";
  assert.equal(process.execPath, path.join(repo, "web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"));
  window.setContentSize(1440, 920);
  await selectSurface("项目");
  await js(`import('/src/state/projectRevealStore.ts').then(({requestProjectFileReveal}) => requestProjectFileReveal({sessionID:${JSON.stringify(sessionID)},rootPath:${JSON.stringify(projectRoot)},relativePath:'file-01.md'}))`);
  await waitFor(async () => (await tabs()).some(tab => tab.title === "file-01.md" && tab.selected), "open last file fixture");
  const fileSource = `Array.from(document.querySelector('[data-project-workspace] nav').nextElementSibling.querySelectorAll('button')).find(el => el.textContent.trim() === 'file-01.md')`;
  const verifyTree = async (label) => {
    await waitFor(() => js(`Boolean(${fileSource}) && Boolean(document.querySelector('[data-project-workspace] section[aria-label="从文件开始"]'))`), "empty viewer with mounted tree");
    await screenshot(`project-empty-${label}`);
    const bounds = await js(`(() => {
      const empty = document.querySelector('[data-project-workspace] section[aria-label="从文件开始"]');
      const viewer = empty.closest('[data-panel]');
      const file = ${fileSource};
      const e = empty.getBoundingClientRect(), v = viewer.getBoundingClientRect(), f = file.getBoundingClientRect();
      return {
        empty: e.toJSON(), viewer: v.toJSON(),
        contained: e.left >= v.left - 1 && e.right <= v.right + 1 && e.top >= v.top - 1 && e.bottom <= v.bottom + 1,
        treeClickable: file.contains(document.elementFromPoint(f.x + f.width / 2, f.y + f.height / 2)),
      };
    })()`);
    console.info('[project-empty]', label, JSON.stringify(bounds));
    assert.ok(bounds.contained, `${label}: empty state must stay inside the file viewer`);
    assert.ok(bounds.treeClickable, `${label}: tree remains visible and clickable`);
    assert.equal(await js(`document.querySelector('[data-workspace-tab-key="project"]')?.dataset.selected`), "true");
  };
  for (const label of ["standard", "focused"]) {
    if (label === "focused") {
      await click('button[aria-label="专注"]');
      await waitFor(() => js(`Boolean(document.querySelector('button[aria-label="退出专注"]'))`), "focus mode");
      await waitFor(() => js(`!document.querySelector('.pudding-workspace-stage[data-transition="opening"]')`), "focus transition settled");
    }
    await click('[data-project-workspace] button[aria-label="关闭文件标签 file-01.md"]');
    await waitFor(async () => (await tabs()).length === 0, "last file closed");
    await verifyTree(label);
    await clickElement(fileSource);
    await waitFor(async () => (await tabs()).some(tab => tab.title === "file-01.md" && tab.selected), "reopen from tree");
    check(`${label}: closing the last file preserves the project tree and reopening from it works`);
  }
  await click('[data-project-workspace] button[aria-label="关闭文件标签 file-01.md"]');
  await waitFor(async () => (await tabs()).length === 0, "close before reload");
  await reloadSmokeDocument();
  await selectSurface("项目");
  await verifyTree("reloaded");
  await clickElement(fileSource);
  await waitFor(async () => (await tabs()).some(tab => tab.title === "file-01.md" && tab.selected), "reopen after reload");
  check("zero-file project keeps its tree after reload");
}

async function verifyProjectTreeReveal(sessionID, projectRoot) {
  phase = "tree reveal";
  window.setContentSize(1440,920);
  for(const file of ['reveal/nested/target.md','file-01.md']) {
    await js(`(async()=>{const {requestProjectFileReveal}=await import('/src/state/projectRevealStore.ts');requestProjectFileReveal({sessionID:${JSON.stringify(sessionID)},rootPath:${JSON.stringify(projectRoot)},relativePath:${JSON.stringify(file)}});})()`);
    await waitFor(async () => (await tabs()).some(tab=>tab.title===path.basename(file)&&tab.selected), 'open '+file);
    await js(`Array.from(document.querySelectorAll('[data-project-workspace] .pudding-workspace-tab-select')).find(el=>el.textContent==='${path.basename(file)}').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  }
  const treeSource=`document.querySelector('[data-project-workspace] [data-project-tree]')`;
  const targetSource=`Array.from((${treeSource}).querySelectorAll('button')).find(el=>el.textContent.trim()==='target.md')`;
  // Offscreen rows may be virtualized. The reveal assertions below require the
  // actual target to mount, scroll into view and receive focus on every path.
  await waitFor(()=>js(`(${treeSource})?.scrollHeight > (${treeSource})?.clientHeight`),'scrollable project tree');
  const measure=`(() => {const tree=${treeSource},file=${targetSource}; const t=tree?.getBoundingClientRect(),r=file?.getBoundingClientRect();return {scroll:tree?.scrollTop,visible:Boolean(r&&t&&r.top>=t.top&&r.bottom<=t.bottom),focused:document.activeElement===file,active:Array.from(document.querySelectorAll('[data-project-workspace] .pudding-workspace-tab-select')).find(el=>el.getAttribute('aria-pressed')==='true')?.textContent,filesTab:document.querySelector('[data-project-workspace] nav button[aria-pressed="true"]')?.textContent};})()`;
  const revealMenu=async()=>{
    window.webContents.focus();
    const p=await js(`(() => {const el=Array.from(document.querySelectorAll('[data-project-workspace] .pudding-workspace-tab-select')).find(el=>el.textContent==='target.md');el.scrollIntoView({block:'nearest',inline:'nearest'});const r=el.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
    const zoom=window.webContents.getZoomFactor(); p.x=Math.round(p.x*zoom);p.y=Math.round(p.y*zoom);
    window.webContents.sendInputEvent({type:'mouseDown',...p,button:'right',clickCount:1});
    window.webContents.sendInputEvent({type:'mouseUp',...p,button:'right',clickCount:1});
    await clickText('在文件树中定位','[role="menuitem"]');
    await delay(250);
  };
  const assertRevealed=async(label)=>{
    await waitFor(()=>js(`Boolean(${targetSource})`),label+' target mounted');
    const result=await js(measure);console.log('[tree-reveal]',label,JSON.stringify(result));
    await screenshot('tree-'+label);
    assert.equal(result.visible,true,label+' scrolls target into view');
    assert.equal(result.focused,true,label+' focuses target');
  };
  await js(`(${treeSource}).scrollTop=0`);
  const before = await js(measure);
  assert.equal(before.visible, false, 'fixture starts with target outside the tree viewport');
  console.log('[tree-reveal] before', JSON.stringify(before));
  await revealMenu();
  await assertRevealed('offscreen');
  assert.equal((await js(measure)).active,'file-01.md','reveal background tab keeps current editor');
  await js(`(${treeSource}).scrollTop=0`);
  await revealMenu(); await assertRevealed('repeat');
  await js(`(${treeSource}).scrollTop=0`);
  await clickElement(`(${treeSource}).querySelector('button')`);
  await waitFor(()=>js(`!(${targetSource})`),'root collapsed');
  await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.removeQueries({queryKey:['session',${JSON.stringify(sessionID)},'project','tree'],type:'inactive'}))`);
  await revealMenu(); await assertRevealed('collapsed');
  await input('[data-project-search] input', "Long project document");
  await waitFor(()=>js(`Boolean(document.querySelector('[data-project-search-results]'))`),"search replaces tree");
  await revealMenu(); await assertRevealed('from-search');
  await click('[data-project-workspace] nav button[aria-label="源代码管理"]');
  await revealMenu(); await assertRevealed('from-git');
  window.setContentSize(672,760); window.webContents.setZoomFactor(1.5); await delay(400);
  assert.ok(await js(`document.querySelector('[data-project-workspace]').clientWidth<420`),'single-pane project layout');
  await revealMenu(); await assertRevealed('narrow');
  check('tree reveal: repeated/background/collapsed/search/git/narrow; visible and focused');

}

async function verifyProjectDraftLayout(sessionID, projectRoot) {
  phase = "project draft layout";
  window.setContentSize(1440, 920);
  await js(`import('/src/state/projectRevealStore.ts').then(m => m.requestProjectFileReveal({sessionID:${JSON.stringify(sessionID)},rootPath:${JSON.stringify(projectRoot)},relativePath:'draft.txt'}))`);
  await waitFor(() => js(`Boolean(document.querySelector('[data-project-workspace] .monaco-editor textarea'))`), "source editor ready");
  await clickElement(`document.querySelector('[data-project-workspace] .monaco-editor .view-lines')`);
  await window.webContents.insertText("UNSAVED_LAYOUT_DRAFT ");
  const hasDraft = () => js(`document.querySelector('[data-project-workspace] .view-lines')?.textContent.includes('UNSAVED_LAYOUT_DRAFT')`);
  await waitFor(hasDraft, "native input modifies the file");
  await js(`window.__draftEditor = document.querySelector('[data-project-workspace] .monaco-editor')`);
  assert.equal(fs.readFileSync(path.join(projectRoot, "draft.txt"), "utf8"), "Original file\n", "fixture remains unsaved");
  window.setContentSize(672, 760);
  window.webContents.setZoomFactor(1.5);
  await delay(400);
  assert.ok(await js(`document.querySelector('[data-project-workspace]').clientWidth < 420`), "single-pane layout");
  await screenshot("draft-narrow");
  assert.ok(await hasDraft(), "unsaved file survives switching from wide to narrow layout");
  await click('[data-project-workspace] button[aria-label="项目文件"]');
  await clickElement(`Array.from(document.querySelectorAll('[data-project-workspace] nav + div button')).find(el => el.textContent.trim() === 'draft.txt')`);
  await waitFor(hasDraft, "unsaved file survives tree and viewer switching");
  window.webContents.setZoomFactor(1);
  window.setContentSize(1440, 920);
  await delay(400);
  assert.ok(await hasDraft(), "unsaved file survives returning to wide layout");
  assert.ok(await js(`window.__draftEditor === document.querySelector('[data-project-workspace] .monaco-editor')`), "layout changes preserve the editor instance and undo stack");
  await click('[data-project-workspace] button[aria-label="保存文件"]');
  await waitFor(() => fs.readFileSync(path.join(projectRoot, "draft.txt"), "utf8").includes("UNSAVED_LAYOUT_DRAFT"), "preserved draft saves to the original file");
  check("project draft survives wide/narrow/tree/viewer transitions and saves to the original file");
}

async function verifyStudioLibrary(sessionID, projectRoot, otherSessionID) {
  phase = 'canonical widget library';
  window.setContentSize(1440,920);
  const refresh=()=>js(`import('/src/studio/client.ts').then(async m=>{const {router}=await import('/src/main.tsx');await m.invalidateStudioItems(router.options.context.queryClient)})`);
  const navigate=async id=>{
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${JSON.stringify(id)}}}))`);
    await waitFor(()=>js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${id}"]'))`),'selected conversation');
    if(await js(`Boolean(document.querySelector('button[aria-label="打开工作区"]'))`))await click('button[aria-label="打开工作区"]');
    await waitFor(()=>js(`document.querySelector('.pudding-workspace-stage')?.dataset.transition==='idle'`),'workspace opening transition complete');
    await selectSurface('总览');
  };
  const settled=()=>js(`document.querySelector('[data-workspace-library]')?.getAttribute('aria-busy')==='false'`);
  const openFavorite=async title=>{
    await clickElement(`Array.from(document.querySelectorAll('[data-library-shortcuts] [data-library-open]')).find(el=>el.textContent.includes(${JSON.stringify(title)}))`);
  };
  const menu=async title=>{
    const sel=`button[aria-label="更多操作 ${title}"]`;
    await js(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({block:'center'})`);
    await click(sel);
  };
  const original=(await api(`/sessions/${sessionID}/studio/mounts`)).items.find(x=>x.id==='smoke-01');
  await api(`/sessions/${sessionID}/library/favorites`,'POST',{kind:'studio',savedItemID:original.itemID});
  await navigate(otherSessionID);await refresh();await waitFor(settled,'favorites loaded');
  // Switching back to a conversation whose workspace shows the overview focuses the conversation input, not the overview search.
  for (const id of [sessionID, otherSessionID]) {
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${JSON.stringify(id)}}}))`);
    await waitFor(()=>js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${id}"]'))`),'switched conversation');
  }
  await waitFor(settled,'overview shown again');
  await waitFor(()=>js(`document.activeElement?.matches('[data-chat-pane-role="primary"] textarea')`),'conversation input keeps focus beside the overview');
  await openFavorite('Widget 01');
  await waitFor(async()=>(await api(`/sessions/${otherSessionID}/studio/mounts`)).items.some(x=>x.itemID===original.itemID),'global favorite opened in current conversation');
  assert.equal(await js(`new URLSearchParams(location.search).get('session')`),otherSessionID);
  const opened=(await api(`/sessions/${otherSessionID}/studio/mounts`)).items.find(x=>x.itemID===original.itemID);
  await selectSurface('总览');await openFavorite('Widget 01');
  assert.equal((await api(`/sessions/${otherSessionID}/studio/mounts`)).items.filter(x=>x.itemID===original.itemID).length,1,'reopen reuses reference');
  await saveFixtureWidget(opened.itemID,'Canonical shared content');
  await refresh();await selectSurface('总览');await waitFor(settled,'renamed favorite rendered');
  await waitFor(()=>js(`document.querySelector('[data-library-shortcuts]').innerText.includes('Widget 01')`),'favorite uses canonical title');
  assert.equal((await api(`/sessions/${sessionID}/studio/mounts`)).items.find(x=>x.id==='smoke-01').title,'Widget 01');
  await menu('Widget 01');await clickText('取消收藏','[role="menuitem"]');
  await waitFor(async()=>!(await api(`/sessions/${otherSessionID}/library`)).entries.find(x=>x.savedItemID===original.itemID)?.favoriteID,'unfavorite persisted');
  assert.ok(await api(`/studio/items/${original.itemID}`));
  await js(`import('/src/state/workspaceStore.ts').then(m=>m.closeWorkspaceTab(${JSON.stringify(otherSessionID)},${JSON.stringify('studio:'+opened.id)}))`);
  await selectSurface('总览');await refresh();await waitFor(settled,'closed widget listed');
  await waitFor(()=>js(`document.querySelector('[data-library-studio]')?.innerText.includes('Widget 01')`),'unfavorited closed reference remains available');
  await clickElement(`Array.from(document.querySelectorAll('[data-library-studio] [data-library-open]')).find(el=>el.textContent.includes('Widget 01'))`);
  await waitFor(()=>js(`document.querySelector('[data-workspace-tab-key="studio:${opened.id}"]')?.dataset.selected==='true'`),'unfavorited content opens directly from Studio section');
  assert.equal((await api(`/sessions/${otherSessionID}/studio/mounts`)).items.filter(x=>x.itemID===original.itemID).length,1);
  assert.ok(await api(`/studio/items/${original.itemID}`));
  assert.ok((await api(`/sessions/${sessionID}/studio/mounts`)).items.some(x=>x.itemID===original.itemID));
  check('favorites share titles and content across conversations; unfavorited content opens from overview and reuses its reference');

  const origin=await api('/sessions','POST',{title:'Temporary source',provider:'mock',model:'mock'});
  const orphan=await seedWidget(origin.id,'orphan','Preserved widget','Keep this content');
  await api(`/sessions/${sessionID}/library/favorites`,'POST',{kind:'studio',savedItemID:orphan.itemID});
  await api(`/sessions/${origin.id}`,'DELETE');
  await navigate(sessionID);await refresh();await waitFor(settled,'favorite after source deletion');
  await openFavorite('Preserved widget');
  await waitFor(async()=>{try{return await js(`import('/src/studio/runtime.ts').then(async m=>(await m.inspectWidget(${JSON.stringify(orphan.itemID)},${JSON.stringify((await api('/studio/items/'+orphan.itemID)).activeRevision)})).text.includes('Keep this content'))`)}catch{return false}},'widget renders after source deletion');
  await selectSurface('总览');
  await menu('Preserved widget');await clickText('归档','[role="menuitem"]');
  await waitFor(async()=>!(await api('/studio/items')).items.some(x=>x.id===orphan.itemID),'archive hides resource');
  assert.ok(!(await api(`/sessions/${sessionID}/studio/mounts`)).items.some(x=>x.itemID===orphan.itemID));
  check('source conversation deletion preserves favorite widget; archiving hides it from every view');
  await screenshot('widget-library');
}

async function seedConversation(sessionID) {
  for (let i = 1; i <= 24; i++) {
    const response = await api(`/sessions/${sessionID}/submit`, "POST", {
      clientMessageID: `reading-${i}`,
      parts: [{ type: "text", text: `第${i}条阅读位置验收。` + "这是一段长消息，工作区变化后应该继续阅读同一位置。".repeat(24) }],
    });
    await waitFor(async () => (await api(`/sessions/${sessionID}/turns?limit=1`)).turns.some(turn => turn.id === response.turnID && turn.status === 'completed'), 'mock turn completed');
  }
}
async function verifyConversationResize(sessionID) {
  phase = "conversation resize anchors";
  window.setContentSize(1440, 920);
  window.webContents.focus();
  await js(`window.__resizeErrors = []; window.addEventListener('error', event => window.__resizeErrors.push(event.message));`);
  const viewport = `document.querySelector('.pudding-conversation[data-session-id="${sessionID}"] [data-transcript-viewport]')`;
  const measure = `(() => {
    const v = ${viewport}, list = v.querySelector('[role="list"]');
    const grid = list?.firstElementChild, tail = grid?.lastElementChild;
    return {width:v.clientWidth, paintedWidth:window.__paintedWidth, top:v.scrollTop, gap:v.scrollHeight-v.clientHeight-v.scrollTop,
      tailGap:tail ? v.getBoundingClientRect().bottom-tail.getBoundingClientRect().bottom : null,
      readingOffset: window.__readingTurnID ? v.querySelector('[data-transcript-turn-id="'+window.__readingTurnID+'"]')?.getBoundingClientRect().top-v.getBoundingClientRect().top : null,
      listHeight:list?.getBoundingClientRect().height, gridHeight:grid?.getBoundingClientRect().height};
  })()`;
  await waitFor(() => js(`Boolean(${viewport}?.querySelector('[data-transcript-turn-id]'))`), "long conversation rendered");
  if (process.env.PUDDING_SMOKE_SCENARIO === "conversation-markdown-resize") {
    assert.ok(await js(`${viewport}.querySelectorAll('.pudding-markdown table').length > 0`), "real Markdown tables rendered");
    assert.ok(await js(`${viewport}.querySelectorAll('.pudding-markdown ul ul').length > 0`), "nested Markdown lists rendered");
  }
  await delay(500);
  const bottomButton = `.pudding-conversation[data-session-id="${sessionID}"] .pudding-conversation-bottom-dock button`;
  if (await js(`Boolean(document.querySelector('${bottomButton}'))`)) await click(bottomButton);
  await waitFor(() => js(`${measure}.gap < 2`), "conversation initially pinned");
  const record = async (name, action) => {
    // ResizeObserver delivers every size change before the frame that paints
    // it, and the transcript corrects its offset in that delivery. A sample
    // taken after a window resize or layout commit but before that frame
    // measures a layout that is never painted, so only delivered widths count.
    await js(`(() => { const v=${viewport}; window.__paintedWidth=v.clientWidth; window.__widthObserver?.disconnect();
      window.__widthObserver=new ResizeObserver(() => { window.__paintedWidth=v.clientWidth; }); window.__widthObserver.observe(v); })()`);
    const before = await js(measure);
    await js(`window.__resizeFrames = []; (function frame() {
      window.__resizeTimer = setTimeout(() => window.__resizeFrames.push(${measure}), 0);
      window.__resizeFrame = requestAnimationFrame(frame);
    })()`);
    await action();
    await delay(400);
    const frames = await js(`cancelAnimationFrame(window.__resizeFrame); clearTimeout(window.__resizeTimer); window.__resizeFrames`);
    const samples = frames.filter(row => row.width === row.paintedWidth);
    const unpainted = frames.length - samples.length;
    const gap = Math.max(...samples.map(row => Math.abs(row.gap)));
    const tailDrift = Math.max(...samples.map(row => Math.abs(row.tailGap)));
    fs.writeFileSync(path.join(reportDir, `${name}.json`), JSON.stringify({before, gap, tailDrift, unpainted, samples:frames}, null, 2));
    console.info("[conversation-resize]", JSON.stringify({name, gap, tailDrift, frames:samples.length, unpainted}));
    assert.ok(samples.length > 10, "captured resize frames");
    assert.ok(Math.max(...samples.map(row => row.width))-Math.min(...samples.map(row => row.width)) > 20, `${name}: transcript actually changes width`);
    if (before.readingOffset !== null) {
      const drift = Math.max(...samples.map(row => Math.abs(row.readingOffset-before.readingOffset)));
      console.info("[conversation-resize] READING", JSON.stringify({name, drift}));
      assert.ok(drift < 2, `${name}: reading turn stays anchored in every painted frame`);
      assert.ok(samples.every(row => row.gap > 100), "history resize never pulls the reader to latest");
    } else {
      assert.ok(gap < 2 && tailDrift < 2, `${name}: latest content stays pinned in every painted frame`);
    }
    check(name);
  };
  const dragDivider = async (distance, steps, interval, cycles = 1) => {
    const point = await js(`(() => {const r=document.querySelector('.pudding-shell-divider').getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y+r.height/2)}})()`);
    window.webContents.sendInputEvent({type:"mouseMove", ...point});
    window.webContents.sendInputEvent({type:"mouseDown", ...point, button:"left", clickCount:1});
    for (let step = 1; step <= steps; step++) {
      window.webContents.sendInputEvent({type:"mouseMove", x:point.x+Math.round(Math.sin(step / steps * Math.PI * 2 * cycles)*distance), y:point.y, button:"left"});
      await delay(interval);
    }
    window.webContents.sendInputEvent({type:"mouseUp", ...point, button:"left", clickCount:1});
  };
  const dividerGeometry = () => js(`(() => {
    const stage = document.querySelector('.pudding-session-stage');
    const layout = stage.parentElement.getBoundingClientRect();
    const chat = document.querySelector('.pudding-agent-console').getBoundingClientRect();
    const divider = document.querySelector('.pudding-shell-divider').getBoundingClientRect();
    return {layoutWidth:layout.width, chatWidth:chat.width, railWidth:chat.left-layout.left,
      dividerOffset:divider.left-layout.left, x:Math.round(divider.x), y:Math.round(divider.y+divider.height/2)};
  })()`);
  for (const [name, action] of [
    ["divider-click", () => dragDivider(0, 1, 20)],
    ["divider-return-to-start", () => dragDivider(40, 8, 20)],
  ]) {
    const before = await dividerGeometry();
    await action();
    await waitFor(() => js(`!document.querySelector('.pudding-agent-console-resize-shield')`), `${name}: pointer released`);
    assert.ok(Math.abs((await dividerGeometry()).chatWidth-before.chatWidth) < 1, `${name}: unchanged drag ends at its original width`);
    window.setContentSize(1560, 920);
    await waitFor(() => js(`innerWidth === 1560`), `${name}: window resized`);
    await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    const resized = await dividerGeometry();
    assert.equal(resized.railWidth, before.railWidth, `${name}: sidebar stays in the same presentation`);
    const expectedOffset = before.dividerOffset / before.layoutWidth * resized.layoutWidth;
    assert.ok(Math.abs(resized.dividerOffset-expectedOffset) < 1, `${name}: unchanged drag retains proportional window resizing`);
    const point = {x:resized.x, y:resized.y};
    window.webContents.sendInputEvent({type:"mouseMove", ...point});
    window.webContents.sendInputEvent({type:"mouseDown", ...point, button:"left", clickCount:1});
    window.webContents.sendInputEvent({type:"mouseMove", x:point.x+1, y:point.y, button:"left"});
    await waitFor(() => js(`Boolean(document.querySelector('.pudding-agent-console-resize-shield'))`), `${name}: next drag started`);
    await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    const moved = await dividerGeometry();
    window.webContents.sendInputEvent({type:"mouseUp", x:point.x+1, y:point.y, button:"left", clickCount:1});
    await waitFor(() => js(`!document.querySelector('.pudding-agent-console-resize-shield')`), `${name}: next drag released`);
    assert.ok(Math.abs(moved.dividerOffset-resized.dividerOffset-1) < 1, `${name}: the next one-pixel drag does not jump`);
    window.setContentSize(1440, 920);
    await waitFor(() => js(`innerWidth === 1440`), `${name}: original window size restored`);
    await delay(150);
    check(`${name}: responsive width restored and next drag stays continuous`);
  }
  await record("divider-resize", () => dragDivider(140, 80, 20));
  // Finish at a different width. If the last move is still pending on release,
  // its ResizeObserver callback can hide a scroll jump during the handoff.
  const originalWidth = (await js(measure)).width;
  for (const [name, width] of [["wide", 820], ["narrow", originalWidth]]) {
    await record(`divider-release-${name}`, async () => {
      const {x, y, chatWidth} = await dividerGeometry();
      const endX = Math.round(x + width - chatWidth);
      window.webContents.sendInputEvent({type:"mouseMove", x, y});
      window.webContents.sendInputEvent({type:"mouseDown", x, y, button:"left", clickCount:1});
      window.webContents.sendInputEvent({type:"mouseMove", x:endX, y, button:"left"});
      await waitFor(() => js(`window.__paintedWidth === ${width} && ${measure}.gap < 2`), `${name}: pinned before release`);
      window.webContents.sendInputEvent({type:"mouseUp", x:endX, y, button:"left", clickCount:1});
      window.webContents.sendInputEvent({type:"mouseMove", x:endX-Math.round(width/2), y});
    });
    assert.equal((await js(measure)).width, width, `${name}: released width is retained`);
  }
  const labels = await js(`import('/src/i18n/index.ts').then(({translate}) =>
    ['rail.collapse', 'rail.expand', 'workspace.focus', 'workspace.exitFocus', 'workspace.collapse', 'workspace.open']
      .map(key => translate(key, 'zh-CN')))`);
  const clickLabel = label => click(`button[aria-label="${label}"]`);
  const [collapse, open] = labels.slice(-2);
  await record("collapse-at-latest", () => clickLabel(collapse));
  await record("open-at-latest", () => clickLabel(open));
  const point = await js(`(() => { const r=${viewport}.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+100)}; })()`);
  window.webContents.sendInputEvent({type:"mouseMove", ...point});
  window.webContents.sendInputEvent({type:"mouseWheel", ...point, deltaX:0, deltaY:1600});
  await delay(600);
  // The viewport extends under the toolbar. Locate the turn at the first
  // readable pixel so the last 40px aren't already behind the toolbar.
  const readingTop = `v.getBoundingClientRect().top + parseFloat(getComputedStyle(v).scrollPaddingTop)`;
  await js(`(() => { const v=${viewport}, top=${readingTop};
    window.__readingTurnID=Array.from(v.querySelectorAll('[data-transcript-turn-id]')).find(el => el.getBoundingClientRect().bottom > top+1).dataset.transcriptTurnId;
  })()`);
  await record("history-divider-resize", () => dragDivider(140, 80, 20));
  // Leave only the end of the reading turn below the toolbar. Widening
  // lifts that end above the top; the same turn must stay anchored while the
  // column narrows back.
  await js(`(() => { const v=${viewport}, top=${readingTop};
    const turns=Array.from(v.querySelectorAll('[data-transcript-turn-id]'));
    const turn=turns[turns.findIndex(el => el.getBoundingClientRect().bottom > top+1)-1];
    v.scrollTop += turn.getBoundingClientRect().bottom-top-40;
    window.__readingTurnID=turn.dataset.transcriptTurnId;
  })()`);
  await delay(300);
  await record("history-turn-end-divider-resize", () => dragDivider(140, 40, 20, 0.5));
  await js(`delete window.__readingTurnID`);
  await click(bottomButton);
  await delay(400);
  if (process.env.PUDDING_SMOKE_SCENARIO === "conversation-markdown-resize") {
    for (const width of [1100, 1800, 2300]) {
      window.setContentSize(width, 920);
      await delay(400);
      await record(`markdown-divider-${width}`, () => dragDivider(420, 320, 4));
    }
    window.setContentSize(1440, 920);
    await delay(400);
  }
  for (const label of labels) {
    await record(`resize-${label}`, () => clickLabel(label));
  }
  await input(`.pudding-conversation[data-session-id="${sessionID}"] textarea`, "改变宽度时，输入框换行也不能让消息跳动。".repeat(6));
  await delay(400);
  await record("window-resize-with-draft", async () => {
    for (const width of [1560, 1680, 1560, 1440, 1320, 1440]) {
      window.setContentSize(width, 920);
      await delay(120);
    }
  });
  assert.deepEqual(await js(`window.__resizeErrors`), [], "no resize observer loops or window errors");
}

async function verifyConversationRestore(primaryID, secondaryID) {
  phase = 'conversation restoration';
  window.setContentSize(1440, 920);
  const root = (id) => `.pudding-conversation[data-session-id="${id}"]`;
  const viewport = (id) => `document.querySelector('${root(id)} [data-transcript-viewport]')`;
  const draft = (id) => js(`import('/src/state/sessionDraftStore.ts').then(m => m.useSessionDraftStore.getState().drafts[${JSON.stringify(id)}])`);
  const navigate = async (id) => {
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${JSON.stringify(id)}}}))`);
    await waitFor(() => js(`Boolean(${viewport(id)}?.querySelector('[data-transcript-turn-id]'))`), 'conversation ready');
    await delay(350);
  };
  const readingPosition = (id) => js(`(() => {
    const v=${viewport(id)}, top=v.getBoundingClientRect().top;
    const el=Array.from(v.querySelectorAll('[data-transcript-turn-id]')).find(el => el.getBoundingClientRect().bottom > top + 1);
    return {turn:el?.dataset.transcriptTurnId, offset:el?.getBoundingClientRect().top-top, scrollTop:v.scrollTop, end:v.scrollHeight-v.clientHeight-v.scrollTop};
  })()`);
  const readHistory = async (id, distance) => {
    const point = await js(`(() => { const r=${viewport(id)}.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+100)}; })()`);
    window.webContents.focus();
    await waitFor(() => js('document.hasFocus()'), 'reading renderer focused');
    window.webContents.sendInputEvent({type:'mouseMove',...point});
    for (let step = 0; step < 4; step++) {
      window.webContents.sendInputEvent({type:'mouseWheel',...point,deltaX:0,deltaY:distance/4});
      await delay(100);
    }
    await delay(600);
    const position = await readingPosition(id);
    assert.ok(position.end > 500, 'fixture actually reads history above the latest turn');
    return position;
  };
  const assertPosition = async (id, expected, label) => {
    const actual = await readingPosition(id);
    console.info('[workspace-smoke] READING', JSON.stringify({label, expected, actual}));
    assert.equal(actual.turn, expected.turn, `${label}: same reading turn`);
    assert.ok(Math.abs(actual.offset - expected.offset) < 4, `${label}: reading offset preserved`);
  };
  await navigate(primaryID);
  await input(`${root(primaryID)} textarea`, '会话甲的草稿');
  let releaseUpload;
  window.webContents.session.webRequest.onBeforeRequest({urls:[`${apiBase}/sessions/${primaryID}/attachments`]}, (_details, callback) => { releaseUpload = () => callback({}); });
  await js(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['conversation attachment'], 'reading-state.txt', {type:'text/plain'}));
    const input=document.querySelector('${root(primaryID)} input[type="file"]');
    input.files=transfer.files; input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await waitFor(() => Boolean(releaseUpload), 'attachment upload held in flight');
  await navigate(secondaryID);
  await input(`${root(secondaryID)} textarea`, '会话乙的草稿');
  releaseUpload();
  window.webContents.session.webRequest.onBeforeRequest(null);
  await waitFor(async () => (await draft(primaryID)).attachments[0]?.status === 'uploaded', 'real attachment uploaded');
  assert.equal((await draft(secondaryID)).attachments.length, 0, 'delayed upload belongs only to original session');
  await navigate(primaryID);
  assert.ok(await js(`document.querySelector('${root(primaryID)}').textContent.includes('reading-state.txt')`), 'uploaded attachment is visible after switching back');
  check('attachment upload completing after a session switch remains in its source draft');
  const originalDraft = await draft(primaryID);
  const [focus, exitFocus] = await js(`import('/src/i18n/index.ts').then(({translate}) =>
    ['workspace.focus', 'workspace.exitFocus'].map(key => translate(key)))`);
  let before = await readHistory(primaryID, 1800);
  const cycleLayout = async (position) => {
    await click(`button[aria-label="${focus}"]`);
    await delay(400);
    await click(`button[aria-label="${exitFocus}"]`);
    await delay(400);
    await assertPosition(primaryID, position, 'focus round trip');
    await click('[data-workspace-toggle]');
    await delay(400);
    await click('[data-workspace-toggle]');
    await delay(400);
    await assertPosition(primaryID, position, 'workspace round trip');
  };
  await cycleLayout(before);
  assert.deepEqual(await draft(primaryID), originalDraft, 'layout toggles preserve complete draft and attachment');
  check('focus/workspace toggles preserve conversation draft, attachment and reading position');
  await click(`${root(primaryID)} button[aria-label="跳到最新"]`);
  await waitFor(async () => (await readingPosition(primaryID)).end < 8, 'prepare near-bottom reading');
  before = await readHistory(primaryID, 650);
  await cycleLayout(before);
  check('layout changes near the bottom do not resume latest following');
  await navigate(secondaryID);
  await input(`${root(secondaryID)} textarea`, '会话乙的草稿');
  const secondPosition = await readHistory(secondaryID, 2600);
  await navigate(primaryID);
  assert.equal(await js(`document.querySelector('${root(primaryID)} textarea').value`), originalDraft.text);
  assert.deepEqual(await draft(primaryID), originalDraft);
  check('session switching preserves separate composer text and attachment');
  await assertPosition(primaryID, before, 'primary session restored');
  await navigate(secondaryID);
  await assertPosition(secondaryID, secondPosition, 'secondary session restored');
  check('independent reading positions restored across sessions');
  // A past jump-to-latest command must not replay on the next session mount.
  await click(`${root(secondaryID)} button[aria-label="跳到最新"]`);
  await waitFor(async () => (await readingPosition(secondaryID)).end < 8, 'jump reaches latest');
  const afterJump = await readHistory(secondaryID, 2100);
  await navigate(primaryID);
  await navigate(secondaryID);
  await assertPosition(secondaryID, afterJump, 'history after previous jump');
  check('past jump-to-latest command does not override restored history');

  const append = async (id, key) => {
    const response = await api(`/sessions/${id}/submit`, 'POST', {clientMessageID:key,parts:[{type:'text',text:'新的消息不应打断历史阅读。'}]});
    await waitFor(async () => (await api(`/sessions/${id}/turns?limit=1`)).turns.some(t => t.id === response.turnID && t.status === 'completed'), 'appended turn completed');
    await delay(350);
    return response.turnID;
  };
  await append(secondaryID, 'read-while-appending');
  await assertPosition(secondaryID, afterJump, 'new message while reading history');
  await click(`${root(secondaryID)} .pudding-conversation-bottom-dock button`);
  await append(secondaryID, 'follow-while-appending');
  await waitFor(async () => (await readingPosition(secondaryID)).end < 8, 'latest continues following new messages');
  await navigate(primaryID);
  await navigate(secondaryID);
  assert.ok((await readingPosition(secondaryID)).end < 8, 'latest position survives session switch');
  check('new messages preserve history reading; explicit latest remains pinned');

  const visitStudio = async (whileAway) => {
    await click('[data-primary-space="studio"]');
    await waitFor(() => js(`document.querySelector('[data-studio]')?.checkVisibility()`), 'Studio visible');
    assert.ok(await js(`!${viewport(secondaryID)}.checkVisibility() && !document.activeElement.closest('[data-chat-pane-role]')`), 'retained chat is hidden and releases focus');
    const result = await whileAway?.();
    await click('[data-primary-space="sessions"]');
    await waitFor(() => js(`${viewport(secondaryID)}?.checkVisibility() && document.activeElement.matches('[data-chat-pane-role="primary"] [data-composer-text-input]')`), 'chat visible and primary composer focused');
    return result;
  };
  const appended = await visitStudio(() => append(secondaryID, 'reply-while-in-studio'));
  await waitFor(() => js(`${viewport(secondaryID)}.querySelector('[data-transcript-turn-id="${appended}"]')?.checkVisibility()`), 'reply received in Studio appears on return');
  assert.equal(await js(`document.activeElement.value`), '会话乙的草稿');
  check('returning from Studio resumes the draft and shows the new reply');

  // An explicit reveal of an older, unloaded turn takes precedence over the saved position.
  const firstTurn = (await api(`/sessions/${primaryID}/turns?limit=100`)).turns[0];
  await js(`import('/src/state/transcriptRevealStore.ts').then(m=>m.requestTranscriptTurnReveal(${JSON.stringify(primaryID)},${JSON.stringify(firstTurn.id)},'assistant'))`);
  await navigate(primaryID);
  await waitFor(() => js(`Boolean(${viewport(primaryID)}.querySelector('[data-transcript-turn-id="${firstTurn.id}"] [data-transcript-turn-reveal]'))`), 'explicit reveal loads and highlights older turn');
  const oldestPosition = await readingPosition(primaryID);
  await navigate(secondaryID);
  await navigate(primaryID);
  await assertPosition(primaryID, oldestPosition, 'paginated history restored');
  check('explicit turn reveal overrides saved position; older loaded history then restores');

  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${JSON.stringify(primaryID)},split:${JSON.stringify(secondaryID)}}}))`);
  await waitFor(() => js(`Boolean(${viewport(secondaryID)})`), 'split conversation mounted');
  await delay(400);
  assert.ok(await js(`document.activeElement?.matches('${root(primaryID)} textarea') && !document.querySelector('${root(secondaryID)}').contains(document.activeElement)`), 'opening the split pane keeps focus in the primary composer');
  const splitPosition = await readHistory(secondaryID, 1800);
  await js(`window.__splitReadingViewport = ${viewport(secondaryID)}; true`);
  await visitStudio();
  assert.ok(await js(`window.__splitReadingViewport === ${viewport(secondaryID)}`), 'Studio switch reuses the split transcript');
  await assertPosition(secondaryID, splitPosition, 'Studio round trip');
  assert.deepEqual(await draft(primaryID), originalDraft, 'Studio switch preserves the primary draft and attachment');
  check('Studio returns to the same split transcript and reading position');
  await navigate(primaryID);
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${JSON.stringify(primaryID)},split:${JSON.stringify(secondaryID)}}}))`);
  await waitFor(() => js(`Boolean(${viewport(secondaryID)})`), 'split conversation reopened');
  await delay(400);
  await assertPosition(secondaryID, splitPosition, 'split pane reopened');
  await navigate(secondaryID);
  assert.ok((await readingPosition(secondaryID)).end < 8, 'split reading does not overwrite primary reading position');
  check('split pane unmount/reopen restores its own reading position');
  await click(`${root(secondaryID)} textarea`);
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'F',modifiers:['meta']});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'F',modifiers:['meta']});
  await waitFor(() => js(`Boolean(document.querySelector('${root(secondaryID)} input[aria-label="搜索当前对话"]'))`), 'native find shortcut opens conversation search');
  await input(`${root(secondaryID)} input[aria-label="搜索当前对话"]`, '第1条阅读位置验收');
  await waitFor(() => js(`Boolean(${viewport(secondaryID)}.querySelector('[data-transcript-search-active]'))`), 'search loads and navigates to uncached old message');
  assert.ok(await js(`${viewport(secondaryID)}.querySelector('[data-transcript-search-active]').textContent.includes('第1条阅读位置验收')`));
  await click(`${root(secondaryID)} button[aria-label="关闭对话搜索"]`);
  check('native conversation search navigates from latest to an unloaded older message');
  await screenshot('conversation-restored');
}

async function verifyEditorContinuity(sessionID, secondaryID, projectRoot) {
  phase = 'editor continuity';
  window.setContentSize(1440, 920);
  const open = async (name, targetSessionID = sessionID) => {
    await js(`import('/src/state/projectRevealStore.ts').then(m => m.requestProjectFileReveal({sessionID:${JSON.stringify(targetSessionID)},rootPath:${JSON.stringify(projectRoot)},relativePath:${JSON.stringify(name)}}))`);
    await waitFor(async () => (await tabs()).some(tab => tab.title === name && tab.selected), 'open ' + name);
    await js(`Array.from(document.querySelectorAll('[data-project-workspace] .pudding-workspace-tab-select')).find(el=>el.textContent===${JSON.stringify(name)}).dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  };
  const activate = async (name) => {
    await waitFor(() => js(`Array.from(document.querySelectorAll('[data-project-workspace] .pudding-workspace-tab-select')).some(el=>el.textContent===${JSON.stringify(name)})`), 'tab ready ' + name);
    await js(`Array.from(document.querySelectorAll('[data-project-workspace] .pudding-workspace-tab-select')).find(el=>el.textContent===${JSON.stringify(name)}).scrollIntoView({block:'nearest',inline:'nearest'})`);
    await js(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
    await clickElement(`Array.from(document.querySelectorAll('[data-project-workspace] .pudding-workspace-tab-select')).find(el=>el.textContent===${JSON.stringify(name)})`);
    await waitFor(async () => (await tabs()).some(tab => tab.title === name && tab.selected), 'activate ' + name);
    await delay(150);
  };
  await open('continuity-a.ts');
  await waitFor(() => js(`Boolean(document.querySelector('[data-project-document]:not([hidden]) .monaco-editor textarea'))`), 'source editor ready');
  await js(`(async()=>{
    const {editor}=await import('/__workspace_editor.js');
    window.__monaco=editor;
    window.__editorA=editor.getEditors().find(e=>e.getDomNode()?.getClientRects().length);
    window.__modelA=window.__editorA.getModel();
    window.__editorA.setPosition({lineNumber:2,column:3});
    window.__editorA.focus();
  })()`);
  await window.webContents.insertText('PRESERVED_UNDO');
  await waitFor(() => js(`window.__modelA.getValue().includes('PRESERVED_UNDO')`), 'native editor edit');
  await js(`(async()=>{
    const e=window.__editorA;e.setPosition({lineNumber:1,column:1});
    await e.getAction('editor.fold').run();
    e.setPosition({lineNumber:70,column:4});e.setScrollTop(800);
  })()`);
  await delay(200);
  const before = await js(`window.__editorA.saveViewState()`);
  assert.ok(before.contributionsState['editor.contrib.folding'].collapsedRegions?.length, 'fixture has a collapsed code block');
  await open('continuity-b.ts');
  await waitFor(() => js(`window.__monaco.getEditors().length===2`), 'second editor created');
  await js(`window.__editorB=window.__monaco.getEditors().find(e=>e!==window.__editorA);window.__editorB.setPosition({lineNumber:2,column:1});window.__editorB.focus()`);
  await window.webContents.insertText('SECOND_FILE');
  await waitFor(() => js(`window.__editorB.getValue().includes('SECOND_FILE')`), 'second file edit');
  await activate('continuity-a.ts');
  const after = await js(`window.__editorA.saveViewState()`);
  console.info('[editor-continuity]', JSON.stringify({before,after}));
  assert.ok(await js(`window.__monaco.getEditors().includes(window.__editorA)`), 'original editor retained');
  assert.deepEqual(after.cursorState, before.cursorState, 'cursor retained');
  assert.deepEqual(after.viewState, before.viewState, 'scroll retained');
  assert.deepEqual(after.contributionsState, before.contributionsState, 'folding retained');
  window.webContents.focus();
  await js(`window.__editorA.focus()`);
  await waitFor(() => js('document.hasFocus() && window.__editorA.hasTextFocus()'), 'undo editor focused');
  assert.ok(await js(`window.__modelA.canUndo()`), 'undo stack retained');
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Z',modifiers:['meta']});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'Z',modifiers:['meta']});
  await waitFor(() => js(`!window.__modelA.getValue().includes('PRESERVED_UNDO')`), 'undo survives tab switching');
  assert.ok(await js(`window.__editorB.getValue().includes('SECOND_FILE')`), 'undo remains scoped to file A');
  check('file switches preserve cursor, scroll, folds and native undo; edits isolated per file');

  await open('file-01.md');
  await waitFor(() => js(`Boolean(document.querySelector('[data-project-document]:not([hidden]) .pudding-crepe-content[contenteditable="true"]'))`), 'Markdown editor ready');
  await js(`window.__markdown=document.querySelector('[data-project-document]:not([hidden]) .pudding-crepe-content');window.__markdownScroll=document.querySelector('[data-project-document]:not([hidden]) .pudding-editor-viewport')`);
  await activate('continuity-a.ts');
  await activate('file-01.md');
  assert.ok(await js(`window.__markdown===document.querySelector('[data-project-document]:not([hidden]) .pudding-crepe-content')`), 'Markdown editor retained');
  check('Markdown editor instance retained across file switches');

  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${JSON.stringify(secondaryID)}}}))`);
  await open('continuity-a.ts', secondaryID);
  await waitFor(() => js(`window.__monaco.getEditors().length===3`), 'separate editor in second session');
  assert.ok(await js(`!window.__monaco.getEditors().find(e=>e.getDomNode()?.getClientRects().length).getValue().includes('SECOND_FILE')`), 'second session has independent state');
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${JSON.stringify(sessionID)}}}))`);
  await activate('continuity-b.ts');
  assert.ok(await js(`window.__monaco.getEditors().includes(window.__editorB)&&window.__editorB.getValue().includes('SECOND_FILE')`), 'returning to session retains its unsaved draft');
  await click('[data-project-document]:not([hidden]) button[aria-label="保存文件"]');
  await waitFor(() => fs.readFileSync(path.join(projectRoot, 'continuity-b.ts'),'utf8').includes('SECOND_FILE'), 'save correct file after session switch');
  await activate('continuity-a.ts');
  await clickElement(`Array.from(document.querySelectorAll('[data-project-workspace] .pudding-workspace-content-tab')).find(el=>el.querySelector('.pudding-workspace-tab-select').textContent==='continuity-a.ts').querySelector('button[aria-label^="关闭"]')`);
  await waitFor(() => js(`window.__modelA.isDisposed()`), 'closing tab disposes its model');
  assert.equal(await js(`window.__monaco.getEditors().length`), 2, 'other open editor models retained');
  check('session switching preserves file drafts; save routes correctly; close disposes only that file');
}

async function verifyBatchCloseWidgets(sessionID) {
  phase = "close automatically persisted widgets";
  const ids = ["smoke-01", "smoke-02"];
  for (const id of ids) {
    const item=(await api(`/sessions/${sessionID}/studio/mounts`)).items.find(item=>item.id===id);
    await saveFixtureWidget(item.itemID,`Persisted ${id}`);
  }
  await js(`import('/src/main.tsx').then(({router}) => router.options.context.queryClient.invalidateQueries({queryKey:['session',${JSON.stringify(sessionID)},'studio','mounts']}))`);
  await selectTopTab("studio:smoke-01");
  const point = await js(`(() => {const r=document.querySelector('[data-workspace-tab-key="studio:smoke-01"]').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
  window.webContents.sendInputEvent({type:"mouseDown",...point,button:"right",clickCount:1});
  window.webContents.sendInputEvent({type:"mouseUp",...point,button:"right",clickCount:1});
  await clickText("关闭全部标签", '[role="menuitem"]');
  await waitFor(() => js(`!document.querySelector('.pudding-workspace-tabs-scroll [data-workspace-tab-key]')`), "batch closes without another save");
  assert.equal(await js(`Boolean(document.querySelector('[role="alertdialog"]'))`),false);
  const items=(await api(`/sessions/${sessionID}/studio/mounts`)).items;
  assert.equal(items.length,20,'closing tabs retains conversation references');
  for(const id of ids){
    const item=items.find(item=>item.id===id);
    const widget=await api(`/studio/items/${item.itemID}`);
    const source=await api(`/studio/items/${item.itemID}/revisions/${widget.activeRevision}`);
    assert.ok(source.package.files["src/App.tsx"].includes(`Persisted ${id}`),'closing preserves canonical content');
  }
  check("batch close keeps automatically persisted widgets without save prompts or copies");
}

async function verifyPreviewNarrow(sessionID) {
  phase = "preview narrow";
  window.setContentSize(1440, 920);
  await js(`(async () => {
    const {router} = await import('/src/main.tsx');
    await router.navigate({to:'/',search:{session:${JSON.stringify(sessionID)}}});
    const {openFilePreview} = await import('/src/state/filePreviewStore.ts');
    openFilePreview({sessionID:${JSON.stringify(sessionID)},path:'preview.txt',content:'NARROW_PREVIEW_CONTENT',source:'read',lineStart:1,lineStep:1,truncated:false});
  })()`);
  await waitFor(() => js(`document.body.innerText.includes('NARROW_PREVIEW_CONTENT')`), "preview opens in project");
  window.setContentSize(672, 760);
  window.webContents.setZoomFactor(1.5);
  await delay(400);
  await screenshot("preview-narrow");
  assert.ok(await js(`document.body.innerText.includes('NARROW_PREVIEW_CONTENT')`), "preview stays visible when no project file is selected");
  check("standalone file preview remains visible in a narrow project");
}

async function verifyComputerPreview(sessionID, otherSessionID) {
  phase = 'native computer preview';
  assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
  const {ComputerUseHost} = require('../computer-use-host.cjs');
  const native = new ComputerUseHost({binaryPath:path.join(repo, 'bin/Pudding Computer Use.app/Contents/MacOS/PuddingComputerUseHelper')});
  const children = [];
  let stacked;
  const fixtureBundleID = 'com.teatak.pudding.computer-use-fixture';
  const fixtureApp = path.join(repo, 'bin/Pudding Computer Use Fixture.app');
  const fixture = async () => {
    const child = spawn(path.join(fixtureApp, 'Contents/MacOS/PuddingComputerUseFixture'), [], {stdio:'ignore'});
    children.push(child);
    await waitFor(async () => {
      assert.ok(!exited(child), `fixture exited: ${child.exitCode}/${child.signalCode}`);
      const apps = (await native.listApps()).apps;
      const own = apps.find(a => a.instances.some(i => i.pid === child.pid));
      if (own) assert.equal(own.bundleID, fixtureBundleID, 'fixture reports its own bundle ID');
      return own?.bundleID === fixtureBundleID;
    }, 'native fixture starts');
    const used = await native.useApp({bundleID:fixtureBundleID,appPath:fixtureApp,pid:child.pid,foreground:false});
    const target = used.windows.find(w => w.title === 'Computer Use Fixture'); assert.ok(target); return {...target,appID:fixtureBundleID};
  };
  const exited = child => child.exitCode !== null || child.signalCode !== null;
  const entry = (appID = fixtureBundleID) => computerPreviewManager.entries.get(JSON.stringify([sessionID, appID]));
  const image = () => js(`document.querySelector('[data-computer-preview] img[draggable="false"]')?.src`);
  const startTurn = async (id, key, words = 2000) => {
    const result = await api(`/sessions/${id}/submit`, 'POST', {clientMessageID:key,parts:[{type:'text',text:'preview '.repeat(words)}]});
    await waitFor(() => js(`import('/src/state/overlayStore.ts').then(m => m.useOverlayStore.getState().runningTurns[${JSON.stringify(id)}] === ${JSON.stringify(result.turnID)})`), 'real SSE turn begins');
    await waitFor(() => [...computerPreviewManager.clients.values()].some(c => c.sessionID === id && c.turnID === result.turnID), 'preview turn subscription');
    return result.turnID;
  };
  const operation = async (target, turnID, id = sessionID, expectedError) => {
    const response = await fetch(`${computerBridgeIdentity.url}/computer/observe`, {
      method:'POST',headers:{authorization:`Bearer ${computerBridgeIdentity.token}`,'content-type':'application/json','x-pudding-turn-id':turnID},
      body:JSON.stringify({sessionID:id,appID:target.appID,windowID:target.windowID,maxElements:30}),
    });
    const result = await response.json();
    if (expectedError) {
      assert.equal(response.ok, false);
      assert.equal(result.code, expectedError);
    } else assert.ok(response.ok, JSON.stringify(result));
  };
  const live = target => waitFor(async () => entry(target.appID)?.target.pid === target.pid
    && Boolean(await js(`document.querySelector('[data-computer-preview][data-app-id="${target.appID}"] img')?.src`)), 'real live preview frame');
  const settle = () => waitFor(() => js(`!Array.from(document.querySelectorAll('.pudding-workspace-stage')).some(el => ['opening','closing'].includes(el.dataset.transition))`), 'workspace transition settles');
  const chatGeometry = () => js(`Array.from(document.querySelectorAll('.pudding-conversation .pudding-chat-column')).map(el => {
    const r = el.getBoundingClientRect(); return {left:r.left,width:r.width};
  })`);
  let expectedReveals = 0;
  const clickPreview = async target => {
    assert.equal(previewReveals.length, expectedReveals, 'no unsolicited preview reveal');
    phase = `preview reveal ${target.appID} PID ${target.pid}`;
    await click(`[data-computer-preview][data-app-id="${target.appID}"]`);
    const index = expectedReveals++;
    // Activation happens before AXRaise/readiness completes. Checking active PID
    // alone allowed a failed reveal to pass and race the next test's focus change.
    await waitFor(() => previewReveals[index]?.finishedAt, 'native reveal settles');
    const record = previewReveals[index];
    assert.equal(record.request.windowID, target.windowID);
    assert.equal(record.error, undefined, JSON.stringify(record));
    assert.equal(record.result, true, 'native window readiness confirmed');
    const apps = (await native.listApps()).apps;
    assert.ok(apps.find(a => a.bundleID === target.appID)?.instances.some(i => i.pid === target.pid && i.active), 'exact preview instance is foreground');
    phase = 'native computer preview';
  };
  try {
    const permissions = await native.permissions(); assert.ok(permissions.accessibility && permissions.screenRecording);
    // A separate, disposable bundle exercises real two-App capture and stacking.
    const stackedApp = path.join(home, 'Stack Fixture.app');
    const stackedID = 'com.teatak.pudding.preview-stack-fixture';
    fs.cpSync(fixtureApp, stackedApp, {recursive:true});
    await runFile('/usr/libexec/PlistBuddy', ['-c', `Set :CFBundleIdentifier ${stackedID}`, path.join(stackedApp, 'Contents/Info.plist')]);
    await runFile('xcrun', ['clang', '-fobjc-arc', '-framework', 'AppKit', path.join(__dirname, 'macos-preview-fixture.m'), '-o', path.join(stackedApp, 'Contents/MacOS/PuddingComputerUseFixture')]);
    await runFile('/usr/bin/codesign', ['--force', '--sign', '-', stackedApp]);
    // Launch this new bundle through LaunchServices, as a normal new App.
    const stackedUsed = await native.useApp({bundleID:stackedID,appPath:stackedApp,foreground:false});
    stacked = {...stackedUsed.windows.find(w => w.title === 'Computer Use Fixture'),appID:stackedID};
    assert.ok(stacked.windowID && stacked.pid, 'second App exposes its native window');
    const first = await fixture(), second = await fixture();
    window.setContentSize(1440, 920);
    await click('button[aria-label="收起工作区"]'); await settle();
    const turnID = await startTurn(sessionID, 'preview-running');
    const artifactChatGeometry = await chatGeometry();
    // A stale window must never mount a loading/stopped card, even briefly.
    const expired = await fixture();
    await native.quitApp({bundleID:fixtureBundleID,pid:expired.pid});
    await js(`window.__invalidPreviewMounts = 0; window.__invalidPreviewObserver = new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes)
        if (node.nodeType === 1 && (node.matches('[data-computer-preview]') || node.querySelector('[data-computer-preview]'))) window.__invalidPreviewMounts++;
    }); window.__invalidPreviewObserver.observe(document.body, {childList:true,subtree:true});`);
    await operation(expired, turnID, sessionID, 'computer_window_not_found');
    await waitFor(() => entry()?.error === true && !entry()?.child, 'invalid window capture stops');
    await waitFor(() => [...computerPreviewManager.clients.values()].some(c => c.sessionID === sessionID
      && c.sent.get(fixtureBundleID) === entry()?.version && !c.waiting), 'renderer acknowledges invalid preview');
    await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
    assert.equal(await js(`window.__invalidPreviewMounts`), 0, 'invalid target never mounts picture-in-picture');
    assert.equal(await js(`Boolean(document.querySelector('[data-computer-preview]'))`), false);
    await js(`window.__invalidPreviewObserver.disconnect()`);
    check('invalid window preserves the tool error but never mounts a loading or stopped preview');
    await operation(first, turnID); await live(first);
    await waitFor(() => js(`(() => {
      const img = document.querySelector('[data-computer-preview] img[draggable="false"]');
      return img?.complete && img.naturalWidth > 0 && img.src.startsWith('data:image/png;base64,');
    })()`), 'native PNG frame decodes in the renderer');
    const frameAlpha = await js(`(() => {
      const img = document.querySelector('[data-computer-preview] img[draggable="false"]');
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
      const context = canvas.getContext('2d'); context.drawImage(img, 0, 0);
      const alpha = (x, y) => context.getImageData(x, y, 1, 1).data[3];
      return {
        corners: [[0, 0], [canvas.width - 1, 0], [0, canvas.height - 1], [canvas.width - 1, canvas.height - 1]].map(([x, y]) => alpha(x, y)),
        center: alpha(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2)),
      };
    })()`);
    // Downscaling can leave a few alpha levels at the antialiased bottom corners.
    assert.ok(frameAlpha.corners.every(alpha => alpha < 16), `all four native corners stay nearly transparent, not opaque black: ${frameAlpha.corners}`);
    assert.equal(frameAlpha.center, 255, 'window content remains opaque');
    check('BGRA capture and PNG IPC preserve native window corner transparency in the renderer');
    const captured = entry().child;
    assert.equal(await js(`import('/src/state/workspaceStore.ts').then(m => m.getWorkspaceSessionUI(${JSON.stringify(sessionID)}).presentation)`), 'hidden');
    const geometry = await js(`(() => { const card=document.querySelector('[data-computer-preview]'), artifacts=document.querySelector('[data-conversation-activity-card]'); const c=card.getBoundingClientRect(),a=artifacts.getBoundingClientRect();return {top:c.top,bottom:c.bottom,artifactBottom:a.bottom,height:innerHeight}})()`);
    assert.ok(geometry.top >= geometry.artifactBottom && geometry.bottom <= geometry.height, JSON.stringify(geometry));
    assert.equal(await js(`Boolean(document.querySelector('[data-conversation-activity-card] [data-computer-preview]'))`), false, 'preview is not artifact content');
    assert.deepEqual(await chatGeometry(), artifactChatGeometry, 'preview does not change the artifact rail chat layout');
    const before = await image();
    const observed = await native.observe({bundleID:fixtureBundleID,windowID:first.windowID,maxElements:100});
    const editor = observed.elements.find(e => e.role === 'AXTextField' && !e.secure); assert.ok(editor);
    await native.act({bundleID:fixtureBundleID,windowID:first.windowID,elementID:editor.elementID,action:'set_value',value:'Live preview changed'});
    await waitFor(async () => (await image()) !== before, 'preview updates as native window changes without another observe');
    assert.equal(entry().child, captured, 'continuous capture reused between operations');
    await screenshot('computer-preview-live');
    await js(`window.puddingElectronTheme.setTheme('dark')`);
    await waitFor(() => js(`document.documentElement.classList.contains('dark')`), 'dark preview theme');
    await js(`Promise.all(document.querySelector('[data-computer-preview]').getAnimations({subtree:true}).filter(a => a instanceof CSSTransition).map(a=>a.finished))`);
    await screenshot('computer-preview-dark');
    await js(`window.puddingElectronTheme.setTheme('light')`);
    check('real ScreenCaptureKit frames below artifacts, live window changes, no workspace expansion or repeated model screenshots');
    const assertAspect = async ratio => {
      await waitFor(() => entry()?.frame && Math.abs(entry().frame.width / entry().frame.height - ratio) < 0.01, 'native frame follows current window aspect');
      await waitFor(() => js(`(() => {const card=document.querySelector('[data-computer-preview]'), img=card?.querySelector('img[draggable="false"]');if(!img?.complete)return false; const r=img.getBoundingClientRect(),box=img.parentElement.getBoundingClientRect(),c=card.getBoundingClientRect();return Math.abs(r.width/r.height-${ratio})<0.01 && Math.abs(box.width-r.width)<1 && Math.abs(box.height-r.height)<1 && Math.abs(c.height-r.height-2)<1 && Math.abs(r.top-c.top-1)<1 && card.querySelectorAll('img').length===1 && Boolean(card.getAttribute('aria-label'));})()`), 'titleless preview fits its image without header space or letterboxing');
    };
    await assertAspect(first.frame.width / first.frame.height);
    // The fixture resizes its content area. The macOS title bar height varies.
    const titleHeight = first.frame.height - 500;
    for (const [label, width, height] of [['wide',960,500],['portrait',360,640],['restored',520,500]]) {
      children.find(child => child.pid === first.pid).kill('SIGUSR1');
      await assertAspect(width / (height + titleHeight));
      assert.equal(entry().child, captured, 'resizing reuses the same stream');
      await screenshot(`computer-preview-${label}`);
    }
    check('titleless preview follows wide and portrait resizing without header space, letterboxing or restarting capture');


    // Leave the chat column wide enough for a preview even with the workspace open.
    window.setContentSize(3000, 920);
    await waitFor(() => js('innerWidth === 3000'), 'wide chat with workspace');
    const workspaceDeadline = entry().expiresAt;
    await js(`window.__previewNode = document.querySelector('[data-computer-preview]');
      window.__previewImage = window.__previewNode.querySelector('img');`);
    const assertContinuousPreview = async () => {
      assert.equal(entry().child, captured, 'workspace layout reuses the original capture process');
      assert.ok(!exited(captured), 'workspace layout never stops the stream');
      assert.equal(entry().expiresAt, workspaceDeadline, 'workspace changes do not renew activity');
      assert.ok(await js(`window.__previewNode === document.querySelector('[data-computer-preview]')
        && window.__previewImage === document.querySelector('[data-computer-preview] img')`), 'workspace changes reuse both card and image DOM nodes');
    };
    const assertExpandedPosition = async () => {
      const position = await js(`(() => {
        const conversation=document.querySelector('.pudding-conversation'), card=document.querySelector('[data-computer-preview]');
        const c=conversation.getBoundingClientRect(), p=card.getBoundingClientRect();
        return {rail:conversation.dataset.activityRail,artifacts:!!conversation.querySelector('[data-conversation-activity-card]'),
          right:c.right-p.right,top:p.top-c.top,within:p.left>=c.left && p.bottom<=c.bottom,
          visible:document.elementFromPoint(p.left+p.width/2,p.top+p.height/2)?.closest('[data-computer-preview]')===card};
      })()`);
      assert.deepEqual(position, {rail:undefined,artifacts:false,right:16,top:16,within:true,visible:true}, 'expanded workspace keeps preview above the chat, not in the workspace or an artifact rail');
    };
    await click('button[aria-label="打开工作区"]'); await settle(); await live(first);
    await assertContinuousPreview(); await assertExpandedPosition();
    const expandedFrame = await image();
    await native.act({bundleID:fixtureBundleID,windowID:first.windowID,elementID:editor.elementID,action:'set_value',value:'Workspace preview still live'});
    await waitFor(async () => (await image()) !== expandedFrame, 'expanded workspace still receives updated native frames');
    await screenshot('computer-preview-workspace-open');
    await click('button[aria-label="收起工作区"]'); await settle();
    await assertContinuousPreview();
    assert.ok((await api(`/sessions/${sessionID}`)).running, 'workspace changes do not cancel the turn');
    check('wide workspace expansion/collapse reuse image DOM and capture process, preserve expiry, and receive live frames at chat top-right');

    // The smoke disables throttling globally for deterministic frame checks.
    // Electron also keeps visibilityState="visible" in that mode, even when
    // the native window is hidden. Restore normal visibility for this check.
    window.webContents.setBackgroundThrottling(true);
    window.hide();
    await waitFor(() => js(`document.visibilityState === 'hidden' && !document.querySelector('[data-computer-preview]')`), 'hidden page removes preview');
    await waitFor(() => !entry()?.child && exited(captured), 'hidden page still releases capture');
    window.showInactive();
    await waitFor(() => js(`document.visibilityState === 'visible'`), 'page becomes visible again');
    window.webContents.setBackgroundThrottling(false);
    await live(first);
    assert.notEqual(entry().child, captured, 'page visibility resumes capture after the previous process exited');
    assert.equal(entry().expiresAt, workspaceDeadline, 'page visibility never renews activity');
    const resumed = entry().child;
    await clickPreview(first);
    const nativeState = await native.observe({bundleID:fixtureBundleID,windowID:first.windowID,maxElements:100});
    assert.equal(nativeState.elements.find(e => e.role === 'AXTextField' && !e.secure)?.value, 'Workspace preview still live', 'preview click never types into the app');
    check('page hide still pauses capture; visibility resumes the same target; preview click raises the exact application');

    await operation(second, turnID); await live(second);
    await waitFor(() => exited(resumed), 'window switch releases old stream');
    await clickPreview(second);
    const expected = entry().target.windowID;
    await operation(first, turnID, otherSessionID);
    assert.equal(entry().target.windowID, expected, 'another session cannot replace this preview');
    const narrowCapture = entry().child;
    const narrowDeadline = entry().expiresAt;
    window.setContentSize(720, 920);
    await waitFor(() => js(`!document.querySelector('[data-computer-preview]')`), 'narrow chat hides preview even with artifacts');
    await waitFor(() => exited(narrowCapture) && entry()?.child === null, 'narrow chat pauses capture without losing the target');
    await screenshot('computer-preview-narrow');
    await js(`import('/src/state/workspaceStore.ts').then(m => m.closeWorkspaceTabs(${JSON.stringify(sessionID)}, m.getWorkspaceSessionUI(${JSON.stringify(sessionID)}).tabOrder))`);
    await waitFor(() => js(`!document.querySelector('[data-conversation-activity-card], [data-computer-preview]')`), 'narrow chat stays clear after closing all artifacts');
    const standaloneGeometry = new Map();
    for (const width of [720, 1440]) {
      window.setContentSize(width, 920);
      await waitFor(() => js(`innerWidth === ${width}`), 'standalone preview viewport resize');
      await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
      standaloneGeometry.set(width, await chatGeometry());
      if (width === 720) {
        assert.equal(await image(), undefined, 'no standalone preview on narrow screens');
        assert.equal(entry().target.windowID, expected);
        await screenshot('computer-preview-standalone-720');
        continue;
      }
      await live(second);
      assert.equal(entry().expiresAt, narrowDeadline, 'widening resumes the same target without renewing activity');
      const position = await js(`(() => {
        const conversation=document.querySelector('.pudding-conversation'), card=document.querySelector('[data-computer-preview]');
        const c=conversation.getBoundingClientRect(), p=card.getBoundingClientRect();
        return {rail:conversation.dataset.activityRail,left:p.left-c.left,top:p.top-c.top,right:c.right-p.right};
      })()`);
      assert.equal(position.rail, undefined, 'preview alone never reserves an artifact rail');
      assert.equal(position.right, 16, 'standalone preview floats at the conversation right edge');
      assert.equal(position.top, 16, 'standalone preview floats at the conversation top edge');
      assert.ok(position.left >= 0, JSON.stringify(position));
      await screenshot(`computer-preview-standalone-${width}`);
    }
    check('window switching and session isolation; narrow chat pauses capture; wide chat resumes top-right without artifacts');

    window.setContentSize(3000, 920);
    await click('button[aria-label="打开工作区"]'); await settle(); await assertExpandedPosition();
    const beforeFocus = entry().child;
    await click('button[aria-label="专注"]'); await settle();
    await waitFor(() => js(`!document.querySelector('[data-computer-preview]')`), 'focused floating chat hides execution previews');
    await waitFor(() => exited(beforeFocus), 'focused floating chat releases capture');
    await screenshot('computer-preview-workspace-focused');
    await click('button[aria-label="退出专注"]'); await settle();
    await waitFor(() => [...computerPreviewManager.clients.values()].some(c => c.sessionID === sessionID && c.turnID === turnID && c.visible), 'wide chat subscribes again after focus mode');
    await operation(second, turnID); await live(second); await assertExpandedPosition();
    await click('button[aria-label="收起工作区"]'); await settle();
    const cancelled = entry().child;
    await api(`/sessions/${sessionID}/cancel`, 'POST');
    await waitFor(() => exited(cancelled) && !entry(), 'turn cancellation stops and releases capture');
    await waitFor(() => js(`!document.querySelector('[data-computer-preview]')`), 'cancelled preview removed');
    for (const width of [720, 1440]) {
      window.setContentSize(width, 920);
      await waitFor(() => js(`innerWidth === ${width}`), 'no-preview viewport resize');
      await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
      assert.deepEqual(await chatGeometry(), standaloneGeometry.get(width), 'preview removal does not move or resize transcript/composer columns');
    }
    check('standalone preview appearance/removal leaves transcript and composer geometry unchanged');
    window.setContentSize(3000, 920);
    const completedTurnID = await startTurn(sessionID, 'preview-complete', 100);
    await operation(first, completedTurnID); await live(first);
    const completed = entry().child;
    const completedExpiry = entry().expiresAt;
    await waitFor(() => js(`document.querySelector('[data-computer-preview]')?.dataset.status === 'complete'`), 'real turn completion shows finished preview');
    await waitFor(() => exited(completed), 'completion stops capture');
    await js(`window.__completedPreviewImage = document.querySelector('[data-computer-preview] img')`);
    await click('button[aria-label="打开工作区"]'); await settle();
    await assertExpandedPosition();
    assert.ok(await js(`window.__completedPreviewImage === document.querySelector('[data-computer-preview] img')`), 'expansion preserves the completed turn last frame');
    assert.equal(entry(), undefined, 'showing a completed preview never restarts capture');
    await screenshot('computer-preview-completed-workspace-open');
    await click('button[aria-label="收起工作区"]'); await settle();
    assert.ok(await js(`window.__completedPreviewImage === document.querySelector('[data-computer-preview] img')`), 'collapse preserves the completed turn last frame');
    await delay(5_000);
    assert.equal(await js(`document.querySelector('[data-computer-preview]')?.dataset.status`), 'complete', 'last frame remains after the old three-second expiry');
    await waitFor(() => js(`!document.querySelector('[data-computer-preview]')`), 'completed preview disappears after thirty seconds', 35_000);
    assert.ok(Date.now() >= completedExpiry - 100, 'completion keeps the original activity deadline');
    check('real SSE cancel stops immediately; completion stops capture and keeps the per-app activity deadline');

    for (const status of ['completed', 'cancelled']) {
      const previewTurn = await startTurn(sessionID, `preview-before-${status}`, 100);
      await operation(first, previewTurn); await live(first);
      const previousCapture = entry().child;
      await waitFor(() => js(`document.querySelector('[data-computer-preview]')?.dataset.status === 'complete'`), 'previous turn retains its final frame');
      await waitFor(() => exited(previousCapture) && !entry(), 'previous capture released');

      // Start inside the 30-second retention window. This turn has no native
      // activity: subscribing and receiving ordinary SSE must not revive PiP.
      const chatTurn = await startTurn(sessionID, `chat-without-computer-${status}`, status === 'completed' ? 100 : 2000);
      assert.equal(await image(), undefined, 'new turn hides the previous final frame');
      assert.equal(entry(), undefined, 'ordinary chat never starts native capture');
      if (status === 'cancelled') await api(`/sessions/${sessionID}/cancel`, 'POST');
      await waitFor(() => js(`import('/src/state/overlayStore.ts').then(m => !m.useOverlayStore.getState().runningTurns[${JSON.stringify(sessionID)}])`), `ordinary chat ${status}`);
      assert.equal((await api(`/sessions/${sessionID}/turns/${chatTurn}`)).status, status, 'canonical turn confirms the outcome after the overlay is reconciled');
      await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
      assert.equal(await js(`Boolean(document.querySelector('[data-computer-preview]'))`), false, `${status} ordinary chat must not resurrect the previous turn's preview`);
      assert.equal(entry(), undefined, 'no native activity was needed to exercise retained renderer state');
      await screenshot(`computer-preview-no-resurrection-${status}`);
      check(`ordinary chat ${status} inside the retention window cannot resurrect the previous Computer Use preview`);
    }

    const closeTurn = await startTurn(sessionID, 'preview-window-close');
    await operation(second, closeTurn); await live(second);
    await native.quitApp({bundleID:fixtureBundleID,pid:second.pid});
    await waitFor(() => !entry()?.child, 'closing target application stops capture');
    assert.equal(entry().frame, null, 'closed window cannot display stale image');
    await waitFor(() => js(`!document.querySelector('[data-computer-preview]')`), 'closed window unmounts picture-in-picture');
    assert.equal(await js(`document.body.innerText.includes('窗口预览已停止')`), false);
    await screenshot('computer-preview-invalid-window');
    await operation(first, closeTurn); await live(first);
    check('invalid preview is removed; another valid target in the same turn can show a new preview');
    await api(`/sessions/${sessionID}/cancel`, 'POST');
    check('native application exit stops capture and clears stale content');

    const stackTurn = await startTurn(sessionID, 'preview-stack');
    const cards = () => js(`Array.from(document.querySelectorAll('[data-computer-preview]')).map(el=>el.dataset.appId)`);
    const assertStack = async appID => {
      await waitFor(async () => (await cards())[0] === appID, 'latest operated app leads the stack');
      const geometry = await js(`(() => {
        const cards=Array.from(document.querySelectorAll('[data-computer-preview]'));
        const [a,b]=cards.map(el=>el.getBoundingClientRect());
        const x=(Math.max(a.left,b.left)+Math.min(a.right,b.right))/2;
        const y=(Math.max(a.top,b.top)+Math.min(a.bottom,b.bottom))/2;
        return {overlap:Math.min(a.right,b.right)>Math.max(a.left,b.left)&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top),
          front:document.elementFromPoint(x,y)?.closest('[data-computer-preview]')?.dataset.appId,
          within:cards.every(el=>{const r=el.getBoundingClientRect();return r.x>=0&&r.right<=innerWidth&&r.bottom<=innerHeight})};
      })()`);
      assert.ok(geometry.overlap && geometry.within, JSON.stringify(geometry));
      assert.equal(geometry.front, appID, 'cards really occlude one another in activity order');
    };
    await operation(first, stackTurn); await live(first);
    await operation(stacked, stackTurn); await live(stacked);
    await assertStack(stackedID);
    await clickPreview(stacked);
    const secondDeadline = entry(stackedID).expiresAt;
    await delay(1_000);
    await operation(first, stackTurn); await assertStack(fixtureBundleID);
    await clickPreview(first);
    assert.equal(entry(stackedID).expiresAt, secondDeadline, 'operating A does not renew B');
    await screenshot('computer-preview-stack');
    await delay(5_000);
    await operation(first, stackTurn); await assertStack(fixtureBundleID);
    const firstStream = entry().child, secondStream = entry(stackedID).child;
    await waitFor(() => exited(secondStream), 'idle App stops its capture independently', 31_000);
    await waitFor(async () => JSON.stringify(await cards()) === JSON.stringify([fixtureBundleID]), 'only idle App leaves the stack');
    assert.equal(entry().child, firstStream); assert.ok(!exited(firstStream));
    await screenshot('computer-preview-stack-expired');
    await operation(stacked, stackTurn); await live(stacked); await assertStack(stackedID);
    await native.quitApp({bundleID:stackedID,pid:stacked.pid});
    stacked = undefined;
    await waitFor(async () => JSON.stringify(await cards()) === JSON.stringify([fixtureBundleID]), 'failed App leaves the other preview intact');
    check('two real App previews overlap; activity alone reorders; each expires after its own 30 seconds; failure removes only its card');
    await api(`/sessions/${sessionID}/cancel`, 'POST');
    assert.equal(expectedReveals, 4, 'cover both instances and both Apps');
    assert.equal(previewReveals.length, expectedReveals, 'only the four explicit clicks can request reveal');
    assert.ok(previewReveals.every(record => record.result === true && !record.error && record.finishedAt), 'no hidden reveal failure or in-flight request');
    check('four explicit preview clicks await native success across two same-bundle processes and two Apps; no unsolicited reveals');
  } finally {
    if (stacked?.pid) await native.quitApp({bundleID:stacked.appID,pid:stacked.pid});
    for (const child of children) if (!exited(child)) await native.quitApp({bundleID:fixtureBundleID,pid:child.pid}).catch(() => child.kill());
    await native.stop();
  }
}

async function verifyArtifactVisibility(sessionID, otherSessionID) {
  phase = "open workspace artifacts";
  window.setContentSize(1440, 920);
  const activitySelector = `.pudding-conversation[data-session-id="${sessionID}"] [data-conversation-activity-card]`;
  const labels = () => js(`Array.from(document.querySelectorAll(${JSON.stringify(activitySelector + ' button[aria-label^="打开工作区内容:"]')})).map(el => el.getAttribute('aria-label'))`);
  const settle = () => waitFor(() => js(`!Array.from(document.querySelectorAll('.pudding-workspace-stage')).some(el => ['opening','closing'].includes(el.dataset.transition))`), "workspace transition settles");
  const toggle = async (open) => { await click(`button[aria-label="${open ? '打开' : '收起'}工作区"]`); await settle(); };
  const tab = await api(`/sessions/${sessionID}/browser/tabs`, "POST");
  await waitFor(() => js(`Boolean(document.querySelector('[data-workspace-tab-key="browser:${tab.id}"]'))`), "browser fixture tab");
  await toggle(false);
  await waitFor(async () => (await labels()).length === 4, "three open widgets and browser outside workspace");

  await toggle(true);
  await selectTopTab('studio:smoke-01');
  await click('[data-workspace-tab-key="studio:smoke-01"] .pudding-workspace-tab-close');
  await waitFor(() => js(`!document.querySelector('[data-workspace-tab-key="studio:smoke-01"]')`), "widget tab closed");
  await toggle(false);
  assert.equal((await labels()).some(label => label.endsWith('Widget 01')), false, "closed widget must disappear from external artifacts");
  assert.equal((await labels()).length, 3, "remaining widgets and browser stay visible");
  assert.equal((await api(`/sessions/${sessionID}/studio/mounts`)).items.length, 3, "close preserves canonical widget content");
  window.setContentSize(720, 920);
  await waitFor(() => js(`document.querySelector('.pudding-conversation[data-session-id="${sessionID}"]').dataset.activityRail === 'compact'`), "narrow activity dock");
  assert.equal((await labels()).some(label => label.endsWith('Widget 01')), false, "dock also excludes closed widget");
  window.setContentSize(1440, 920);
  window.webContents.reload();
  await waitFor(async () => (await labels()).length === 3, "closed widget remains absent after renderer reload");
  assert.equal((await labels()).some(label => label.endsWith('Widget 01')), false);
  check("closing a widget removes it from rail and dock, persists after reload, and preserves saved content");

  await toggle(true);
  await selectSurface('总览');
  await input('[data-workspace-library] input', 'Widget 01');
  await waitFor(() => js(`document.querySelector('[data-workspace-library]').getAttribute('aria-busy') === 'false' && Array.from(document.querySelectorAll('[data-library-row]')).some(el => el.textContent.includes('Widget 01'))`), "closed widget searchable in library");
  await clickElement(`Array.from(document.querySelectorAll('[data-library-row]')).find(el => el.textContent.includes('Widget 01'))`);
  await waitFor(() => js(`Boolean(document.querySelector('[data-workspace-tab-key="studio:smoke-01"][data-selected="true"]'))`), "library reopens widget");
  await toggle(false);
  await waitFor(async () => (await labels()).length === 4, "reopened widget returns outside workspace");
  check("reopening from resource library restores the existing widget to external artifacts");

  await toggle(true);
  await selectTopTab(`browser:${tab.id}`);
  await click(`[data-workspace-tab-key="browser:${tab.id}"] .pudding-workspace-tab-close`);
  await waitFor(() => js(`!document.querySelector('[data-workspace-tab-key="browser:${tab.id}"]')`), "browser tab released");
  await toggle(false);
  await waitFor(async () => (await labels()).length === 3, "browser removed from external artifacts");
  await toggle(true);
  await selectTopTab('studio:smoke-01');
  const point = await js(`(() => {const r=document.querySelector('[data-workspace-tab-key="studio:smoke-01"]').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
  window.webContents.sendInputEvent({type:'mouseDown',...point,button:'right',clickCount:1});
  window.webContents.sendInputEvent({type:'mouseUp',...point,button:'right',clickCount:1});
  await clickText('关闭全部标签', '[role="menuitem"]');
  await waitFor(() => js(`document.querySelectorAll('.pudding-workspace-tabs-scroll [data-workspace-tab-key]').length === 0`), "all tabs closed");
  await settle();
  assert.ok(await js(`!!document.querySelector('button[aria-label="打开工作区"]')`), "close all collapses the workspace");
  await waitFor(() => js(`!document.querySelector(${JSON.stringify(activitySelector)})`), "empty external artifact card removed");
  assert.equal((await api(`/sessions/${sessionID}/studio/mounts`)).items.length, 3);
  check("closing browser updates external list; closing all tabs removes the artifact card without deleting widgets");

  await seedWidget(otherSessionID,'smoke-01','Other session widget','Other session');
  await js(`import('/src/main.tsx').then(({router}) => router.navigate({to:'/',search:{session:${JSON.stringify(otherSessionID)}}}))`);
  await waitFor(() => js(`Boolean(document.querySelector('[data-session-id="${otherSessionID}"] button[aria-label="打开工作区内容: Other session widget"]'))`), "same widget ID in another session remains open");
  check("widget closure stays scoped to its session");
}

async function verifyAutomationPresentation(sessionID, otherSessionID) {
  phase = "automation workspace presentation";
  assert.equal(process.execPath, path.join(repo, "web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"));
  window.setContentSize(1440, 920);
  const state = (id = sessionID) => js(`import('/src/state/workspaceStore.ts').then(m => m.getWorkspaceSessionUI(${JSON.stringify(id)}))`);
  const settle = () => waitFor(() => js(`!Array.from(document.querySelectorAll('.pudding-workspace-stage')).some(el => ['opening','closing'].includes(el.dataset.transition))`), "workspace transition settles");
  const hide = async () => {
    await click('button[aria-label="收起工作区"]');
    await settle();
    assert.equal((await state()).presentation, "hidden");
  };
  // Deliver a result through the normal session handler after a manual tab change.
  const completeBrowserTool = async (tab) => {
    const event = {kind:"turn.tool", sessionID, turnID:"browser-turn", callID:"read-page", name:"builtin_browser_observe",
      phase:"ok", ok:true, content:JSON.stringify({observation:{tab}})};
    await js(`(async () => {
      const {openSessionEventSource} = await import('/src/hooks/useSessionEvents.ts');
      const {router} = await import('/src/main.tsx');
      const {initialToken} = await import('/src/state/token.ts');
      const queryClient = router.options.context.queryClient;
      const NativeSource = window.EventSource;
      let source, stream;
      try {
        window.EventSource = class extends EventTarget { constructor() { super(); stream = this; } close() {} };
        source = openSessionEventSource({queryClient, sessionID:${JSON.stringify(sessionID)}, token:initialToken(), syncMessages:true, applyEvent() {}});
        stream.dispatchEvent(new MessageEvent('turn.tool', {data:${JSON.stringify(JSON.stringify(event))}}));
      } finally {
        window.EventSource = NativeSource;
        source?.close();
      }
    })()`);
    await settle();
  };
  // Same save, query invalidation and reveal sequence used by widget MCP tools.
  const generateWidget = async (id, targetSessionID = sessionID) => {
    const mount = await seedWidget(targetSessionID, id, 'Generated widget', '# Generated quietly');
    await js(`(async () => {
      const {queryKeys} = await import('/src/api/queryKeys.ts');
      const {router} = await import('/src/main.tsx');
      const {requestStudioReveal} = await import('/src/state/studioRevealStore.ts');
      const mount = ${JSON.stringify(mount)};
      await router.options.context.queryClient.invalidateQueries({queryKey:queryKeys.studioMounts(mount.sessionID)});
      requestStudioReveal(mount.sessionID, mount.id);
    })()`);
    if (targetSessionID === sessionID) await waitFor(async () => (await state()).activeTab === `studio:${id}`, "generated widget selected");
  };

  await hide();
  const tab = await api(`/sessions/${sessionID}/browser/tabs`, "POST");
  await waitFor(() => js(`Boolean(document.querySelector('[data-workspace-tab-key="browser:${tab.id}"]'))`), "new browser tab reconciled");
  assert.equal((await state()).presentation, "hidden", "new browser snapshot must not expand workspace");
  const route = `/sessions/${sessionID}/browser/tabs/${tab.id}`;
  await api(`${route}/open`, "POST", { url: `${process.env.PUDDING_DEV_URL}/__workspace_smoke?automation=1` });
  assert.equal((await state()).presentation, "hidden", "automation start must not expand workspace");
  await waitFor(() => js(`(() => {
    const host = document.querySelector('.pudding-browser-runtime-host[data-pip="true"][data-anchored="true"]');
    const rect = host?.getBoundingClientRect();
    return Boolean(rect && rect.width > 0 && rect.height > 0 && rect.x >= 0 && rect.y >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight);
  })()`), "real browser picture in picture visible within window");
  await completeBrowserTool(tab);
  assert.equal((await state()).presentation, "hidden", "tool completion must not expand workspace");
  await api(`${route}/type`, "POST", { selector: 'input', text: 'Quiet automation', clear: true });
  const guest = webContents.getAllWebContents().find(contents => contents.getType() === "webview" && contents.getURL().includes("automation=1"));
  assert.ok(guest, "real browser webview exists");
  assert.equal(await guest.executeJavaScript('document.querySelector("input").value'), "Quiet automation");
  assert.equal((await state()).presentation, "hidden");
  await waitFor(() => js(`document.querySelector('.pudding-browser-runtime-host[data-pip="true"][data-anchored="true"]')?.dataset.presentation === 'visible'`), "PiP native frame prepared and visible");
  const preview = `[data-browser-preview="${tab.id}"]`;
  const assertDetachedPreview = () => waitFor(() => js(`(() => {
    const pip = document.querySelector('${preview}');
    const frame = document.querySelector('.pudding-browser-runtime-host[data-pip="true"][data-anchored="true"]');
    const card = document.querySelector('[data-conversation-activity-card]');
    if (!frame || !card || !pip || card.contains(pip)) return false;
    const p = pip.getBoundingClientRect(), f = frame.getBoundingClientRect(), c = card.getBoundingClientRect();
    return p.top > c.bottom && Math.abs(p.right - c.right) < 1 && Math.abs(p.bottom - f.bottom) <= 2;
  })()`), 'native browser surface follows its own floating preview below the card');
  await assertDetachedPreview();
  await screenshot("automation-pip");
  window.setContentSize(900, 920);
  await waitFor(() => js(`!document.querySelector('${preview}, [data-pip="true"][data-anchored="true"]')`), 'narrow chat removes both browser preview and native anchor');
  await api(`${route}/type`, "POST", { selector: 'input', text: 'Narrow automation', clear: true });
  assert.equal(await guest.executeJavaScript('document.querySelector("input").value'), "Narrow automation");
  window.setContentSize(1440, 920);
  await assertDetachedPreview();
  check("browser creation, navigation, typing and completion keep workspace hidden while real PiP is visible");

  await generateWidget("automation-hidden");
  await assertDetachedPreview();
  assert.equal((await state()).presentation, "hidden", "widget generation must not expand workspace");
  assert.equal((await state(otherSessionID)).presentation, "hidden");
  check("widget generation selects its result without expanding either session");

  await js(`import('/src/state/studioRevealStore.ts').then(m => m.openStudioReveal(${JSON.stringify(sessionID)}, 'automation-hidden'))`);
  await settle();
  assert.equal((await state()).presentation, "standard", "explicit widget reveal opens workspace");
  await waitFor(async () => {
    const guestID = await js(`(() => {
      const node = document.querySelector('webview[data-widget-ready="true"][data-session-id="${sessionID}"][title="Generated widget"]');
      return node?.checkVisibility() ? node.getWebContentsId() : null;
    })()`);
    return guestID && webContents.fromId(guestID)?.executeJavaScript("document.body.innerText.includes('Generated quietly')");
  }, "explicit widget content visible");
  await click('button[aria-label="专注"]');
  await settle();
  await generateWidget("automation-focused");
  assert.equal((await state()).presentation, "focused", "widget must preserve focus mode");
  await api(`${route}/open`, "POST", { url: `${process.env.PUDDING_DEV_URL}/__workspace_smoke?automation=2` });
  await completeBrowserTool((await api(`/sessions/${sessionID}/browser/tabs`)).tabs.find(item => item.id === tab.id));
  assert.equal((await state()).activeTab, "studio:automation-focused", "neither navigation nor a late result replaces the user's tab");
  assert.equal((await state()).presentation, "focused", "browser must preserve focus mode");
  assert.equal(await js(`document.querySelectorAll('.pudding-browser-pip').length`), 0, "expanded workspace has no duplicate PiP");
  check("explicit widget reveal opens workspace; subsequent widget and browser automation preserve focus mode");

  await click('button[aria-label="退出专注"]');
  await settle();
  await hide();
  await api(`${route}/open`, "POST", { url: `${process.env.PUDDING_DEV_URL}/__workspace_smoke?automation=3` });
  await generateWidget("automation-after-collapse");
  assert.equal((await state()).presentation, "hidden", "later operations respect user collapse");
  const before = await state();
  await generateWidget("automation-other-session", otherSessionID);
  assert.deepEqual(await state(), before, "background session cannot change current workspace");
  assert.equal((await state(otherSessionID)).presentation, "hidden");
  await click(preview);
  await settle();
  assert.equal((await state()).presentation, "standard", "explicit browser reveal opens workspace");
  assert.equal((await state()).activeTab, `browser:${tab.id}`);
  check("user collapse persists through later operations; background widget stays isolated; explicit browser reveal still opens");

  await selectSurface("总览");
  const beforePlus = (await api(`/sessions/${sessionID}/browser/tabs`)).tabs.map(item => item.id);
  await click('[data-workspace-add]');
  await waitFor(() => js(`!!document.querySelector('[data-workspace-start-tab][data-selected=true]') && document.activeElement === document.querySelector('[data-overview-search]')`), 'plus focuses the start tab');
  assert.deepEqual((await api(`/sessions/${sessionID}/browser/tabs`)).tabs.map(item => item.id), beforePlus, 'plus reuses the start tab without creating a duplicate');
  assert.equal((await state()).presentation, "standard");
  assert.notEqual((await state()).activeTab, `browser:${tab.id}`, "user-created tab selected");
  check("user new-tab action selects and reuses the start page alongside the automated page");
}

async function verifyMarkdownLinks(sessionID, secondaryID, projectRoot) {
  phase = 'project Markdown links';
  const q = JSON.stringify;
  const outsideFeedback = () => js(`import('/src/i18n/index.ts').then(m => document.body.innerText.includes(m.translate('project.browserLinkOutsideProject')))`);
  const webURL = process.env.PUDDING_DEV_URL + '/__workspace_smoke?from=markdown#intro';
  const source = '# Link fixture\n\n[中文文档](docs/%E4%B8%AD%E6%96%87%20Guide.md#%E5%AE%89%E8%A3%85)\n\n[Web](' + webURL + ')\n\n[Missing](gone.md)\n\n[Code](main.ts#L12)\n\n[Missing heading](#unknown-heading)\n\n[Outside](../outside.md)\n\n[Local](#local-section)\n\n[Reference][guide]\n\n[guide]: docs/%E4%B8%AD%E6%96%87%20Guide.md\n\n' + 'Spacing paragraph.\n\n'.repeat(70) + '## Local section\n\nEnd\n';
  const target = '# 中文文档\n\n[Back](../README.md)\n\n' + 'Spacing.\n\n'.repeat(65) + '## 安装\n\nInstall here.\n\n' + 'Tail.\n\n'.repeat(30);
  fs.mkdirSync(path.join(projectRoot,'docs'));
  const absoluteLink = path.join(projectRoot, 'main.ts') + '#L12';
  const specialName = '中文 (guide)#?%.md';
  const crossLink = '../linked-project/other.md';
  const browserFile = pathToFileURL(path.join(home, 'local-preview.html')).href + '?from=markdown#intro';
  const plainHTMLFile = pathToFileURL(path.join(projectRoot, 'page.html')).href;
  const insideBrowserFile = pathToFileURL(path.join(projectRoot, 'page.html')).href + '?inside=1#local';
  const extraLinks = `\n\n[Absolute](${absoluteLink})\n\n[Cross](${crossLink})\n\n[Directory](docs)\n\n[Root](.)\n\n[Special](${encodeURIComponent(specialName)})\n\n[HTML source](page.html)\n\n[Browser file](${browserFile})\n\n[Inside browser file](${insideBrowserFile})\n\n`;
  const fixtureSource = source.replace('# Link fixture\n', '# Link fixture\n' + extraLinks);
  fs.writeFileSync(path.join(projectRoot,'README.md'),fixtureSource);
  fs.writeFileSync(path.join(projectRoot,specialName),'# Special filename\n\n[Back](README.md)\n');
  fs.writeFileSync(path.join(projectRoot,'page.html'),'<h1 id="local">HTML_SOURCE_ONLY</h1><script>window.puddingUnsafeHTML = true</script>');
  fs.writeFileSync(path.join(home,'linked-project','other.md'),'# CROSS_ROOT_TARGET\n\n[Back](../project/README.md)\n');
  fs.writeFileSync(path.join(home,'linked-project','gone.md'),'# Must not be used as fallback');
  fs.writeFileSync(path.join(home,'local-preview.html'),'<title>Pudding Markdown link test</title><h1 id="intro">Local preview test</h1>');
  fs.writeFileSync(path.join(projectRoot,'docs','中文 Guide.md'),target);
  fs.writeFileSync(path.join(projectRoot,'docs','guide.md'),'# CHAT_PROJECT_ROOT\n\n[Back](../README.md)\n');
  fs.writeFileSync(path.join(projectRoot,'main.ts'), Array.from({length:40},(_,i)=>`export const value${i}= ${i};`).join('\n'));
  const existingURLs = [process.env.PUDDING_DEV_URL + '/__workspace_smoke?existing=1', process.env.PUDDING_DEV_URL + '/__workspace_smoke?existing=2'];
  // Opening the workspace start page can already have created a blank guest.
  // Use it for the first fixture URL so the test still starts with exactly two pages.
  const [startPage] = (await api(`/sessions/${sessionID}/browser/tabs`)).tabs;
  if (startPage) assert.equal(startPage.url, 'about:blank');
  for (const [index, url] of existingURLs.entries()) {
    const tab = index === 0 && startPage ? startPage : await api(`/sessions/${sessionID}/browser/tabs`, 'POST', {});
    await api(`/sessions/${sessionID}/browser/tabs/${tab.id}/open`, 'POST', {url});
  }
  const initialURL = window.webContents.getURL();
  const doc = () => js(`Array.from(document.querySelectorAll('[data-project-document]')).filter(el=>!el.hidden).map(el=>el.dataset.projectDocument)`);
  const open = async name => {
    await js(`import('/src/state/projectRevealStore.ts').then(m=>m.requestProjectFileReveal({sessionID:${q(sessionID)},rootPath:${q(projectRoot)},relativePath:${q(name)}}))`);
    await waitFor(()=>js(`Boolean(document.querySelector('[data-project-document]:not([hidden]) .pudding-crepe-content a[href]'))`),'Markdown links mounted');
    await delay(150);
  };
  const link = raw => {
    const label = raw === insideBrowserFile ? 'Inside browser file' : raw === browserFile ? 'Browser file' : '';
    return `Array.from(document.querySelectorAll('[data-project-document]:not([hidden]) a[href]')).find(el=>${label ? `el.textContent===${q(label)}` : `el.getAttribute('href')===${q(raw)}`})`;
  };
  const activate = async (raw, modifier=false) => {
    const expression=link(raw);
    await waitFor(()=>js(`Boolean(${expression})`),'link target mounted');
    await js(`(${expression}).scrollIntoView({block:'center'})`);
    await delay(150);
    if (!modifier) { await clickElement(expression); return; }
    window.webContents.focus();
    const rect=await js(`(${expression}).getBoundingClientRect().toJSON()`);
    const zoom=window.webContents.getZoomFactor(), point={x:Math.round((rect.x+rect.width/2)*zoom),y:Math.round((rect.y+rect.height/2)*zoom)};
    window.webContents.sendInputEvent({type:'mouseMove',...point});
    window.webContents.sendInputEvent({type:'mouseDown',...point,button:'left',clickCount:1,modifiers:['meta']});
    window.webContents.sendInputEvent({type:'mouseUp',...point,button:'left',clickCount:1,modifiers:['meta']});
    await delay(150);
  };
  await open('README.md');
  await activate('docs/%E4%B8%AD%E6%96%87%20Guide.md#%E5%AE%89%E8%A3%85');
  await waitFor(async()=> (await doc()).some(x=>x.endsWith(':docs/中文 Guide.md')),'relative Chinese link opens project document');
  await waitFor(()=>js(`Boolean(document.querySelector('[data-project-document]:not([hidden]) .pudding-crepe-content h2'))`),'destination heading');
  await waitFor(()=>js(`(()=>{const d=document.querySelector('[data-project-document]:not([hidden])'),h=d.querySelector('h2'),r=d.querySelector('.pudding-crepe-editor').getBoundingClientRect();return h.getBoundingClientRect().top>=r.top-2&&h.getBoundingClientRect().top<r.bottom})()`),'cross-file Chinese anchor scrolled');
  check('single-click relative Chinese path resolves from README and opens its heading');
  await activate('../README.md');
  await waitFor(async()=>(await doc()).some(x=>x.endsWith(':README.md')),'parent relative link returns');
  await activate('#local-section');
  await waitFor(()=>js(`document.querySelector('[data-project-document]:not([hidden]) .pudding-editor-viewport').scrollTop>500`),'same document heading scrolled');
  assert.equal(window.webContents.getURL(),initialURL);
  check('parent relative links and same-document fragments stay inside project without navigating shell');

  await open('README.md');
  const refLink = `Array.from(document.querySelectorAll('[data-project-document]:not([hidden]) a[href]')).find(el=>el.textContent==='Reference')`;
  await js(`(${refLink}).scrollIntoView({block:'center'})`);
  await clickElement(refLink);
  await waitFor(async()=>(await doc()).some(x=>x.endsWith(':docs/中文 Guide.md')),'reference-style link resolved');
  check('reference-style Markdown link uses its definition destination');
  await open('README.md');
  await activate('../outside.md',true);
  await waitFor(outsideFeedback,'out-of-root link feedback');
  assert.ok((await doc()).some(x=>x.endsWith(':README.md')));
  await activate('#unknown-heading',true);
  await waitFor(()=>js(`document.body.innerText.includes('文档中未找到此锚点')`),'missing anchor feedback');
  await activate('main.ts#L12',true);
  await waitFor(()=>js(`Boolean(document.querySelector('[data-project-document]:not([hidden]) .monaco-editor'))`),'linked source editor');
  await waitFor(()=>js(`import('/__workspace_editor.js').then(({editor})=>editor.getEditors().some(e=>e.getDomNode()?.getBoundingClientRect().width>0&&e.getSelection()?.startLineNumber===12))`),'source line fragment revealed');
  check('code links reveal line numbers and missing Markdown anchors report failure');
  await open('README.md');
  await activate('gone.md',true);
  await waitFor(()=>js(`document.body.innerText.includes('目标文件或目录不存在')`),'missing file feedback');
  assert.ok((await doc()).some(x=>x.endsWith(':README.md')), 'missing link leaves source tab intact, despite same filename in another root');
  check('invalid and missing local links show feedback instead of opening a web page');

  await activate(absoluteLink,true);
  await waitFor(()=>js(`import('/__workspace_editor.js').then(({editor})=>editor.getEditors().some(e=>e.getDomNode()?.getBoundingClientRect().width>0&&e.getSelection()?.startLineNumber===12))`),'absolute source line link');
  await open('README.md');
  await activate(crossLink,true);
  await waitFor(()=>js(`document.querySelector('[data-project-document]:not([hidden]) .pudding-crepe-content')?.textContent.includes('CROSS_ROOT_TARGET')`),'cross root exact target');
  await open('README.md');
  await activate(encodeURIComponent(specialName),true);
  await waitFor(async()=>(await doc()).some(x=>x.endsWith(':'+specialName)),'special encoded filename');
  await open('README.md');
  await activate('docs',true);
  await waitFor(()=>js(`document.activeElement?.dataset.projectDirectoryPath === ${q(path.join(projectRoot,'docs'))}`),'directory link focuses file tree');
  await activate('.',true);
  await waitFor(()=>js(`document.activeElement?.dataset.projectDirectoryPath === ${q(projectRoot)}`),'root link focuses file tree');
  await activate('page.html',true);
  const guestFor = url => webContents.getAllWebContents().find(contents => contents.getType() === 'webview' && contents.getURL() === url);
  await waitFor(()=>guestFor(plainHTMLFile),'ordinary HTML path opens in browser');
  assert.equal(await guestFor(plainHTMLFile).executeJavaScript('document.querySelector("h1").textContent'),'HTML_SOURCE_ONLY');
  assert.equal(browserFileWarnings.length,0);
  assert.equal(await js('Boolean(window.puddingUnsafeHTML)'),false);
  check('absolute, cross-root, encoded filenames and directory links resolve correctly; HTML path opens a project browser tab');

  await open('README.md');
  await click('[data-project-document]:not([hidden]) button[aria-label="查看源码"]');
  await waitFor(()=>js(`Boolean(document.querySelector('[data-project-document]:not([hidden]) .monaco-editor'))`),'source editor');
  await js(`(async()=>{const {editor}=await import('/__workspace_editor.js');const e=editor.getEditors().find(e=>e.getDomNode()?.getBoundingClientRect().width>0),m=e.getModel();e.executeEdits('markdown-link-test',[{range:{startLineNumber:1,startColumn:1,endLineNumber:1,endColumn:1},text:${q('DRAFT_UNSAVED\n\n')}}]);})()`);
  await click('[data-project-document]:not([hidden]) button[aria-label="实时编辑 Markdown"]');
  await waitFor(()=>js(`Boolean(document.querySelector('[data-project-document]:not([hidden]) .pudding-crepe-content a[href]'))`),'Markdown returns');
  await js(`(()=>{const link=${link(webURL)},range=document.createRange();link.closest('[contenteditable]').focus();range.selectNodeContents(link);range.collapse(false);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);})()`);
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Left'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'Left'});
  await waitFor(()=>js(`document.activeElement?.classList.contains('pudding-crepe-content')`),'link remains editable');
  await activate(webURL,true);
  let tabsResult;
  await waitFor(async()=> {
    tabsResult=await api(`/sessions/${sessionID}/browser/tabs`);
    return tabsResult.tabs.some(t=>t.url===webURL);
  },'web URL opened in correct session');
  const tab=tabsResult.tabs.find(t=>t.url===webURL);
  assert.equal(tabsResult.tabs.length,4);
  assert.ok(existingURLs.every(url=>tabsResult.tabs.some(tab=>tab.url===url)), 'existing browser pages preserved');
  await waitFor(()=>js(`import('/src/state/workspaceStore.ts').then(m=>m.getWorkspaceSessionUI(${q(sessionID)}).activeTab===${q('browser:')}+${q(tab.id)})`),'browser workspace selected');
  assert.equal((await api(`/sessions/${secondaryID}/browser/tabs`)).tabs.length,0);
  assert.equal(window.webContents.getURL(),initialURL);
  await open('README.md');
  assert.ok(await js(`document.querySelector('[data-project-document]:not([hidden]) .pudding-crepe-content').textContent.includes('DRAFT_UNSAVED')`));
  assert.equal(fs.readFileSync(path.join(projectRoot,'README.md'),'utf8'),fixtureSource);
  await activate(webURL,true);
  await waitFor(()=>js(`import('/src/state/workspaceStore.ts').then(m=>m.getWorkspaceSessionUI(${q(sessionID)}).activeTab===${q('browser:')}+${q(tab.id)})`),'existing web tab selected');
  assert.equal((await api(`/sessions/${sessionID}/browser/tabs`)).tabs.length,4);
  await open('README.md');
  check('web link opens session-scoped workspace browser, preserves existing pages, reuses its tab and retains unsaved draft');
  await activate('#local-section',true);
  assert.ok(await js(`document.querySelector('[data-project-document]:not([hidden]) .pudding-crepe-content').textContent.includes('DRAFT_UNSAVED')`));
  await activate(absoluteLink,true);
  await open('README.md');
  assert.ok(await js(`document.querySelector('[data-project-document]:not([hidden]) .pudding-crepe-content').textContent.includes('DRAFT_UNSAVED')`));
  check('local anchor and file navigation preserve the unsaved Markdown draft');
  await activate(insideBrowserFile,true);
  await waitFor(()=>guestFor(insideBrowserFile),'project file loads in real guest');
  assert.equal(await guestFor(insideBrowserFile).executeJavaScript('window.puddingUnsafeHTML'),true);
  assert.equal(browserFileWarnings.length,0);
  assert.equal((await api(`/sessions/${sessionID}/browser/tabs`)).tabs.length,5);
  await open('README.md');
  await activate(browserFile,true);
  await answerBrowserFileConfirmation('cancel');
  await waitFor(()=>browserFileWarnings.length===1,'outside file warns before tab creation');
  assert.ok(browserFileWarnings[0].detail.includes(fs.realpathSync(path.join(home,'local-preview.html'))));
  assert.ok(browserFileWarnings[0].detail.includes('运行脚本、访问网络'));
  assert.equal(browserFileWarnings[0].focused,'取消');
  assert.equal((await api(`/sessions/${sessionID}/browser/tabs`)).tabs.length,5,'cancel creates no empty tab');
  await activate(browserFile,true);
  await answerBrowserFileConfirmation('open');
  await waitFor(()=>guestFor(browserFile),'confirmed outside file renders in real guest');
  assert.equal(await guestFor(browserFile).executeJavaScript('document.querySelector("h1").textContent'),'Local preview test');
  assert.equal((await api(`/sessions/${sessionID}/browser/tabs`)).tabs.length,6);
  assert.equal(window.webContents.getURL(),initialURL);
  check('project file renders without warning; outside file cancel leaves no tab, confirm opens real HTML with query/fragment');
  const chatLink = label => `Array.from(document.querySelectorAll('.pudding-conversation[data-session-id="${sessionID}"] .pudding-markdown a')).find(a=>a.textContent===${q(label)})`;
  await clickElement(chatLink('Chat absolute'));
  await waitFor(async()=>(await doc()).some(x=>x.endsWith(':main.ts')),'chat absolute opens source file');
  await clickElement(chatLink('Chat relative'));
  await waitFor(()=>js(`document.body.innerText.includes('无法确定此相对链接的源文件或唯一项目目录')`),'chat with multiple project roots has no guessed directory');
  assert.ok((await doc()).some(x=>x.endsWith(':main.ts')), 'ambiguous chat link preserves the selected document');
  assert.equal(window.webContents.getURL(),initialURL);
  await clickElement(chatLink('Chat web'));
  await waitFor(()=>js(`import('/src/state/workspaceStore.ts').then(m=>m.getWorkspaceSessionUI(${q(sessionID)}).activeTab===${q('browser:')}+${q(tab.id)})`),'chat reuses document web tab');
  assert.equal((await api(`/sessions/${sessionID}/browser/tabs`)).tabs.length,6);
  await clickElement(chatLink('Chat file'));
  const fileTab = (await api(`/sessions/${sessionID}/browser/tabs`)).tabs.find(item=>item.url===browserFile);
  await waitFor(()=>js(`import('/src/state/workspaceStore.ts').then(m=>m.getWorkspaceSessionUI(${q(sessionID)}).activeTab===${q('browser:' + fileTab.id)})`),'chat reuses confirmed file tab');
  assert.equal(browserFileWarnings.length,2,'existing file tab does not prompt again');
  assert.equal((await api(`/sessions/${sessionID}/browser/tabs`)).tabs.length,6);
  // Confirmation did not change daemon project/model file access.
  const refused = await fetch(apiBase + `/sessions/${sessionID}/browser/tabs/${fileTab.id}/open`, {method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({url:browserFile})});
  assert.equal(refused.status,403);
  assert.equal((await api(`/sessions/${secondaryID}/browser/tabs`)).tabs.length,0);
  // Topbar close buttons replace the favicon only on hover/focus.
  const fileClosePoint = await js(`(() => {
    const r = document.querySelector('[data-workspace-tab-key="browser:${fileTab.id}"] .pudding-workspace-tab-close').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  const fileCloseZoom = window.webContents.getZoomFactor();
  window.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(fileClosePoint.x * fileCloseZoom), y: Math.round(fileClosePoint.y * fileCloseZoom) });
  await waitFor(() => js(`(() => {
    const button = document.querySelector('[data-workspace-tab-key="browser:${fileTab.id}"] .pudding-workspace-tab-close');
    const r = button?.getBoundingClientRect();
    return r && button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  })()`), 'confirmed file tab close button reachable');
  await click(`[data-workspace-tab-key="browser:${fileTab.id}"] .pudding-workspace-tab-close`);
  await waitFor(async()=>!(await api(`/sessions/${sessionID}/browser/tabs`)).tabs.some(item=>item.id===fileTab.id),'confirmed file tab closes');
  await clickElement(chatLink('Chat file'));
  await answerBrowserFileConfirmation('cancel');
  await waitFor(()=>browserFileWarnings.length===3,'closed file requires a new confirmation');
  assert.equal((await api(`/sessions/${secondaryID}/browser/tabs`)).tabs.length,0);
  check('chat reuses confirmed tab; closing clears approval; daemon file permission and other session remain unchanged');

  // Rebind the same chat to test live project identity, rather than manufacturing
  // a base from the selected document or letting Query retain the old roots.
  const originalProject = (await api(`/sessions/${sessionID}`)).projectID;
  const entryRequests = [];
  window.webContents.session.webRequest.onBeforeRequest({urls:[`${apiBase}/sessions/*/project/entry*`]}, (details, callback) => {
    entryRequests.push(details.url);
    callback({});
  });
  const singleProject = await api('/projects', 'POST', { name: 'Single relative base', rootDirs: [projectRoot] });
  const scratch = require('./session-workspace.cjs')(home, sessionID);
  fs.writeFileSync(path.join(scratch, 'gone.md'), '# Must not be used as fallback');
  const oldCode = path.join(home, 'temp', '.code', sessionID);
  fs.writeFileSync(path.join(home, 'data', 'workspace-meta', sessionID, 'paths.json'), JSON.stringify({ [oldCode]: 'Recovered Code' }));
  fs.mkdirSync(path.join(scratch, 'Recovered Code'));
  fs.writeFileSync(path.join(scratch, 'notes.md'), '# Different Agent file');
  fs.writeFileSync(path.join(scratch, 'Recovered Code', 'notes.md'), '# MIGRATED_CODE_NOTE');
  await api(`/sessions/${sessionID}`, 'PATCH', {projectID:singleProject.id});
  const singleRoots = (await api(`/sessions/${sessionID}/project/tree`)).roots;
  assert.equal(singleRoots.filter(root=>!root.temporary).length,1);
  assert.equal(singleRoots.filter(root=>root.temporary).length,1);
  await open('docs/中文 Guide.md');
  await clickElement(chatLink('Chat relative'));
  await waitFor(()=>js(`document.querySelector('[data-project-document]:not([hidden]) .pudding-crepe-content')?.textContent.includes('CHAT_PROJECT_ROOT')`),'chat resolves from sole project root, not selected docs directory or scratch');
  await clickElement(chatLink('Chat dot'));
  await waitFor(async()=>(await api(`/sessions/${sessionID}/browser/tabs`)).tabs.some(item=>item.url===plainHTMLFile),'chat ./ HTML path has browser tab');
  const plainTab = (await api(`/sessions/${sessionID}/browser/tabs`)).tabs.find(item=>item.url===plainHTMLFile);
  await waitFor(()=>js(`import('/src/state/workspaceStore.ts').then(m=>m.getWorkspaceSessionUI(${q(sessionID)}).activeTab===${q('browser:' + plainTab.id)})`),'chat ./ HTML path reuses browser tab');
  assert.equal(browserFileWarnings.length,3,'project HTML path needs no outside-file warning');
  await clickElement(chatLink('Chat missing'));
  await waitFor(()=>js(`document.body.innerText.includes('目标文件或目录不存在')`),'missing chat path reports absence, not same-named scratch file');
  assert.ok(!(await doc()).some(x=>x.endsWith(':page.html')),'HTML link does not open source');
  // Only a trusted click may request a one-shot native text preview. Neither
  // route may grant the parent directory or open it via the project API.
  const beforeEscape = entryRequests.length;
  await js(`(${chatLink('Chat escape')}).click()`);
  await waitFor(outsideFeedback,'scripted chat traversal remains outside the project');
  const missingFeedback = () => js(`import('/src/i18n/index.ts').then(({ translate }) =>
    [...document.querySelectorAll('[data-sonner-toast]')].some(el => el.textContent.includes(translate('project.browserFileUnavailable'))))`);
  await waitFor(async () => !(await missingFeedback()), 'previous missing file warning has cleared');
  await clickElement(chatLink('Chat escape'));
  await waitFor(missingFeedback, 'native preview reports the missing outside file');
  assert.equal(entryRequests.length, beforeEscape, 'chat relative traversal cannot open a project entry');
  assert.deepEqual((await api(`/sessions/${sessionID}/project/tree`)).roots, singleRoots, 'chat relative traversal does not gain file permissions');
  assert.equal((await api(`/sessions/${secondaryID}`)).projectID,originalProject);
  check('chat uses the sole live project root, excludes scratch, preserves source-relative documents and rejects missing/outside targets');

  // A moved chat must use its new project even with the same relative filename.
  const movedRoot = path.join(home, 'moved-project');
  fs.mkdirSync(path.join(movedRoot,'docs'),{recursive:true});
  fs.writeFileSync(path.join(movedRoot,'docs','guide.md'),'# CHAT_MOVED_PROJECT\n\n[Local](#chat-moved-project)\n');
  const movedProject = await api('/projects','POST',{name:'Moved relative base',rootDirs:[movedRoot]});
  await api(`/sessions/${sessionID}`,'PATCH',{projectID:movedProject.id});
  await clickElement(chatLink('Chat relative'));
  await waitFor(()=>js(`document.querySelector('[data-project-document]:not([hidden]) .pudding-crepe-content')?.textContent.includes('CHAT_MOVED_PROJECT')`),'chat resolves against new project after reassignment');
  await api(`/sessions/${sessionID}`,'PATCH',{projectID:''});
  const rootsAfterDetach = (await api(`/sessions/${sessionID}/project/tree`)).roots;
  assert.ok(rootsAfterDetach.length===1&&rootsAfterDetach[0].temporary, 'detached chat has only scratch');
  const before = entryRequests.length;
  await clickElement(chatLink('Chat relative'));
  await waitFor(()=>js(`document.body.innerText.includes('无法确定此相对链接的源文件或唯一项目目录')`),'detached chat does not reuse its former project or scratch as a base');
  assert.equal(entryRequests.length,before,'unresolved link does not access a file');
  await clickElement(chatLink('Saved note'));
  await waitFor(()=>js(`document.querySelector('[data-project-document]:not([hidden]) .pudding-crepe-content')?.textContent.includes('MIGRATED_CODE_NOTE')`), 'old chat link opens the recovered Code file with the same name');
  window.webContents.session.webRequest.onBeforeRequest(null);
  assert.equal(window.webContents.getURL(),initialURL);
  check('moving a chat changes its relative base; detaching it disables relative resolution without guessing a scratch root');
  await screenshot('markdown-links');
}

async function verifyChatImageLinks(sessionID, projectRoot) {
  phase = 'chat image links';
  const q = JSON.stringify;
  const chatLink = label => `Array.from(document.querySelectorAll('.pudding-conversation[data-session-id="${sessionID}"] .pudding-markdown a')).find(a=>a.textContent===${q(label)})`;
  const browserCount = (await api(`/sessions/${sessionID}/browser/tabs`)).tabs.length;
  const openChatImage = async label => {
    const link = chatLink(label);
    await waitFor(() => js(`Boolean(${link})`), 'chat image link mounted');
    await js(`(${link}).scrollIntoView({block:'center'})`);
    await clickElement(link);
  };
  const visiblePoster = name => js(`(() => {
    const image = document.querySelector('[data-project-workspace] img[alt="' + ${q(name)} + '"]');
    return image?.naturalWidth === 1200 && image.getBoundingClientRect().width > 0;
  })()`);
  const hasWarning = key => js(`import('/src/i18n/index.ts').then(({ translate }) =>
    [...document.querySelectorAll('[data-sonner-toast]')].some(el => el.textContent.includes(translate(${q(key)}, 'zh-CN'))))`);
  const [filesLabel, backLabel, closeLabel, startTitle, collapseLabel, openLabel] = await js(`import('/src/i18n/index.ts').then(({ translate }) =>
    ['project.browserFiles', 'project.browserBackToFile', 'project.browserCloseTab', 'workspace.projectStartTitle', 'workspace.collapse', 'workspace.open'].map(key => translate(key, 'zh-CN')))`);
  const filesButton = `[data-project-workspace] #viewer button[aria-label="${filesLabel}"]`;
  const backButton = `[data-project-workspace] nav button[aria-label="${backLabel}"]`;
  const closeOutside = `[data-project-workspace] button[aria-label="${closeLabel} outside-poster.svg"]`;
  const emptyStartFillsWorkspace = () => js(`(() => {
    const workspace = document.querySelector('[data-project-workspace]');
    const start = workspace?.querySelector(${q(`section[aria-label="${startTitle}"]`)});
    return workspace?.clientWidth > 0 && start?.clientWidth >= workspace.clientWidth - 2
      && !workspace.querySelector('[data-project-search] input')?.getClientRects().length
      && !document.querySelector(${q(filesButton)});
  })()`);
  const projectTreeWidth = () => js(`document.querySelector('[data-project-tree]')?.getBoundingClientRect().width ?? 0`);
  const treeShowsFile = name => js(`(() => {
    const tree = document.querySelector('[data-project-tree]');
    return tree?.getBoundingClientRect().width > 0 && tree.innerText.includes(${q(name)});
  })()`);
  const treeShowsProject = () => treeShowsFile('project-poster.svg');
  window.setContentSize(1440, 920);
  await openChatImage('Project poster');
  await waitFor(() => visiblePoster('project-poster.svg'), 'authorized project image opens directly in the file viewer');
  await waitFor(treeShowsProject, 'the regular project tree is visible beside the image');
  const originalTreeWidth = await projectTreeWidth();
  await js(`(${chatLink('Relative poster')}).focus()`);
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
  await waitFor(() => visiblePoster('relative-poster.svg'), 'Enter previews a relative image outside the project');
  assert.ok(await treeShowsProject());
  assert.ok(Math.abs(await projectTreeWidth() - originalTreeWidth) <= 1, 'an external image preserves the project tree width');
  window.setContentSize(672, 760);
  window.webContents.setZoomFactor(1.5);
  await waitFor(() => js(`document.querySelector(${q(filesButton)})?.getBoundingClientRect().width > 0`), 'narrow preview offers the project tree');
  await click(filesButton);
  await waitFor(treeShowsProject, 'the project tree opens from an external image in a narrow window');
  await click(backButton);
  await waitFor(() => visiblePoster('relative-poster.svg'), 'the back button returns to the same external image');
  assert.equal(await projectTreeWidth(), 0);
  window.webContents.setZoomFactor(1);
  window.setContentSize(1440, 920);
  await waitFor(treeShowsProject, 'widening the window restores the file tree beside the external image');
  await api(`/sessions/${sessionID}`, 'PATCH', {projectID:''});
  await openChatImage('Chat poster');
  await waitFor(() => visiblePoster('chat-poster.svg'), 'projectless chat image renders in the file viewer');
  await waitFor(() => js(`(() => {
    const image = document.querySelector('[data-project-workspace] img[alt="chat-poster.svg"]');
    const workspace = image?.closest('[data-project-workspace]');
    const viewer = image?.closest('[data-panel]');
    return workspace && viewer && viewer.getBoundingClientRect().width >= workspace.clientWidth - 2
      && image.getBoundingClientRect().height <= viewer.clientHeight && image.getBoundingClientRect().width <= viewer.clientWidth;
  })()`), 'projectless image uses the available workspace width');
  assert.equal(await projectTreeWidth(), 0);
  assert.equal(await js(`Boolean(document.querySelector(${q(filesButton)}))`), false, 'a projectless image has no empty tree to open');
  await js(`(${chatLink('Outside poster')}).click()`);
  await waitFor(() => hasWarning('project.browserFileAccessDenied'), 'a scripted click cannot read a host image');
  assert.ok(await visiblePoster('chat-poster.svg'));
  await openChatImage('Outside poster');
  await waitFor(() => visiblePoster('outside-poster.svg'), 'one click renders the external image through native IPC');
  assert.equal(await js("Boolean(document.querySelector('[data-browser-file-confirmation]'))"), false);
  await waitFor(async () => {
    const point = await js(`(() => {
      const r = document.querySelector('[data-project-workspace] img[alt="outside-poster.svg"]').getBoundingClientRect();
      return {x:r.x + r.width / 2, y:r.y + r.height / 2};
    })()`);
    const zoom = window.webContents.getZoomFactor();
    const sample = await window.webContents.capturePage({x: Math.floor(point.x * zoom), y: Math.floor(point.y * zoom), width: 1, height: 1});
    const [blue, green, red] = sample.toBitmap();
    return red < 35 && green > 95 && blue > 95;
  }, 'the desktop paints the clicked poster in the preview');
  assert.equal((await api(`/sessions/${sessionID}/browser/tabs`)).tabs.length, browserCount);
  await screenshot('chat-image-links');
  await openChatImage('Invalid image');
  await waitFor(() => hasWarning('project.browserUnsupportedFile'), 'a non-image with an image extension is rejected');
  assert.ok(await visiblePoster('outside-poster.svg'), 'an invalid image preserves the visible preview');
  // At narrow width the warning covers the file tab's close button.
  await waitFor(async () => !(await hasWarning('project.browserUnsupportedFile')), 'invalid image warning has cleared');
  // Each preview now owns a tab. Leave only the outside image for the
  // last-tab close assertion below.
  for (const name of ['project-poster.svg', 'relative-poster.svg', 'chat-poster.svg']) {
    const selector = `[data-project-workspace] button[aria-label="${closeLabel} ${name}"]`;
    await js(`document.querySelector(${q(selector)})?.click()`);
    await waitFor(() => js(`!document.querySelector(${q(selector)})`), 'previous image closed: '+name);
  }
  assert.ok(await visiblePoster('outside-poster.svg'));
  window.setContentSize(672, 760);
  window.webContents.setZoomFactor(1.5);
  await waitFor(() => js(`document.querySelector('[data-project-workspace]').clientWidth < 420`), 'projectless preview in a narrow window');
  assert.ok(await visiblePoster('outside-poster.svg'));
  assert.equal(await projectTreeWidth(), 0);
  assert.equal(await js(`Boolean(document.querySelector(${q(filesButton)}))`), false, 'the narrow preview also omits the empty tree button');
  await click(closeOutside);
  await waitFor(emptyStartFillsWorkspace, 'closing the image in a narrow empty workspace shows only the start page');
  window.webContents.setZoomFactor(1);
  window.setContentSize(1440, 920);
  await selectSurface('总览');
  await selectSurface('项目');
  await waitFor(emptyStartFillsWorkspace, 'opening the empty project directly uses the full wide pane');
  await screenshot('empty-project');
  await api(`/sessions/${sessionID}/directories`, 'PUT', { rootDirs: [projectRoot] });
  await waitFor(treeShowsProject, 'adding a folder brings back the tree without opening a file');
  await openChatImage('Outside poster');
  await waitFor(() => visiblePoster('outside-poster.svg'), 'the external image reopens beside the separately authorized directory');
  assert.ok(await treeShowsProject());
  check('image previews hide an empty file tree, retain project or authorized directories, and support narrow-window round trips');
  check('a real click or Enter opens the linked image beside the chat without a dialog; synthetic clicks and invalid images leave the preview in place');
  await click(closeOutside);
  const emptyProject = await api('/projects', 'POST', { name: 'Empty project', rootDirs: [] });
  await api(`/sessions/${sessionID}`, 'PATCH', { projectID: emptyProject.id });
  // Move the preview fixture out before testing an empty Code workspace.
  fs.renameSync(path.join(home, 'workspaces', sessionID, 'chat-poster.svg'), path.join(home, 'preview-fixture.svg'));
  const scratch = require('./session-workspace.cjs')(home, sessionID);
  await api(`/sessions/${sessionID}/directories`, 'PUT', { rootDirs: [] });
  await waitFor(emptyStartFillsWorkspace, 'an empty scratch directory also leaves the start page full width');

  // Reopen without cached results and hold each real directory response across a paint.
  await click(`button[aria-label="${collapseLabel}"]`);
  await waitFor(() => js(`!document.querySelector('[data-project-workspace][aria-hidden="false"]')`), 'project workspace collapsed');
  await js(`import('/src/main.tsx').then(({ router }) => router.options.context.queryClient.removeQueries({
    queryKey: ['session', ${q(sessionID)}, 'project'], type: 'inactive'
  }))`);
  await js(`(() => {
    const fetch = window.fetch;
    const prefix = ${q(`/sessions/${sessionID}/project/`)};
    const gates = { roots: Promise.withResolvers(), files: Promise.withResolvers(), git: Promise.withResolvers() };
    let sidebarFrames = 0;
    let frame = requestAnimationFrame(function sample() {
      const tree = document.querySelector('[data-project-workspace][aria-hidden="false"] [data-project-tree]');
      if (tree?.getBoundingClientRect().width > 0) sidebarFrames++;
      frame = requestAnimationFrame(sample);
    });
    window.__projectLoad = {
      gates, stopSampling: () => { cancelAnimationFrame(frame); return sidebarFrames; },
      restore: () => { window.fetch = fetch; }
    };
    window.fetch = async (...args) => {
      const url = new URL(args[0] instanceof Request ? args[0].url : args[0], location.href);
      let gate;
      if (url.pathname.endsWith(prefix + 'tree')) gate = url.searchParams.has('rootID') ? gates.files : gates.roots;
      if (url.pathname.endsWith(prefix + 'git/status')) gate = gates.git;
      if (gate) {
        gate.requested = true;
        await gate.promise;
      }
      return fetch(...args);
    };
  })()`);
  await click(`button[aria-label="${openLabel}"]`);
  for (const stage of ['roots', 'files', 'git']) {
    await waitFor(() => js(`Boolean(window.__projectLoad.gates.${stage}.requested)`), `cold workspace requests ${stage}`);
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    assert.ok(await emptyStartFillsWorkspace(), `the start page fills the workspace during the ${stage} request`);
    if (stage !== 'git') await js(`window.__projectLoad.gates.${stage}.resolve()`);
  }
  assert.equal(await js('window.__projectLoad.stopSampling()'), 0, 'opening the empty workspace never paints a file tree');
  const firstFile = path.join(scratch, 'first-result.txt');
  fs.writeFileSync(firstFile, 'first result');
  await waitFor(() => treeShowsFile('first-result.txt'), 'the first scratch file restores the tree even while Git is pending');
  await js(`(() => {
    window.__projectLoad.gates.git.resolve();
    window.__projectLoad.gates.files = Promise.withResolvers();
  })()`);
  fs.unlinkSync(firstFile);
  await waitFor(() => js('Boolean(window.__projectLoad.gates.files.requested)'), 'directory refresh is pending');
  assert.ok(await treeShowsFile('first-result.txt'), 'the current tree stays visible during a refresh');
  await js('window.__projectLoad.gates.files.resolve(); window.__projectLoad.restore()');
  await waitFor(emptyStartFillsWorkspace, 'removing the last scratch file hides the sidebar again');
  check('an empty workspace opens without a visible tree frame and updates as temporary files arrive and disappear');

  phase = 'chat file playback and native launch';
  await openChatImage('Audio sample');
  const player = 'document.querySelector(\'[data-project-workspace] audio[aria-label="sample.wav"]\')';
  await waitFor(() => js(`${player}?.readyState >= 1`), 'external audio metadata');
  assert.ok(await js(`${player}.paused && ${player}.controls && ${player}.duration === 2`));
  await js(`(async () => {
    const audio = window.__sample = ${player};
    audio.muted = true;
    audio.currentTime = 1;
    await audio.play();
  })()`);
  await waitFor(() => js('window.__sample.currentTime > 1.05'), 'audio plays after a seek');
  const { shell } = require('electron');
  const originalOpen = shell.openPath;
  const opened = [];
  shell.openPath = async file => { opened.push(file); return ''; };
  try {
    assert.notEqual(shell.openPath, originalOpen);
    await openChatImage('Installer');
    const setup = path.join(home, 'Setup.dmg');
    const button = `[data-project-workspace] button[data-open-system-file="${setup.replaceAll('\\', '\\\\')}"]`;
    await waitFor(() => js(`Boolean(document.querySelector(${q(button)})) && window.__sample.paused`), 'switching to installer stops audio');
    assert.deepEqual(opened, [], 'link only shows the installer');
    assert.equal(await js(`window.puddingElectronDesktop.openSystemFile(${q(setup)})`), false);
    await js(`document.querySelector(${q(button)}).click()`);
    await waitFor(() => hasWarning('project.openSystemFileFailed'), 'synthetic clicks cannot launch files');
    assert.deepEqual(opened, []);
    await click(button);
    await waitFor(() => opened.length === 1, 'trusted system-open click');
    assert.deepEqual(opened, [setup]);
    check('audio plays and seeks on demand; only the explicit system button can open the clicked file');
  } finally {
    shell.openPath = originalOpen;
  }
}

async function verifyIntegratedProjectSearch(sessionID, secondaryID, projectRoot) {
  phase = 'integrated project content search';
  const field = '[data-project-search] input';
  const tree = '[data-project-tree]';
  const results = '[data-project-search-results]';
  const needle = 'PuddingSearchNeedle';
  await js(`import('/src/state/projectRevealStore.ts').then(m=>m.requestProjectFileReveal({sessionID:${JSON.stringify(sessionID)},rootPath:${JSON.stringify(projectRoot)},relativePath:'nested/match.ts'}))`);
  await waitFor(()=>js(`Boolean(document.querySelector('${field}')&&document.querySelector('${tree}'))`),'file search and tree mounted');
  assert.deepEqual(await js(`Array.from(document.querySelectorAll('[data-project-workspace] nav button')).map(el=>el.getAttribute('aria-label'))`), ['项目文件','源代码管理']);
  assert.equal(await js(`document.activeElement===document.querySelector('${field}')`),false,'opening project does not steal editor focus');
  await waitFor(()=>js(`document.querySelector('${tree}').innerText.includes('match.ts')`),'nested directory expanded');
  const searchY=await js(`document.querySelector('${field}').getBoundingClientRect().y`);
  await screenshot('files-with-search');
  await input(field,needle);
  await waitFor(()=>js(`Boolean(document.querySelector('${results} mark'))`),'file content matches');
  assert.equal(await js(`Boolean(document.querySelector('${tree}'))`),false);
  assert.ok(await js(`document.querySelector('${results}').innerText.includes('1 个文件中有 1 个结果')`));
  assert.equal(await js(`document.querySelector('${field}').getBoundingClientRect().y`),searchY);
  await screenshot('file-content-results');
  await clickElement(`document.querySelector('${results} mark').closest('button')`);
  await waitFor(()=>js(`import('/__workspace_editor.js').then(({editor})=>editor.getEditors().some(e=>e.getDomNode()?.getBoundingClientRect().width>0&&e.getSelection()?.startLineNumber===3))`),'match reveals source line');
  assert.equal(await js(`document.querySelector('${field}').value`),needle);
  check('one file search input replaces the tree with grouped content matches and opens the matching source line');

  await click('[data-project-workspace] nav button[aria-label="源代码管理"]');
  await click('[data-project-workspace] nav button[aria-label="项目文件"]');
  assert.equal(await js(`document.querySelector('${field}').value`),needle);
  await waitFor(()=>js(`Boolean(document.querySelector('${results} mark'))`),'query survives version switch');
  await click('[data-project-search] button[aria-label="清除"]');
  assert.equal(await js(`document.querySelector('${field}').value`),'');
  await waitFor(()=>js(`document.querySelector('${tree}')?.innerText.includes('match.ts')`),'clear restores expanded tree');
  assert.equal(await js(`document.activeElement===document.querySelector('${field}')`),true);
  await input(field,'definitely-no-match');
  await waitFor(()=>js(`document.querySelector('${results}')?.textContent.includes('未找到匹配内容')`),'empty result');
  await js(`document.querySelector('${field}').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',isComposing:true,bubbles:true}))`);
  assert.equal(await js(`document.querySelector('${field}').value`),'definitely-no-match','composition Escape does not clear');
  await click(field);
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await waitFor(()=>js(`Boolean(document.querySelector('${tree}'))`),'Escape restores tree');
  check('version switching retains search; clear and Escape restore directory expansion and respect composition');

  await input(field,needle);
  await waitFor(()=>js(`Boolean(document.querySelector('${results} mark'))`),'results return');
  window.setContentSize(780,760);
  await delay(350);
  await click('[data-project-workspace] button[aria-label="项目文件"]');
  await waitFor(()=>js(`document.querySelector('${field}').getBoundingClientRect().width>0`),'narrow files visible');
  assert.equal(await js(`document.querySelector('${field}').value`),needle);
  await js(`document.documentElement.classList.add('dark')`);
  await screenshot('file-search-narrow-dark');
  assert.ok(await js(`(()=>{const p=document.querySelector('[data-project-search]');return p.scrollWidth<=p.clientWidth+1})()`),'narrow search has no horizontal overflow');
  await clickElement(`document.querySelector('${results} mark').closest('button')`);
  await waitFor(()=>js(`document.querySelector('[data-project-document]:not([hidden]) .monaco-editor')?.getBoundingClientRect().width>0`),'narrow match opens viewer');
  await click('[data-project-workspace] button[aria-label="项目文件"]');
  assert.equal(await js(`document.querySelector('${field}').value`),needle);
  check('narrow files/results/viewer navigation preserves the query and layout in dark mode');
  window.setContentSize(1440,920);
  await js(`document.documentElement.classList.remove('dark');`);
  await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.navigate({to:'/',search:{session:${JSON.stringify(secondaryID)}}});const m=await import('/src/state/workspaceStore.ts');m.openWorkspaceTab(${JSON.stringify(secondaryID)},'project');})()`);
  await waitFor(()=>js(`document.querySelector('${field}')?.value===''&&Boolean(document.querySelector('${tree}'))`),'another session starts with tree');
  assert.equal(await js(`Boolean(document.querySelector('${results}'))`),false);
  check('changing session resets the query and cannot display the previous session results');
}

async function verifyArchiveNavigation(projectSessionID, projectID) {
  phase = "archive navigation";
  await js(`(() => {
    let minimumTop = Infinity;
    const frame = () => {
      const notice = document.querySelector('[data-testid="session-archive-${projectSessionID}"]');
      if (notice) minimumTop = Math.min(minimumTop, notice.getBoundingClientRect().top);
      window.__archiveNoticeFrame = requestAnimationFrame(frame);
    };
    window.__archiveNoticeMinimumTop = () => minimumTop;
    frame();
  })()`);
  await click('.pudding-chat-pane-header button[aria-label="操作"]');
  await clickText("归档", '[role="menuitem"]');
  await waitFor(() => js(`import('/src/main.tsx').then(({router})=>{
    const search=router.state.location.search;
    return search.draft==='1'&&search.project===${JSON.stringify(projectID)}&&!search.session&&!search.split;
  })`), "project session archives to its project draft");
  assert.equal((await api("/sessions")).sessions.some(session => session.id === projectSessionID), false);
  check("archiving the current project session opens a new draft in that project");
  const undoNotice = `[data-testid="session-archive-${projectSessionID}"]:not([data-removed="true"])`;
  const undo = `${undoNotice} [data-action]`;
  await waitFor(() => js(`Boolean(document.querySelector(${JSON.stringify(undo)}))`), "session archive offers undo");
  await screenshot('session-archive-undo');
  // Hold a committed restore acknowledgement past the original undo deadline,
  // then lose that acknowledgement. Retrying must reconcile, not POST twice.
  await js(`(() => {
    const original = window.fetch;
    window.__archiveRestorePosts = 0;
    window.__restoreArchiveFetch = () => { window.fetch = original; };
    window.fetch = async (...args) => {
      if (!String(args[0]).endsWith('/sessions/${projectSessionID}/restore')) return original(...args);
      window.__archiveRestorePosts++;
      if (window.__archiveRestorePosts > 1) return original(...args);
      await original(...args);
      await new Promise(resolve => { window.__releaseArchiveRestore = resolve; });
      throw new TypeError('Lost restore acknowledgement');
    };
    document.querySelector(${JSON.stringify(undo)}).click();
  })()`);
  await waitFor(() => js(`typeof window.__releaseArchiveRestore === 'function'`), "restore acknowledgement held");
  await waitFor(() => js(`document.querySelector(${JSON.stringify(undoNotice)})?.getAttribute('data-type') === 'loading'`), "restore spinner visible");
  assert.equal(await js(`Boolean(document.querySelector(${JSON.stringify(undo)}))`), false, "pending restore has no undo button");
  assert.ok(await js(`(() => {
    const notice = document.querySelector(${JSON.stringify(undoNotice)});
    const spinner = notice.querySelector('[data-slot="spinner"]').getBoundingClientRect();
    const title = notice.querySelector('[data-title]').getBoundingClientRect();
    return Math.abs(spinner.top + spinner.height / 2 - title.top - title.height / 2) < 1;
  })()`), "restore spinner and text are vertically centered");
  await screenshot('session-archive-restoring');
  await delay(8200);
  assert.equal(await js(`document.querySelector(${JSON.stringify(undoNotice)})?.getAttribute('data-type')`), 'loading', "slow undo remains visible after eight seconds");
  await js(`window.__releaseArchiveRestore()`);
  await waitFor(() => js(`document.querySelector(${JSON.stringify(undo)})?.textContent === '重试'`), "lost restore acknowledgement offers retry");
  await js(`document.querySelector(${JSON.stringify(undo)}).click()`);
  await waitFor(async () => (await api('/sessions')).sessions.some(session => session.id === projectSessionID), "archive undo restores session");
  await waitFor(() => js(`!document.querySelector(${JSON.stringify(undoNotice)})`), "confirmed retry dismisses notice");
  assert.equal(await js(`window.__archiveRestorePosts`), 1, "already restored session is not restored twice");
  await js(`window.__restoreArchiveFetch()`);
  assert.ok(await js(`window.__archiveNoticeMinimumTop() >= 47`), "notice entrance and exit stay below window controls on every frame");
  await js(`cancelAnimationFrame(window.__archiveNoticeFrame)`);
  assert.ok(await js(`import('/src/main.tsx').then(({router})=>router.state.location.search.draft==='1')`), "undo preserves the current draft route");
  check("session undo restores the archived conversation without stealing the current view");
  check("slow undo stays visible and a lost acknowledgement can be reconciled without another restore");

  const globalSession = await api("/sessions", "POST", { title: "Global archive", provider: "mock", model: "mock" });
  await js(`import('/src/main.tsx').then(async({router})=>{
    await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});
    await router.navigate({to:'/',search:{session:${JSON.stringify(globalSession.id)}}});
  })`);
  await waitFor(() => js(`document.body.textContent.includes('Global archive')`), "global session selected");
  await click('.pudding-chat-pane-header button[aria-label="操作"]');
  await clickText("归档", '[role="menuitem"]');
  await waitFor(() => js(`import('/src/main.tsx').then(({router})=>{
    const search=router.state.location.search;
    return search.draft==='1'&&!search.project&&!search.session&&!search.split;
  })`), "projectless session archives to global draft");
  assert.equal((await api("/sessions")).sessions.some(session => session.id === globalSession.id), false);
  check("archiving the current projectless session opens a global new draft");

  await api(`/sessions/${globalSession.id}/restore`, 'POST');
  const rearchived = await api(`/sessions/${globalSession.id}/archive`, 'POST');
  const staleUndo = `[data-testid="session-archive-${globalSession.id}"] [data-action]`;
  await waitFor(() => js(`Boolean(document.querySelector(${JSON.stringify(staleUndo)}))`), "old archive notice remains available");
  await js(`document.querySelector(${JSON.stringify(staleUndo)}).click()`);
  await waitFor(() => js(`document.querySelector(${JSON.stringify(staleUndo)})?.textContent === '重试'`), "older undo rejects a newer archive");
  assert.equal((await api('/sessions?scope=archived')).sessions.find(session => session.id === globalSession.id)?.archivedAt, rearchived.archivedAt);
  check("an old session undo cannot restore a later archive of the same conversation");
  await verifyArchiveRefreshRace(projectID);
}

async function verifyArchiveRefreshRace(projectID) {
  const retained = await api("/sessions", "POST", { title: "Retained session", provider: "mock", model: "mock" });
  const readSearch = () => js(`import('/src/main.tsx').then(({router}) => router.state.location.search)`);
  const settleRenderer = () => js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  const cases = [
    { entry: "header", projectID },
    { entry: "rail", projectID },
    { entry: "header" },
    { entry: "rail", projectID, switchAway: true },
    { entry: "header", projectID, split: true },
    { entry: "header", projectID, reject: true },
  ];
  for (const testCase of cases) {
    phase = `archive refresh race ${JSON.stringify(testCase)}`;
    const session = await api("/sessions", "POST", {
      title: "Archive race", provider: "mock", model: "mock", projectID: testCase.projectID,
    });
    const initialSearch = testCase.split ? { session: retained.id, split: session.id } : { session: session.id };
    await js(`import('/src/main.tsx').then(async ({router}) => {
      await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});
      const rail = await import('/src/state/railStore.ts');
      rail.setRailCollapsed(false);
      await router.navigate({to:'/', search:${JSON.stringify(initialSearch)}});
    })`);
    const pane = `[data-chat-pane-role="${testCase.split ? "split" : "primary"}"]`;
    await waitFor(() => js(`document.querySelector(${JSON.stringify(pane)})?.textContent.includes('Archive race')`), "race session selected");
    // Hold only the archive response. The real sessions refetch can observe the
    // committed archive first, as it can during backend resource cleanup.
    await js(`(() => {
      const originalFetch = window.fetch;
      const gate = new Promise(resolve => {
        window.__archiveRace = { ready:false, release:resolve, restore:() => { window.fetch=originalFetch; } };
      });
      window.fetch = async (...args) => {
        if (!String(args[0]).endsWith(${JSON.stringify(`/sessions/${session.id}/archive`)})) return originalFetch(...args);
        const response = ${Boolean(testCase.reject)}
          ? new Response(JSON.stringify({error:'archive rejected'}), {status:503,headers:{'Content-Type':'application/json'}})
          : await originalFetch(...args);
        window.__archiveRace.ready = true;
        await gate;
        return response;
      };
    })()`);
    try {
      if (testCase.entry === "rail") {
        const selector = `[data-sidebar="menu-item"]:has([data-session-item-id="${session.id}"]) button[aria-label="归档"]`;
        await waitFor(() => js(`Boolean(document.querySelector(${JSON.stringify(selector)}))`), "rail archive button");
        await js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`);
        await click(selector);
      } else {
        await click(`${pane} .pudding-chat-pane-header button[aria-label="操作"]`);
        await clickText("归档", '[role="menuitem"]');
      }
      await waitFor(() => js(`window.__archiveRace.ready`), "archive response held");
      await js(`import('/src/main.tsx').then(({router}) => router.options.context.queryClient.invalidateQueries({queryKey:['sessions']}))`);
      await settleRenderer();
      assert.deepEqual(await readSearch(), initialSearch, "sessions refetch must not navigate while this session is archiving");
      if (!testCase.reject) {
        assert.equal((await api("/sessions")).sessions.some(item => item.id === session.id), false);
        assert.equal(await js(`Boolean(document.querySelector(${JSON.stringify(`${pane} textarea`)}))`), false, "missing pending session must not expose a global draft composer");
      }
      if (testCase.switchAway) {
        await js(`import('/src/main.tsx').then(({router}) => router.navigate({to:'/',search:{view:'projects'}}))`);
      }
      await js(`window.__archiveRace.release()`);
      await waitFor(() => js(`import('/src/main.tsx').then(({router}) => router.options.context.queryClient.getMutationCache().getAll().every(m => m.state.status !== 'pending'))`), "archive mutation settled");
      await settleRenderer();
      const expected = testCase.reject ? initialSearch
        : testCase.switchAway ? { view: "projects" }
        : testCase.split ? { session: retained.id }
        : testCase.projectID ? { draft: "1", project: testCase.projectID }
        : { draft: "1" };
      assert.deepEqual(await readSearch(), expected, "archive completion preserves the correct route");
      if (testCase.reject) {
        assert.equal((await api("/sessions")).sessions.some(item => item.id === session.id), true);
        assert.equal(await js(`Boolean(document.querySelector(${JSON.stringify(`${pane} textarea`)}))`), true, "failed archive restores the original session composer");
      }
      check(`${testCase.entry} archive survives sessions refresh (${testCase.reject ? "failure" : testCase.switchAway ? "user navigated away" : testCase.split ? "split" : testCase.projectID ? "project draft" : "global draft"})`);
    } finally {
      await js(`window.__archiveRace.release(); window.__archiveRace.restore(); delete window.__archiveRace;`);
    }
  }
}

async function run() {
  if (process.env.PUDDING_SMOKE_SCENARIO === "canvas-migration") {
    fs.mkdirSync(path.join(home,"data"),{recursive:true});
    await runFile("python3",[path.join(__dirname,"canvas-migration-fixture.py"),path.join(process.env.PUDDING_CORE_DIR || path.join(repo,".core/source"),"internal/store/sqlitestore/testdata/schema-v24.sql"),path.join(home,"data/pudding.db")]);
  }
  assert.ok(fs.existsSync(process.env.PUDDING_DAEMON_BIN), "Build bin/puddingd before running the smoke");
  const reservation = http.createServer();
  await new Promise((resolve) => reservation.listen(0, "127.0.0.1", resolve));
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  process.env.PUDDING_DAEMON_ADDR = `127.0.0.1:${port}`;
  apiBase = `http://${process.env.PUDDING_DAEMON_ADDR}`;
  const viteReservation = http.createServer();
  await new Promise(resolve => viteReservation.listen(0, "127.0.0.1", resolve));
  const vitePort = viteReservation.address().port;
  await new Promise(resolve => viteReservation.close(resolve));
  const { createServer } = await import(pathToFileURL(path.join(repo, "web/node_modules/vite/dist/node/index.js")));
  vite = await createServer({
    root: path.join(repo, "web"), cacheDir: path.join(home, "vite-cache"),
    // Keep the source snapshot fixed. Native editors exercise the dependency-optimizer
    // reload path, so leave HMR connected for that scenario even without file watching.
    server: { host: "127.0.0.1", port: restoreHome && ['widget-pages','session-restart'].includes(process.env.PUDDING_SMOKE_SCENARIO) ? Number(fs.readFileSync(path.join(home,'smoke-vite-port'),'utf8')) : vitePort, strictPort:true, watch: null,
      hmr: ["sheets", "documents"].includes(process.env.PUDDING_SMOKE_SCENARIO) ? undefined : false,
      ws: ["sheets", "documents"].includes(process.env.PUDDING_SMOKE_SCENARIO) }, logLevel: "error",
    plugins: [{ name: "workspace-smoke-fixture",
      resolveId(id) { if (id === '/__workspace_editor.js') return '\0workspace-editor-smoke'; },
      load(id) { if (id === '\0workspace-editor-smoke') return 'export { editor } from "monaco-editor/editor";'; },
      configureServer(server) {
      server.middlewares.use("/favicon.ico", (_req, res) => {
        res.setHeader("Content-Type", "image/png");
        res.end(fs.readFileSync(path.join(repo, "assets/macos/TrayTemplate.png")));
      });
      server.middlewares.use("/__browser_sizing", (_req,res) => {
        res.setHeader("Content-Type", "text/html");
        res.end(fs.readFileSync(path.join(__dirname, 'browser-tab-sizing.html')));
      });
      server.middlewares.use("/__workspace_smoke", (req, res) => {
        res.setHeader("Content-Type", "text/html");
        const toolbarFixture = new URL(req.originalUrl || req.url, "http://localhost").searchParams.has("toolbar");
        if (toolbarFixture) res.setHeader("Cache-Control", "no-store");
        const historySetup = toolbarFixture ? "<script>window.addEventListener('unload', () => {});</script>" : "";
        res.end(`<!doctype html><title>Workspace fixture</title>${historySetup}<style>html{background:white;color:#222}body{font:16px sans-serif;margin:24px}article{padding:8px;border-bottom:1px solid #ddd}</style><input aria-label="Draft" value="unchanged">${"<article>Browser workspace fixture content</article>".repeat(300)}`);
      });
    } }],
  });
  await vite.listen();
  if(['widget-pages','session-restart'].includes(process.env.PUDDING_SMOKE_SCENARIO))fs.writeFileSync(path.join(home,'smoke-vite-port'),String(vite.httpServer.address().port));
  process.env.PUDDING_DEV_URL = `http://127.0.0.1:${vite.httpServer.address().port}`;
  if (process.env.PUDDING_SMOKE_SCENARIO === "gmail-board-live") app.on("web-contents-created", (_, contents) => contents.on("console-message", details => { if (details.level === "error") console.error("[gmail-smoke-renderer]", details.message); }));
  require("../main.cjs");
  await waitFor(() => fs.existsSync(path.join(home, "daemon.token")), "isolated daemon token");
  token = fs.readFileSync(path.join(home, "daemon.token"), "utf8").trim();
  await waitFor(async () => {
    try { return await require("../daemon-health.cjs").probePuddingDaemon(apiBase, token); }
    catch { return false; }
  }, "isolated daemon health");

  if (process.env.PUDDING_SMOKE_SCENARIO === 'computer-use-live') {
    await prepareSmokeWindow();
    phase = 'Computer Use live background acceptance';
    await require('./computer-use-live.cjs').run({api,js,waitFor,check,screenshot,home,reportDir});
    assert.deepEqual(rendererErrors, [], 'Computer Use live renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'session-restart') {
    await prepareSmokeWindow();
    phase = restoreHome ? 'session-restart-restore' : 'session-restart-save';
    await require('./session-restart.cjs')({api,token,js,waitFor,click,check,screenshot,window,home,restore:!!restoreHome});
    assert.deepEqual(rendererErrors, [], 'restart renderer errors');
    return;
  }
  if (['widget-mcp', 'gomoku-mcp'].includes(process.env.PUDDING_SMOKE_SCENARIO)) {
    await prepareSmokeWindow();
    phase = 'Widget MCP two external participants';
    await require('./widget-mcp.cjs')({api, token, js, waitFor, check, screenshot, home, reportDir,
      ordinaryWidgets: process.env.PUDDING_SMOKE_SCENARIO === 'widget-mcp'});
    assert.deepEqual(rendererErrors, [], 'Widget MCP renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'widget-pages') {
    await prepareSmokeWindow();
    phase=restoreHome?'widget-pages-restore':'widget-pages-save';
    await require('./widget-pages.cjs')({api,token,js,waitFor,check,screenshot,window,home,restore:!!restoreHome});
    assert.deepEqual(rendererErrors,[], 'Widget page renderer errors');
    return;
  }
  if (restoreHome) {
    await prepareSmokeWindow();
    phase = 'windows-widget-restore';
    await require('./windows-widget.cjs')({api, token, js, waitFor, click, check, screenshot, window, home, reportDir, restore: true});
    assert.deepEqual(rendererErrors, [], 'Windows renderer errors after restart');
    return;
  }

  if (process.env.PUDDING_SMOKE_SCENARIO === 'plugin-toolbar') {
    await prepareSmokeWindow();
    phase = 'plugin toolbar';
    await require('./plugin-toolbar.cjs')({api, js, waitFor, click, check, screenshot, window});
    assert.deepEqual(rendererErrors, [], 'plugin toolbar renderer errors');
    return;
  }

  if (process.env.PUDDING_SMOKE_SCENARIO === 'compact-submission') {
    await prepareSmokeWindow();
    assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
    phase = 'compact submission recovery';
    await require('./compact-submission.cjs')({api, js, waitFor, click, clickText, input, check, screenshot});
    assert.deepEqual(rendererErrors, [], 'compact submission renderer errors');
    return;
  }

  if (process.env.PUDDING_SMOKE_SCENARIO === 'provider-operation-feedback') {
    await prepareSmokeWindow();
    assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
    phase = 'provider operation feedback';
    await require('./provider-operation-feedback.cjs')({api, js, waitFor, click, clickElement, clickText, check, screenshot, window});
    assert.deepEqual(rendererErrors, [], 'provider operation feedback renderer errors');
    return;
  }

  if (process.env.PUDDING_SMOKE_SCENARIO === 'provider-model-discovery') {
    await prepareSmokeWindow();
    assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
    phase = 'provider model discovery';
    await require('./model-setup.cjs')({api, js, waitFor, click, clickElement, clickText, input, check, screenshot, window});
    await require('./provider-model-discovery.cjs')({api, js, waitFor, click, clickElement, clickText, input, check, screenshot, window});
    assert.deepEqual(rendererErrors, [], 'provider model discovery renderer errors');
    return;
  }

  if (process.env.PUDDING_SMOKE_SCENARIO === 'provider-save-acknowledgement') {
    await prepareSmokeWindow();
    assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
    phase = 'provider save acknowledgement';
    await require('./model-setup.cjs')({api, js, waitFor, click, clickElement, clickText, input, check, screenshot, window});
    await require('./provider-save-acknowledgement.cjs')({api, js, waitFor, click, clickElement, clickText, input, check, screenshot});
    assert.deepEqual(rendererErrors, [], 'provider save acknowledgement renderer errors');
    return;
  }

  if (process.env.PUDDING_SMOKE_SCENARIO === 'model-setup') {
    await prepareSmokeWindow();
    phase = 'model setup';
    await require('./model-setup.cjs')({api, js, waitFor, click, clickElement, clickText, input, check, screenshot, window, home});
    assert.deepEqual(rendererErrors, [], 'model setup renderer errors');
    return;
  }

  if (process.env.PUDDING_SMOKE_SCENARIO === 'sidebar-browser-drawer') {
    await prepareSmokeWindow();
    phase = 'sidebar drawer above browser';
    await require('./sidebar-browser-drawer.cjs')({api, js, waitFor, click, check, screenshot, window});
    assert.deepEqual(rendererErrors, [], 'sidebar browser drawer renderer errors');
    return;
  }

  if (process.env.PUDDING_SMOKE_SCENARIO === 'tools-settings') {
    await prepareSmokeWindow();
    phase = 'tools settings';
    await require('./tools-settings.cjs')({api, js, waitFor, check, screenshot, window});
    assert.deepEqual(rendererErrors, [], 'tools settings renderer errors');
    return;
  }

  if (process.env.PUDDING_SMOKE_SCENARIO === 'system-locale') {
    await prepareSmokeWindow();
    phase = 'system locale';
    await require('./system-locale.cjs')({js, waitFor, click, clickText, reloadSmokeDocument, check, screenshot, window});
    assert.deepEqual(rendererErrors, [], 'system locale renderer errors');
    return;
  }

  if (process.env.PUDDING_SMOKE_SCENARIO === 'application-zoom') {
    await prepareSmokeWindow();
    phase = 'application zoom';
    await require('./application-zoom.cjs')({api, js, waitFor, click, check, screenshot, window});
    assert.deepEqual(rendererErrors, [], 'application zoom renderer errors');
    return;
  }

  if (['assistant-activity', 'assistant-tasks', 'assistant-task-approval', 'assistant-history', 'assistant-delete', 'assistant-workspace', 'assistant-setup', 'assistant-halloween', 'assistant-rename', 'assistant-memory'].includes(process.env.PUDDING_SMOKE_SCENARIO)) {
    await prepareSmokeWindow();
    assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
    phase = process.env.PUDDING_SMOKE_SCENARIO;
    await require(`./${phase}.cjs`)({api, js, waitFor, click, clickText, input, check, screenshot, window, home, dialog, recorder: notificationRecorder});
    assert.deepEqual(rendererErrors, [], 'assistant setup renderer errors');
    return;
  }

  if (process.env.PUDDING_SMOKE_SCENARIO === 'projects-landing') {
    await prepareSmokeWindow();
    phase = 'projects landing';
    await require('./projects-landing.cjs')({api, js, waitFor, click, clickText, input, check, screenshot, window, home, dialog});
    assert.deepEqual(rendererErrors, [], 'projects landing renderer errors');
    return;
  }

  phase = "fixtures";
  const projectRoot = path.join(home, "project");
  fs.mkdirSync(projectRoot);
  if (process.env.PUDDING_SMOKE_SCENARIO === "git-scroll") {
    await runFile("git", ["init", "--quiet", projectRoot]);
    for (let i = 0; i < 80; i++) fs.writeFileSync(path.join(projectRoot, `scroll-${String(i).padStart(2, "0")}.md`), "# Git scroll fixture\n");
    await runFile("git", ["-C", projectRoot, "add", "scroll-00.md"]);
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "project-search") {
    fs.mkdirSync(path.join(projectRoot, "nested"));
    fs.writeFileSync(path.join(projectRoot, "nested", "match.ts"), "export const first = 1;\n// lead\nexport const PuddingSearchNeedle = 42;\n");
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "editor-continuity") {
    for (const name of ['continuity-a.ts', 'continuity-b.ts']) fs.writeFileSync(path.join(projectRoot, name), 'function sample() {\n  return 42;\n}\n' + 'const example = 1;\n'.repeat(200));
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "project-draft") fs.writeFileSync(path.join(projectRoot, "draft.txt"), "Original file\n");
  if (process.env.PUDDING_SMOKE_SCENARIO === "tree-reveal") {
    const folder = path.join(projectRoot, "reveal", "nested");
    fs.mkdirSync(folder, { recursive: true });
    for (let i = 0; i < 80; i++) fs.writeFileSync(path.join(folder, `file-${String(i).padStart(2, "0")}.md`), "# Tree fixture");
    fs.writeFileSync(path.join(folder, "target.md"), "# Reveal target");
  }
  for (let i = 1; i <= 20; i++) fs.writeFileSync(path.join(projectRoot, `file-${String(i).padStart(2, "0")}.md`), `# File ${i}\n\n${"Long project document.\n".repeat(150)}`);
  const rootDirs = [projectRoot];
  if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-local-navigation') {
    const staleRoot = path.join(home, 'removed-project-root');
    fs.mkdirSync(staleRoot);
    rootDirs.unshift(staleRoot);
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'markdown-links') {
    const linkedRoot = path.join(home, 'linked-project');
    fs.mkdirSync(linkedRoot);
    rootDirs.push(linkedRoot);
  }
  const project = await api("/projects", "POST", { name: "Workspace smoke", rootDirs });
  if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-local-navigation') fs.rmdirSync(rootDirs[0]);
  const primary = await api("/sessions", "POST", { title: "Workspace acceptance", provider: "mock", model: "mock", projectID: project.id });
  const secondary = await api("/sessions", "POST", { title: "Conflict source", provider: "mock", model: "mock", projectID: project.id });
  if (process.env.PUDDING_SMOKE_SCENARIO === 'external-agent-composer') {
    await prepareSmokeWindow();
    phase = 'external agent composer';
    await require('./external-agent-composer.cjs')({ api, js, click, clickElement, input, waitFor, check, screenshot, window, home, sessionID: primary.id, projectID: project.id });
    assert.deepEqual(rendererErrors, [], 'external agent renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'code-rename-conflict') {
    await prepareSmokeWindow();
    phase = 'semantic rename conflict recovery';
    await require('./code-rename-conflict.cjs').run({ api, js, waitFor, check, screenshot, home, projectID: project.id, projectRoot });
    assert.deepEqual(rendererErrors, [], 'rename conflict renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'turn-file-change-recovery') {
    await prepareSmokeWindow();
    phase = 'turn file undo/redo recovery';
    await require('./turn-file-change-recovery.cjs')({ api, js, waitFor, check, screenshot, token, projectID: project.id, projectRoot, secondaryID: secondary.id });
    assert.deepEqual(rendererErrors, [], 'turn file recovery renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'project-git-ime') {
    await prepareSmokeWindow();
    phase = 'native Git IME verification';
    await require('./project-git-ime.cjs')({ api, js, waitFor, check, window, projectRoot, sessionID: primary.id, reportDir });
    assert.deepEqual(rendererErrors, [], 'native Git IME renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'project-layout') {
    await prepareSmokeWindow();
    phase = 'project editor layout';
    await require('./project-layout.cjs')({ api, js, waitFor, click, check, window, home, projectRoot, sessionID: primary.id, reportDir });
    assert.deepEqual(rendererErrors, [], 'project layout renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'project-git-recovery') {
    await prepareSmokeWindow();
    phase = 'Git and background process recovery';
    await require('./project-git-recovery.cjs')({ api, js, waitFor, click, clickText, input, check, screenshot, window, home, sessionID: primary.id, secondaryID: secondary.id, projectID: project.id, projectRoot });
    assert.deepEqual(rendererErrors, [], 'Git/process recovery renderer errors');
    return;
  }
  if (['project-recovery', 'project-create-file'].includes(scenario)) {
    await prepareSmokeWindow();
    phase = scenario;
    await require('./' + scenario + '.cjs')({ api, js, waitFor, click, clickText, input, check, screenshot, window, home, dialog, sessionID: primary.id, secondaryID: secondary.id, projectID: project.id, projectRoot });
    assert.deepEqual(rendererErrors, [], 'project recovery renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'project-markdown') {
    await prepareSmokeWindow();
    phase = 'project Markdown editor';
    await require('./project-markdown.cjs')({ api, js, waitFor, click, check, screenshot, window, sessionID: primary.id, projectRoot });
    assert.deepEqual(rendererErrors, [], 'project Markdown renderer errors');
    return;
  }
  const resizeConversation = ["conversation-resize", "conversation-markdown-resize"].includes(process.env.PUDDING_SMOKE_SCENARIO);
  if (resizeConversation || ["conversation-restore", "computer-preview", "overview"].includes(scenario)) {
    // Mock turns still need a wire protocol and a context budget to estimate input.
    await api("/providers", "POST", {
      id:"mock", displayName:"Conversation mock", protocol:"openai-compatible",
      baseURL:"http://127.0.0.1:1/v1", apiKey:"fixture", models:[{id:"mock", contextWindow:128000, limits:{maxOutputTokens:2048}}],
    });
  }
  const overviewChildIDs = [];
  if (process.env.PUDDING_SMOKE_SCENARIO === "overview") {
    for (let i = 0; i < 7; i++) {
      const child = await api("/sessions", "POST", {title:`城市天气协作 ${i + 1}`,provider:"mock",model:"mock",projectID:project.id});
      overviewChildIDs.push(child.id);
      const submitted = await api(`/sessions/${child.id}/submit`, "POST", {clientMessageID:`overview-child-${i}`,parts:[{type:"text",text:"请查询并整理当地天气。"}]});
      await waitFor(async () => (await api(`/sessions/${child.id}/turns?limit=1`)).turns.some(turn => turn.id === submitted.turnID && turn.status === "completed"), "overview completed child fixture");
    }
    // Establish parent ownership only in this smoke's disposable database.
    await runFile("python3", ["-c", `import json,sqlite3,sys
db=sqlite3.connect(sys.argv[1])
db.executemany("INSERT INTO session_children(child_session_id,parent_session_id) VALUES(?,?)",[(child,sys.argv[2]) for child in json.loads(sys.argv[3])])
db.commit();db.close()`, path.join(home, "data/pudding.db"), primary.id, JSON.stringify(overviewChildIDs)]);
    await api(`/sessions/${primary.id}/browser/tabs`, "POST");
  }
  if (['markdown-links', 'chat-image-links'].includes(process.env.PUDDING_SMOKE_SCENARIO)) {
    // Seed only the completed chat needed for this link scenario.
    let text;
    if (process.env.PUDDING_SMOKE_SCENARIO === 'chat-image-links') {
      const imageDir = path.join(home, 'workspaces', primary.id);
      fs.mkdirSync(imageDir, { recursive: true, mode: 0o700 });
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><rect width="1200" height="1600" fill="teal"/></svg>';
      fs.writeFileSync(path.join(imageDir, 'chat-poster.svg'), svg);
      fs.writeFileSync(path.join(projectRoot, 'project-poster.svg'), svg);
      const outsideImage = path.join(home, 'outside-poster.svg');
      fs.writeFileSync(outsideImage, svg);
      fs.writeFileSync(path.join(home, 'relative-poster.svg'), svg);
      const invalidImage = path.join(home, 'invalid.png');
      fs.writeFileSync(invalidImage, 'plain text');
      // Two seconds of empty mono PCM to exercise the native decoder without sound.
      const wav = Buffer.alloc(44 + 32000);
      Buffer.from('52494646247d000057415645666d74201000000001000100401f0000803e00000200100064617461007d0000', 'hex').copy(wav);
      fs.writeFileSync(path.join(home, 'sample.wav'), wav);
      fs.writeFileSync(path.join(home, 'Setup.dmg'), 'inert installer fixture');
      text = [
        `[Audio sample](${pathToFileURL(path.join(home, 'sample.wav')).href})`,
        `[Installer](${pathToFileURL(path.join(home, 'Setup.dmg')).href})`,
        '[Project poster](project-poster.svg)',
        '[Chat poster](chat-poster.svg)',
        `[Outside poster](${pathToFileURL(outsideImage).href})`,
        '[Relative poster](../relative-poster.svg)',
        `[Invalid image](${pathToFileURL(invalidImage).href})`,
      ].join('\n\n');
    } else {
      text = `[Chat absolute](${path.join(projectRoot,'main.ts')}#L12)\n\n[Chat relative](docs/guide.md)\n\n[Chat dot](./page.html)\n\n[Chat missing](gone.md)\n\n[Chat escape](../outside.md)\n\n[Chat web](${process.env.PUDDING_DEV_URL}/__workspace_smoke?from=markdown#intro)\n\n[Chat file](${pathToFileURL(path.join(home,'local-preview.html')).href}?from=markdown#intro)`;
    }
    if (process.env.PUDDING_SMOKE_SCENARIO === 'markdown-links') {
      text += `\n\n[Saved note](${pathToFileURL(path.join(home, 'temp', '.code', primary.id, 'notes.md')).href})`;
    }
    await runFile('python3',['-c',`import sqlite3,json,sys,time
with sqlite3.connect(sys.argv[1]) as db:
 now=int(time.time()*1000); session=sys.argv[2]; text=sys.argv[3]; turn='turn_link_fixture'
 db.execute("INSERT INTO turns(id,session_id,client_message_id,status,provider,model,mode,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",(turn,session,'markdown-link-fixture','completed','mock','mock','chat',now,now))
 for index,role,body in [(0,'user','Markdown link acceptance'),(1,'assistant',text)]:
  db.execute("INSERT INTO messages(id,session_id,turn_id,role,kind,text,parts,turn_index,created_at) VALUES(?,?,?,?,?,?,?,?,?)",('msg_link_'+role,session,turn,role,'text',body,json.dumps([{'type':'text','text':body}]),index,now+index))`,path.join(home,'data/pudding.db'),primary.id,text]);
  }
  const backgroundTabID = 'tab_2222333344445555';
  if (scenario === 'browser-link-loading' || scenario === 'browser-screenshot') {
    const text = scenario === 'browser-screenshot'
      ? `[Review draft](browser-tab://${backgroundTabID}) · [返回草稿](browser-tab://${backgroundTabID}) · [Task page](${process.env.PUDDING_DEV_URL}/__browser_sizing?screenshot=1&background=1)`
      : `[Chat web](${process.env.PUDDING_DEV_URL}/__workspace_smoke?from=markdown#intro)\n\n[Chat failed web](http://127.0.0.1:1/)`;
    // Seed only this disposable fixture; browser UI checks need no model turn.
    await runFile('python3', ['-c', `import sqlite3,json,sys,time
db=sqlite3.connect(sys.argv[1]); stamp=int(time.time()*1000)
db.execute("INSERT INTO turns(id,session_id,client_message_id,status,created_at,updated_at) VALUES('link-turn',?,'link-message','completed',?,?)",(sys.argv[2],stamp,stamp))
for role,text,idx in [('user','Browser links',0),('assistant',sys.argv[3],1)]:
 db.execute("INSERT INTO messages(id,session_id,turn_id,role,kind,text,parts,turn_index,created_at) VALUES(?,?,'link-turn',?,'text',?,?,?,?)",('link-'+role,sys.argv[2],role,text,json.dumps([{'type':'text','text':text}]),idx,stamp+idx))
db.commit();db.close()`, path.join(home,'data/pudding.db'), primary.id, text]);
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "conversation-restore") {
    await Promise.all([seedConversation(primary.id), seedConversation(secondary.id)]);
  }
  if (resizeConversation) {
    await seedConversation(primary.id);
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "conversation-markdown-resize") {
    // The echo provider flattens newlines. Seed canonical Markdown in this
    // disposable database before the renderer fetches its messages.
    const markdown = "下面是项目状态，拖动宽度时表格和正文都应该保持贴底。".repeat(12) + "\n\n" +
      "| 项目 | 状态 | 备注 |\n| --- | --- | --- |\n" +
      Array.from({length:6}, (_, i) => `| 项目 ${i + 1} | 进行中 | 需要继续跟进验证 |`).join("\n") + "\n\n" +
      "这里是表格后的长段落，宽度改变后会重新换行。".repeat(12) + "\n\n" +
      "| 商品 | 价格 | 详细说明 | 配送区域 |\n| --- | --- | --- | --- |\n" +
      Array.from({length:6}, (_, i) => `| 新鲜蔬菜 ${i + 1} | ¥9.99/份 | 每日新鲜配送，具体库存以门店页面为准 | 中国上海市浦东新区 |`).join("\n") + "\n\n" +
      Array.from({length:5}, (_, i) => `- **项目 ${i + 1}**：列表内容需要随着宽度变化重新换行，阅读位置应保持稳定。\n  - 子项：继续检查段落、列表与表格混合排列的情况。`).join("\n");
    await runFile("python3", ["-c", `import sqlite3,json,sys
db=sqlite3.connect(sys.argv[1])
db.execute("UPDATE messages SET text=?,parts=? WHERE session_id=? AND role='assistant'",(sys.argv[3],json.dumps([{"type":"text","text":sys.argv[3]}]),sys.argv[2]))
db.commit()
db.close()`, path.join(home, "data/pudding.db"), primary.id, markdown]);
  }
  const widgetCount = (Boolean(widgetScenario) || ['assistant-activity', 'assistant-setup', 'assistant-halloween', 'conversation-feedback', 'transcript-selection', 'floating-baseline', 'studio-workspace', 'browser-tab-sizing', 'browser-screenshot', 'browser-link-loading', 'split-focus', 'question-notifications', 'background-notifications', 'studio-archive', 'studio', 'studio-appearance', 'content-plugins', 'documents', 'document-leases', 'page-stream-edit', 'page-stream-live', 'sheets', 'studio-write-recovery', 'studio-creation-recovery', 'studio-conversation', 'studio-composer-menus', 'studio-session-picker', 'studio-assistant', 'studio-floating-layers', 'studio-collaboration', 'page-content-names', 'studio-page-controls', 'studio-editor-idle', 'studio-docx', 'docx-ai', 'docx-ai-live', 'catalog-preview', 'extension-compatibility', 'pocket-studio-layout', 'pocket-studio-files', 'gomoku-live', 'pocket-studio-live', 'gmail-board-live'].includes(process.env.PUDDING_SMOKE_SCENARIO)) ? 0 : ["app-navigation", "archive-navigation", "automation-presentation", "context-compaction", "context-budget", "project-activity", "overview"].includes(process.env.PUDDING_SMOKE_SCENARIO) ? 1 : process.env.PUDDING_SMOKE_SCENARIO === "artifact-visibility" ? 3 : 20;
  if (!["canvas-migration", ...windowsScenarios].includes(process.env.PUDDING_SMOKE_SCENARIO)) for (let i = 1; i <= widgetCount; i++) await seedWidget(primary.id,`smoke-${String(i).padStart(2,"0")}`,`Widget ${String(i).padStart(2,"0")}`,`Widget ${i}\n${"Persistent content.\n".repeat(100)}`);
  await prepareSmokeWindow();
  // Live turn events can populate the renderer before the fixture rewrites
  // Markdown and assigns the canonical Studio mount IDs in SQLite.
  if (resizeConversation) await reloadSmokeDocument();
  if (windowsScenarios.includes(process.env.PUDDING_SMOKE_SCENARIO)) {
    assert.equal(process.platform, 'win32');
    assert.equal(process.execPath.toLowerCase(), path.join(repo, 'web/node_modules/electron/dist/electron.exe').toLowerCase());
    phase = process.env.PUDDING_SMOKE_SCENARIO;
    await require(`./${process.env.PUDDING_SMOKE_SCENARIO}.cjs`)({api, apiBase, token, js, waitFor, click, clickElement, clickText, input, check, screenshot, window, runFile, home, reportDir, projectID: project.id, projectRoot, sessionID: primary.id});
    assert.deepEqual(rendererErrors, [], 'Windows renderer errors');
    return;
  }
  await js(`(async () => {
    const workspace = await import('/src/state/workspaceStore.ts');
    if (${JSON.stringify((Boolean(widgetScenario) || ['assistant-activity', 'assistant-setup', 'assistant-halloween', 'conversation-feedback', 'transcript-selection', 'floating-baseline', 'studio-workspace', 'browser-tab-sizing', 'browser-screenshot', 'browser-link-loading', 'split-focus', 'overview', 'studio-archive', 'studio', 'studio-appearance', 'content-plugins', 'documents', 'document-leases', 'page-stream-edit', 'page-stream-live', 'sheets', 'studio-write-recovery', 'studio-creation-recovery', 'studio-conversation', 'studio-composer-menus', 'studio-session-picker', 'studio-assistant', 'studio-floating-layers', 'studio-collaboration', 'page-content-names', 'studio-page-controls', 'studio-editor-idle', 'studio-docx', 'docx-ai', 'docx-ai-live', 'catalog-preview', 'extension-compatibility', 'pocket-studio-layout', 'pocket-studio-files', 'gomoku-live', 'pocket-studio-live', 'gmail-board-live'].includes(process.env.PUDDING_SMOKE_SCENARIO)))}) {
      workspace.openWorkspaceView(${JSON.stringify(primary.id)}, 'library');
      workspace.setWorkspaceOpen(${JSON.stringify(primary.id)}, false);
    } else workspace.setWorkspaceActiveTab(${JSON.stringify(primary.id)}, 'studio:smoke-01');
    const { router } = await import('/src/main.tsx');
    await router.navigate({ to: '/', search: { session: ${JSON.stringify(primary.id)} } });
  })()`);
  await waitFor(() => js(`Boolean(document.querySelector('button[aria-label="打开工作区"]'))`), "closed workspace ready");
  if (process.env.PUDDING_SMOKE_SCENARIO === "transcript-selection") {
    phase = "Conversation selection";
    await require("./transcript-selection.cjs")({api,js,waitFor,click,input,check,screenshot,window,sessionID:primary.id,secondaryID:secondary.id});
    assert.deepEqual(rendererErrors, [], "conversation selection renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "conversation-feedback") {
    phase = "Conversation feedback";
    await require("./conversation-feedback.cjs")({api,js,waitFor,click,input,check,screenshot,window,seedWidget,sessionID:primary.id});
    assert.deepEqual(rendererErrors, [], "conversation feedback renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "studio-workspace") {
    phase = "Studio workspace unification";
    await require("./studio-workspace.cjs")({api, js, waitFor, click, input, check, screenshot, window, seedWidget, nativeInput, screenPoint, sessionID: primary.id, secondaryID: secondary.id});
    assert.deepEqual(rendererErrors, [], "Studio workspace renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "floating-baseline") {
    phase = "0.7.0 floating baseline";
    await require('./floating-baseline.cjs')({api,js,waitFor,click,input,check,screenshot,window,nativeInput,screenPoint,reportDir,sessionID:primary.id});
    assert.deepEqual(rendererErrors,[]);return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "canvas-migration") {
    phase="legacy widget source migration";
    await require('./canvas-migration.cjs')({api,js,waitFor,click,clickText,check,screenshot,window,token,home,reportDir,dialog,seedWidget,sessionID:primary.id});
    assert.deepEqual(rendererErrors,[]);return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "studio-archive") {
    phase="Studio archive lifecycle";
    await require("./studio-archive.cjs")({api,js,waitFor,click,clickText,check,screenshot,window,home});
    assert.deepEqual(rendererErrors, [], "archive renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "pocket-studio-files") {
    phase = "Pocket Studio project and WAV files";
    await require("./pocket-studio-files.cjs")({api,js,waitFor,check,token,reportDir});
    assert.deepEqual(rendererErrors, [], "Music file renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "pocket-studio-layout") {
    phase = "Pocket Studio responsive toolbar";
    await require("./pocket-studio-layout.cjs")({api,js,waitFor,check,token,reportDir,window});
    assert.deepEqual(rendererErrors, [], "Music layout renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "gmail-board-live") {
    phase = "Gmail Board account switching and DeepSeek Flash";
    await require("./gmail-board-live.cjs")({api,js,waitFor,click,check,screenshot,token,reportDir,window});
    assert.deepEqual(rendererErrors, [], "Gmail Board renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-sharing-live") {
    phase = "Widget split sharing with DeepSeek Flash";
    await require("./widget-sharing-live.cjs")({api,js,waitFor,click,check,screenshot,token,reportDir,window});
    assert.deepEqual(rendererErrors, [], "Widget sharing renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "pocket-studio-live") {
    phase = "Pocket Studio live model acceptance";
    await require("./pocket-studio-live.cjs")({api,js,waitFor,check,screenshot,token,reportDir});
    assert.deepEqual(rendererErrors, [], "Live music renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "gomoku-live") {
    phase="Gomoku live model acceptance";
    await require("./gomoku-live.cjs")({api,js,waitFor,check,screenshot,window,token,reportDir});
    assert.deepEqual(rendererErrors,[],"Live game renderer errors");return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-uninstall") {
    phase = "Widget uninstall";
    await require("./widget-uninstall.cjs")({api, js, waitFor, click, clickText, check, screenshot, home, token, sessionID: primary.id});
    assert.deepEqual(rendererErrors, [], "Widget uninstall renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-development") {
    phase = "Local widget development";
    await require("./widget-development.cjs")({api, js, waitFor, click, check, screenshot, reportDir});
    assert.deepEqual(rendererErrors, [], "local widget development renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-authoring-lifecycle") {
    phase = "Widget authoring lifecycle";
    await require("./widget-authoring-lifecycle.cjs")({api,js,waitFor,check,screenshot,token});
    assert.deepEqual(rendererErrors, [], "Widget authoring lifecycle renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-catalog-updates") {
    phase = "Widget catalog updates";
    await require("./widget-catalog-updates.cjs")({api,js,waitFor,check,screenshot});
    assert.deepEqual(rendererErrors, [], "Widget catalog update renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-run-recovery") {
    phase = "Widget activity recovery";
    await require("./widget-run-recovery.cjs")({api,js,waitFor,click,check,screenshot,token,home});
    assert.deepEqual(rendererErrors, [], "Widget recovery renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-activation-recovery") {
    phase = "Widget activation recovery";
    await require("./widget-activation-recovery.cjs")({api,js,waitFor,click,clickText,check,screenshot,token});
    assert.deepEqual(rendererErrors, [], "Widget activation recovery renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-creation-recovery") {
    phase = "Widget creation recovery";
    await require("./widget-creation-recovery.cjs")({api,js,waitFor,check,screenshot,window,token,sessionID:primary.id,secondarySessionID:secondary.id});
    assert.deepEqual(rendererErrors, [], "Widget creation recovery renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-hub") {
    phase="Widget Hub";
    await require("./widget-hub.cjs")({api,js,waitFor,check,screenshot,window,token});
    assert.deepEqual(rendererErrors,[],"Widget Hub renderer errors");return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-notifications") {
    phase="Widget notifications";
    await require("./widget-notifications.cjs")({api,js,waitFor,check,screenshot,window,token});
    assert.deepEqual(rendererErrors,[],"Widget notifications renderer errors");return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-system-notifications") {
    phase = "Widget system notifications";
    await require("./widget-system-notifications.cjs").run({api, js, waitFor, click, check, screenshot, token});
    assert.deepEqual(rendererErrors, [], "Widget notification host errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-clipboard") {
    phase = "Widget clipboard permissions";
    await require("./widget-clipboard.cjs").run({api, js, waitFor, click, check, screenshot, token, window});
    assert.deepEqual(rendererErrors, [], "Widget clipboard host renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "extension-compatibility") {
    phase = "Extension compatibility";
    await require("./extension-compatibility.cjs")({api, js, waitFor, click, check, screenshot, token, window, home});
    assert.deepEqual(rendererErrors, [], "Extension compatibility renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-errors") {
    phase = "Widget error display";
    await require("./widget-errors.cjs")({api, js, waitFor, click, check, screenshot, token, window});
    assert.deepEqual(rendererErrors, [], "Widget error display host renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-connection-guidance") {
    phase = "Widget connection guidance";
    await require("./widget-connection-guidance.cjs")({api, js, waitFor, click, check, screenshot, token});
    assert.deepEqual(rendererErrors, [], "Widget connection guidance host renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-identity") {
    phase = "Widget localized identity";
    await require("./widget-identity.cjs")({api, js, waitFor, click, check, screenshot, token});
    assert.deepEqual(rendererErrors, [], "Widget identity renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-studio-interaction") {
    phase = "Studio widget interaction";
    await require("./widget-studio-interaction.cjs")({api, js, waitFor, click, check, screenshot, token});
    assert.deepEqual(rendererErrors, [], "Studio widget renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-interaction") {
    phase = "Widget generic interaction";
    await require("./widget-interaction.cjs")({api,js,waitFor,check,screenshot,window,token,home});
    assert.deepEqual(rendererErrors, [], "Widget interaction renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-data") {
    phase = "Widget state and persistent storage";
    await require("./widget-data.cjs")({api,js,waitFor,check,screenshot,window,token});
    assert.deepEqual(rendererErrors, [], "Widget data renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-ask") {
    phase = "Widget Discuss this";
    await require("./widget-ask.cjs")({api,js,waitFor,click,check,screenshot,window,token,sessionID:primary.id});
    assert.deepEqual(rendererErrors, [], "Widget Ask renderer errors"); return;
  }
  if (["page-content-names", "studio-page-controls", "studio-editor-idle", "studio-docx", "docx-ai", "docx-ai-live"].includes(process.env.PUDDING_SMOKE_SCENARIO)) {
    phase = process.env.PUDDING_SMOKE_SCENARIO;
    await require(`./${process.env.PUDDING_SMOKE_SCENARIO}.cjs`)({api, js, waitFor, click, clickText, check, screenshot, window, token, sessionID: primary.id, reportDir, home});
    assert.deepEqual(rendererErrors, [], "page controls renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "page-stream-live") {
    phase = "Note real-model animation acceptance";
    await require("./page-stream-live.cjs")({api,js,waitFor,window,click,check,screenshot,token,reportDir});
    assert.deepEqual(rendererErrors, [], "Live note renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "page-stream-edit") {
    phase = "Note streaming edit";
    await require("./page-stream-edit.cjs")({api,js,waitFor,window,check,screenshot});
    assert.deepEqual(rendererErrors, [], "Note streaming edit renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "studio-creation-recovery") {
    phase = "Studio creation recovery";
    await require("./studio-creation-recovery.cjs")({api,js,waitFor,click,check,reportDir});
    assert.deepEqual(rendererErrors, [], "Studio creation recovery renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "studio-write-recovery") {
    phase = "Studio write recovery";
    await require("./studio-write-recovery.cjs")({api,js,waitFor,click,check,window});
    assert.deepEqual(rendererErrors, [], "Studio write recovery renderer errors"); return;
  }
  if (["studio-conversation", "studio-composer-menus", "studio-session-picker", "studio-assistant", "studio-floating-layers"].includes(process.env.PUDDING_SMOKE_SCENARIO)) {
    phase = "Studio floating conversation";
    await require(`./${process.env.PUDDING_SMOKE_SCENARIO}.cjs`)({api,js,waitFor,click,check,screenshot,window,token,nativeInput});
    assert.deepEqual(rendererErrors, [], "Studio floating conversation renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "studio-collaboration") {
    phase="Studio collaboration";
    await require("./studio-collaboration.cjs")({api,js,waitFor,click,clickText,check,screenshot,window,home});
    assert.deepEqual(rendererErrors, [], "collaboration renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'background-notifications') {
    phase = 'background completion and approval notifications';
    await require('./background-notifications.cjs')({ api, js, waitFor, check, screenshot, window, secondarySessionID: secondary.id, projectID: project.id, recorder: notificationRecorder });
    assert.deepEqual(rendererErrors, [], 'background notification renderer errors'); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'question-notifications') {
    phase = 'background question notifications';
    await require('./question-notifications.cjs').run({ api, js, waitFor, check, window, token, secondarySessionID: secondary.id, projectID: project.id, recorder: notificationRecorder });
    assert.deepEqual(rendererErrors, [], 'question notification renderer errors'); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "sheets") {
    phase="native tables";
    await require("./sheets.cjs")({api,js,waitFor,click,clickText,check,screenshot,window,token,home,dialog});
    assert.deepEqual(rendererErrors, [], "table renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "content-plugins") {
    phase="content plugin catalog";
    const navigate = search => js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${JSON.stringify(search)}}))`);
    await require('./content-plugins.cjs')({api,js,waitFor,check,screenshot,navigate});
    assert.deepEqual(rendererErrors, [], "content plugin renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "documents") {
    phase="native documents";
    await require('./documents.cjs')({api,js,waitFor,click,clickText,input,check,screenshot,window,token,home,dialog,updates:documentUpdateManager,sessionID:primary.id});
    assert.deepEqual(rendererErrors, [], "document renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "document-leases") {
    phase="document range leases";
    await require('./document-leases.cjs')({api,js,waitFor,window,check,screenshot});
    assert.deepEqual(rendererErrors, [], "document lease renderer errors"); return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "studio-appearance") {
    phase="widget appearance";
    await require('./studio-appearance.cjs')({api,js,waitFor,click,clickText,check,screenshot,window,token,sessionID:primary.id,seedWidget});
    assert.deepEqual(rendererErrors, [], "widget appearance renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "studio") {
    phase="widget authoring and plugin runtime";
    await require('./studio.cjs')({api,js,waitFor,click,clickText,input,check,screenshot,window,token,sessionID:primary.id,secondarySessionID:secondary.id,reportDir});
    assert.deepEqual(rendererErrors, [], "widget host renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "widget-code-edit") {
    phase = "Code mode widget source editing";
    await require('./widget-code-edit.cjs')({ api, js, waitFor, check, projectID: project.id });
    assert.deepEqual(rendererErrors, [], "widget edit renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "catalog-preview") {
    phase = "Plugin and widget preview releases";
    await require('./catalog-preview.cjs')({ api, js, waitFor, click, clickText, check, screenshot });
    assert.deepEqual(rendererErrors, [], "preview catalog renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "settings-page") {
    phase = "settings page";
    await require('./settings-page.cjs')({ js, waitFor, click, clickText, input, check, screenshot });
    assert.deepEqual(rendererErrors, [], "settings page renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "app-navigation") {
    phase = "cross-module navigation history";
    await require('./app-navigation.cjs')({ api, js, waitFor, click, clickText, input, check, screenshot, window,
      sessionID: primary.id, secondaryID: secondary.id, projectID: project.id });
    assert.deepEqual(rendererErrors, [], "navigation renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "split-focus") {
    phase = "split conversation focus";
    await require('./split-focus.cjs')({ api, js, waitFor, click, input, check, screenshot, window, nativeInput, screenPoint,
      sessionID: primary.id, secondaryID: secondary.id });
    assert.deepEqual(rendererErrors, [], "split focus renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "browser-screenshot") {
    phase = "browser screenshot lifecycle";
    await require('./browser-screenshot.cjs')({api, js, waitFor, click, clickText, check, window, sessionID:primary.id, backgroundTabID, reportDir});
    assert.deepEqual(rendererErrors, [], "browser screenshot renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "browser-tab-sizing") {
    phase = "browser tab viewport stability";
    await require('./browser-tab-sizing.cjs')({api, js, waitFor, click, check, screenshot, window, sessionID:primary.id, reportDir});
    assert.deepEqual(rendererErrors, [], "browser tab sizing renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "workspace-collapse") {
    phase = "workspace collapse activity layout";
    await require('./workspace-collapse.cjs')({ api, js, waitFor, click, check, screenshot, reportDir, home, runFile,
      sessionID: primary.id, secondarySessionID: secondary.id, setContentSize: (...size) => window.setContentSize(...size),
      setReducedMotion: async (reduce) => {
        if (!window.webContents.debugger.isAttached()) window.webContents.debugger.attach('1.3');
        await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{name:'prefers-reduced-motion', value:reduce ? 'reduce' : 'no-preference'}],
        });
      } });
    assert.deepEqual(rendererErrors, [], "workspace collapse renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "overview") {
    phase = "workspace overview";
    window.setContentSize(1800, 1000);
    await require('./workspace-overview.cjs')({
      api, js, waitFor, click, clickText, input, check, screenshot,
      sessionID: primary.id, secondaryID: secondary.id, childIDs: overviewChildIDs,
      setContentSize: (...size) => window.setContentSize(...size),
      rightClick: async (selector) => {
        await js(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest',inline:'nearest'})`);
        await js(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
        const point = await js(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
        const zoom = window.webContents.getZoomFactor();
        point.x = Math.round(point.x * zoom); point.y = Math.round(point.y * zoom);
        window.webContents.sendInputEvent({type:"mouseDown",button:"right",clickCount:1,...point});
        window.webContents.sendInputEvent({type:"mouseUp",button:"right",clickCount:1,...point});
        await waitFor(() => js(`Boolean(document.querySelector('[role="menu"]'))`), "content tab context menu");
      },
    });
    assert.deepEqual(rendererErrors, [], "workspace overview renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "project-activity") {
    assert.equal(process.execPath, path.join(repo, "web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"));
    phase = "project activity";
    await require('./project-activity.cjs')({ api, js, waitFor, click, clickText, check, screenshot, projectID: project.id, sessionID: primary.id, reload: () => window.webContents.reload(), window });
    assert.deepEqual(rendererErrors, [], "project activity renderer errors");
    return;
  }
  if (["context-compaction", "context-budget"].includes(process.env.PUDDING_SMOKE_SCENARIO)) {
    assert.equal(process.execPath, path.join(repo, "web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"));
    phase = "context compaction";
    await require('./context-compaction.cjs')({ api, js, waitFor, click, input, check, screenshot, token, budgetOnly: process.env.PUDDING_SMOKE_SCENARIO === 'context-budget', reload: () => window.webContents.reload(), pressEnter: async () => {
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
    }, scrollUp: async (deltaY) => {
      const point = await js(`(() => {const r=document.querySelector('[data-transcript-viewport]').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+100)};})()`);
      window.webContents.sendInputEvent({ type: 'mouseWheel', ...point, deltaX: 0, deltaY });
      await delay(600); // Let Chromium finish the native wheel animation before comparing offsets.
    } });
    assert.deepEqual(rendererErrors, [], "compaction renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "pending-fixes") {
    assert.equal(process.execPath, path.join(repo, "web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"));
    phase = "pending fixes";
    await require('./pending-fixes.cjs')({api, js, waitFor, click, clickText, check, screenshot, projectID:project.id, projectRoot, sessionID:primary.id, window, leaveChoices, leaveWarnings});
    assert.deepEqual(rendererErrors, [], "pending fixes renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'audio-input-recovery') {
    phase = 'audio input recovery';
    assert.equal(fs.realpathSync(process.execPath), fs.realpathSync(path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')), 'source Electron executable');
    await require('./audio-input-recovery.cjs')({ api, js, waitFor, click, clickText, check, screenshot });
    assert.deepEqual(rendererErrors, [], 'audio input recovery renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'queued-draft-acknowledgement') {
    phase = 'queued draft acknowledgement';
    assert.equal(fs.realpathSync(process.execPath), fs.realpathSync(path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')), 'source Electron executable');
    await require('./queued-draft-acknowledgement.cjs')({ api, js, waitFor, click, clickText, input, check, screenshot });
    assert.deepEqual(rendererErrors, [], 'queued draft renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'draft-persistence') {
    phase = 'draft persistence';
    assert.equal(fs.realpathSync(process.execPath), fs.realpathSync(path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')), 'source Electron executable');
    await require('./draft-persistence.cjs')({ api, js, waitFor, input, check, screenshot, reload: () => new Promise(resolve => {
      window.webContents.once('did-finish-load', resolve);
      window.webContents.reload();
    }) });
    assert.deepEqual(rendererErrors, [], 'draft persistence renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'attachment-upload-recovery') {
    phase = 'attachment upload recovery';
    assert.equal(fs.realpathSync(process.execPath), fs.realpathSync(path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')), 'source Electron executable');
    await require('./attachment-upload-recovery.cjs')({ api, js, waitFor, click, input, check, screenshot, token });
    assert.deepEqual(rendererErrors, [], 'attachment upload renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'session-metadata') {
    phase = 'session metadata failures';
    assert.equal(fs.realpathSync(process.execPath), fs.realpathSync(path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')), 'source Electron executable');
    await require('./session-metadata.cjs')({ api, js, waitFor, click, clickText, input, check, screenshot });
    assert.deepEqual(rendererErrors, [], 'session metadata renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'first-draft-acknowledgement') {
    phase = 'first draft acknowledgement';
    assert.equal(fs.realpathSync(process.execPath), fs.realpathSync(path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')), 'source Electron executable');
    await require('./first-draft-acknowledgement.cjs')({ api, js, waitFor, click, input, check, screenshot });
    assert.deepEqual(rendererErrors, [], 'first draft acknowledgement renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'first-submit-recovery') {
    assert.equal(fs.realpathSync(process.execPath), fs.realpathSync(path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')));
    phase = 'first submit recovery';
    await require('./first-submit-recovery.cjs')({ api, js, waitFor, click, input, check, screenshot });
    assert.deepEqual(rendererErrors, [], 'first submit recovery renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'cancel-failures') {
    assert.equal(fs.realpathSync(process.execPath), fs.realpathSync(path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')));
    phase = 'cancel failures';
    await require('./cancel-failures.cjs')({ api, js, waitFor, click, check, screenshot });
    assert.deepEqual(rendererErrors, [], 'cancel failure renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'composer-draft-submit') {
    assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
    phase = 'composer draft submit';
    await require('./composer-draft-submit.cjs')({ api, js, waitFor, click, check, screenshot });
    assert.deepEqual(rendererErrors, [], 'composer draft renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'approval-failures') {
    assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
    phase = 'approval failures';
    await require('./approval-failures.cjs')({ api, js, waitFor, click, check, screenshot, projectID: project.id, projectRoot });
    assert.deepEqual(rendererErrors, [], 'approval failure renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'permission-scopes') {
    assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
    phase = 'permission scopes';
    await require('./permission-scopes.cjs')({ api, js, waitFor, click, clickText, check, screenshot, home, projectID: project.id });
    assert.deepEqual(rendererErrors, [], 'permission scope renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'computer-app-grants') {
    assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
    phase = 'computer app grants';
    await require('./computer-app-grants.cjs').run({ api, js, waitFor, click, clickText, check, screenshot, reload: () => window.webContents.reload() });
    assert.deepEqual(rendererErrors, [], 'app grant renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "command-session-approvals") {
    assert.equal(process.execPath, path.join(repo, "web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"));
    phase = "command session approvals";
    await require('./command-session-approvals.cjs')({ api, js, waitFor, click, clickElement, clickText, check, screenshot, projectID: project.id, projectRoot });
    assert.deepEqual(rendererErrors, [], "command approval renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'command-sandbox-autonomy') {
    assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
    phase = 'command sandbox autonomy';
    await require('./command-sandbox-autonomy.cjs')({ api, js, waitFor, click, check, screenshot, projectID: project.id, projectRoot });
    assert.deepEqual(rendererErrors, [], 'sandbox autonomy renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'code-tools-feedback') {
    assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
    phase = 'code toolchain and patch feedback';
    await require('./code-tools-feedback.cjs')({ api, js, waitFor, check, screenshot, projectID: project.id, projectRoot });
    assert.deepEqual(rendererErrors, [], 'code feedback renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'command-results') {
    assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
    phase = 'command result diagnostics';
    await require('./command-results.cjs')({ api, js, waitFor, click, check, screenshot, projectID: project.id, projectRoot });
    assert.deepEqual(rendererErrors, [], 'command result renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'file-copy') {
    assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
    phase = 'cross-scope file copy';
    await require('./file-copy.cjs')({ api, js, waitFor, click, clickText, check, screenshot, projectID: project.id, projectRoot });
    assert.deepEqual(rendererErrors, [], 'file copy renderer errors');
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "browser-link-loading") {
    phase = "browser link loading";
    await require('./browser-link-loading.cjs')({ api, js, waitFor, click, clickText, input, check, screenshot, window, sessionID: primary.id });
    assert.deepEqual(rendererErrors, [], "browser link loading renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "browser-local-navigation") {
    assert.equal(process.execPath, path.join(repo, "web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"));
    phase = "browser local navigation";
    await require('./browser-local-navigation.cjs')({
      api, js, waitFor, click, input, check, screenshot, home, projectRoot,
      sessionID: primary.id, browserFileWarnings, answerBrowserFileConfirmation,
    });
    assert.deepEqual(rendererErrors, [], "browser address renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "archive-navigation") {
    await verifyArchiveNavigation(primary.id, project.id);
    assert.deepEqual(rendererErrors, [], "archive navigation renderer errors");
    return;
  }
  await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
  await click('button[aria-label="打开工作区"]');
  await waitFor(async () => (await tabs()).length === widgetCount, `${widgetCount} canonical widget tabs`);
  await waitFor(() => js(`!Array.from(document.querySelectorAll('.pudding-workspace-stage')).some(el => ['opening','closing'].includes(el.dataset.transition))`), "workspace entrance animation settles");
  for (const label of ["项目", "总览", "Studio"]) {
    await selectSurface(label);
  }
  check(`isolated source Electron/Vite/daemon; ${widgetCount} canonical widget tabs`);
  if (process.env.PUDDING_SMOKE_SCENARIO === "git-scroll") {
    await verifyProjectGitScroll();
    assert.deepEqual(rendererErrors, [], "git scroll renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "project-search") {
    await verifyIntegratedProjectSearch(primary.id, secondary.id, projectRoot);
    assert.deepEqual(rendererErrors, [], "integrated project search renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "chat-image-links") {
    await verifyChatImageLinks(primary.id, projectRoot);
    assert.deepEqual(rendererErrors, [], "chat image renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "markdown-links") {
    await verifyMarkdownLinks(primary.id, secondary.id, projectRoot);
    assert.deepEqual(rendererErrors, [], "Markdown link renderer errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "computer-preview") {
    await verifyComputerPreview(primary.id, secondary.id);
    assert.deepEqual(rendererErrors, [], "renderer identity/layout errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "artifact-visibility") {
    await verifyArtifactVisibility(primary.id, secondary.id);
    assert.deepEqual(rendererErrors, [], "renderer identity/layout errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "automation-presentation") {
    await verifyAutomationPresentation(primary.id, secondary.id);
    assert.deepEqual(rendererErrors, [], "renderer identity/layout errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "native-ime") {
    await verifyNativeIme(primary.id, secondary.id);
    assert.deepEqual(rendererErrors, [], "renderer identity/layout errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "native-chrome") {
    await verifyNativeWindowChrome(primary.id);
    assert.deepEqual(rendererErrors, [], "renderer identity/layout errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "conversation-restore") {
    await verifyConversationRestore(primary.id, secondary.id);
    assert.deepEqual(rendererErrors, [], "renderer identity/layout errors");
    return;
  }
  if (resizeConversation) {
    await verifyConversationResize(primary.id);
    assert.deepEqual(rendererErrors, [], "renderer identity/layout errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "library-search") {
    await verifyStudioLibrary(primary.id, projectRoot, secondary.id);
    assert.deepEqual(rendererErrors, [], "renderer identity/layout errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "editor-continuity") {
    await verifyEditorContinuity(primary.id, secondary.id, projectRoot);
    assert.deepEqual(rendererErrors, [], "renderer identity/layout errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "preview-narrow") {
    await verifyPreviewNarrow(secondary.id);
    assert.deepEqual(rendererErrors, [], "renderer identity/layout errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "batch-close") {
    await verifyBatchCloseWidgets(primary.id);
    assert.deepEqual(rendererErrors, [], "renderer identity/layout errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "project-draft") {
    await verifyProjectDraftLayout(primary.id, projectRoot);
    assert.deepEqual(rendererErrors, [], "renderer identity/layout errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'entry') {
    await verifyEmptyWorkspace(project.id);
    assert.deepEqual(rendererErrors, [], "renderer identity/layout errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "tree-reveal") {
    await verifyProjectTreeReveal(primary.id, projectRoot);
    assert.deepEqual(rendererErrors, [], "renderer identity/layout errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "project-empty") {
    await verifyProjectEmpty(primary.id, projectRoot);
    assert.deepEqual(rendererErrors, [], "renderer identity/layout errors");
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "rail-divider") {
    await verifyRailDivider();
    assert.deepEqual(rendererErrors, [], "renderer identity/layout errors");
    return;
  }
  await verifyWorkspaceToggle();
  await swapFirstTwoTabs();
  await waitFor(async () => (await tabs())[0]?.title === "Widget 02", "widget horizontal drop updates order");
  await verifyTabContextMenu();
  check("widget horizontal drop reorders existing tabs");
  await screenshot("widget-20");
  await verifyTabDrag("widget");

  phase = "widget overflow";
  await selectTopTab("studio:smoke-20");
  await waitFor(async () => (await tabs()).some(t => t.title === "Widget 20" && t.selected), "selected overflow tab");
  assert.equal(await js(`(() => {
    const tab = (${tabNodes})().find(el => el.dataset.selected === 'true');
    const a = tab.getBoundingClientRect(), b = tab.closest('.pudding-workspace-tabs-scroll').getBoundingClientRect();
    return a.left >= b.left - 1 && a.right <= b.right + 1;
  })()`), true, "selected tab is scrolled into view");
  await click('button[aria-label="关闭标签 Widget 20"]');
  await waitFor(async () => (await tabs()).length === 19, "close widget tab");
  assert.equal((await api(`/sessions/${primary.id}/studio/mounts`)).items.length, 20);
  check("widget overflow scroll, reveal and close preserve canonical content");

  phase = "mixed tabs";
  await verifyMixedTabs(primary.id);

  phase = "files and focus";
  for (let i = 1; i <= 20; i++) {
    const file = `file-${String(i).padStart(2, "0")}.md`;
    await js(`(async () => {
      const { requestProjectFileReveal } = await import('/src/state/projectRevealStore.ts');
      requestProjectFileReveal({ sessionID: ${JSON.stringify(primary.id)}, rootPath: ${JSON.stringify(projectRoot)}, relativePath: ${JSON.stringify(file)} });
    })()`);
    await waitFor(async () => (await tabs()).some(t => t.title === file && t.selected), file);
    await js(`(${tabNodes})().find(el => el.dataset.selected === 'true').querySelector('.pudding-workspace-tab-select').dispatchEvent(new MouseEvent('dblclick', {bubbles:true}))`);
    if (i === 2) {
      await swapFirstTwoTabs();
      await waitFor(async () => (await tabs())[0]?.title === "file-02.md", "project horizontal drop updates order");
      assert.equal((await tabs()).find(t => t.selected)?.title, "file-02.md");
      await verifyTabContextMenu();
      check("project horizontal drop reorders files without changing selection");
    }
  }
  assert.equal((await tabs()).length, 20);
  await openTabsMenu();
  await input('input[aria-label="搜索标题、路径或网址"]', "file-03");
  await waitFor(() => js(`document.querySelectorAll('[role="listitem"]').length === 1`), "filtered file overflow");
  await click('[role="listitem"] button');
  await waitFor(async () => (await tabs()).some(t => t.title === "file-03.md" && t.selected), "file overflow selection");
  check("20 pinned files; searchable overflow selects the original file");
  await verifyTabDrag("project files");
  await screenshot("files-20");
  await js(`document.querySelector('[data-workspace-tab-key="project"]').scrollIntoView({block:'nearest',inline:'nearest'})`);
  await click('[data-workspace-tab-key="project"] .pudding-workspace-tab-close');
  await waitFor(() => js(`!document.querySelector('[data-workspace-tab-key="project"]')`), "project tab closes");
  await selectSurface("总览");
  await click('[data-workspace-project-open]');
  await waitFor(async () => (await tabs()).length === 20, "reopening project restores its file tabs");
  assert.equal((await tabs()).find(tab => tab.selected)?.title, "file-03.md");
  check("project closes and reopens from library with all files and selection preserved");
  await waitFor(() => js(`Boolean(document.querySelector('textarea'))`), "composer");
  await input("textarea", "中文草稿 · keep this draft");
  const widthBefore = await js(`document.querySelector('.pudding-workspace-stage').getBoundingClientRect().width`);
  await click('button[aria-label="专注"]');
  await waitFor(() => js(`Boolean(document.querySelector('button[aria-label="退出专注"]'))`), "focus enabled");
  assert.equal(await js(`document.querySelector('textarea').value`), "中文草稿 · keep this draft");
  assert.ok(await js(`document.querySelector('.pudding-workspace-stage').getBoundingClientRect().width`) > widthBefore);
  await click('button[aria-label="退出专注"]');
  await waitFor(() => js(`Boolean(document.querySelector('button[aria-label="专注"]'))`), "focus restored");
  assert.equal(await js(`document.querySelector('textarea').value`), "中文草稿 · keep this draft");
  await waitFor(async () => Math.abs(await js(`document.querySelector('.pudding-workspace-stage').getBoundingClientRect().width`) - widthBefore) < 2, "restored workspace width after transition");
  check("focus expands workspace and restores width, draft and session");

  phase = "shared widget revision conflict";
  const base=(await api(`/sessions/${primary.id}/studio/mounts`)).items.find(i=>i.id==='smoke-01');
  const other=await api(`/sessions/${secondary.id}/studio/items/${base.itemID}/open`,'POST');
  const staleDraftHash=(await api(`/studio/items/${base.itemID}/draft`)).draftHash;
  const revision=await saveFixtureWidget(other.itemID,'Shared canonical revision');
  await assert.rejects(()=>saveFixtureWidget(base.itemID,'Stale content',staleDraftHash),/409/);
  assert.equal((await api(`/sessions/${primary.id}/studio/mounts`)).items.find(i=>i.id==='smoke-01').revision,revision.revision);
  // Reload fetches the real canonical fixture and also verifies that closed
  // widget references survive a renderer restart.
  await reloadSmokeDocument();
  await waitFor(() => js(`Boolean(document.querySelector('.pudding-workspace-topbar'))`), "renderer reload");
  await selectSurface("项目");
  await waitFor(async () => (await tabs()).length === 20, "project tabs restored after reload");
  assert.deepEqual((await tabs()).slice(0, 2).map(t => t.title), ["file-02.md", "file-01.md"]);
  check("project tab order survives app switches and renderer reload");
  await selectSurface("Studio");
  await waitFor(async () => (await tabs()).length === 19, "closed widget remains closed after reload");
  assert.deepEqual((await tabs()).slice(0, 2).map(t => t.title), ["Widget 02", "Widget 01"]);
  await selectTopTab("studio:smoke-01");
  await waitFor(()=>js(`document.body.innerText.includes('Shared canonical revision')`),'shared canonical content renders');
  await click('button[aria-label="关闭标签 Widget 01"]');
  await waitFor(async () => (await tabs()).length === 18, "close persisted widget");
  assert.equal(await js(`Boolean(document.querySelector('[role="alertdialog"]'))`),false);
  assert.equal((await api(`/sessions/${primary.id}/studio/mounts`)).items.find(i=>i.id==='smoke-01').item.markdown,'Shared canonical revision');
  await screenshot('widget-shared-revision');
  check('cross-session stale edits return conflict; all views show canonical content and closing does not delete it');

  phase = "20 native browser tabs";
  const baseline = await measureMemory("before-browser");
  const browserTabs = [];
  // Loaded local documents with DOM content, not uninitialised blank slots.
  for (let i = 0; i < 20; i++) {
    const tab = await api(`/sessions/${primary.id}/browser/tabs`, "POST");
    browserTabs.push(tab);
    await api(`/sessions/${primary.id}/browser/tabs/${tab.id}/open`, "POST", { url: `${process.env.PUDDING_DEV_URL}/__workspace_smoke?tab=${i}` });
    if ([0, 7, 19].includes(i)) await measureMemory(`loaded-${i + 1}`);
    if (i === 0) await verifyTabDrag("browser alongside widget");
    if (i === 1) {
      await waitFor(async () => (await tabs()).length === 2, "two browser tabs for sorting");
      await swapFirstTwoTabs();
      await waitFor(() => js(`import('/src/state/workspaceStore.ts').then(m => m.getWorkspaceSessionUI(${JSON.stringify(primary.id)}).tabOrder.filter(id => id.startsWith('browser:'))[0] === ${JSON.stringify(`browser:${tab.id}`)})`), "horizontal drop reorders browser tabs");
      check("horizontal drop reorders existing browser tabs");
    }
  }
  await waitFor(async () => (await tabs()).length === 20, "20 browser tabs in renderer");
  const denied = await fetch(`${apiBase}/sessions/${primary.id}/browser/tabs`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
  assert.equal(denied.status, 429);
  const idsBefore = webContents.getAllWebContents().filter(c => c.getType() === "webview").map(c => c.id).sort();
  assert.equal(idsBefore.length, 20);
  await selectTopTab(`browser:${browserTabs[19].id}`);
  await screenshot("browser-20");
  await verifyTabDrag("browser overflow");
  for (const label of ["项目", "Studio", "浏览器"]) await selectSurface(label);
  assert.deepEqual(webContents.getAllWebContents().filter(c => c.getType() === "webview").map(c => c.id).sort(), idsBefore);
  check("20 loaded native browser tabs; 21st rejected; horizontal overflow and content switches preserve WebContents");

  phase = "hidden browser geometry during resize";
  window.setContentSize(1440, 920);
  await selectSurface("Studio");
  await delay(300);
  const guests = webContents.getAllWebContents().filter(c => c.getType() === "webview");
  for (const guest of guests) {
    const geometry = await guest.executeJavaScript(`({width:innerWidth,height:innerHeight})`);
    assert.ok(geometry.width > 0 && geometry.height > 0);
    await guest.executeJavaScript(`window.__smokeResizeCount = 0; window.addEventListener('resize', () => window.__smokeResizeCount++)`);
  }
  const divider = await js(`(() => {const r=document.querySelector('.pudding-shell-divider').getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y+r.height/2)}})()`);
  window.webContents.sendInputEvent({ type: "mouseDown", ...divider, button: "left", clickCount: 1 });
  const started = Date.now();
  while (Date.now() - started < 5000) {
    window.webContents.sendInputEvent({ type: "mouseMove", x: divider.x + Math.round(Math.sin((Date.now() - started) / 400) * 120), y: divider.y, button: "left" });
    await delay(16);
  }
  window.webContents.sendInputEvent({ type: "mouseUp", ...divider, button: "left", clickCount: 1 });
  await waitFor(() => js(`!document.querySelector('.pudding-agent-console-resize-shield')`), "divider releases pointer capture");
  // Committing the drag finishes the workspace width transition; its resize
  // observer still reveals the selected tab until that transition completes.
  await delay(300);
  const workspaceSize = await js(`(() => {const rect=document.querySelector('.pudding-browser-viewport-placeholder').getBoundingClientRect();return {width:rect.width,height:rect.height}})()`);
  for (const guest of guests) {
    assert.ok(await guest.executeJavaScript("window.__smokeResizeCount") > 0, "background guest follows the resized workspace");
    const size = await guest.executeJavaScript("({width:innerWidth,height:innerHeight})");
    const zoom = window.webContents.getZoomFactor() / guest.getZoomFactor();
    assert.ok(Math.abs(size.width-workspaceSize.width*zoom)<1 && Math.abs(size.height-workspaceSize.height*zoom)<1, "background viewport matches the final divider position");
  }
  check("five-second divider drag synchronizes all 20 background viewports before tab selection");

  phase = "themes, locales and narrow windows";
  await selectSurface("浏览器");
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    await js(`import('/src/i18n/index.ts').then(m => m.setLocale(${JSON.stringify(locale)}))`);
    for (const theme of ["light", "dark"]) {
      await js(`window.puddingElectronTheme.setTheme(${JSON.stringify(theme)})`);
      window.setContentSize(672, 680);
      window.webContents.setZoomFactor(1.25);
      await delay(300);
      assert.equal(await js(`(() => {
        const pane=document.querySelector('.pudding-workspace-pane').getBoundingClientRect();
        return ['[data-workspace-add]','[data-workspace-tab-key][data-selected=true]'].every(selector=>{const r=document.querySelector(selector).getBoundingClientRect();return r.width>0 && r.left>=pane.left-1 && r.right<=pane.right+1;});
      })()`), true, `${locale}/${theme}: active tab and new tab button remain reachable in narrow workspace`);
      await selectSurface("项目");
      await selectSurface("Studio");
      await selectSurface("浏览器");
      await waitFor(() => js(`(() => {
        const host=document.querySelector('.pudding-browser-runtime-host[data-presentation="visible"]');
        if (!host) return false;
        const r=host.getBoundingClientRect();
        return r.width>0 && r.height>0 && host.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      })()`), `${locale}/${theme}: loaded webpage is above the workspace drawer and receives pointer input`);
      assert.equal(await js(`(() => {
        const tab=(${tabNodes})().find(el => el.dataset.selected === 'true');
        const r=tab.getBoundingClientRect(), strip=tab.closest('.pudding-workspace-tabs-scroll').getBoundingClientRect();
        return r.left>=strip.left-1 && r.right<=strip.right+1;
      })()`), true, `${locale}/${theme}: selected tab stays visible after resize`);
      if (locale === "en") await screenshot(`narrow-${theme}`);
    }
  }
  window.webContents.setZoomFactor(1);
  window.setContentSize(1440, 920);
  await js(`import('/src/i18n/index.ts').then(m => m.setLocale('zh-CN'))`);
  check("three locales × two themes at 620px/125% zoom: navigation and native webpage stay reachable");

  phase = "browser release and memory";
  for (const tab of browserTabs) await api(`/sessions/${primary.id}/browser/tabs/${tab.id}/release`, "POST");
  await waitFor(() => webContents.getAllWebContents().every(c => c.getType() !== "webview"), "destroy closed webviews");
  await measureMemory("after-close-all");
  const replacement = await api(`/sessions/${primary.id}/browser/tabs`, "POST");
  await api(`/sessions/${primary.id}/browser/tabs/${replacement.id}/release`, "POST");
  assert.equal(baseline.guestCount, 0);
  check("all 20 guests destroyed on release; capacity reusable");
  await verifyStudioLibrary(primary.id, projectRoot, secondary.id);
  await verifyEmptyWorkspace(project.id);
  assert.deepEqual(rendererErrors, [], "renderer identity/layout errors");
  check("unified content and library retain distinct component identities");
}

async function prepareSmokeWindow() {
  await waitFor(() => {
    window = BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w.webContents.getURL().startsWith(process.env.PUDDING_DEV_URL));
    return Boolean(window);
  }, "source renderer");
  // These scenarios exercise real hide/show transitions without keyboard focus.
  if (['studio', 'documents', 'computer-preview', 'browser-screenshot'].includes(scenario)) {
    window.setFocusable(false);
    window.showInactive();
  }
  window.webContents.focus();
  window.webContents.setBackgroundThrottling(false);
  await waitFor(() => js(`Boolean(document.querySelector('#root')?.childElementCount)`), "React mount");
  window.webContents.on("console-message", (details) => {
    if (/Encountered two children|Maximum update depth|Minified React error/.test(details.message)) rendererErrors.push(details.message);
  });
  assert.equal(new URL(window.webContents.getURL()).origin, process.env.PUDDING_DEV_URL);
}

async function finish(error) {
  if (finished) return;
  finished = true;
  clearTimeout(timeout);
  if (error) {
    console.error(`[workspace-smoke] FAIL ${phase}`, error);
    if (window && !window.isDestroyed()) {
      await screenshot("failure").catch(() => {});
      const snapshot = await js(`document.body.innerText`).catch(() => "renderer unavailable");
      fs.writeFileSync(path.join(reportDir, "failure.txt"), snapshot);
    }
  }
  fs.writeFileSync(path.join(reportDir, "result.json"), JSON.stringify({
    passed: !error, phase, checks, memory, rendererErrors, previewReveals, error: error?.stack,
    fixtureHome: home,
    daemonAddr: process.env.PUDDING_DAEMON_ADDR,
    environment: { platform: process.platform, arch: process.arch, electron: process.versions.electron, ramGiB: Math.round(os.totalmem() / 2 ** 30) },
    fixture: process.env.PUDDING_SMOKE_SCENARIO
      ? `Workspace ${process.env.PUDDING_SMOKE_SCENARIO} regression; source Electron/Vite/daemon; disposable home`
      : "20 local HTML pages, each with 300 text rows and one input; source Vite build; 20 project files and 18 widget views retained",
    memoryNote: "Electron app.getAppMetrics working set KiB, summed once per PID. Shared pages may be counted in multiple processes; this is not net physical memory. Total includes the embedded Vite server, guest-only excludes it.",
  }, null, 2));
  await vite?.close();
  exitCode = error ? 1 : 0;
  // These fixtures deliberately leave unsaved drafts. Close only their isolated test window.
  if ((error || ["markdown-links", "studio-docx", "docx-ai", "docx-ai-live"].includes(process.env.PUDDING_SMOKE_SCENARIO)) && window && !window.isDestroyed()) window.destroy();
  app.quit();
}

function widgetFixturePackage(content) {return {files:{"widget.json":JSON.stringify({schemaVersion:1,sdkVersion:"1",entry:"src/App.tsx",sources:{},operations:{}}),"src/App.tsx":`import {Document} from '@pudding/ui';export default ()=> <Document><pre>{${JSON.stringify(content)}}</pre></Document>`}};}
async function saveFixtureWidget(resourceID,content,expectedDraftHash) {
 const files=widgetFixturePackage(content).files;
 let draft=await api(`/studio/items/${resourceID}/draft`,'POST',{});
 for (const [file,source] of Object.entries(draft.files.length?{'src/App.tsx':files['src/App.tsx']}:files)) {
   draft=await api(`/studio/items/${resourceID}/draft/file`,'PUT',{path:file,content:source,expectedDraftHash:expectedDraftHash ?? draft.draftHash});
 }
 let w=await api(`/studio/items/${resourceID}/draft/commit`,'POST',{expectedDraftHash:draft.draftHash,clientRequestID:require('node:crypto').randomUUID()});
 const source=await api(`/studio/items/${w.id}/revisions/${w.headRevision}`);
 const built=await require('../widget-build.cjs').compileWidget({revisionHash:w.headRevision,files:source.package.files});
 assert.ok(built.ok,JSON.stringify(built.diagnostics));
 await api(`/studio/items/${w.id}/build-receipts`,'POST',{revisionHash:w.headRevision,sdkVersion:built.sdkVersion,compilerVersion:built.compilerVersion,dependencyHash:built.dependencyHash,ok:true});
 return api(`/studio/items/${w.id}/activate`,'POST',{expectedRevision:w.revision,revisionHash:w.headRevision});
}
async function seedWidget(sessionID,id,name,content) {
 const w=await api('/studio/items','POST',{kind:'widget', name,sourceSessionID:sessionID});
 await saveFixtureWidget(w.id,content);
 const view=await api(`/sessions/${sessionID}/studio/items/${w.id}/open`,'POST');
 await runFile('python3',['-c',`import sqlite3,sys
db=sqlite3.connect(sys.argv[1]);db.execute("UPDATE studio_mounts SET id=? WHERE session_id=? AND id=?",sys.argv[2:]);db.commit();db.close()`,path.join(home,'data/pudding.db'),id,sessionID,view.id]);
 return {...view,id};
}
