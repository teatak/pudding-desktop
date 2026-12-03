const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const {buildProfile} = require("../runtime-profile.cjs");

const main = fs.readFileSync(path.join(__dirname, "..", "main.cjs"), "utf8");
const schemeDeclaration = main.match(/^const oauthReturnScheme = .+;$/m)[0];
const registration = main.slice(main.indexOf("function registerOAuthReturnProtocol()"), main.indexOf("function captureOAuthReturnArgs("));

function register({ packaged, platform, env = {}, channel = packaged ? "release" : "dev" }) {
  const calls = [];
  vm.runInNewContext(`${schemeDeclaration}\n${registration}\nregisterOAuthReturnProtocol();`, {
    app: { isPackaged: packaged, setAsDefaultProtocolClient: (...args) => { calls.push(args); return true; } },
    process: { platform, defaultApp: !packaged, env, execPath: "/electron", argv: ["/electron", "/repo/electron/main.cjs"] },
    path,
    runtimeProfile: buildProfile(channel),
    repoRoot: "/repo",
    console: { info() {}, warn() {} },
  });
  return calls;
}

test("direct macOS development and smoke launches cannot claim the release protocol", () => {
  assert.deepEqual(register({ packaged: false, platform: "darwin" }), []);
  assert.deepEqual(register({ packaged: false, platform: "darwin", env: { PUDDING_OAUTH_RETURN_SCHEME: "pudding" } }), []);
});

test("packaged macOS release always registers pudding", () => {
  assert.deepEqual(register({ packaged: true, platform: "darwin", env: { PUDDING_OAUTH_RETURN_SCHEME: "pudding-dev" } }), [["pudding"]]);
});

test("development registration on other platforms stays isolated from release", () => {
  const calls = register({ packaged: false, platform: "win32" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "pudding-dev");
  assert.equal(calls[0][1], "/electron");
  assert.deepEqual(Array.from(calls[0][2]), [path.resolve("/repo/electron/main.cjs")]);
});

test("packaged Windows development registers only its development protocol", () => {
  assert.deepEqual(register({packaged: true, platform: "win32", channel: "dev"}), [["pudding-dev"]]);
});

test("explicitly isolated source and packaged QA cannot replace an existing protocol handler", () => {
  assert.deepEqual(register({ packaged: false, platform: "win32", env: { PUDDING_DEV_REGISTER_OAUTH: "0" } }), []);
  assert.deepEqual(register({ packaged: true, platform: "win32", env: { PUDDING_DEV_REGISTER_OAUTH: "0" } }), []);
  assert.deepEqual(register({ packaged: true, platform: "win32" }), [["pudding"]]);
});

test("Codex and plugin returns activate the initiating desktop and deliver distinct events once it is ready", () => {
  const handlers = main.slice(main.indexOf("function handleOAuthReturnURL("), main.indexOf("function bindWindowState("));
  for (const [platform, oauthReturnScheme] of [["darwin", "pudding-dev"], ["win32", "pudding"]]) {
    const calls = [];
    const window = {};
    const startup = { state: "starting" };
    const context = {
      URL, oauthReturnScheme, startup, pendingOAuthReturnURLs: [], process: { platform },
      app: { focus: options => { assert.equal(options.steal, true); calls.push("activate"); } },
      getMainWindow: () => window,
      showMainWindow: target => { assert.equal(target, window); calls.push("focus"); },
      broadcastToTrustedRenderers: (event, payload) => calls.push([event, { ...payload }]),
    };
    vm.runInNewContext(handlers, context);
    const other = oauthReturnScheme === "pudding" ? "pudding-dev" : "pudding";
    assert.equal(context.handleOAuthReturnURL(`${other}://oauth/return/codex`), false);
    assert.equal(context.handleOAuthReturnURL(`${oauthReturnScheme}://oauth/return/codex`), true);
    assert.deepEqual(calls, []);
    startup.state = "ready";
    context.flushPendingOAuthReturnURLs();
    const focus = platform === "darwin" ? ["activate", "focus"] : ["focus"];
    assert.deepEqual(calls.splice(0), [...focus, ["pudding:oauth:connected", { kind: "codex" }]]);
    assert.equal(context.handleOAuthReturnURL(`${oauthReturnScheme}://oauth/connected/gmail`), true);
    assert.deepEqual(calls, ["focus", ["pudding:oauth:connected", {
      kind: "plugin", provider: "gmail", ticket: "", state: "", error: "",
    }]]);
  }
});
