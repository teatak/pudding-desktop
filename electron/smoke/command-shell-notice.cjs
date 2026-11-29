// Compiled product Composer + transcript in source Electron, with disposable
// data and a mocked runtime/installer. Build with build-command-shell-fixture.cjs.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { app, BrowserWindow } = require("electron");
const repo = path.resolve(__dirname, "../..");
const output = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-command-shell-"));
app.setPath("userData", path.join(output, "user-data"));
let window;
const errors = [], checks = [];
function stage(name) {
  fs.writeFileSync(path.join(output, "progress.json"), JSON.stringify({ stage: name, checks, errors }));
  console.log("Command shell stage: " + name);
}
const js = source => window.webContents.executeJavaScript(source, true);
async function waitFor(source, label) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    assert.deepEqual(errors, [], "renderer errors");
    if (await js(source)) { checks.push(label); stage(label); return; }
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  throw new Error("Timed out: " + label);
}
async function run() {
  stage("starting compiled product fixture");
  const executable = path.join(repo, process.platform === "win32" ? "web/node_modules/electron/dist/electron.exe" : "web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron");
  assert.equal(process.execPath.toLowerCase(), executable.toLowerCase(), "use source Electron from this checkout");
  const fixtureDir = path.resolve(process.env.PUDDING_SMOKE_FIXTURE_DIR || path.join(repo, "dist/qa/command-shell"));
  for (const identity of JSON.parse(fs.readFileSync(path.join(fixtureDir, "fixture-identity.json"), "utf8"))) {
    assert.equal(crypto.createHash("sha256").update(fs.readFileSync(path.join(repo, identity.file))).digest("hex"), identity.sha256, "rebuild the fixture after changing " + identity.file);
  }
  window = new BrowserWindow({ width: 820, height: 650, show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  window.showInactive();
  window.webContents.on("console-message", details => { if (details.level === "error") errors.push(details.message); });
  await window.loadFile(path.join(fixtureDir, "index.html"));
  stage("fixture page loaded");
  await waitFor('!!document.querySelector("textarea")', "real composer loaded");
  assert.equal(await js("window.fixture.shellQueries"), 0, "chat mode does not proactively check PowerShell");
  assert.equal(await js('!!document.querySelector("[data-command-shell-notice]")'), false);
  await js("window.fixture.failure()");
  await waitFor('document.querySelectorAll("[data-command-shell-notice]").length===1 && !!document.querySelector("#transcript details")', "canonical missing-shell failure shows notice with all tool details collapsed");
  assert.equal(await js('document.querySelectorAll("#transcript details[open]").length'), 0);
  await js("window.fixture.clear()");
  await waitFor('!document.querySelector("[data-command-shell-notice]")', "ordinary chat has no notice once failure history is cleared");
  await js("window.fixture.mode('code')");
  await waitFor('document.querySelectorAll("[data-command-shell-notice]").length===1', "Code mode displays one notice before executing commands");
  const geometry = await js(`(()=>{const n=document.querySelector('[data-command-shell-notice]'),t=document.querySelector('textarea');return {noticeBottom:n.getBoundingClientRect().bottom,inputTop:t.getBoundingClientRect().top,inForm:!!n.closest('form'),inDetails:!!n.closest('details')}})()`);
  assert.ok(geometry.noticeBottom <= geometry.inputTop, "notice is above the input");
  assert.equal(geometry.inForm, true); assert.equal(geometry.inDetails, false);
  await js("window.fixture.mode('chat'); window.fixture.failure()");
  await waitFor('!!document.querySelector("#transcript details")', "failed command stays collapsed");
  assert.equal(await js('document.querySelectorAll("#transcript details[open]").length'), 0);
  assert.equal(await js('document.querySelectorAll("[data-command-shell-notice]").length'), 1);
  const button = await js("(()=>{const r=document.querySelector('[data-command-shell-notice] button').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()");
  for (const type of ["mouseMove", "mouseDown", "mouseUp"]) window.webContents.sendInputEvent({ type, ...button, button: "left", clickCount: 1 });
  await waitFor("window.fixture.installCalls===1 && document.querySelector('[data-command-shell-notice]').textContent.includes('开始安装')", "installation action and progress remain visible");
  assert.equal(await js("window.fixture.submitted"), 0, "install button never submits a chat");
  await js("window.fixture.installed()");
  await waitFor('!document.querySelector("[data-command-shell-notice]")', "daemon confirmation hides the notice without replaying the command");
  await js("window.fixture.runtime('missing')");
  await waitFor('!!document.querySelector("[data-command-shell-notice]")', "notice returns when the daemon reports PowerShell missing again");
  assert.equal(await js("document.querySelector('[data-command-shell-notice]').textContent.includes('开始安装')"), false, "completed installation must not leave stale progress in the next missing-runtime notice");
  await js("(async()=>{window.fixture.clear(); await window.fixture.runtime('installed'); window.fixture.missing(); window.fixture.mode('code')})()");
  await waitFor('!!document.querySelector("[data-command-shell-notice]")', "entering Code mode rechecks even a recently cached installed status");
  await js("window.fixture.install(false); document.querySelector('[data-command-shell-notice] button').click()");
  await waitFor("document.querySelector('[data-command-shell-notice]').textContent.includes('无法启动安装')", "installer launch failure remains visible above the input");
  await js("window.fixture.runtime('installed')");
  await waitFor('!document.querySelector("[data-command-shell-notice]")', "installation failure clears after a confirmed successful manual installation");
  await js("window.fixture.runtime('missing')");
  await waitFor('!!document.querySelector("[data-command-shell-notice]")', "a new missing-runtime notice is displayed after a previous installation failure");
  assert.equal(await js("document.querySelector('[data-command-shell-notice]').textContent.includes('无法启动安装')"), false, "old launch failures must not contaminate a later missing-runtime notice");
  await js("window.fixture.mode('chat')");
  await js("(async()=>{window.fixture.clear(); await window.fixture.runtime('missing'); window.fixture.shell('electron-mac')})()");
  await waitFor('!document.querySelector("[data-command-shell-notice]")', "Mac never displays the Windows notice");
  await js("window.fixture.shell('')");
  assert.equal(await js('!!document.querySelector("[data-command-shell-notice]")'), false, "remote browsers do not display the installer");
  await js("window.fixture.shell('electron-windows'); window.fixture.clear(); window.fixture.liveFailure()");
  await waitFor('!!document.querySelector("[data-command-shell-notice]")', "live missing-shell failure shows notice in chat mode");
  window.setContentSize(380, 600);
  await waitFor('Math.abs(innerWidth-380)<=1', "narrow viewport loaded with native DPI rounding");
  assert.equal(await js('document.documentElement.scrollWidth>innerWidth'), false, "no horizontal overflow");
  fs.writeFileSync(path.join(output, "notice.png"), (await window.webContents.capturePage()).toPNG());
  assert.equal(await js("window.fixture.submitted"), 0);
}
app.whenReady().then(async () => {
  const watchdog = setTimeout(() => { stage("fixture timed out"); app.exit(1); }, 180000);
  let error;
  try { await run(); } catch (cause) { error = cause; console.error(cause); }
  finally {
    if (error && window && !window.isDestroyed()) fs.writeFileSync(path.join(output, "failure.png"), (await window.webContents.capturePage()).toPNG());
    fs.writeFileSync(path.join(output, "result.json"), JSON.stringify({ passed: !error, platform: process.platform, arch: process.arch, shell: "electron-windows", mockedRuntime: true, checks, error: error?.message, errors }, null, 2));
    if (window && !window.isDestroyed()) window.destroy();
    clearTimeout(watchdog); console.log("Command shell notice report: " + output); app.exit(error ? 1 : 0);
  }
});
