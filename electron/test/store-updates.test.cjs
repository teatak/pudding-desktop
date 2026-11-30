const assert = require("node:assert/strict");
const test = require("node:test");
const { EventEmitter } = require("node:events");
const { UpdateManager } = require("../update-manager.cjs");
const { createStoreUpdates, storeProductURL, storeUpdateDialogOptions } = require("../windows-store-updates.cjs");
const { compilerConfiguration } = require("../../scripts/build-windows-store-query.cjs");

function fixture() {
  const updater = new EventEmitter();
  updater.checkForUpdates = updater.downloadUpdate = updater.quitAndInstall = () => assert.fail("Store must never use self-updater");
  const results = [], errors = [], timers = [], opened = [], operations = [];
  let answer = true, failure = null, checks = 0, silentDownloads = 0;
  const manager = new UpdateManager({
    updater, isPackaged: true, receivePreviewUpdates: true,
    store: { check: async () => { checks++; if (failure) throw failure; return answer; }, open: async () => opened.push(storeProductURL),
      downloadSilent: async () => { silentDownloads++; return "requires-user"; },
      download: async progress => { operations.push("download"); progress(37); return "completed"; },
      install: async installing => { operations.push("install"); installing(); return "completed"; } },
    onInteractiveResult: async result => results.push(result), onError: error => errors.push(error.message),
    beforeInstall: () => assert.fail("Store must not stop services"),
    setTimeoutFn: (callback, delay) => { const timer = { callback, delay, unref() {} }; timers.push(timer); return timer; },
    clearTimeoutFn: () => {},
  });
  return { manager, updater, results, errors, timers, opened, operations, checks: () => checks, silentDownloads: () => silentDownloads, answer: value => answer = value, fail: error => failure = error };
}

test("Store queries reuse startup/six-hour schedule and report availability without prompts", async () => {
  const f = fixture();
  f.manager.start();
  assert.equal(f.timers[0].delay, 15000);
  await f.timers[0].callback();
  assert.equal(f.manager.getState().source, "store");
  assert.equal(f.manager.getState().status, "available");
  assert.equal(f.manager.getState().version, "");
  assert.equal(f.manager.getState().receivePreviewUpdates, false);
  assert.equal(f.timers[1].delay, 6 * 60 * 60 * 1000);
  assert.deepEqual(f.results, []);
  assert.equal(f.silentDownloads(), 1);
  assert.deepEqual(f.operations, [], "a silent refusal cannot trigger the interactive download or installation");
  assert.equal(f.updater.listenerCount("error"), 0);
  f.answer(false);
  await f.timers[1].callback();
  assert.equal(f.manager.getState().status, "idle");
  assert.equal(f.checks(), 2);
  assert.equal(f.silentDownloads(), 1);
});

test("manual Store checks refresh cached availability and distinguish available/current/error", async () => {
  const f = fixture();
  await f.manager.check(true);
  f.answer(false);
  await f.manager.check(true);
  f.fail(new Error("offline"));
  assert.equal(await f.manager.check(true), false);
  assert.deepEqual(f.results, [{ kind: "store-available" }, { kind: "store-up-to-date" }, { kind: "error", error: "offline" }]);
  assert.equal(f.manager.getState().status, "idle");
  assert.deepEqual(f.opened, []);
});

test("background Store failure is silent and cannot claim up to date", async () => {
  const f = fixture();
  f.fail(new Error("no package identity"));
  assert.equal(await f.manager.check(false), false);
  assert.deepEqual(f.results, []);
  assert.deepEqual(f.errors, ["no package identity"]);
});

test("stopping during a Store query cannot launch a late download or dialog", async () => {
  const f = fixture(); let finish;
  f.manager.store.check = () => new Promise(resolve => finish = resolve);
  const pending = f.manager.check(true);
  f.manager.stop(); finish(true); await pending;
  assert.equal(f.silentDownloads(), 0);
  assert.deepEqual(f.operations, []);
  assert.deepEqual(f.results, []);
});

