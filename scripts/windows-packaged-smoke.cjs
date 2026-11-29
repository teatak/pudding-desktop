// Run from an interactive Windows session. Exercise the actual packaged main,
// preload, production web resources and bundled TypeScript launcher via CDP.
// No production testing IPC, Vite, external provider or installed-app mutation.
const assert = require("node:assert/strict");
const {spawn, execFileSync} = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const {assertPortAvailable} = require("./desktop-dev.cjs");

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(predicate, label, milliseconds = 30000) {
  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline) { const result = await predicate(); if (result) return result; await delay(100); }
  throw new Error(`Timed out: ${label}`);
}
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function connectCDP(url, errors) {
  const socket = new WebSocket(url);
  const pending = new Map(); let sequence = 0;
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
    const request = pending.get(message.id);
    if (request) { pending.delete(message.id); clearTimeout(request.timer); message.error ? request.reject(new Error(JSON.stringify(message.error))) : request.resolve(message.result); }
  });
  socket.addEventListener("close", () => {
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error("CDP disconnected")); }
    pending.clear();
  });
  await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, {once:true}); socket.addEventListener("error", reject, {once:true}); });
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timed out: ${method}`)); }, 30000);
    pending.set(id, {resolve, reject, timer}); socket.send(JSON.stringify({id, method, params}));
  });
  return {call, socket};
}

// Target only the visible main window. taskkill without /F would also close
// hidden top-level windows such as the tray host.
function postWindowClose(pid) {
  assert.ok(Number.isInteger(pid) && pid > 0, "packaged app PID");
  execFileSync("pwsh.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'
$handle = (Get-Process -Id ${pid}).MainWindowHandle
if ($handle -eq [IntPtr]::Zero) { throw 'Pudding main window handle is unavailable' }
Add-Type -Namespace PuddingSmoke -Name User32 -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);'
if (-not [PuddingSmoke.User32]::PostMessageW($handle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'WM_CLOSE was not posted' }`], {stdio:"inherit"});
}

function parseOptions(argv) {
  const flags = ["--keep-fixture", "--register-protocol"];
  const directories = argv.filter(arg => !arg.startsWith("--"));
  assert.ok(directories.length <= 1 && flags.every(flag => argv.filter(arg => arg === flag).length <= 1) &&
    argv.every(arg => !arg.startsWith("--") || flags.includes(arg)),
  "usage: windows-packaged-smoke.cjs [app-directory] [--keep-fixture] [--register-protocol]");
  return {appDir:path.resolve(directories[0] || "dist/windows-dev/win-unpacked"), keepFixture:argv.includes("--keep-fixture"),
    registerProtocol:argv.includes("--register-protocol")};
}

