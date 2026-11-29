require("../widget-protocol.cjs");
// Real source Electron/Vite/core regression, with disposable profiles and ports.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { randomUUID } = require("node:crypto");
const { spawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow, safeStorage, session, clipboard } = require("electron");
const repo = path.resolve(__dirname, "../..");
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pudding-remote-access-smoke-")));
const report = process.env.PUDDING_SMOKE_OUTPUT || fs.mkdtempSync(path.join(os.tmpdir(), "pudding-remote-access-result-"));
fs.mkdirSync(report, { recursive: true });
process.env.PUDDING_HOME = home;
process.env.PUDDING_ELECTRON_USER_DATA_DIR = path.join(home, "desktop-profile");
process.env.PUDDING_DEV_REGISTER_OAUTH = "0";
process.env.PUDDING_LOCALE = "en";
process.env.PUDDING_DAEMON_BIN ||= path.join(repo, "bin", process.platform === "win32" ? "puddingd.exe" : "puddingd");
delete process.env.PUDDING_API_BASE;
app.setPath("userData", process.env.PUDDING_ELECTRON_USER_DATA_DIR);
app.disableHardwareAcceleration();
let vite, daemon, desktop, phone, controller, token, apiBase, viteURL, phase = "startup", finished = false;
const checks = [], rendererErrors = [], cspErrors = [];
const productionAssets = [];
const titleEvidence = {}, sharedUIEvidence = {}, childEvidence = {}, viewportEvidence = [];
const remoteRequests = [], disallowedRequests = [], pairingGateRequests = [];
let pairingGate = true;
const clickWaits = [], clickEvidence = [];
let productionCSP = "";
let attachmentView;
let viewport = { width: 375, height: 812 }, viewportScale = 1;
const activeAttachment = {};
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const runFile = promisify(execFile);
const timeout = setTimeout(() => void finish(new Error(`Timed out: ${phase}`)), 360_000);
void run().then(() => finish(), finish);
async function waitFor(predicate, label, timeoutMS = 20000) {
  const deadline = Date.now() + timeoutMS;
  while (Date.now() < deadline) { if (await predicate()) return; await delay(40); }
  throw new Error(`Timed out: ${label}`);
}
async function port() {
  const reservation = http.createServer();
  await new Promise(resolve => reservation.listen(0, "127.0.0.1", resolve));
  const result = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  return result;
}
async function api(route, method = "GET", body) {
  const response = await fetch(`${apiBase}${route}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  assert.ok(response.ok, `${method} ${route}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : undefined;
}
const js = (owner, source) => owner.webContents.executeJavaScript(source, true);
async function click(owner, selector) {
  if (!owner.isVisible()) owner.show();
  // Re-focusing an already active Windows webContents dismisses Radix menus.
  if (!owner.isFocused() || !await js(owner, "document.hasFocus()")) {
    app.focus({ steal: true }); owner.focus(); owner.webContents.focus();
  }
  await waitFor(() => js(owner, "document.hasFocus()"), `test window focus: ${selector}`);
  await js(owner, "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(null))))");
  let point, initial;
  await waitFor(async () => {
    const hit = await js(owner, `(() => { const e=document.querySelector(${JSON.stringify(selector)}); if(!e) return {ready:false}; e.scrollIntoView({block:'center'}); const r=e.getBoundingClientRect(); const x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2),hit=document.elementFromPoint(x,y); return {x,y,ready:r.width>0&&r.height>0&&!e.matches(':disabled')&&e.contains(hit),disabled:e.matches(':disabled'),control:e.textContent.trim(),hit:hit?.textContent.trim().slice(0,80)}; })()`);
    initial ||= hit;
    const stable = point && point.x === hit.x && point.y === hit.y;
    point = { x: hit.x, y: hit.y };
    return hit.ready && stable;
  }, `control hit target ready: ${selector}`);
  if (!initial.ready) clickWaits.push({selector, initial, point});
  await js(owner, `(() => { window.__remoteSmokeClick={delivered:false,selector:${JSON.stringify(selector)}}; window.__remoteSmokeClickHandler=event=>{window.__remoteSmokeClick={delivered:true,trusted:event.isTrusted,expected:Boolean(event.target.closest(${JSON.stringify(selector)})),target:event.target.closest('button')?.getAttribute('aria-label')||event.target.tagName,x:event.clientX,y:event.clientY}}; document.addEventListener('pointerdown',window.__remoteSmokeClickHandler,{capture:true,once:true}); })()`);
  const inputPoint = owner === phone ? { x: Math.round(point.x * viewportScale), y: Math.round(point.y * viewportScale) } : point;
  if (owner === phone && selector === "[data-sidebar-toggle]" && viewport.width < 768) {
    // Use the phone gesture here. A mouse opens the collapsed rail on hover.
    const driver = phone.webContents.debugger;
    driver.attach();
    try {
      await driver.sendCommand("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
      await driver.sendCommand("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally { driver.detach(); }
  } else {
    owner.webContents.sendInputEvent({ type: "mouseDown", ...inputPoint, button: "left", clickCount: 1 });
    owner.webContents.sendInputEvent({ type: "mouseUp", ...inputPoint, button: "left", clickCount: 1 });
  }
  await delay(60);
  const evidence = await js(owner, "(() => {document.removeEventListener('pointerdown',window.__remoteSmokeClickHandler,true);return window.__remoteSmokeClick})()");
  clickEvidence.push({ selector, point, inputPoint, scale: owner === phone ? viewportScale : 1, ...evidence });
  // Radix opens menus on pointerdown and can retarget the later click to HTML.
  // Audit the trusted native press before the component opens its modal layer.
  assert.equal(evidence.delivered && evidence.expected && evidence.trusted, true, `native input must press the intended control: ${selector}`);
  if (evidence.delivered && evidence.expected) assert.ok(Math.abs(evidence.x-point.x) <= 2 && Math.abs(evidence.y-point.y) <= 2, `native mouse coordinates must map back to the original CSS target: ${JSON.stringify(evidence)}`);
}
async function clickText(owner, text, controls = "button") {
  const id = `remote-smoke-${randomUUID()}`;
  let selector;
  await waitFor(async()=>{
    selector = await js(owner, `(() => { const e=[...document.querySelectorAll(${JSON.stringify(controls)})].find(e=>e.textContent.trim()===${JSON.stringify(text)}); if(!e) return null; const id=${JSON.stringify(id)}; e.dataset.smokeButton=id; return '[data-smoke-button="'+id+'"]'; })()`);
    return Boolean(selector);
  }, `rendered control ${text}`);
  await click(owner, selector);
}
async function fill(owner, selector, value) {
  await js(owner, `(() => { const e=document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({block:'center'}); e.focus(); e.select(); })()`);
  owner.webContents.insertText(String(value));
  await delay(60);
}
function applyViewport() {
  const [nativeWidth,nativeHeight] = phone.getContentSize();
  viewportScale = Math.min(1, nativeWidth / viewport.width, nativeHeight / viewport.height);
  phone.webContents.enableDeviceEmulation({ screenPosition: "desktop", screenSize: viewport, viewPosition: { x: 0, y: 0 }, deviceScaleFactor: 1, viewSize: viewport, scale: viewportScale });
}
async function resizePhone(width, height) {
  viewport = { width, height };
  phone.setContentSize(width, height);
  applyViewport();
  await waitFor(() => js(phone, `innerWidth===${width} && innerHeight===${height} && devicePixelRatio===1`), `${width}x${height} CSS viewport`);
  const evidence = await js(phone, "(() => { const shell=document.querySelector('[data-app-shell]'),leading=document.querySelector('.pudding-rail-toggle'),header=document.querySelector('.pudding-chat-pane-header'),title=document.querySelector('[data-session-title]'); return {width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,shellWidth:shell?.getBoundingClientRect().width,pointerCoarse:matchMedia('(pointer:coarse)').matches,toolbarIconSize:shell?getComputedStyle(shell).getPropertyValue('--toolbar-icon-button-size').trim():null,toolbarButtons:[...document.querySelectorAll('.pudding-toolbar-icon-button')].map(button=>({label:button.getAttribute('aria-label'),width:button.getBoundingClientRect().width,height:button.getBoundingClientRect().height})),sidebarToggleWidth:document.querySelector('[data-sidebar-toggle]')?.getBoundingClientRect().width,leadingRight:leading?.getBoundingClientRect().right,headerLeft:header?.getBoundingClientRect().left,titleLeft:title?.getBoundingClientRect().left,titleCenter:title?title.getBoundingClientRect().top+title.getBoundingClientRect().height/2:null,headerCenter:header?header.getBoundingClientRect().top+header.getBoundingClientRect().height/2:null}; })()");
  if (evidence.titleCenter !== null) assert.ok(Math.abs(evidence.titleCenter-evidence.headerCenter) <= 1, `title text must be vertically centered: ${JSON.stringify(evidence)}`);
  const [nativeWidth,nativeHeight] = phone.getContentSize();
  viewportEvidence.push({ ...evidence, nativeWidth, nativeHeight, emulationScale: viewportScale });
  assert.ok(evidence.scrollWidth <= width, `responsive document must fit ${width}px viewport: ${JSON.stringify(evidence)}`);
  if (evidence.titleLeft !== undefined && evidence.leadingRight !== undefined) assert.ok(evidence.titleLeft >= evidence.leadingRight - 1, `shared header title must clear leading navigation controls: ${JSON.stringify(evidence)}`);
}
async function openRemoteRail() {
  if (await js(phone, "innerWidth<768 && !document.querySelector('[data-session-rail-drawer]')")) {
    await click(phone, "[data-sidebar-toggle]");
    await waitFor(() => js(phone, "Boolean(document.querySelector('[data-session-rail-drawer]'))"), "shared narrow session drawer");
  }
}
async function createRemoteSession(projectID, message) {
  const previousID = await js(phone, "document.querySelector('.pudding-conversation')?.dataset.sessionId");
  await openRemoteRail();
  const createLabel = await js(desktop, "import('/src/i18n/index.ts').then(m=>m.translate('session.create','en'))");
  await click(phone, `[data-project-group-key="${projectID}"] button[aria-label="${createLabel}"]`);
  await waitFor(() => js(phone, "Boolean(document.querySelector('.pudding-draft-stage textarea')) && !document.querySelector('[data-session-rail-drawer]')"), "shared DraftConversation after selecting existing project");
  await click(phone, '.pudding-draft-stage .pudding-composer-model-picker');
  await waitFor(() => js(phone, "Boolean(document.querySelector('[data-model-option]') || document.querySelector('[data-model-catalog-open]'))"), "shared model chooser opened");
  if (await js(phone, "Boolean(document.querySelector('[data-model-catalog-open]'))")) await click(phone, '[data-model-catalog-open]');
  await waitFor(()=>js(phone,"Boolean(document.querySelector('[data-model-option=\"mock:mock\"]'))"),"configured model in shared catalog");
  await click(phone, '[data-model-option="mock:mock"]');
  await fill(phone, ".pudding-draft-stage textarea", message);
  await js(phone, "window.__remoteSmokeDraft=document.querySelector('.pudding-draft-stage textarea')");
  const originalViewport = { ...viewport };
  await resizePhone(originalViewport.width === 375 ? 1440 : 375, originalViewport.width === 375 ? 900 : 812);
  assert.equal(await js(phone, `document.querySelector('.pudding-draft-stage textarea')===window.__remoteSmokeDraft && document.querySelector('.pudding-draft-stage textarea').value===${JSON.stringify(message)}`), true);
  await resizePhone(originalViewport.width, originalViewport.height);
  assert.equal(await js(phone, `document.querySelector('.pudding-draft-stage textarea')===window.__remoteSmokeDraft && document.querySelector('.pudding-draft-stage textarea').value===${JSON.stringify(message)}`), true);
  await waitFor(() => js(phone, "document.querySelector('.pudding-draft-stage button[type=submit]')?.disabled===false"), "shared draft selected model enables submit");
  await click(phone, '.pudding-draft-stage button[type="submit"]');
  await waitFor(() => js(phone, `Boolean(document.querySelector('.pudding-conversation textarea')) && !document.querySelector('.pudding-draft-stage') && document.querySelector('.pudding-conversation').dataset.sessionId!==${JSON.stringify(previousID)}`), "first shared draft submit creates canonical session and Conversation");
  return js(phone, "document.querySelector('.pudding-conversation').dataset.sessionId");
}
function observe(owner) {
  owner.webContents.on("render-process-gone", (_event, info) => void finish(new Error(`Renderer exited: ${info.reason}`)));
  owner.webContents.on("console-message", details => {
    if (/Maximum update depth|Minified React error|Uncaught/.test(details.message)) rendererErrors.push(details.message);
    if (owner === phone && /Content[ -]Security[ -]Policy|violates.*directive|Refused to (load|execute|connect|create|frame)/i.test(details.message)) cspErrors.push(details.message);
  });
}
function check(label) { checks.push(label); console.log(`[remote-access-smoke] PASS ${label}`); }
async function shot(owner, name) {
  const previousPhase = phase;
  phase = `${previousPhase} / screenshot ${name}`;
  // A covered Windows window may pause its document timeline. Focus it and wait
  // for the frame/dialog that we capture, not unrelated animation.finished promises.
  owner.show();
  app.focus({ steal: true });
  owner.focus();
  owner.webContents.focus();
  await waitFor(() => js(owner, "document.hasFocus()"), `screenshot window focus: ${name}`);
  await js(owner, "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(null))))");
  await waitFor(() => js(owner, "[...document.querySelectorAll('[role=dialog]')].every(e=>Number(getComputedStyle(e).opacity)===1)"), `screenshot dialog visible: ${name}`);
  fs.writeFileSync(path.join(report, `${name}.png`), (await owner.webContents.capturePage()).toPNG());
  phase = previousPhase;
}
async function run() {
  const expected = process.platform === "darwin" ? path.join(repo, "web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron") : path.join(repo, "web/node_modules/electron/dist/electron.exe");
  assert.equal(process.execPath, expected, "use this checkout's Electron executable");
  assert.ok(fs.existsSync(process.env.PUDDING_DAEMON_BIN), "build the locked core smoke binary first");
  process.env.PUDDING_DAEMON_ADDR = `127.0.0.1:${await port()}`;
  apiBase = `http://${process.env.PUDDING_DAEMON_ADDR}`;
  process.env.PUDDING_DAEMON_URL = apiBase;
  daemon = spawn(process.env.PUDDING_DAEMON_BIN, ["-mock", "-addr", process.env.PUDDING_DAEMON_ADDR], { cwd: repo, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
  daemon.stdout.on("data", () => {});
  daemon.stderr.on("data", () => {});
  await waitFor(() => fs.existsSync(path.join(home, "daemon.token")), "isolated daemon startup");
  token = fs.readFileSync(path.join(home, "daemon.token"), "utf8").trim();
  await waitFor(async () => { try { return (await api("/remote/access")).desktopID; } catch { return false; } }, "core remote control ready");
  await api("/providers", "POST", { id: "mock", displayName: "Remote smoke model", protocol: "openai-compatible", baseURL: "http://127.0.0.1:1/v1", models: [{ id: "alternate", displayName: "Alternate smoke", capabilities: { tools: true, image: true } }, { id: "mock", displayName: "Mock smoke", capabilities: { tools: true, image: true } }] });
  await app.whenReady();
  const { createServer } = await import(pathToFileURL(require.resolve("vite", { paths: [path.join(repo, "web")] })).href);
  vite = await createServer({ root: path.join(repo, "web"), configFile: path.join(repo, "web/vite.config.ts"), cacheDir: path.join(home, "vite-cache"), server: { host: "127.0.0.1", port: await port(), strictPort: true, watch: null, hmr: false, ws: false }, logLevel: "error" });
  await vite.listen();
  viteURL = `http://127.0.0.1:${vite.httpServer.address().port}`;
  process.env.PUDDING_DEV_URL = viteURL;
  const lanPort = await port();
  const { defaultSettings } = require("../remote-access-policy.cjs");
  const { RemoteAccessStore } = require("../remote-access-store.cjs");
  const initial = defaultSettings();
  initial.lan.port = lanPort;
  await new RemoteAccessStore({ filePath: path.join(home, "config/desktop-preferences.json"), safeStorage }).save(initial);
  const { RemoteAccessController } = require("../remote-access.cjs");
  const start = RemoteAccessController.prototype.start;
  RemoteAccessController.prototype.start = function (...args) { controller = this; return start.apply(this, args); };
  assert.ok(fs.existsSync(path.join(repo, "web/dist/remote/index.html")), "build the current production remote bundle before browser acceptance");
  require("../main.cjs");
  await waitFor(() => { desktop = BrowserWindow.getAllWindows().find(owner => owner.webContents.getURL().startsWith(viteURL)); return desktop; }, "source desktop window");
  observe(desktop);
  await waitFor(() => js(desktop, "Boolean(document.querySelector('#root')?.childElementCount) && !document.querySelector('[data-token-gate]')"), "source React startup");
  await waitFor(() => !desktop.webContents.isLoading(), "desktop initial navigation completed");
  await waitFor(() => js(desktop, "Boolean(document.querySelector('.pudding-draft-stage textarea'))"), "desktop shared draft data loaded");
  sharedUIEvidence.desktop = await js(desktop, "({shell:Boolean(document.querySelector('[data-app-shell]')),pane:Boolean(document.querySelector('.pudding-chat-pane[data-chat-pane-role=primary]')),draft:Boolean(document.querySelector('.pudding-draft-stage textarea')),rail:Boolean(document.querySelector('[data-session-rail]'))})");
  assert.deepEqual(sharedUIEvidence.desktop, { shell: true, pane: true, draft: true, rail: true });
  await click(desktop, 'button[aria-label="Settings"]');
  await waitFor(() => js(desktop, "Boolean(document.querySelector('[data-settings-section=remote]'))"), "Settings sidebar");
  await click(desktop, '[data-settings-section="remote"]');
  await waitFor(() => js(desktop, "Boolean(document.querySelector('[data-remote-access-settings]'))"), "Remote Access settings renderer");
  assert.equal(new URL(desktop.webContents.getURL()).origin, viteURL);
  const status = await js(desktop, "window.puddingElectronDesktop.remoteAccess.getStatus()");
  assert.equal(status.settings.enabled, false);
  const localIPs = Object.values(os.networkInterfaces()).flat().filter(entry => entry.family === "IPv4" && !entry.internal).map(entry => entry.address);
  const lanHost = status.detectedLANAddress;
  assert.ok(localIPs.includes(lanHost), "detected IP must belong to this computer");
  assert.equal(await js(desktop, "document.querySelector('[data-lan-address]').textContent"), `${status.lanHostname || lanHost}:${lanPort}`);
  assert.equal(await js(desktop, "document.querySelectorAll('[data-remote-mode=lan] input, [data-remote-mode=lan] select').length"), 0);
  await shot(desktop, "settings-default");
  await js(desktop, "import('/src/i18n/index.ts').then(m=>m.setLocale('zh-CN'))");
  await waitFor(() => js(desktop, "document.body.innerText.includes('局域网访问地址')"), "Chinese settings copy");
  await shot(desktop, "settings-default-zh");
  const originalTheme = await js(desktop, "window.puddingElectronTheme.getState()");
  await js(desktop, "window.puddingElectronTheme.setTheme('light').then(state=>window.__puddingSetThemeState(state))");
  await waitFor(() => js(desktop, "document.documentElement.style.colorScheme==='light'"), "native light theme applied");
  await shot(desktop, "settings-light-zh");
  await js(desktop, `window.puddingElectronTheme.setTheme(${JSON.stringify(originalTheme.theme)}).then(state=>window.__puddingSetThemeState(state))`);
  await js(desktop, "import('/src/i18n/index.ts').then(m=>m.setLocale('en'))");
  await waitFor(() => js(desktop, "document.body.innerText.includes('LAN address')"), "English settings copy");
  await click(desktop, 'button[aria-controls="remote-relay-setup"]');
  assert.equal(await js(desktop, "document.querySelector('[data-remote-mode=relay] code').textContent"), status.desktopID);
  assert.equal(await js(desktop, "document.querySelector('#remote-relay-setup').children.length"), 3);
  await js(desktop, "document.querySelector('#remote-relay-setup').scrollIntoView({block:'center'})");
  await shot(desktop, "settings-relay-guide");
  await click(desktop, 'button[aria-label="Copy Desktop ID"]');
  await waitFor(async () => (await clipboard.readText()) === status.desktopID, "current Desktop ID copied to the clipboard");
  await fill(desktop, '[name="relay.url"]', 'https://discard.example');
  await clickText(desktop, "Discard");
  assert.equal(await js(desktop, `document.querySelector('[name="relay.url"]').value`), "");
  check("settings display the detected address, show bilingual guidance, copy Desktop ID and discard relay drafts");
  check("real source desktop Settings entry, preload status and Desktop ID");

  phase = "real safeStorage credential save";
  const credential = `remote-smoke-${randomUUID()}`;
  assert.ok(safeStorage.isEncryptionAvailable(), "real secure storage must be available");
  await fill(desktop, '[name="relay.credential"]', credential);
  await clickText(desktop, "Save");
  await waitFor(async () => (await js(desktop, "window.puddingElectronDesktop.remoteAccess.getStatus()")).settings.relay.credentialConfigured, "encrypted credential configured");
  const preferences = fs.readFileSync(path.join(home, "config/desktop-preferences.json"), "utf8");
  assert.equal(preferences.includes(credential), false);
  const encrypted = JSON.parse(preferences).remoteAccess.credential;
  assert.equal((await safeStorage.decryptStringAsync(Buffer.from(encrypted, "base64"))).result, credential);
  assert.equal(await js(desktop, "document.querySelector('[name=\"relay.credential\"]').value"), "");
  check("real Electron safeStorage encryption and secret-free renderer/config");

  phase = "LAN authorization QR";
  assert.ok(lanHost && lanHost !== "127.0.0.1", "select a real non-loopback LAN IPv4 for HTTP context regression");
  const lanURL = `http://${lanHost}:${lanPort}`;
  await click(desktop, '#remote-enabled');
  await click(desktop, '#remote-lan-enabled');
  await waitFor(async () => (await js(desktop, "window.puddingElectronDesktop.remoteAccess.getStatus()")).lan.state === "connected", "real HTTP LAN listener");
  // Native listener readiness can precede the renderer save/status commit.
  await waitFor(() => js(desktop, "document.querySelector('#remote-lan-pair')?.disabled===false"), "LAN pairing button actionable");
  await click(desktop, 'button[aria-controls="remote-relay-setup"]');
  await shot(desktop, "settings-connected");
  await click(desktop, "#remote-lan-pair");
  await waitFor(() => js(desktop, "Boolean(document.querySelector('img[alt=\"One-time authorization QR code\"]'))"), "first local pairing QR");
  await clickText(desktop, "Cancel authorization code");
  await waitFor(async () => (await api("/remote/access")).pairings.length === 0, "cancel QR revokes canonical code");
  await waitFor(() => js(desktop, "!document.querySelector('[data-remote-pair-dialog]')"), "cancel closes QR dialog");
  const openIPPairing = async () => {
    await click(desktop, "#remote-lan-pair");
    await waitFor(() => js(desktop, "Boolean(document.querySelector('[role=dialog] a[href*=\"/pair#code=\"]'))"), "local pairing link");
    if (status.lanHostname) await click(desktop, '#remote-pair-by-address [role=tab][id$="-trigger-ip"]');
    await waitFor(() => js(desktop, `document.querySelector('[role=dialog] a[href*="/pair#code="]')?.origin === ${JSON.stringify(lanURL)} && Boolean(document.querySelector('[role=dialog] img'))`), "IP pairing QR");
  };
  await openIPPairing();
  await shot(desktop, "settings-pairing");
  const pairingURL = await js(desktop, "[...document.querySelectorAll('a')].find(a=>a.href.includes('/pair#code=')).href");
  await click(desktop, '[data-remote-pair-dialog] [data-slot="dialog-close"]');
  check("pairing dialog creates and cancels a canonical authorization code");
  const phoneSession = session.fromPartition(`persist:remote-smoke-${randomUUID()}`);
  const authorizationRequests = [];
  const { allowedBusiness } = require("../remote-access-policy.cjs");
  phoneSession.webRequest.onBeforeRequest({ urls: [`${lanURL}/d/${status.desktopID}/*`] }, (details, callback) => {
    const pathname = new URL(details.url).pathname.slice(`/d/${status.desktopID}`.length);
    const request = { method: details.method, pathname };
    if (pathname.startsWith("/remote/pairings/")) authorizationRequests.push({ url: details.url, method: details.method });
    if (pathname.startsWith("/api/")) {
      remoteRequests.push(request);
      if (!allowedBusiness(details.method, pathname.slice(4))) disallowedRequests.push(request);
      if (pairingGate) pairingGateRequests.push(request);
    }
    callback({});
  });
  phone = new BrowserWindow({ width: 375, height: 812, useContentSize: true, show: true, webPreferences: { contextIsolation: true, nodeIntegration: false, session: phoneSession, backgroundThrottling: false } });
  // Each navigation initializes a new renderer view and resets device metrics.
  phone.webContents.on("did-finish-load", applyViewport);
  phone.on("resize", applyViewport);
  observe(phone);
  await phone.loadURL(pairingURL);
  await waitFor(() => js(phone, "innerWidth===375"), "exact 375px CSS viewport");
  await waitFor(() => js(phone, "Boolean(document.querySelector('form input'))"), "375px source pair page");
  await click(phone, "[data-remote-menu]");
  await waitFor(() => js(phone, "[...document.querySelectorAll('[role=menuitemradio]')].some(item=>item.textContent.trim()==='English')"), "pairing browser language menu");
  await clickText(phone, "English", "[role=menuitemradio]");
  await waitFor(() => js(phone, `document.body.innerText.includes("Connect")`), "explicit smoke locale");
  assert.equal(await js(phone, "innerWidth"), 375);
  assert.deepEqual(await js(phone, "({secure:isSecureContext,uuid:typeof crypto.randomUUID,random:typeof crypto.getRandomValues,clipboard:typeof navigator.clipboard})"), {secure:false,uuid:"undefined",random:"function",clipboard:"undefined"});
  assert.equal(await js(phone, "location.hash"), "");
  assert.equal(await js(phone, "typeof window.puddingElectronDesktop"), "undefined");
  assert.deepEqual(pairingGateRequests, [], "pairing gate must not mount business UI or request business APIs");
  pairingGate = false;
  await clickText(phone, "Connect");
  await waitFor(() => js(phone, "Boolean(document.querySelector('[data-app-shell] .pudding-draft-stage textarea'))"), "authenticated remote sessions");
  assert.equal(await js(phone, "document.cookie"), "");
  const cookies = await phoneSession.cookies.get({ url: `${lanURL}/d/${status.desktopID}/` });
  assert.ok(cookies.some(cookie => cookie.httpOnly && !cookie.secure));
  assert.equal((await api("/remote/access")).devices[0].name, "Browser device");
  assert.deepEqual(authorizationRequests, [{url:`${lanURL}/d/${status.desktopID}/remote/pairings/request`,method:"POST"}]);
  assert.equal((await api("/remote/access")).pairings.length, 0);
  assert.equal(await js(desktop, "typeof window.puddingElectronDesktop.remoteAccess.approvePairing"), "undefined");

  assert.equal(await js(phone, "Boolean(document.querySelector('input[maxlength=\"100\"]'))"), false);
  check("375px QR authorization connects without device-name input, approval or polling");

  phase = "remote assistant conversation";
  const draftURL = phone.webContents.getURL();
  const appearance = await js(desktop, "import('/src/lib/assistantAppearance.ts').then(m=>m.DEFAULT_ASSISTANT_APPEARANCE)");
  const { assistant } = await api("/assistant/open", "POST", { locale: "en", provider: "mock", model: "mock", appearance });
  const assistantTurns = `/sessions/${assistant.sessionID}/turns?limit=5`;
  await api(`/sessions/${assistant.sessionID}/submit`, "POST", { clientMessageID: randomUUID(), text: "Assistant history from desktop" });
  await waitFor(async () => (await api(assistantTurns)).turns.some(turn => turn.status === "completed"), "desktop assistant turn completed");
  await openRemoteRail();
  await click(phone, "[data-rail-assistant]");
  await waitFor(() => js(phone, `document.querySelector('[data-assistant-page] .pudding-conversation')?.dataset.sessionId === ${JSON.stringify(assistant.sessionID)} && document.querySelector('[data-transcript-viewport]')?.innerText.includes("Assistant history from desktop") && !document.querySelector('[data-session-rail-drawer]')`), "phone opens desktop assistant history");
  assert.equal(await js(phone, "Boolean(document.querySelector('[data-assistant-profile-trigger]'))"), false);
  await fill(phone, ".pudding-conversation textarea", "Assistant reply from phone");
  await click(phone, ".pudding-conversation button[type=submit]");
  await waitFor(async () => (await api(assistantTurns)).turns.some(turn => turn.status === "completed" && turn.messages.some(message => message.role === "user" && message.text === "Assistant reply from phone")), "phone reply saved to the desktop assistant session");
  check("375px drawer opens shared assistant history and continues the same desktop conversation");
  await phone.loadURL(draftURL);
  await waitFor(() => js(phone, "Boolean(document.querySelector('.pudding-draft-stage textarea'))"), "return to ordinary new conversation");

  phase = "remote session create and shared conversation";
  const projectRoot = path.join(home, "existing-project"); fs.mkdirSync(projectRoot); fs.writeFileSync(path.join(projectRoot,"remote-note.txt"),"Authorized project file fixture\n");
  const project = await api("/projects", "POST", { name: "Remote smoke project", rootDirs: [projectRoot] });
  await phone.reload();
  await waitFor(() => js(phone, "Boolean(document.querySelector('.pudding-draft-stage textarea'))"), "shared draft restored by cookie");
  sharedUIEvidence.remote = await js(phone, "({shell:Boolean(document.querySelector('[data-app-shell]')),pane:Boolean(document.querySelector('.pudding-chat-pane[data-chat-pane-role=primary]')),draft:Boolean(document.querySelector('.pudding-draft-stage textarea'))})");
  assert.deepEqual(sharedUIEvidence.remote, { shell: true, pane: true, draft: true });
  check("desktop and paired remote mount the same App shell, ChatPane and DraftConversation");
  const sessionID = await createRemoteSession(project.id, "remote source smoke echo");
  assert.equal((await api(`/sessions/${sessionID}`)).projectID, project.id);
  await waitFor(async () => (await api(`/sessions/${sessionID}/turns?limit=1`)).turns.some(turn => turn.status === "completed"), "canonical echo turn completed");
  await waitFor(() => js(phone, "document.body.innerText.includes('mock(mock)')"), "shared canonical transcript");
  assert.equal(await js(phone, "Boolean(document.querySelector('.pudding-conversation .pudding-composer-model-picker'))"), true);
  check("remote new session/existing project, shared composer submit and canonical streaming history");

  phase = "canonical automatic session title";
  await waitFor(async () => {
    titleEvidence.canonical = (await api(`/sessions/${sessionID}`)).title;
    return Boolean(titleEvidence.canonical) && titleEvidence.canonical !== "remote source smoke echo";
  }, "canonical mock automatic title replaces initial submitted text");
  await resizePhone(1440, 900);
  await waitFor(() => js(phone, `document.querySelector('[data-session-title]')?.textContent.trim()===${JSON.stringify(titleEvidence.canonical)} && document.querySelector('[data-session-item-id="${sessionID}"] > span.truncate')?.textContent.trim()===${JSON.stringify(titleEvidence.canonical)}`), "toolbar and sidebar both show the canonical automatic title");
  Object.assign(titleEvidence, await js(phone, `({header:document.querySelector('[data-session-title]').textContent.trim(),row:document.querySelector('[data-session-item-id="${sessionID}"] > span.truncate').textContent.trim()})`));
  check("real automatic session title matches canonical detail, toolbar and sidebar after SSE");
  await click(phone, "[data-remote-menu]");
  await waitFor(() => js(phone, "[...document.querySelectorAll('[role=menuitem]')].some(item=>item.textContent.trim()==='Appearance')"), "browser appearance menu");
  await clickText(phone, "Appearance", "[role=menuitem]");
  await waitFor(() => js(phone, "[...document.querySelectorAll('[role=menuitemradio]')].some(item=>item.textContent.trim()==='Light')"), "browser appearance submenu");
  await clickText(phone, "Light", "[role=menuitemradio]");
  await waitFor(() => js(phone, "!document.documentElement.classList.contains('dark') && !document.querySelector('[role=menu]')"), "official appearance menu selects light theme");
  await resizePhone(375, 812);
  await waitFor(() => js(phone, "Boolean(document.querySelector('[data-sidebar-toggle]'))"), "narrow navigation after title acceptance");

  phase = "responsive session navigation";
  await waitFor(() => js(phone, "!document.querySelector('[data-session-rail]')"), "375px shared rail collapse completed");
  await click(phone, "[data-sidebar-toggle]");
  await waitFor(() => js(phone, "Boolean(document.querySelector('[data-session-rail-drawer]'))"), "375px session drawer opens");
  await click(phone, "[data-rail-search]");
  const searchLabel = await js(desktop, "import('/src/i18n/index.ts').then(m=>m.translate('rail.searchPlaceholder','en'))");
  const searchField = `input[aria-label="${searchLabel}"]`;
  await waitFor(() => js(phone, `Boolean(document.querySelector(${JSON.stringify(searchField)}))`), "shared session search dialog");
  await fill(phone, searchField, "no-such-remote-session");
  await waitFor(() => js(phone, "document.querySelectorAll('[role=listbox] [role=option]').length===0"), "session search removes unmatched sessions");
  await fill(phone, searchField, "");
  await waitFor(() => js(phone, `Boolean([...document.querySelectorAll('[role=listbox] [role=option]')].find(option=>option.textContent.includes(${JSON.stringify(titleEvidence.canonical)})))`), "session search restores canonical list");
  phone.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  phone.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  await waitFor(() => js(phone, `!document.querySelector(${JSON.stringify(searchField)}) && Boolean(document.querySelector('[data-session-rail-drawer]'))`), "shared search Escape closes dialog before drawer");
  await shot(phone, "remote-session-drawer-375px");
  phone.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  phone.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  await waitFor(() => js(phone, "!document.querySelector('[data-session-rail-drawer]')"), "shared drawer Escape closes");
  check("375px shared session drawer searches canonical list and closes on Escape");

  const draft = "responsive draft survives width and session changes";
  await fill(phone, ".pudding-conversation textarea", draft);
  await js(phone, "window.__remoteSmokeComposer=document.querySelector('.pudding-conversation textarea')");
  await resizePhone(1440, 900);
  await waitFor(() => js(phone, "Boolean(document.querySelector('[data-session-rail]')) && !document.querySelector('[data-session-rail-drawer]')"), "1440px persistent sidebar");
  assert.equal(await js(phone, `document.querySelector('.pudding-conversation').dataset.sessionId===${JSON.stringify(sessionID)} && document.querySelector('.pudding-conversation textarea')===window.__remoteSmokeComposer && document.querySelector('.pudding-conversation textarea').value===${JSON.stringify(draft)}`), true);
  await shot(phone, "remote-wide-1440px");
  await resizePhone(375, 812);
  await waitFor(() => js(phone, "Boolean(document.querySelector('[data-sidebar-toggle]')) && !document.querySelector('[data-session-rail]')"), "375px navigation restored");
  assert.equal(await js(phone, `document.querySelector('.pudding-conversation textarea')===window.__remoteSmokeComposer && document.querySelector('.pudding-conversation textarea').value===${JSON.stringify(draft)}`), true);
  check("1440px/375px resizing preserves shared conversation DOM, canonical session and unsent draft");

  await resizePhone(1440, 900);
  await waitFor(() => js(phone, "Boolean(document.querySelector('[data-session-rail]'))"), "wide sidebar ready for new conversation");
  const secondSessionID = await createRemoteSession(project.id, "responsive second session echo");
  assert.notEqual(secondSessionID, sessionID);
  assert.equal((await api(`/sessions/${secondSessionID}`)).projectID, project.id);
  await waitFor(async () => (await api(`/sessions/${secondSessionID}/turns?limit=1`)).turns.some(turn => turn.status === "completed"), "wide new conversation canonical turn");
  await click(phone, `[data-session-item-id="${sessionID}"]`);
  await waitFor(() => js(phone, `document.querySelector('.pudding-conversation')?.dataset.sessionId===${JSON.stringify(sessionID)} && document.querySelector('.pudding-conversation textarea')?.value===${JSON.stringify(draft)} && document.body.innerText.includes('remote source smoke echo')`), "wide session switch restores first draft and canonical history");
  await resizePhone(375, 812);
  await waitFor(() => js(phone, "Boolean(document.querySelector('[data-sidebar-toggle]'))"), "narrow session switch available");
  await click(phone, "[data-sidebar-toggle]");
  await waitFor(() => js(phone, `Boolean(document.querySelector('[data-session-rail-drawer] [data-session-item-id="${secondSessionID}"]'))`), "second canonical session in drawer");
  await click(phone, `[data-session-item-id="${secondSessionID}"]`);
  await waitFor(() => js(phone, `!document.querySelector('[data-session-rail-drawer]') && document.querySelector('.pudding-conversation')?.dataset.sessionId===${JSON.stringify(secondSessionID)} && document.body.innerText.includes('responsive second session echo')`), "drawer selection closes and shows second canonical history");
  await click(phone, "[data-sidebar-toggle]");
  await waitFor(() => js(phone, `Boolean(document.querySelector('[data-session-rail-drawer] [data-session-item-id="${sessionID}"]'))`), "first session in drawer");
  await click(phone, `[data-session-item-id="${sessionID}"]`);
  await waitFor(() => js(phone, `!document.querySelector('[data-session-rail-drawer]') && document.querySelector('.pudding-conversation')?.dataset.sessionId===${JSON.stringify(sessionID)} && document.querySelector('.pudding-conversation textarea')?.value===${JSON.stringify(draft)}`), "narrow session switch preserves unsent first draft");
  await fill(phone, ".pudding-conversation textarea", "");
  check("1440px shared draft creates canonical session; wide/sidebar and narrow/drawer switches preserve history and session draft");

  phase = "background remote session completion";
  await resizePhone(1440, 900);
  await fill(phone, ".pudding-conversation textarea", "background completion probe ".repeat(35));
  await click(phone, ".pudding-conversation button[type=submit]");
  await waitFor(async () => (await api(`/sessions/${sessionID}`)).running, "first session running before switching away");
  await waitFor(() => js(phone, `Boolean(document.querySelector('[data-session-item-id="${sessionID}"]')?.parentElement.querySelector('[data-slot=spinner]'))`), "first session's running sidebar indicator");
  const backgroundRequestOffset = remoteRequests.length;
  await click(phone, `[data-session-item-id="${secondSessionID}"]`);
  await waitFor(() => js(phone, `document.querySelector('.pudding-conversation')?.dataset.sessionId===${JSON.stringify(secondSessionID)}`), "second session presented while first runs");
  await fill(phone, ".pudding-conversation textarea", "visible session remains usable");
  await click(phone, ".pudding-conversation button[type=submit]");
  await waitFor(async () => (await api(`/sessions/${secondSessionID}/turns?limit=1`)).turns.some(turn => turn.status === "completed" && turn.messages.some(message => message.role === "user" && message.text === "visible session remains usable")), "second session submits and completes independently");
  await waitFor(async () => !(await api(`/sessions/${sessionID}`)).running, "background first session completes on the daemon");
  await waitFor(() => js(phone, `(() => { const row=document.querySelector('[data-session-item-id="${sessionID}"]')?.parentElement; return row && !row.querySelector('[data-slot=spinner]') && Boolean(row.querySelector('[aria-label="Completed"]')); })()`), "REST reconciliation clears background spinner and marks completion");
  assert.equal(remoteRequests.slice(backgroundRequestOffset).some(request => request.pathname === `/api/sessions/${sessionID}/events`), false, "background reconciliation must not reopen a hidden session's SSE");
  assert.equal(await js(phone, `document.querySelector('.pudding-conversation')?.dataset.sessionId===${JSON.stringify(secondSessionID)}`), true, "completion must not change browser selection");
  await click(phone, `[data-session-item-id="${sessionID}"]`);
  await waitFor(() => js(phone, "document.body.innerText.includes('background completion probe') && !document.querySelector('.pudding-conversation button[aria-label=Stop]')"), "returning to first session shows completed history and idle composer");
  await resizePhone(375, 812);
  check("remote background completion clears activity without switching back or holding extra SSE streams");

  phase = "shared child session navigation";
  const completedChildren = await Promise.all(Array.from({length:38},async(_,i)=>{
    const session=await api('/sessions','POST',{title:`Completed child ${i}`,provider:'mock',model:'mock',projectID:project.id});
    await api(`/sessions/${session.id}/submit`,'POST',{clientMessageID:randomUUID(),text:`Completed child ${i}`});
    await waitFor(async()=> (await api(`/sessions/${session.id}/turns?limit=1`)).turns.some(turn=>turn.status==='completed'),'completed collaboration fixture');
    return session.id;
  }));
  const child = await api("/sessions", "POST", { title: "Remote child smoke", provider: "mock", model: "mock", projectID: project.id });
  await api(`/sessions/${child.id}/submit`, "POST", { clientMessageID: randomUUID(), text: "remote child canonical echo" });
  await waitFor(async () => (await api(`/sessions/${child.id}/turns?limit=1`)).turns.some(turn => turn.status === "completed"), "child canonical transcript fixture completed");
  // Attach a real canonical child relation in this disposable DB; no UI cache is seeded.
  const seedChild = `const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1]);try{for(const id of JSON.parse(process.argv[2]))db.prepare("INSERT INTO session_children(child_session_id,parent_session_id) VALUES(?,?)").run(id,process.argv[3])}finally{db.close()}`;
  await runFile(process.env.PUDDING_SMOKE_NODE_BIN || "node", ["-e", seedChild, path.join(home, "data/pudding.db"), JSON.stringify([...completedChildren,child.id]), sessionID]);
  assert.equal((await api("/sessions")).sessions.some(item => item.id === child.id), false, "root list intentionally excludes child fixture");
  assert.equal((await api(`/sessions/${sessionID}/children`)).children.some(item => item.session.id === child.id), true);
  const childRequestOffset = remoteRequests.length;
  await phone.reload();
  await waitFor(() => js(phone, `document.querySelector('.pudding-conversation')?.dataset.sessionId===${JSON.stringify(sessionID)}`), "parent conversation restored");
  await click(phone, '[data-workspace-toggle][aria-expanded="false"]');
  const collaboration = `[data-workspace-overview][aria-hidden="false"] [data-collaboration-progress="${sessionID}"]`;
  await click(phone, `${collaboration} button[aria-expanded="false"]`);
  const childButton = `${collaboration} [data-child-session-id="${child.id}"]`;
  await waitFor(() => js(phone, `Boolean(document.querySelector(${JSON.stringify(childButton)}))`), "workspace overview lists the completed child");

  assert.equal((await api(`/sessions/${sessionID}/children`)).children.length,39);
  assert.equal(remoteRequests.slice(childRequestOffset).some(request => [...completedChildren,child.id].some(id=> request.pathname === `/api/sessions/${id}/events`)), false, "39 completed children must not hold SSE slots before a workspace is shown");
  check("39 completed collaboration children leave browser HTTP slots free");
  await click(phone, childButton);
  await waitFor(() => js(phone, `Boolean(document.querySelector('.pudding-workspace-stage .pudding-conversation[data-session-id="${child.id}"]')) && document.querySelector('[data-chat-pane-role=primary] .pudding-conversation')?.dataset.sessionId===${JSON.stringify(sessionID)}`), "collaboration opens shared workspace child while retaining its parent");
  await waitFor(() => remoteRequests.slice(childRequestOffset).some(request => request.pathname === `/api/sessions/${child.id}/events`), "presented child owns its scoped SSE");
  childEvidence.id=child.id; childEvidence.eventsWhileParentSelected=false; childEvidence.sharedWorkspace=true;
  assert.equal(await js(phone, "new URLSearchParams(location.search).get('session')"), sessionID);
  await shot(phone, "remote-collaboration-workspace");
  await api(`/sessions/${child.id}`, "DELETE");
  await waitFor(() => js(phone, `!document.querySelector('.pudding-workspace-stage .pudding-conversation[data-session-id="${child.id}"]')`), "deleted child leaves no stale workspace conversation");
  await click(phone, '.pudding-workspace-focus-control button[aria-expanded=true]');
  await waitFor(() => js(phone, "document.querySelector('.pudding-session-stage')?.dataset.workspacePresentation==='hidden'"), "workspace closes without losing the parent");
  check("shared collaboration opens its child workspace and subscription, preserves the parent and clears deleted children");


  phase = "HTTP transcript copy";
  const oldClipboard = await clipboard.readText();
  try {
    await click(phone, 'button[aria-label="Copy"]');
    await waitFor(async () => (await clipboard.readText()).includes('remote source smoke echo'), 'HTTP transcript copy reaches native clipboard');
  } finally { await clipboard.writeText(oldClipboard); }
  check("real HTTP shared clipboard helper copies through browser command without native bridge");


  phase = "shared browser navigation and model selection";
  await resizePhone(1440,900);
  assert.deepEqual(await js(phone, "Array.from(document.querySelectorAll('[data-activity-entries] button'), button => button.dataset.primarySpace)"), ["sessions", "studio"]);
  for (const entry of ["plugins", "tasks", "projects"]) {
    assert.equal(await js(phone, `document.querySelectorAll('[data-session-rail] [data-rail-${entry}]').length`), 1);
  }
  const navigationGeometry=await js(phone,"(() => {const edge=document.querySelector('[data-app-shell]').getBoundingClientRect().left;return [...document.querySelectorAll('.pudding-rail-toggle button')].map(button=>({kind:button.dataset.appHistory||button.dataset.primarySpace||'sidebar',left:button.getBoundingClientRect().left-edge,top:button.getBoundingClientRect().top})).sort((a,b)=>a.left-b.left)})()");
  assert.deepEqual(navigationGeometry.map(button=>button.kind),['sidebar','back','forward']);
  assert.ok(navigationGeometry.every(button=>Math.abs(button.top-navigationGeometry[0].top)<0.5),'browser top navigation controls stay aligned on one row');
  if (process.env.PUDDING_SMOKE_SCENARIO === "remote-navigation") {
    await click(phone,'[data-sidebar-toggle]');
    await waitFor(()=>js(phone,"!document.querySelector('[data-session-rail]')"),'tight navigation collapses the wide sidebar');
    await shot(phone,'navigation-tight-collapsed-1440px');
    await click(phone,'[data-sidebar-toggle]');
    await waitFor(()=>js(phone,"Boolean(document.querySelector('[data-session-rail]'))"),'tight navigation restores the wide sidebar');
    await click(phone,'[data-app-history=back]');
    await waitFor(()=>js(phone,`new URLSearchParams(location.search).get('session')!==${JSON.stringify(sessionID)} && Boolean(document.querySelector('.pudding-conversation'))`),'tight back button follows actual browser history');
    await click(phone,'[data-app-history=forward]');
    await waitFor(()=>js(phone,`document.querySelector('.pudding-conversation')?.dataset.sessionId===${JSON.stringify(sessionID)}`),'tight forward button restores the parent');
    await shot(phone,'navigation-tight-expanded-1440px');
    await resizePhone(375,812);
    await click(phone,'[data-sidebar-toggle]');
    await waitFor(()=>js(phone,"Boolean(document.querySelector('[data-session-rail-drawer]'))"),'tight navigation opens the narrow drawer');
    await shot(phone,'navigation-tight-drawer-375px');
    check('aligned navigation keeps sidebar/back/forward order and real controls work at 375px/1440px');
    assert.deepEqual(rendererErrors,[]);
    assert.deepEqual(cspErrors,[]);
    assert.deepEqual(disallowedRequests,[]);
    return;
  }
  await click(phone,'.pudding-conversation .pudding-composer-model-picker');
  await waitFor(()=>js(phone,"Boolean(document.querySelector('[data-model-option]') || document.querySelector('[data-model-catalog-open]'))"),"shared model switcher opened");
  if (await js(phone,"Boolean(document.querySelector('[data-model-catalog-open]'))")) await click(phone,'[data-model-catalog-open]');
  await waitFor(()=>js(phone,"Boolean(document.querySelector('[data-model-option=\"mock:alternate\"]'))"),"alternate model in public catalog");
  await click(phone,'[data-model-option="mock:alternate"]');
  await waitFor(async()=> (await api(`/sessions/${sessionID}`)).model==='alternate',"session PATCH saves the selected browser model");
  check("existing conversation selects and canonically saves a model without fetching provider secrets");
  await click(phone,'[data-rail-projects]');
  await waitFor(()=>js(phone,"Boolean(document.querySelector('[data-project-landing]'))"),"shared project landing in browser");
  await click(phone,`[data-projects-item="${project.id}"]`);
  await waitFor(()=>js(phone,`Boolean(document.querySelector('[data-project-detail="${project.id}"]'))`),"shared project detail");
  await shot(phone,"remote-projects");
  await click(phone,'[data-rail-tasks]');
  await waitFor(()=>js(phone,"document.body.innerText.includes('Scheduled tasks')"),"shared scheduled task page");
  await shot(phone,"remote-tasks");
  await click(phone,'[data-scheduled-task-create]');
  await waitFor(()=>js(phone,"Boolean(document.querySelector('#task-name'))"),'shared task creation form');
  await fill(phone,'#task-name','Remote scheduled task');
  await fill(phone,'#task-prompt','Browser scheduled task echo');
  await click(phone,'[role=dialog] [role=combobox][aria-label="Frequency"]');
  await clickText(phone,'After a delay','[role=option]');
  await click(phone,'[role=dialog] button[type=submit]');
  await waitFor(async()=> (await api('/scheduled-tasks')).tasks.some(task=>task.name==='Remote scheduled task'),'browser task creation reaches core');
  const scheduledTask=(await api('/scheduled-tasks')).tasks.find(task=>task.name==='Remote scheduled task');
  await waitFor(()=>js(phone,"document.body.innerText.includes('Run now') && !document.querySelector('[role=dialog]')"),'shared created task detail');
  await clickText(phone,'Edit task');
  await fill(phone,'#task-name','Remote task edited');
  await click(phone,'[role=dialog] button[type=submit]');
  await waitFor(async()=> (await api(`/scheduled-tasks/${scheduledTask.id}`)).name==='Remote task edited','browser task edit persists');
  await waitFor(()=>js(phone,"!document.querySelector('[role=dialog]')"),'task edit form closes');
  await clickText(phone,'Run now');
  await waitFor(async()=> (await api(`/scheduled-tasks/${scheduledTask.id}/runs`)).runs.some(run=>run.status==='completed'),'browser task manually executes canonical turn');
  check('shared browser task creation, revision-aware editing and manual execution persist in core');

  await click(phone,'[data-rail-plugins]');
  await waitFor(()=>js(phone,"Boolean(document.querySelector('[data-plugins-landing] [data-plugin-summary]'))"),"shared installed app summaries");
  await shot(phone,"remote-apps");
  await click(phone,`[data-session-item-id="${sessionID}"]`);
  await waitFor(()=>js(phone,`document.querySelector('[data-chat-pane-role=primary] .pudding-conversation')?.dataset.sessionId===${JSON.stringify(sessionID)}`),"return to parent before switching spaces");
  await click(phone,'[data-primary-space="studio"]');
  await waitFor(()=>js(phone,"Boolean(document.querySelector('[data-studio-list]'))"),"shared Studio navigation");
  await shot(phone,"remote-studio");
  await click(phone,'[data-studio-create]');
  await waitFor(()=>js(phone,"Boolean(document.querySelector('[data-page-create]'))"),"shared Studio creation page");
  await click(phone,'[data-page-create]');
  await waitFor(()=>js(phone,"Boolean(document.querySelector('[data-page] .pudding-crepe-content[contenteditable=true]'))"),"shared document editor created in HTTP browser");
  const documentID=await js(phone,"document.querySelector('[data-page]').dataset.page");
  await click(phone,'[data-page] .pudding-crepe-content[contenteditable=true]');
  phone.webContents.insertText('Remote document saved over HTTP.');
  await waitFor(async()=> (await api(`/studio/items/${documentID}/content`)).body.includes('Remote document saved over HTTP.'),"browser document edit reaches authoritative content");
  await shot(phone,"remote-document-editor");
  await click(phone,'[data-studio-create]');
  await waitFor(()=>js(phone,"Boolean(document.querySelector('[data-sheet-create]'))"),"return to shared Studio creation page");
  await click(phone,'[data-sheet-create]');
  await waitFor(()=>js(phone,"Boolean(document.querySelector('[data-native-sheet] [data-cell-input]'))"),"shared table created without secure-context UUID dependency");
  const tableID=await js(phone,"document.querySelector('[data-native-sheet]').dataset.nativeSheet");
  await fill(phone,'[data-native-sheet] [data-cell-input]','Remote table value');
  await click(phone,'[data-sheet-title]');
  await waitFor(async()=> JSON.stringify((await api(`/studio/items/${tableID}/content`)).body).includes('Remote table value'),"table operations persist from browser");
  await shot(phone,"remote-table-editor");
  check("shared Studio creates and edits canonical documents and tables in the HTTP browser");
  await click(phone,'[data-primary-space="sessions"]');
  await waitFor(()=>js(phone,`document.querySelector('[data-chat-pane-role=primary] .pudding-conversation')?.dataset.sessionId===${JSON.stringify(sessionID)}`),"activity rail restores the exact chat");
  await click(phone, '.pudding-workspace-focus-control button[aria-expanded=false]');
  await click(phone, '[data-workspace-fixed-tab=project] button');
  await waitFor(()=>js(phone,"Boolean(document.querySelector('.pudding-workspace-stage [data-project-tree]'))"),"shared authorized project file tree in workspace");
  await shot(phone,"remote-project-workspace");
  await waitFor(()=>js(phone,"[...document.querySelectorAll('[data-project-tree] button')].some(button=>button.textContent.trim()==='remote-note.txt')"),'authorized project file in shared tree');
  await clickText(phone,'remote-note.txt','[data-project-tree] button');
  await waitFor(()=>js(phone,"Boolean(document.querySelector('[data-project-document]:not([hidden]) .monaco-editor .view-lines'))"),'shared project source editor');
  await click(phone,'[data-project-document]:not([hidden]) .monaco-editor .view-line');
  await waitFor(()=>js(phone,"Boolean(document.activeElement?.closest('.monaco-editor'))"),'native mouse focuses the shared file editor');
  phone.webContents.insertText('Saved from shared browser project editor\n');
  await waitFor(()=>js(phone,"document.querySelector('[data-project-document]:not([hidden]) button[aria-label=\"Save file\"]')?.disabled===false"),'file edit marks shared buffer dirty');
  await click(phone,'[data-project-document]:not([hidden]) button[aria-label="Save file"]');
  await waitFor(()=>fs.readFileSync(path.join(projectRoot,'remote-note.txt'),'utf8').includes('Saved from shared browser project editor\n'),'browser file save writes authorized project resource');
  await shot(phone,'remote-project-file-editor');
  check('shared browser project tree, source editor and revision-aware save update the authorized file');

  await click(phone, '.pudding-workspace-focus-control button[aria-expanded=true]');
  await waitFor(()=>js(phone,"document.querySelector('.pudding-session-stage')?.dataset.workspacePresentation==='hidden'"),"project workspace closes");
  await resizePhone(375,812);
  check("all five shared navigation entries and the authorized project workspace remain usable in the browser");

  phase = "remote cancel and retry";
  await fill(phone, ".pudding-conversation textarea", "cancel probe ".repeat(100));
  await click(phone, ".pudding-conversation button[type=submit]");
  await waitFor(async () => (await api(`/sessions/${sessionID}`)).running, "running turn accepted before cancel");
  await waitFor(() => js(phone, "document.querySelector('button[aria-label=Stop]')?.disabled===false"), "shared cancel control actionable");
  await click(phone, 'button[aria-label="Stop"]');
  await waitFor(async () => (await api(`/sessions/${sessionID}/turns?limit=1`)).turns.some(turn => turn.status === "cancelled"), "canonical cancelled turn");
  const cancelled = (await api(`/sessions/${sessionID}/turns?limit=1`)).turns[0];
  // Only failed latest turns offer retry. Seed that known history shape in the disposable canonical DB.
  const seedFailed = `const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1]);try{db.prepare("UPDATE turns SET status='failed' WHERE id=?").run(process.argv[2])}finally{db.close()}`;
  await runFile(process.env.PUDDING_SMOKE_NODE_BIN || "node", ["-e", seedFailed, path.join(home, "data/pudding.db"), cancelled.id]);
  await phone.reload();
  await waitFor(() => js(phone, "Boolean(document.querySelector('button[aria-label=\"Retry turn\"]'))"), "HTTP failed-history retry button renders with browser UUID helper");
  check("HTTP cancel accepted; seeded failed canonical history renders retry UUID without secure-context API");

  phase = "shared long paste attachment";
  let pasteUploadStatus;
  phoneSession.webRequest.onCompleted({ urls: [`${lanURL}/d/*/api/sessions/draft/attachments`] }, details => { pasteUploadStatus = details.statusCode; });
  await js(phone, `(() => { const transfer=new DataTransfer(); transfer.setData('text/plain','remote paste '.repeat(400)); document.querySelector('.pudding-conversation textarea').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:transfer})); })()`);
  await waitFor(() => pasteUploadStatus === 200, "shared draft temp paste upload succeeds");
  await waitFor(() => js(phone, "document.body.innerText.includes('pasted-text-')"), "long paste attachment chip");
  await fill(phone, ".pudding-conversation textarea", "long paste attachment");
  await waitFor(() => js(phone, "!document.querySelector('.pudding-conversation button[type=submit]').disabled"), "uploaded long paste ready");
  await click(phone, ".pudding-conversation button[type=submit]");
  await waitFor(async () => (await api(`/sessions/${sessionID}/turns?limit=1`)).turns.some(turn => turn.status === "completed" && turn.messages.some(message => message.role === "user" && message.text.includes("long paste attachment"))), "canonical pasted attachment turn");
  const pastedMessage = (await api(`/sessions/${sessionID}/messages`)).messages.find(message => message.text.includes("long paste attachment") && message.role === "user");
  assert.ok(pastedMessage.parts.some(part => part.type === "attachment" && part.name.startsWith("pasted-text-")));
  phoneSession.webRequest.onCompleted(null);
  check("real shared long-paste event uploads temp/draft and adopts attachment into canonical session");

  phase = "canonical conversation search";
  const searchRequestOffset = remoteRequests.length;
  await click(phone, `[data-toolbar-session-menu="${sessionID}"]`);
  await click(phone, '[role=menuitem][data-session-menu-action=search]');
  // The menu opens search once its exit animation returns focus.
  const searchInput = '[role=search] input';
  await waitFor(() => js(phone, `Boolean(document.querySelector(${JSON.stringify(searchInput)}))`), "shared conversation search field opens");
  await fill(phone, searchInput, "remote source");
  await waitFor(() => remoteRequests.slice(searchRequestOffset).some(request => request.method === "POST" && request.pathname === `/api/sessions/${sessionID}/messages/search`), "canonical session search POST");
  await waitFor(() => js(phone, "CSS.highlights?.get('pudding-conversation-search-match-primary')?.size>0"), "canonical message search highlights");
  await click(phone, 'button[aria-label="Close conversation search"]');

  check("375px shared conversation search requests canonical session API and highlights matches");

  phase = "canonical user question and answer";
  const turns = (await api(`/sessions/${sessionID}/turns?limit=1`)).turns;
  const turn = turns[0];
  const requestID = `${turn.id}:question_call`;
  const parts = [{ type: "tool_use", id: "question_call", name: "builtin_request_user_input", args: { title: "Remote smoke question", type: "form", waitSeconds: 0, steps: [{ id: "answer", type: "text_input", title: "Smoke answer", required: true }] } }, { type: "tool_result", id: "question_call", name: "builtin_request_user_input", ok: true, content: JSON.stringify({ requestID, status: "timeout" }) }];
  // Seed a past question only in this disposable canonical database, as core's API test does.
  const seedQuestion = `const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync(process.argv[1]); try { const result=db.prepare("UPDATE messages SET text='',parts=? WHERE turn_id=? AND role='assistant'").run(process.argv[3],process.argv[2]); if(result.changes!==1) throw Error('Expected one canonical fixture message'); } finally { db.close(); }`;
  await runFile(process.env.PUDDING_SMOKE_NODE_BIN || "node", ["-e", seedQuestion, path.join(home, "data/pudding.db"), turn.id, JSON.stringify(parts)]);
  await phone.reload();
  await waitFor(() => js(phone, "[...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='Answer question')"), "canonical user tool result reopen action");
  await clickText(phone, "Answer question");
  await waitFor(() => js(phone, "document.body.innerText.includes('Smoke answer')"), "shared input flow question");
  await fill(phone, 'input[type="text"]', "real remote answer");
  await clickText(phone, "Send");
  await waitFor(async () => (await api(`/sessions/${sessionID}/input-requests/${encodeURIComponent(requestID)}`)).status === "answered", "canonical question answer accepted");
  assert.equal((await api(`/sessions/${sessionID}/messages`)).messages.filter(message => message.clientMessageID === `input-flow-${requestID}`).length, 1);
  check("canonical user tool question recovered and answered through session-scoped remote API once");
  await shot(phone, "remote-375px"); await shot(desktop, "desktop-remote-access");

  phase = "desktop revoke and re-pair";
  const unpairLabel = await js(desktop, "import('/src/i18n/index.ts').then(m=>m.translate('remote.revoke','en'))");
  await waitFor(() => js(desktop, `[...document.querySelectorAll('button')].some(button=>button.textContent.trim()===${JSON.stringify(unpairLabel)})`), "paired device revoke control");
  await shot(desktop, "settings-paired-devices");
  await clickText(desktop, unpairLabel);
  await waitFor(() => js(phone, "document.body.innerText.includes('Connect')"), "desktop revoke returns phone to pair gate");
  assert.equal((await api("/remote/access")).devices.length, 0);
  check("desktop revoke closes HTTP session access and clears authenticated phone view");
  await openIPPairing();
  await waitFor(() => js(desktop, "Boolean([...document.querySelectorAll('a')].find(a=>a.href.includes('/pair#code=')))"), "fresh pairing URL");
  await phone.loadURL(await js(desktop, "[...document.querySelectorAll('a')].find(a=>a.href.includes('/pair#code=')).href"));
  await waitFor(() => js(phone, "Boolean(document.querySelector('form input'))"), "fresh phone pairing form");
  await clickText(phone, "Connect");
  await waitFor(() => js(phone, "Boolean(document.querySelector('[data-app-shell] .pudding-draft-stage textarea'))"), "new grant authenticated");
  await click(desktop, '[data-remote-pair-dialog] [data-slot="dialog-close"]');
  check("HTTP browser re-pairs after revocation with a new canonical grant");

  phase = "production remote artifact";
  assert.ok(fs.existsSync(path.join(repo, "web/dist/remote/index.html")), "build production remote assets before this smoke");
  phoneSession.webRequest.onHeadersReceived({ urls: [`${lanURL}/d/${status.desktopID}/*`] }, (details, callback) => {
    if (details.resourceType === "mainFrame") productionCSP = Object.entries(details.responseHeaders || {}).find(([name]) => name.toLowerCase() === "content-security-policy")?.[1]?.[0] || "";
    callback({});
  });
  phoneSession.webRequest.onCompleted({ urls: [`${lanURL}/d/${status.desktopID}/assets/*`] }, details => productionAssets.push({ url: details.url, status: details.statusCode }));
  await phone.loadURL(`${lanURL}/d/${status.desktopID}/s/${sessionID}`);
  await waitFor(() => js(phone, "Boolean(document.querySelector('.pudding-conversation textarea')) && document.body.innerText.includes('real remote answer') && document.body.innerText.includes('pasted-text-')"), "production deep link renders canonical question/answer/attachment");
  assert.equal(await js(phone, "innerWidth"), 375);
  assert.equal(await js(phone, "document.querySelector('base').href"), `${lanURL}/d/${status.desktopID}/`);
  const entries = await js(phone, "({script: document.querySelector('script[type=module]').src, css: document.querySelector('link[rel=stylesheet]').href, styled: getComputedStyle(document.querySelector('[data-app-shell]')).display})");
  for (const url of [entries.script, entries.css]) assert.ok(url.startsWith(`${lanURL}/d/${status.desktopID}/assets/`));
  assert.equal(entries.styled, "flex");
  assert.ok(productionAssets.some(asset => asset.url === entries.script && asset.status === 200));
  assert.ok(productionAssets.some(asset => asset.url === entries.css && asset.status === 200));
  assert.match(productionCSP, /script-src 'self'/);
  assert.match(productionCSP, /base-uri 'self'/);
  assert.equal(await js(phone, `fetch(document.querySelector('a[href*="/attachments/"]').href, {credentials:'same-origin'}).then(async response => ({status:response.status, body:await response.text()})).then(result => result.status===200 && result.body.startsWith('remote paste '))`), true);
  assert.equal(new URL(desktop.webContents.getURL()).origin, viteURL);
  assert.deepEqual(cspErrors, []);
  await shot(phone, "remote-production-375px");
  await js(phone, "window.__remoteSmokeProductionComposer=document.querySelector('.pudding-conversation textarea')");
  await resizePhone(1440, 900);
  await waitFor(() => js(phone, "Boolean(document.querySelector('[data-session-rail]')) && !document.querySelector('[data-session-rail-drawer]')"), "production 1440px sidebar");
  assert.equal(await js(phone, `document.querySelector('.pudding-conversation').dataset.sessionId===${JSON.stringify(sessionID)} && document.querySelector('.pudding-conversation textarea')===window.__remoteSmokeProductionComposer && document.body.innerText.includes('real remote answer')`), true);
  await shot(phone, "remote-production-1440px");
  await resizePhone(375, 812);
  await waitFor(() => js(phone, "Boolean(document.querySelector('[data-sidebar-toggle]'))"), "production narrow navigation restored");
  assert.deepEqual(cspErrors, []);
  phoneSession.webRequest.onHeadersReceived(null); phoneSession.webRequest.onCompleted(null);
  check("production gateway index/JS/CSS/CSP and dynamic base render canonical question/attachment at 375px/1440px");

  phase = "active attachment isolation";
  // .html is served as text/plain; .xhtml exercises real HTML detection and document sandboxing.
  const activeHTML = "<!doctype html><title>Untrusted smoke attachment</title><p>Downloadable untrusted fixture</p><script>window.__puddingUntrustedExecuted=true;</script>";
  const uploaded = await js(phone, `(() => { const form=new FormData(); form.append('file',new File([${JSON.stringify(activeHTML)}],'active-smoke.xhtml',{type:'text/html'})); return fetch(${JSON.stringify(`/d/${status.desktopID}/api/sessions/${sessionID}/attachments`)},{method:'POST',credentials:'same-origin',body:form}).then(async response=>({status:response.status,attachment:await response.json()})); })()`);
  assert.equal(uploaded.status, 200);
  const attachmentURL = `${lanURL}/d/${status.desktopID}/api${uploaded.attachment.url}`;
  const coreDocument = await fetch(`${apiBase}${uploaded.attachment.url}`, {headers:{Authorization:`Bearer ${token}`}});
  activeAttachment.coreStatus = coreDocument.status;
  activeAttachment.coreType = coreDocument.headers.get('content-type');
  activeAttachment.coreCSP = coreDocument.headers.get('content-security-policy');
  activeAttachment.coreNosniff = coreDocument.headers.get('x-content-type-options');
  assert.equal(activeAttachment.coreStatus, 200); assert.match(activeAttachment.coreType, /^text\/html/);
  assert.match(activeAttachment.coreCSP, /sandbox/); assert.equal(activeAttachment.coreNosniff, 'nosniff');
  const downloaded = await js(phone, `fetch(${JSON.stringify(attachmentURL)},{credentials:'same-origin'}).then(async response=>({status:response.status,csp:response.headers.get('content-security-policy'),nosniff:response.headers.get('x-content-type-options'),body:await response.text()}))`);
  Object.assign(activeAttachment,{remoteCSP:downloaded.csp,remoteNosniff:downloaded.nosniff,downloadStatus:downloaded.status});
  assert.equal(downloaded.status, 200); assert.equal(downloaded.body, activeHTML);
  attachmentView = new BrowserWindow({width:375,height:812,useContentSize:true,show:false,webPreferences:{contextIsolation:true,nodeIntegration:false,session:phoneSession}});
  attachmentView.webContents.debugger.attach("1.3");
  await attachmentView.loadURL(attachmentURL);
  // DevTools reads the document's main-world state; Electron's ordinary injection is itself sandbox-blocked.
  const inspected = await attachmentView.webContents.debugger.sendCommand("Runtime.evaluate", { expression: "({executed:window.__puddingUntrustedExecuted===true,title:document.title})", returnByValue: true });
  assert.equal(inspected.exceptionDetails, undefined);
  assert.equal(inspected.result.value.title, "Untrusted smoke attachment");
  activeAttachment.executed = inspected.result.value.executed;
  assert.equal(activeAttachment.executed, false, "untrusted attachment script must not execute in the authorized origin");
  assert.equal(downloaded.csp, activeAttachment.coreCSP); assert.equal(downloaded.nosniff, activeAttachment.coreNosniff);
  attachmentView.webContents.debugger.detach(); attachmentView.destroy(); attachmentView=undefined;
  check("active HTML preserves core sandbox/nosniff, blocks script and remains downloadable in paired partition");

  await click(phone, "[data-remote-menu]");
  await waitFor(() => js(phone, "Boolean(document.querySelector('[data-remote-sign-out]'))"), "remote menu sign out");
  await click(phone, "[data-remote-sign-out]");
  await waitFor(() => js(phone, "document.body.innerText.includes('Connect')"), "remote logout returns pair gate");
  assert.equal((await api("/remote/access")).devices.length, 0);
  assert.deepEqual(rendererErrors, []);
  assert.deepEqual(disallowedRequests, [], "shared remote UI must issue only authorized business API routes");
  check("shared remote UI issues no unauthorized business API request before pairing or after authentication");
  check("logout revokes canonical grant and returns remote pairing gate");
}
async function finish(error) {
  if (finished) return; finished = true; clearTimeout(timeout);
  if (error) {
    console.error(`[remote-access-smoke] FAIL ${phase}`, error);
    for (const [name, owner] of [["phone", phone], ["desktop", desktop]]) if (owner && !owner.isDestroyed()) {
      await shot(owner, `${name}-failure`).catch(() => {});
      fs.writeFileSync(path.join(report, `${name}-failure.txt`), await js(owner, "document.body.innerText").catch(() => "renderer unavailable"));
    }
  }
  fs.writeFileSync(path.join(report, "result.json"), JSON.stringify({ passed: !error, phase, checks, rendererErrors, cspErrors, productionCSP, productionAssets, titleEvidence, sharedUIEvidence, childEvidence, viewportEvidence, clickWaits, clickEvidence, remoteRequests, disallowedRequests, pairingGateRequests, activeAttachment, error: error?.stack, platform: process.platform, executable: process.execPath, desktopURL: viteURL, home }, null, 2));
  if (attachmentView && !attachmentView.isDestroyed()) attachmentView.destroy();
  await controller?.stop().catch(() => {});
  await vite?.close().catch(() => {});
  daemon?.kill("SIGTERM");
  console.log(`[remote-access-smoke] report ${report}`);
  app.exit(error ? 1 : 0);
}