test("a Store download finishing during quit cannot show installation UI or an error dialog", async () => {
  for (const fail of [false, true]) {
    const f = fixture(); let finish, progress;
    f.manager.store.downloadSilent = report => { progress = report; return new Promise((resolve, reject) => { finish = () => fail ? reject(new Error("offline")) : resolve("completed"); }); };
    const pending = f.manager.check(true); await new Promise(resolve => setImmediate(resolve));
    f.manager.stop(); const before = f.manager.getState();
    progress(100); finish(); await pending;
    assert.deepEqual(f.manager.getState(), before);
    assert.deepEqual(f.results, []);
    assert.deepEqual(f.operations, []);
  }
});

test("manual check joins an in-flight background query and returns one prompt", async () => {
  let complete, checks = 0;
  const results = [];
  const manager = new UpdateManager({ isPackaged: true,
    store: { check: () => { checks++; return new Promise(resolve => complete = resolve); }, downloadSilent: async () => "requires-user" },
    onInteractiveResult: result => results.push(result) });
  const background = manager.check(false), manual = manager.check(true);
  complete(true);
  await Promise.all([background, manual]);
  assert.equal(checks, 1);
  assert.deepEqual(results, [{ kind: "store-available" }]);
});

test("Store polling refreshes the pending package silently and waits for an explicit install", async () => {
  const f = fixture(), progress = [], downloads = [];
  let offer = "1.2.0.0";
  f.manager.onStateChange = state => progress.push(state);
  f.manager.store.downloadSilent = async report => { downloads.push(offer); report(37); report(100); return "completed"; };
  f.manager.start();
  await f.timers[0].callback();
  assert.equal(f.manager.getState().status, "downloaded");
  offer = "1.3.0.0";
  await f.timers[1].callback();
  assert.deepEqual(downloads, ["1.2.0.0", "1.3.0.0"]);
  assert.equal(f.manager.getState().status, "downloaded");
  assert.equal(f.manager.getState().percent, 100);
  assert.equal(f.manager.getState().downloadMode, "automatic");
  assert.ok(progress.filter(state => ["available", "downloading", "downloaded"].includes(state.status)).every(state => state.downloadMode === "automatic"));
  assert.ok(progress.some(state => state.status === "downloading" && state.percent === 37));
  assert.deepEqual(f.operations, []);
  assert.deepEqual(f.results, []);
  assert.deepEqual(f.opened, []);
  f.manager.stop();
  assert.deepEqual(f.operations, [], "ordinary shutdown does not initiate Store installation");
  assert.equal(await f.manager.install(), true);
  assert.deepEqual(f.operations, ["install"]);
});

for (const interactive of [false, true]) test(`Store download presentation follows its initiating check (interactive=${interactive})`, async () => {
  const f = fixture(), states = []; let finish;
  f.manager.onStateChange = state => states.push(state);
  f.manager.store.downloadSilent = report => { report(37); return new Promise(resolve => finish = resolve); };
  const pending = f.manager.check(interactive);
  await new Promise(resolve => setImmediate(resolve));
  const mode = interactive ? "manual" : "automatic";
  assert.equal(f.manager.getState().percent, 37);
  assert.equal(f.manager.getState().downloadMode, mode);
  assert.equal(await f.manager.check(true), false);
  assert.equal(f.manager.getState().downloadMode, mode);
  finish("completed"); await pending;
  assert.ok(states.filter(state => ["available", "downloading", "downloaded"].includes(state.status)).every(state => state.downloadMode === mode));
  assert.deepEqual(f.operations, [], "presentation mode must not select the consent transport");
});

test("a failed silent Store download retries on the next six-hour check, not immediately", async () => {
  const f = fixture(); let attempts = 0;
  f.manager.store.downloadSilent = async () => {
    if (++attempts === 1) throw new Error("offline");
    return "completed";
  };
  f.manager.start();
  await f.timers[0].callback();
  assert.equal(attempts, 1);
  assert.equal(f.manager.getState().status, "available");
  assert.equal(f.timers.length, 2);
  assert.equal(f.timers[1].delay, 6 * 60 * 60 * 1000);
  await f.timers[1].callback();
  assert.equal(attempts, 2);
  assert.equal(f.manager.getState().status, "downloaded");
  assert.deepEqual(f.results, []);
  assert.deepEqual(f.operations, []);
  assert.deepEqual(f.opened, []);
  f.manager.stop();
});

