const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");

const { createPowerShellInstaller, powerShellInstallGuideURL } = require("../powershell-installer.cjs");

const env = { ComSpec: "C:\\Windows\\System32\\cmd.exe", LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local" };
const winget = "C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\winget.exe";

test("runs winget in a visible console that stays open for the result", async () => {
  const calls = [], opened = [];
  const install = createPowerShellInstaller({
    env, fileExists: (file) => file === winget, openExternal: async (url) => opened.push(url), platform: "win32", spawn: spawnRecorder(calls),
  });

  assert.deepEqual(await install(), { method: "winget" });
  assert.deepEqual(calls, [{
    command: env.ComSpec,
    args: ["/d", "/k", winget, "install", "--id", "Microsoft.PowerShell", "--exact", "--source", "winget"],
    options: { cwd: undefined, detached: true, stdio: "ignore", windowsHide: false },
  }]);
  assert.deepEqual(opened, []);
});

test("opens the official guide when winget is unavailable", async () => {
  const calls = [], opened = [];
  const install = createPowerShellInstaller({
    env, fileExists: () => false, openExternal: async (url) => opened.push(url), platform: "win32", spawn: spawnRecorder(calls),
  });

  assert.deepEqual(await install(), { method: "guide" });
  assert.deepEqual(opened, [powerShellInstallGuideURL]);
  assert.deepEqual(calls, []);
});

test("does nothing outside Windows", async () => {
  const calls = [], opened = [];
  const install = createPowerShellInstaller({
    env, fileExists: () => true, openExternal: async (url) => opened.push(url), platform: "darwin", spawn: spawnRecorder(calls),
  });

  assert.equal(await install(), false);
  assert.deepEqual([calls, opened], [[], []]);
});

function spawnRecorder(calls) {
  return (command, args, options) => {
    calls.push({ command, args, options });
    const child = new EventEmitter();
    child.unref = () => {};
    queueMicrotask(() => child.emit("spawn"));
    return child;
  };
}