async function main() {
  assert.equal(process.platform, "win32");
  const {appDir, keepFixture, registerProtocol} = parseOptions(process.argv.slice(2));
  const profile = await require("./windows-package.cjs").packagedProfile(appDir);
  const executable = path.join(appDir, `${profile.name}.exe`);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-package-smoke-"));
  const reportDir = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-package-results-"));
  console.log(`Packaged smoke report: ${reportDir}`);
  const daemonPort = await freePort(), debugPort = await freePort(), inspectPort = await freePort();
  const daemonAddr = `127.0.0.1:${daemonPort}`, apiBase = `http://${daemonAddr}`;
  const runtimePaths = ["pwsh.exe", "git.exe"].map(executable => path.dirname(execFileSync("where.exe", [executable], {encoding:"utf8"}).trim().split(/\r?\n/)[0]));
  const env = {...process.env, PUDDING_HOME: home, PUDDING_ELECTRON_USER_DATA_DIR: path.join(home, "user-data"),
    PUDDING_DAEMON_ADDR: daemonAddr, PUDDING_DEV_REGISTER_OAUTH: "0", PUDDING_DISABLE_UPDATE_CHECK: "1", PUDDING_LOCALE: "zh-CN",
    // Deliberately remove development Node/Go/MSYS binaries from the app's PATH.
    PATH: [path.join(process.env.SystemRoot, "System32"), process.env.SystemRoot, ...runtimePaths].join(";")};
  for (const key of ["ELECTRON_RUN_AS_NODE", "PUDDING_DEV_URL", "PUDDING_API_BASE", "PUDDING_DAEMON_BIN", "PUDDING_DEV_LAUNCHER", "PUDDING_SMOKE_SCENARIO"]) delete env[key];
  // Only installer verification on a clean VM user lets the app register pudding:// for real.
  if (registerProtocol) delete env.PUDDING_DEV_REGISTER_OAUTH;
  const logPath = path.join(reportDir, "electron.log"), log = fs.openSync(logPath, "w");
  // Inspect the packaged identity/menu and request final app.quit(); no product test IPC.
  const child = spawn(executable, [`--remote-debugging-port=${debugPort}`, `--inspect=127.0.0.1:${inspectPort}`], {cwd: appDir, env, stdio:["ignore", log, log]});
  let exited = false, cdp, mainProcess, provider, failure;
  const exit = new Promise((resolve, reject) => { child.once("error", reject); child.once("exit", code => { exited = true; resolve(code); }); });
  const checks = [], errors = [], fixtureErrors = [], results = new Map();
  const check = label => { checks.push(label); console.log(`PASS ${label}`); };
  try {
    const page = await waitFor(async () => {
      assert.equal(exited, false, "packaged app exited before renderer startup");
      let response; try { response = await fetch(`http://127.0.0.1:${debugPort}/json/list`); } catch { return false; }
      const pages = await response.json();
      return pages.find(page => page.type === "page" && page.url.startsWith(apiBase + "/"));
    }, "packaged renderer");
    const url = new URL(apiBase + "/"), token = fs.readFileSync(path.join(home, "daemon.token"), "utf8").trim();
    assert.ok(token);
    cdp = await connectCDP(page.webSocketDebuggerUrl, errors);
    await cdp.call("Runtime.enable");
    const js = async expression => {
      const result = await cdp.call("Runtime.evaluate", {expression, returnByValue:true, awaitPromise:true});
      assert.equal(result.exceptionDetails, undefined, JSON.stringify(result.exceptionDetails));
      return result.result.value;
    };
    const api = async (route, method = "GET", body) => {
      const response = await fetch(apiBase + route, {method, headers:{Authorization:`Bearer ${token}`, "Content-Type":"application/json"}, body:body === undefined ? undefined : JSON.stringify(body)});
      const raw = await response.text(); assert.ok(response.ok, `${method} ${route}: ${response.status} ${raw}`); return raw ? JSON.parse(raw) : undefined;
    };
    await waitFor(() => js("document.querySelectorAll('[data-windows-titlebar] [data-application-menu]').length >= 4"), "native Windows titlebar and packaged preload");
    assert.equal(await js("document.documentElement.dataset.shell"), "electron-windows");
    assert.equal(await js("sessionStorage.getItem('pudding.apiBase')"), apiBase);
    assert.equal(await js("typeof window.require"), "undefined");
    const resources = await js("performance.getEntriesByType('resource').map(resource => resource.name)");
    assert.ok(resources.some(resource => resource.startsWith(apiBase + "/assets/")));
    assert.ok(resources.every(resource => !/\/(?:src|@vite)\//.test(resource)));
    assert.equal((await js("window.puddingElectronDesktop.getUpdateState()")).status, "unavailable");
    check("actual packaged main/preload, production assets and Windows menu; Node isolation, no Vite or update network");

    const inspector = await waitFor(async () => {
      try { return (await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json()).find(target => target.webSocketDebuggerUrl); }
      catch { return false; }
    }, "packaged main-process inspector");
    mainProcess = await connectCDP(inspector.webSocketDebuggerUrl, []);
    const about = await mainProcess.call("Runtime.evaluate", {expression: `(() => {
      const {app, Menu} = process.mainModule.require('electron');
      const item = Menu.getApplicationMenu().getMenuItemById('about');
      return {packaged:app.isPackaged, name:app.getName(), version:app.getVersion(), label:item.label, role:item.role};
    })()`, returnByValue:true});
    assert.equal(about.exceptionDetails, undefined);
    const {readAsarJson} = require("app-builder-lib/out/asar/asar.js");
    const metadata = await readAsarJson(path.join(appDir, "resources", "app.asar"), "package.json");
    assert.deepEqual(about.result.value, {packaged:true, name:profile.name, version:metadata.version, label:`关于 ${profile.name}`, role:"about"});
    assert.equal(await js("window.puddingElectronDesktop.getAppVersion()"), metadata.version);
    const aboutURL = new URL(url); aboutURL.searchParams.set("view", "settings"); aboutURL.searchParams.set("section", "about");
    await cdp.call("Page.navigate", {url:aboutURL.toString()});
    await waitFor(() => js(`(() => {
      const row = [...document.querySelectorAll('[data-settings-page="about"] dt')].find(el => el.textContent === '应用版本');
      return row?.nextElementSibling?.textContent === ${JSON.stringify(metadata.version)};
    })()`), "packaged About settings displays the App version");
    const aboutScreenshot = await cdp.call("Page.captureScreenshot", {format:"png"});
    fs.writeFileSync(path.join(reportDir, "packaged-about.png"), Buffer.from(aboutScreenshot.data, "base64"));
    check(`packaged 关于 ${profile.name} menu and About settings agree with app.asar version ${metadata.version}`);

    const projectRoot = path.join(home, "中文 & TypeScript"); fs.mkdirSync(projectRoot);
    fs.writeFileSync(path.join(projectRoot, "tsconfig.json"), '{"compilerOptions":{"strict":true},"include":["*.ts"]}');
    fs.writeFileSync(path.join(projectRoot, "main.ts"), 'export function target(): number { return 1 }\nexport const use = target()\nexport const broken: string = 1\n');
    const project = await api("/projects", "POST", {name:"Packaged acceptance", rootDirs:[projectRoot]});
    const calls = [
      {name:"builtin_code_definition", args:{scope:"project", path:"main.ts", line:2, column:20}, count:"locationCount"},
      {name:"builtin_code_diagnostics", args:{scope:"project", paths:["main.ts"], severity:["error"]}, count:"diagnosticCount"},
    ];
    provider = http.createServer(async (request, response) => {
      try {
        let raw = ""; for await (const chunk of request) raw += chunk;
        const body = JSON.parse(raw);
        const send = (delta, finish) => response.write(`data: ${JSON.stringify({choices:[{index:0,delta,finish_reason:finish}]})}\n\n`);
        response.writeHead(200, {"Content-Type":"text/event-stream"});
        const toolResults = body.messages.filter(message => message.role === "tool");
        if (toolResults.length) { for (const result of toolResults) results.set(result.tool_call_id, JSON.parse(result.content)); send({content:"PACKAGED_LOCAL_OK"}, "stop"); }
        else if (body.tools?.some(tool => tool.function.name === "builtin_code_diagnostics")) {
          send({tool_calls:calls.map((call, index) => ({index, id:`packaged-${index}`, type:"function", function:{name:call.name,arguments:JSON.stringify(call.args)}}))}, "tool_calls");
        } else send({content:"Packaged acceptance"}, "stop");
        response.end("data: [DONE]\n\n");
      } catch (error) { fixtureErrors.push(error.message); response.destroy(error); }
    });
    await new Promise(resolve => provider.listen(0, "127.0.0.1", resolve));
    await api("/providers", "POST", {id:"packaged-local", displayName:"Packaged local fixture", protocol:"openai-compatible", baseURL:`http://127.0.0.1:${provider.address().port}/v1`, apiKey:"fixture", models:[{id:"packaged",contextWindow:64000,capabilities:{tools:true},limits:{maxOutputTokens:4096}}]});
    const conversation = await api("/sessions", "POST", {title:"Packaged acceptance", provider:"packaged-local", model:"packaged", projectID:project.id, approvalMode:"auto"});
    await api(`/sessions/${conversation.id}`, "PATCH", {activeMode:"code", modeLease:"session"});
    const submitted = await api(`/sessions/${conversation.id}/submit`, "POST", {clientMessageID:"packaged-ts-acceptance", parts:[{type:"text",text:"Verify bundled TypeScript"}]});
    await waitFor(async () => {
      assert.deepEqual(fixtureErrors, []);
      const turn = await api(`/sessions/${conversation.id}/turns/${submitted.turnID}`);
      assert.notEqual(turn.status, "failed", JSON.stringify(turn)); return turn.status === "completed";
    }, "packaged TypeScript tools", 90000);
    for (const [index, call] of calls.entries()) {
      const result = results.get(`packaged-${index}`); assert.ok(result?.ok && result[call.count] >= 1, `${call.name}: ${JSON.stringify(result)}`);
      assert.equal(result.language, "typescript");
    }
    fs.writeFileSync(path.join(reportDir, "language-results.json"), JSON.stringify(Object.fromEntries(results), null, 2));
    check("bundled Electron runs TypeScript definition/diagnostics in Chinese and ampersand paths with no system Node on PATH");
    url.searchParams.set("session", conversation.id);
    await cdp.call("Page.navigate", {url:url.toString()});
    // document.body is null until the navigated page has parsed its body.
    await waitFor(() => js("document.body?.innerText.includes('PACKAGED_LOCAL_OK')"), "canonical transcript in production renderer");
    const screenshot = await cdp.call("Page.captureScreenshot", {format:"png"});
    fs.writeFileSync(path.join(reportDir, "packaged-window.png"), Buffer.from(screenshot.data, "base64"));
    assert.deepEqual(errors, []);
    check("canonical tool results and assistant message render from packaged frontend; screenshot captured");
    // The caption close button and Alt+F4 both deliver WM_CLOSE to the main window.
    postWindowClose(child.pid);
    await waitFor(() => js("document.visibilityState === 'hidden'"), "closed window hides to the tray");
    await delay(1500);
    assert.equal(exited, false, "closing the window must not quit Pudding");
    await api(`/sessions/${conversation.id}/turns/${submitted.turnID}`);
    assert.doesNotMatch(fs.readFileSync(logPath, "utf8"), /tray icon not found/);
    check("window close keeps packaged Pudding and its daemon running with a tray icon");
    const second = spawn(executable, [], {cwd: appDir, env, stdio:"ignore"});
    assert.equal(await new Promise((resolve, reject) => { second.once("error", reject); second.once("exit", resolve); }), 0);
    await waitFor(() => js("document.visibilityState === 'visible'"), "second launch restores the hidden window");
    check("launching Pudding again restores the window from the tray");
    const identity = await mainProcess.call("Runtime.evaluate", {expression: "JSON.stringify({name:process.mainModule.require('electron').app.getName(),userData:process.mainModule.require('electron').app.getPath('userData'),home:process.env.PUDDING_HOME})", returnByValue: true});
    assert.equal(identity.exceptionDetails, undefined);
    assert.deepEqual(JSON.parse(identity.result.value), {name: profile.name, userData: path.join(home, "user-data"), home});
    check("running packaged identity and Electron/daemon data paths match the isolated build profile");
    await mainProcess.call("Runtime.evaluate", {expression:"process.mainModule.require('electron').app.quit()"});
    // Node keeps an inspected process alive until its debugger disconnects.
    mainProcess.socket.close();
    await waitFor(() => exited, "packaged app quit");
    assert.equal(await exit, 0);
    await assertPortAvailable(daemonPort); await assertPortAvailable(debugPort); await assertPortAvailable(inspectPort);
    check("app quit exits packaged Electron and releases managed daemon/CDP ports");
  } catch (error) { failure = error; }
  finally {
    cdp?.socket.close();
    mainProcess?.socket.close();
    if (provider) { provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve)); }
    if (!exited) { child.kill(); await waitFor(() => exited, "own failed test process cleanup"); }
    fs.closeSync(log);
    await assertPortAvailable(daemonPort);
    fs.writeFileSync(path.join(reportDir, "result.json"), JSON.stringify({passed:!failure, checks, errors, error:failure?.stack, daemonAddr, fixtureHome:home}, null, 2));
    // Installer verification owns cleanup when it must compare data after uninstall.
    // Otherwise only the fixture allocated by this invocation is removed.
    if (!keepFixture) fs.rmSync(home, {recursive:true});
  }
  if (failure) throw failure;
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = {parseOptions, connectCDP, freePort, waitFor};