test("cancellation, policy refusal and errors keep silent Store downloads manually retryable", async () => {
  for (const result of ["canceled", "requires-user", new Error("network changed")]) {
    const f = fixture();
    f.manager.store.downloadSilent = async () => { if (result instanceof Error) throw result; return result; };
    await f.manager.check(false);
    assert.equal(f.manager.getState().status, "available");
    assert.equal(f.manager.getState().downloadMode, null);
    assert.deepEqual(f.results, []);
    assert.deepEqual(f.operations, []);
    assert.deepEqual(f.opened, []);
    assert.deepEqual(f.errors, result instanceof Error ? [result.message] : []);
    assert.equal(await f.manager.download(), true);
    assert.equal(f.manager.getState().status, "downloaded");
    assert.equal(f.manager.getState().downloadMode, "manual");
    assert.deepEqual(f.operations, ["download"]);
  }
});

test("a Store offer withdrawn during silent download clears the action without claiming a download", async () => {
  const f = fixture();
  f.manager.store.downloadSilent = async () => "no-update";
  await f.manager.check(false);
  assert.equal(f.manager.getState().status, "idle");
  assert.equal(f.manager.getState().percent, null);
  assert.deepEqual(f.operations, []);
  assert.deepEqual(f.results, []);
});

test("manual Store download errors are visible and cannot accept a silent-policy result", async () => {
  const f = fixture(); await f.manager.check(false);
  f.manager.store.download = async () => "requires-user";
  assert.equal(await f.manager.download(), false);
  assert.equal(f.manager.getState().status, "available");
  assert.equal(f.results.at(-1).kind, "store-download-error");
});

test("Store downloads in app and requires a separate install action, never the self-updater", async () => {
  const f = fixture();
  await f.manager.check(false);
  assert.equal(await f.manager.download(), true);
  assert.equal(f.manager.getState().status, "downloaded");
  assert.deepEqual(f.operations, ["download"]);
  assert.deepEqual(f.opened, []);
  assert.equal(await f.manager.install(), true);
  assert.deepEqual(f.operations, ["download", "install"]);
  assert.equal(f.manager.getState().status, "installing");
  assert.throws(() => f.manager.setReceivePreviewUpdates(true), /preview/);
});

test("explicit Store handoff is separate from download and installation", async () => {
  const f = fixture();
  await f.manager.check(false);
  assert.equal(await f.manager.openStore(), true);
  assert.deepEqual(f.opened, [storeProductURL]);
  assert.deepEqual(f.operations, []);
});

test("checks and repeated actions cannot overwrite an active Store download", async () => {
  const f = fixture(); let finish;
  f.manager.store.download = progress => {
    f.operations.push("download");
    progress(100);
    return new Promise(resolve => finish = resolve);
  };
  await f.manager.check(false);
  const pending = f.manager.download();
  assert.equal(f.manager.getState().status, "downloading");
  assert.equal(await f.manager.download(), false);
  assert.equal(await f.manager.check(true), false);
  assert.equal(await f.manager.openStore(), false);
  assert.equal(f.checks(), 1);
  finish("completed"); await pending;
  const ready = f.manager.getState();
  assert.equal(ready.status, "downloaded");
  // Store can refuse background transfers even for a package already downloaded
  // with consent. Its Install action still queries the current offer.
  const attempts = f.silentDownloads();
  assert.equal(await f.manager.check(false), false);
  assert.equal(f.silentDownloads(), attempts + 1);
  assert.equal(f.checks(), 1);
  assert.deepEqual(f.manager.getState(), ready);
  assert.deepEqual(f.operations, ["download"]);
  assert.deepEqual(f.results, []);
});

for (const result of [true, false, new Error("query offline")]) test(`a stale Store query cannot restart or erase a failed manual retry (${result})`, async () => {
  const f = fixture(); let finish;
  await f.manager.check(false);
  const silentAttempts = f.silentDownloads();
  f.manager.store.check = () => new Promise((resolve, reject) => {
    finish = () => result instanceof Error ? reject(result) : resolve(result);
  });
  f.manager.store.download = async () => { throw new Error("download offline"); };
  const query = f.manager.check(false);
  assert.equal(await f.manager.download(), false);
  const failed = f.manager.getState();
  finish();
  assert.equal(await query, false);
  assert.deepEqual(f.manager.getState(), failed);
  assert.equal(failed.status, "available");
  assert.equal(failed.downloadMode, null);
  assert.equal(f.silentDownloads(), silentAttempts, "one manual retry cannot trigger another automatic attempt");
  assert.deepEqual(f.results, [{ kind: "store-download-error", error: "download offline" }]);
});

