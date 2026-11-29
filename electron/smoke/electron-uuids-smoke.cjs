// node electron/smoke/electron-uuids-smoke.cjs
// Tests a private copy of the current source Electron; never installs it or
// changes the release app, development runtime, or system privacy settings.
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

if (process.env.PUDDING_UUID_SMOKE_CHILD) {
  runElectron().catch((error) => { console.error(error); require("electron").app.exit(1); });
} else {
  runSmoke().catch((error) => { console.error(error); process.exitCode = 1; });
}

async function runSmoke() {
  assert.equal(process.platform, "darwin", "this smoke requires macOS");
  const { executableUUID, isolateElectronUUIDs, verifyElectronUUIDs } = require("../../packaging/macos/electron-uuids.cjs");
  const root = path.resolve(__dirname, "../..");
  const sourceExecutable = require(path.join(root, "web/node_modules/electron"));
  const sourceApp = path.resolve(sourceExecutable, "../../..");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-uuid-smoke-"));
  const appPath = path.join(temp, "Electron.app");
  const original = fs.readFileSync(sourceExecutable);
  try {
    fs.cpSync(sourceApp, appPath, { recursive: true, verbatimSymlinks: true, mode: fs.constants.COPYFILE_FICLONE });
    const helpers = fs.readdirSync(path.join(appPath, "Contents/Frameworks"))
      .filter((name) => name.endsWith(".app"))
      .map((name) => path.join(appPath, "Contents/Frameworks", name)).sort();
    for (const [index, bundle] of [appPath, ...helpers].entries()) {
      const plist = path.join(bundle, "Contents/Info.plist");
      execFileSync("plutil", ["-replace", "CFBundleIdentifier", "-string", `com.teatak.pudding.uuid-smoke.app${index}`, plist]);
      // Electron Builder fills this key for the raw SDK's Helper bundles.
      execFileSync("plutil", ["-replace", "CFBundleExecutable", "-string", path.basename(bundle, ".app"), plist]);
    }
    assert.throws(() => verifyElectronUUIDs(appPath), /ENOENT/, "unmodified packaging lacks isolation");
    const records = isolateElectronUUIDs(appPath);
    assert.equal(records.length, helpers.length + 1);
    const originals = new Set(records.map((record) => record.sourceUUID));
    assert.ok(records.every((record) => !originals.has(record.uuid)));
    assert.deepEqual(isolateElectronUUIDs(appPath), records, "hook is repeatable");
    for (const record of records) {
      const upstream = fs.readFileSync(path.join(sourceApp, record.relativePath));
      const rewritten = fs.readFileSync(record.executable);
      const uuid = executableUUID(rewritten);
      Buffer.from(record.sourceUUID, "hex").copy(rewritten, uuid.offset);
      assert.deepEqual(rewritten, upstream, "only LC_UUID changes before signing");
    }
    // The raw SDK includes frameworks needing a full inside-out signing pass,
    // just as in Electron Builder. This temporary fixture uses no certificate.
    await require("@electron/osx-sign").signAsync({
      app: appPath, platform: "darwin", identity: "-", identityValidation: false,
      preAutoEntitlements: false, preEmbedProvisioningProfile: false,
      optionsForFile: () => ({ entitlements: path.join(root, "packaging/macos/entitlements.plist"), hardenedRuntime: true, timestamp: "none" }),
    });
    execFileSync("codesign", ["--verify", "--deep", "--strict", appPath], { stdio: "pipe" });
    assert.deepEqual(verifyElectronUUIDs(appPath), records, "signing preserves all isolated UUIDs");
    for (const record of records) {
      const reported = execFileSync("xcrun", ["dwarfdump", "--uuid", record.executable], { encoding: "utf8" });
      assert.ok(reported.replaceAll("-", "").toLowerCase().includes(record.uuid));
    }
    const environment = { ...process.env, PUDDING_UUID_SMOKE_CHILD: "1", PUDDING_UUID_SMOKE_HOME: path.join(temp, "user-data") };
    delete environment.ELECTRON_RUN_AS_NODE;
    const launched = spawnSync(path.join(appPath, "Contents/MacOS/Electron"), [__filename], {
      env: environment, encoding: "utf8", timeout: 45_000,
    });
    assert.equal(launched.status, 0, `${launched.error || ""}\n${launched.stdout}\n${launched.stderr}`);
    assert.match(launched.stdout, /PASS main, renderer and utility processes/);
    assert.deepEqual(fs.readFileSync(sourceExecutable), original, "source Electron remains untouched");
    console.log(`PASS ${records.length} isolated executable UUIDs, native UUID inspection, signing, main/renderer/utility launch; source runtime unchanged`);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

async function runElectron() {
  const { app, BrowserWindow, utilityProcess } = require("electron");
  app.setName("Pudding UUID Smoke");
  app.setPath("userData", process.env.PUDDING_UUID_SMOKE_HOME);
  await app.whenReady();
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await window.loadURL("data:text/html,<title>UUID smoke</title><p id='result'>Renderer ready</p>");
  assert.equal(await window.webContents.executeJavaScript("document.querySelector('#result').textContent"), "Renderer ready");
  const utilityScript = path.join(process.env.PUDDING_UUID_SMOKE_HOME, "utility.cjs");
  fs.mkdirSync(path.dirname(utilityScript), { recursive: true });
  fs.writeFileSync(utilityScript, "process.parentPort.postMessage('Utility ready');\n");
  await new Promise((resolve, reject) => {
    const child = utilityProcess.fork(utilityScript);
    const timer = setTimeout(() => { child.kill(); reject(new Error("utility timed out")); }, 10_000);
    child.once("message", (message) => {
      clearTimeout(timer);
      child.kill();
      if (message === "Utility ready") resolve(); else reject(new Error(`unexpected utility result: ${message}`));
    });
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error(`utility exited before ready: ${code}`)); });
  });
  console.log("PASS main, renderer and utility processes");
  window.destroy();
  app.quit();
}