test("canceled or failed Store installs remain retryable, with no automatic handoff", async () => {
  const f = fixture(); await f.manager.check(false); await f.manager.download();
  f.manager.store.install = async () => "canceled";
  assert.equal(await f.manager.install(), false);
  assert.equal(f.manager.getState().status, "downloaded");
  assert.deepEqual(f.results, []);
  f.manager.store.install = async () => { throw new Error("Store rejected installation"); };
  assert.equal(await f.manager.install(), false);
  assert.equal(f.manager.getState().status, "downloaded");
  assert.equal(f.results.at(-1).kind, "store-install-error");
  assert.deepEqual(f.opened, []);
});

test("concurrent installs share one operation and cannot hand off to Store", async () => {
  const f = fixture(); await f.manager.check(false); await f.manager.download();
  let finish, installs = 0;
  f.manager.store.install = () => { installs++; return new Promise(resolve => finish = resolve); };
  const a = f.manager.install(), b = f.manager.install();
  assert.equal(f.manager.getState().status, "preparing");
  assert.equal(await f.manager.openStore(), false);
  assert.equal(await f.manager.check(false), false);
  finish("canceled"); await Promise.all([a,b]); assert.equal(installs, 1);
});

test("helper output is validated; launch/timeouts and invalid JSON cannot report current", async () => {
  for (const available of [true, false]) {
    const store = createStoreUpdates({ helperPath: "helper.exe", execute: (file, args, options, callback) => {
      assert.equal(file, "helper.exe"); assert.deepEqual(args, []);
      assert.equal(options.windowsHide, true); assert.equal(options.timeout, 30000);
      callback(null, JSON.stringify({available}), "");
    } });
    assert.equal(await store.check(), available);
  }
  for (const output of ["", "not json", "{}", '{"available":"false"}']) {
    const store = createStoreUpdates({ helperPath: "helper.exe", execute: (_, __, ___, cb) => cb(null, output, "") });
    await assert.rejects(store.check());
  }
  const store = createStoreUpdates({ helperPath: "helper.exe", execute: (_, __, ___, cb) => cb(new Error("timeout"), "", "WinRT failed") });
  await assert.rejects(store.check(), /WinRT failed/);
});

test("Store prompt and failure messages are localized and retain a handoff action", () => {
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    for (const kind of ["store-available", "store-up-to-date", "error", "unavailable"]) {
      const options = storeUpdateDialogOptions({ kind }, locale);
      assert.equal(options.buttons.length, kind === "store-available" ? 3 : 2);
      assert.match(options.buttons[1], /Microsoft Store/);
      assert.equal(options.defaultId, 0);
      assert.notEqual(options.message, "updatesStoreCurrentMessage");
    }
    const error = storeUpdateDialogOptions({ kind: "store-open-error", error: "blocked" }, locale);
    assert.equal(error.buttons.length, 1);
    assert.equal(error.detail, "blocked");
  }
});

test("Store helper builds AnyCPU against built-in Windows metadata, without PowerShell or SDK", () => {
  const config = compilerConfiguration("C:\\Windows", "C:\\temp\\query.exe", "C:\\Windows\\System.Runtime.dll");
  assert.match(config.compiler, /Framework64.*csc.exe$/);
  assert.ok(config.args.includes("/platform:anycpu"));
  assert.ok(config.args.some(value => value.includes("Windows.Services.winmd")));
  assert.equal(config.args.some(value => /powershell|pwsh|Windows Kits/i.test(value)), false);
});

test("an older background availability query cannot overwrite a download started meanwhile", async () => {
  for (const failQuery of [false, true]) {
    const f = fixture(); await f.manager.check(false);
    let finishQuery;
    f.manager.store.check = () => new Promise((resolve, reject) => finishQuery = () => failQuery ? reject(new Error('offline')) : resolve(false));
    const query = f.manager.check(false);
    await f.manager.download();
    finishQuery(); await query;
    assert.equal(f.manager.getState().status, 'downloaded');
  }
});
