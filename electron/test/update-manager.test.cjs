const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { UpdateManager, hasUpdateFeed, updateSimulationOptions } = require("../update-manager.cjs");

const flushAsync = () => new Promise((resolve) => setImmediate(resolve));

class FakeUpdater extends EventEmitter {
  constructor() {
    super();
    this.checks = 0;
    this.downloads = 0;
    this.installs = 0;
    this.feed = null;
    this.checkResult = null;
    this.downloadResult = [];
    this._channel = null;
    this.allowDowngrade = false;
  }

  get channel() {
    return this._channel;
  }

  set channel(value) {
    this._channel = value;
    this.allowDowngrade = true;
  }

  async checkForUpdates() {
    this.checks += 1;
    return this.checkResult;
  }

  async downloadUpdate() {
    this.downloads += 1;
    return this.downloadResult;
  }

  quitAndInstall(...options) {
    this.installs += 1;
    this.installOptions = options;
  }

  setFeedURL(feed) {
    this.feed = feed;
  }
}

test("schedules the first check and repeats every six hours", async () => {
  const updater = new FakeUpdater();
  const timers = [];
  const manager = new UpdateManager({
    updater,
    isPackaged: true,
    setTimeoutFn: (callback, delay) => {
      const timer = { callback, delay, unref() {} };
      timers.push(timer);
      return timer;
    },
    clearTimeoutFn: () => {},
  });

  manager.start();
  assert.equal(timers[0].delay, 15_000);
  await timers[0].callback();
  assert.equal(updater.checks, 1);
  assert.equal(timers[1].delay, 6 * 60 * 60 * 1_000);
});

function pollingFixture(options = {}) {
  const active = new Set();
  const manager = new UpdateManager({ updater: new FakeUpdater(), isPackaged: true, ...options,
    setTimeoutFn: (callback, delay) => {
      const timer = { callback, delay, unref() {} };
      active.add(timer);
      return timer;
    },
    clearTimeoutFn: timer => active.delete(timer),
  });
  return { manager, active, fire(timer) { active.delete(timer); return timer.callback(); } };
}

for (const fails of [false, true]) {
  test(`a ${fails ? 'failed' : 'completed'} check from before stop/start cannot add a second polling chain`, async () => {
    const f = pollingFixture();
    let finish;
    f.manager.check = () => new Promise((resolve, reject) => { finish = () => fails ? reject(new Error('offline')) : resolve(); });
    f.manager.start();
    const oldCheck = f.fire(f.manager.timer);
    const checked = fails ? assert.rejects(oldCheck, /offline/) : oldCheck;
    f.manager.stop(); f.manager.start();
    const current = f.manager.timer;
    finish(); await checked;
    assert.deepEqual([...f.active], [current]);
    assert.equal(f.manager.timer, current);
    f.manager.stop();
    assert.equal(f.active.size, 0, 'stop removes the only live timer');
  });
}

test('already queued canceled timers cannot check, clear new timers, or resurrect polling', async () => {
  const f = pollingFixture();
  let checks = 0;
  f.manager.check = async () => { checks++; };
  f.manager.start();
  const canceled = [];
  for (let i = 0; i < 3; i++) {
    canceled.push(f.manager.timer);
    f.manager.stop(); f.manager.start();
  }
  const current = f.manager.timer;
  for (const timer of canceled) await f.fire(timer);
  assert.equal(checks, 0);
  assert.equal(f.manager.timer, current);
  assert.deepEqual([...f.active], [current]);
  await f.fire(current);
  assert.equal(checks, 1);
  assert.equal(f.active.size, 1);
  const last = f.manager.timer;
  f.manager.stop(); await f.fire(last);
  assert.equal(checks, 1);
  assert.equal(f.manager.timer, null);
  assert.equal(f.active.size, 0);
});

test("background checks stay silent while interactive checks report their result", async () => {
  const updater = new FakeUpdater();
  const results = [];
  const manager = new UpdateManager({
    updater,
    isPackaged: true,
    onInteractiveResult: async (result) => results.push(result),
  });

  await manager.check(false);
  updater.emit("update-not-available");
  assert.deepEqual(results, []);

  await manager.check(true);
  updater.emit("update-not-available");
  assert.deepEqual(results, [{ kind: "up-to-date" }]);
});

test("an interactive check downloads immediately but only an explicit install stops services", async () => {
  const updater = new FakeUpdater();
  const results = [];
  const states = [];
  const calls = [];
  const manager = new UpdateManager({
    updater,
    isPackaged: true,
    beforeInstall: async () => calls.push("stop-services"),
    onInteractiveResult: async (result) => results.push(result),
    onStateChange: (state) => states.push(state),
  });
  updater.downloadUpdate = async () => {
    updater.downloads += 1;
    updater.emit("download-progress", { percent: 42.4 });
    updater.emit("update-downloaded", { version: "1.2.0" });
    return [];
  };

  await manager.check(true);
  assert.equal(updater.autoDownload, false);
  updater.emit("update-available", { version: "1.2.0" });
  await flushAsync();

  assert.deepEqual(results, []);
  assert.equal(updater.downloads, 1);
  assert.equal(states.at(-1).status, "downloaded");
  assert.equal(states.at(-1).percent, 100);
  assert.equal(updater.autoInstallOnAppQuit, true);
  assert.equal(updater.installs, 0);
  assert.deepEqual(calls, []);

  assert.equal(await manager.install(), true);
  assert.deepEqual(calls, ["stop-services"]);
  assert.equal(updater.installs, 1);
  assert.deepEqual(updater.installOptions, [false, true]);
  assert.equal(states.at(-1).status, "installing");
});

test("a background check downloads silently and leaves restart pending in the UI", async () => {
  const updater = new FakeUpdater();
  const results = [];
  const manager = new UpdateManager({
    updater,
    isPackaged: true,
    onInteractiveResult: result => results.push(result),
    beforeInstall: () => assert.fail("background download must not stop services"),
  });
  updater.checkForUpdates = async () => {
    updater.checks++;
    updater.emit("update-available", { version: "1.2.0" });
  };
  updater.downloadUpdate = async () => {
    updater.downloads++;
    updater.emit("update-downloaded", { version: "1.2.0" });
    return [];
  };

  await manager.check(false);
  await flushAsync();

  assert.deepEqual(results, []);
  assert.equal(updater.downloads, 1);
  assert.equal(updater.installs, 0);
  assert.equal(await manager.check(false), true);
  assert.equal(updater.checks, 2);
  assert.equal(updater.downloads, 1);
  manager.stop();
  assert.equal(updater.installs, 0, "stopping polling does not install or quit");
  assert.deepEqual(manager.getState(), {
    status: "downloaded",
    source: "self",
    receivePreviewUpdates: false,
    version: "1.2.0",
    percent: 100,
    downloadMode: "automatic",
  });
});

test("macOS polling replaces a staged release only when the feed offers a newer version", async () => {
  const updater = new FakeUpdater(), nativeUpdater = new EventEmitter();
  const queries = [], downloads = [], errors = [], states = [];
  let offer = "1.2.0-beta.9";
  updater.checkForUpdates = async () => {
    queries.push(offer);
    if (offer instanceof Error) {
      updater.emit("error", offer);
      throw offer;
    }
    updater.emit(offer ? "update-available" : "update-not-available", { version: offer });
  };
  updater.downloadUpdate = async () => {
    downloads.push(offer);
    updater.emit("update-downloaded", { version: offer });
  };
  const { manager, fire } = pollingFixture({ updater, nativeUpdater, receivePreviewUpdates: true,
    onError: error => errors.push(error), onStateChange: state => states.push(state) });
  manager.start();
  await fire(manager.timer);
  nativeUpdater.emit("update-downloaded");
  const ready = manager.getState();
  assert.equal(ready.status, "downloaded");
  const stateCount = states.length;
  const offline = new Error("feed offline");
  for (const nextOffer of [offer, "1.2.0-beta.8", null, offline]) {
    offer = nextOffer;
    await fire(manager.timer);
    assert.deepEqual(manager.getState(), ready);
  }
  assert.ok(states.slice(stateCount).every(state => state.status === "downloaded" && state.version === ready.version));
  assert.deepEqual(errors, [offline]);

  offer = "1.2.0-beta.10";
  await fire(manager.timer);
  assert.deepEqual(queries, ["1.2.0-beta.9", "1.2.0-beta.9", "1.2.0-beta.8", null, offline, offer]);
  assert.deepEqual(downloads, ["1.2.0-beta.9", offer]);
  assert.equal(manager.getState().status, "downloading");
  assert.equal(await manager.install(), false);
  nativeUpdater.emit("update-downloaded");
  assert.equal(manager.getState().version, offer);
  assert.equal(manager.getState().status, "downloaded");
  assert.equal(updater.installs, 0);
  assert.equal(await manager.install(), true);
  assert.equal(updater.installs, 1);
});

test("an explicit restart takes precedence over a pending feed refresh", async () => {
  const updater = new FakeUpdater();
  const manager = new UpdateManager({ updater, isPackaged: true });
  updater.emit("update-downloaded", { version: "1.2.0" });
  let finish;
  updater.checkForUpdates = () => new Promise(resolve => {
    finish = () => { updater.emit("update-available", { version: "1.3.0" }); resolve(); };
  });
  const refresh = manager.check(false);
  await flushAsync();
  const install = manager.install();
  finish();
  await refresh;
  assert.equal(await install, true);
  assert.equal(updater.downloads, 0);
  assert.equal(updater.installs, 1);
  assert.equal(manager.getState().status, "installing");
});

test("a blocked restart keeps the downloaded update and permits a later retry", async () => {
  const updater = new FakeUpdater();
  let allowClose = false;
  const errors = [];
  const manager = new UpdateManager({
    updater,
    isPackaged: true,
    beforeInstall: async () => allowClose,
    onError: error => errors.push(error),
  });
  updater.emit("update-downloaded", { version: "1.2.0" });
  const downloaded = manager.getState();
  assert.equal(await manager.install(), false);
  assert.equal(updater.installs, 0);
  assert.deepEqual(manager.getState(), downloaded);
  assert.deepEqual(errors, []);
  allowClose = true;
  assert.equal(await manager.install(), true);
  assert.equal(updater.installs, 1);
});

test("a later background check replaces an available update with the newest version", async () => {
  const updater = new FakeUpdater();
  updater.downloadUpdate = async () => { updater.downloads++; throw new Error("download offline"); };
  const timers = [];
  const manager = new UpdateManager({
    updater,
    isPackaged: true,
    setTimeoutFn: (callback, delay) => {
      const timer = { callback, delay, unref() {} };
      timers.push(timer);
      return timer;
    },
    clearTimeoutFn: () => {},
  });

  manager.start();
  await timers[0].callback();
  updater.emit("update-available", { version: "1.2.0" });
  await flushAsync();

  assert.equal(timers[1].delay, 6 * 60 * 60 * 1_000);
  await timers[1].callback();
  updater.emit("update-available", { version: "1.3.0" });
  await flushAsync();

  assert.equal(updater.checks, 2);
  assert.equal(updater.downloads, 2);
  assert.deepEqual(manager.getState(), {
    status: "available",
    source: "self",
    receivePreviewUpdates: false,
    version: "1.3.0",
    percent: null,
    downloadMode: null,
  });
});

test("a failed background refresh keeps the available update", async () => {
  const updater = new FakeUpdater();
  const errors = [];
  const states = [];
  const manager = new UpdateManager({
    updater,
    isPackaged: true,
    onError: (error) => errors.push(error.message),
    onStateChange: (state) => states.push(state),
  });

  manager.setState({ status: "available", version: "1.2.0", percent: null });
  const stateCountBeforeRefresh = states.length;
  updater.checkForUpdates = async () => {
    updater.checks += 1;
    const error = new Error("offline");
    updater.emit("error", error);
    throw error;
  };

  assert.equal(await manager.check(false), false);
  assert.deepEqual(errors, ["offline"]);
  assert.equal(states.length, stateCountBeforeRefresh);
  assert.deepEqual(manager.getState(), {
    status: "available",
    source: "self",
    receivePreviewUpdates: false,
    version: "1.2.0",
    percent: null,
    downloadMode: null,
  });
});

test("a failed replacement download stays quiet and permits manual retry of the new version", async () => {
  const updater = new FakeUpdater();
  const results = [], errors = [];
  const manager = new UpdateManager({
    updater,
    isPackaged: true,
    onInteractiveResult: result => results.push(result),
    onError: error => errors.push(error.message),
  });
  updater.checkForUpdates = async () => updater.emit("update-available", { version: "1.2.0" });
  updater.downloadUpdate = async () => {
    updater.downloads++;
    const error = new Error("download offline");
    updater.emit("error", error);
    throw error;
  };

  updater.emit("update-downloaded", { version: "1.1.0" });
  await manager.check(false);
  await flushAsync();

  assert.equal(updater.downloads, 1);
  assert.equal(manager.getState().status, "available");
  assert.equal(manager.getState().version, "1.2.0");
  assert.deepEqual(results, []);
  assert.deepEqual(errors, ["download offline"]);
  assert.equal(manager.getState().downloadMode, null, "failed automatic downloads must expose the retry action");
  assert.equal(await manager.download(), false);
  assert.equal(updater.downloads, 2);
  assert.deepEqual(results, [{ kind: "error", error: "download offline" }]);
  updater.downloadUpdate = async () => { updater.downloads++; updater.emit("update-downloaded", { version: "1.2.0" }); };
  assert.equal(await manager.check(true), true);
  assert.equal(manager.getState().status, "downloaded");
  assert.equal(manager.getState().downloadMode, "manual");
  assert.equal(updater.installs, 0);
});

test("Mac staging failure after the download event remains quiet and retryable in the background", async () => {
  const updater = new FakeUpdater(), results = [], errors = [];
  const manager = new UpdateManager({ updater, isPackaged: true,
    onInteractiveResult: value => results.push(value), onError: error => errors.push(error.message) });
  updater.downloadUpdate = async () => {
    updater.emit("update-downloaded", { version: "1.2.0" });
    const error = new Error("native staging failed");
    updater.emit("error", error);
    throw error;
  };
  updater.emit("update-available", { version: "1.2.0" });
  await flushAsync();
  assert.equal(manager.getState().status, "available");
  assert.equal(manager.getState().version, "1.2.0");
  assert.deepEqual(errors, ["native staging failed"]);
  assert.deepEqual(results, []);
  assert.equal(updater.installs, 0);
});

test("packaged builds without an update feed stay idle and explain manual upgrades", async (context) => {
  const resourcesPath = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-update-config-"));
  context.after(() => fs.rmSync(resourcesPath, { recursive: true }));
  const updater = new FakeUpdater();
  const results = [];
  const manager = new UpdateManager({
    updater,
    isPackaged: true,
    disabled: !hasUpdateFeed("", resourcesPath),
    onInteractiveResult: async (result) => results.push(result),
    setTimeoutFn: () => assert.fail("an unconfigured build must not schedule update checks"),
  });

  manager.start();
  assert.equal(manager.getState().status, "unavailable");
  assert.equal(await manager.check(false), false);
  assert.deepEqual(results, []);
  assert.equal(await manager.check(true), false);
  assert.deepEqual(results, [{ kind: "unavailable" }]);
  assert.equal(updater.checks, 0);
  assert.equal(updater.listenerCount("error"), 0);
});

test("packaged config or an explicit test feed enables update checks", async (context) => {
  const resourcesPath = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-update-config-"));
  context.after(() => fs.rmSync(resourcesPath, { recursive: true }));
  assert.equal(hasUpdateFeed("", resourcesPath), false);
  assert.equal(hasUpdateFeed("http://127.0.0.1:8099", resourcesPath), true);
  fs.writeFileSync(path.join(resourcesPath, "app-update.yml"), "provider: github\nowner: teatak\nrepo: pudding\n");
  assert.equal(hasUpdateFeed("", resourcesPath), true);
  const updater = new FakeUpdater();
  const manager = new UpdateManager({ updater, isPackaged: true, disabled: !hasUpdateFeed("", resourcesPath) });
  assert.equal(manager.getState().status, "idle");
  assert.equal(await manager.check(false), true);
  assert.equal(updater.checks, 1);
});

test("development builds explain why update checks are unavailable", async () => {
  const results = [];
  const manager = new UpdateManager({
    updater: new FakeUpdater(),
    isPackaged: false,
    onInteractiveResult: async (result) => results.push(result),
  });

  assert.equal(await manager.check(true), false);
  assert.deepEqual(results, [{ kind: "development" }]);
});

test("the existing development flag selects the native update UI and is ignored in packaged apps", () => {
  for (const platform of ["darwin", "win32"]) {
    const env = { PUDDING_UPDATE_TEST_STATE: "available" };
    assert.deepEqual(updateSimulationOptions({ isPackaged: true, platform, env }), {});
    assert.deepEqual(updateSimulationOptions({ isPackaged: false, platform, env: {} }), {});
    assert.deepEqual(updateSimulationOptions({ isPackaged: false, platform, env: { PUDDING_UPDATE_TEST_STATE: "unknown" } }), {});
    assert.deepEqual(updateSimulationOptions({ isPackaged: false, platform, env }),
      { simulatedVersion: "99.0.0-test", simulatedSource: platform === "win32" ? "store" : "self" });
  }
});

for (const platform of ["darwin", "win32"]) for (const downloadMode of ["automatic", "manual"]) test(`development simulation tracks ${downloadMode} download and waits for explicit installation (${platform})`, async () => {
  const updater = new FakeUpdater();
  const states = [], timers = [];
  let simulatedInstalls = 0;
  const manager = new UpdateManager({
    updater,
    isPackaged: false,
    ...updateSimulationOptions({ isPackaged: false, platform, env: { PUDDING_UPDATE_TEST_STATE: "available" } }),
    beforeInstall: () => assert.fail("simulation cannot stop services"),
    store: platform === "win32" ? {
      check: () => assert.fail("simulation cannot query Store"),
      download: () => assert.fail("simulation cannot download from Store"),
      downloadSilent: () => assert.fail("simulation cannot download from Store"),
      install: () => assert.fail("simulation cannot install from Store"),
      open: () => assert.fail("simulation cannot open Store"),
    } : null,
    onSimulatedInstall: async () => {
      simulatedInstalls += 1;
    },
    onStateChange: (state) => states.push(state),
    setTimeoutFn: (callback, delay) => {
      if (delay === 250) { queueMicrotask(callback); return null; }
      const timer = { callback, delay, unref() {} }; timers.push(timer); return timer;
    },
    clearTimeoutFn: () => {},
  });

  manager.start();
  assert.equal(manager.getState().status, "idle");
  assert.equal(timers[0].delay, 15000);
  if (downloadMode === "manual") await manager.check(true);
  await timers[0].callback();
  assert.equal(manager.getState().status, "downloaded");
  assert.equal(manager.getState().source, platform === "win32" ? "store" : "self");
  assert.equal(manager.getState().downloadMode, downloadMode);
  assert.equal(simulatedInstalls, 0);
  await timers[1].callback();
  assert.equal(simulatedInstalls, 0);
  assert.equal(await manager.install(), true);
  assert.equal(simulatedInstalls, 1);
  assert.equal(updater.checks, 0);
  assert.equal(updater.installs, 0);
  assert.deepEqual(states.slice(0, 4).map((state) => state.status), ["idle", "checking", "available", "downloading"]);
  assert.deepEqual(states.filter(state => state.status === "downloading").map(state => state.percent), [0, 8, 19, 33, 48, 64, 79, 91, 100]);
  assert.ok(states.filter(state => ["available", "downloading", "downloaded"].includes(state.status)).every(state => state.downloadMode === downloadMode));
  assert.deepEqual(states.slice(-3).map((state) => state.status), ["downloaded", "installing", "downloaded"]);
  assert.equal(await manager.openStore(), false);
  manager.stop();
});

test("self-update presentation tracks the initiating action, not checks during an active download", async () => {
  const updater = new FakeUpdater(), states = [];
  const manager = new UpdateManager({ updater, isPackaged: true, onStateChange: state => states.push(state) });
  // Include a manual-to-automatic transition so a previous retry cannot leak its mode.
  for (const interactive of [false, true, false]) {
    const retryingCachedOffer = interactive && manager.getState().status === "available";
    updater.checkForUpdates = async () => updater.emit("update-available", { version: "1.2.0" });
    await manager.check(interactive);
    const mode = interactive ? "manual" : "automatic";
    if (!retryingCachedOffer) assert.equal(states.findLast(state => state.status === "available").downloadMode, mode);
    updater.emit("download-progress", { percent: 37 });
    assert.equal(manager.getState().downloadMode, mode);
    assert.equal(await manager.check(true), false);
    assert.equal(manager.getState().downloadMode, mode, "checking cannot reveal an existing background download");
    updater.emit("error", new Error("offline"));
    assert.equal(manager.getState().status, "available");
    assert.equal(manager.getState().downloadMode, null);
    // A manual check of a cached offer starts the same download directly.
  }
});

for (const interactive of [false, true]) test(`Mac ZIP completion waits for native staging before exposing installation (interactive=${interactive})`, async () => {
  const updater = new FakeUpdater(), nativeUpdater = new EventEmitter();
  const manager = new UpdateManager({ updater, nativeUpdater, isPackaged: true });
  updater.checkForUpdates = async () => updater.emit("update-available", { version: "1.2.0" });
  updater.downloadUpdate = async () => updater.emit("update-downloaded", { version: "1.2.0" });
  await manager.check(interactive); await flushAsync();
  assert.equal(manager.getState().status, "downloading");
  assert.equal(manager.getState().downloadMode, interactive ? "manual" : "automatic");
  assert.equal(await manager.install(), false);
  nativeUpdater.emit("update-downloaded");
  assert.equal(manager.getState().status, "downloaded");
  assert.equal(manager.getState().downloadMode, interactive ? "manual" : "automatic");
  assert.equal(updater.installs, 0);
  assert.equal(await manager.install(), true);
  assert.equal(updater.installs, 1);
});

test("late checks after stopping cannot start a background download", async () => {
  const updater = new FakeUpdater(); let finish;
  updater.checkForUpdates = () => new Promise(resolve => { finish = () => { updater.emit("update-available", { version: "1.2.0" }); resolve(); }; });
  const manager = new UpdateManager({ updater, isPackaged: true });
  const pending = manager.check(false); await flushAsync();
  manager.stop(); finish();
  assert.equal(await pending, false);
  assert.equal(updater.downloads, 0);
});

for (const outcome of ["available", "not-available", "download-error"]) test(`manual download waits for an in-flight metadata refresh (${outcome})`, async () => {
  const available = outcome !== "not-available";
  const updater = new FakeUpdater(), results = []; let finish;
  updater.checkForUpdates = () => new Promise(resolve => { finish = () => {
    updater.emit(available ? "update-available" : "update-not-available", { version: "1.3.0" }); resolve();
  }; });
  updater.downloadUpdate = async () => {
    updater.downloads++;
    if (outcome === "download-error") {
      const error = new Error("offline"); updater.emit("error", error); throw error;
    }
    updater.emit("update-downloaded", { version: "1.3.0" });
  };
  const manager = new UpdateManager({ updater, isPackaged: true, onInteractiveResult: result => results.push(result) });
  manager.setState({ status: "available", version: "1.2.0" });
  const check = manager.check(false); await flushAsync();
  const manual = manager.download();
  assert.equal(updater.downloads, 0, "old metadata cannot start a parallel download");
  finish(); await check; await manual;
  assert.equal(updater.downloads, available ? 1 : 0);
  assert.equal(manager.getState().status, outcome === "download-error" ? "available" : available ? "downloaded" : "idle");
  assert.equal(manager.getState().version, available ? "1.3.0" : "");
  assert.equal(manager.getState().downloadMode, outcome === "available" ? "manual" : null);
  assert.deepEqual(results, outcome === "download-error" ? [{ kind: "error", error: "offline" }]
    : available ? [] : [{ kind: "up-to-date" }]);
});

test("joining a background query reports failure once; checking during download is not an error", async () => {
  const updater = new FakeUpdater(), results = []; let reject;
  updater.checkForUpdates = () => new Promise((_, fail) => reject = fail);
  const manager = new UpdateManager({ updater, isPackaged: true, onInteractiveResult: value => results.push(value) });
  const first = manager.check(false); await flushAsync();
  const second = manager.check(true); reject(new Error("offline"));
  assert.deepEqual(await Promise.all([first, second]), [false, false]);
  assert.deepEqual(results, [{ kind: "error", error: "offline" }]);
  manager.setState({ status: "downloading" });
  assert.equal(await manager.check(true), false);
  assert.equal(results.length, 1);
});

test("uses an explicit generic feed for local packaged update tests", () => {
  const updater = new FakeUpdater();
  new UpdateManager({
    updater,
    isPackaged: true,
    feedURL: "http://127.0.0.1:8099",
  });

  assert.deepEqual(updater.feed, { provider: "generic", url: "http://127.0.0.1:8099" });
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, true);
  assert.equal(updater.channel, "latest");
  assert.equal(updater.allowPrerelease, false);
  assert.equal(updater.allowDowngrade, false);
});

test("preview updates use the beta channel without enabling downgrades", () => {
  const updater = new FakeUpdater();
  const manager = new UpdateManager({
    updater,
    isPackaged: true,
    receivePreviewUpdates: true,
  });

  assert.equal(updater.channel, "beta");
  assert.equal(updater.allowPrerelease, true);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(manager.getState().receivePreviewUpdates, true);

  const state = manager.setReceivePreviewUpdates(false);
  assert.equal(updater.channel, "latest");
  assert.equal(updater.allowPrerelease, false);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(state.receivePreviewUpdates, false);
});

test("cannot change update channel while an update is active", async () => {
  const manager = new UpdateManager({ updater: new FakeUpdater(), isPackaged: true });

  await manager.check(false);
  assert.throws(
    () => manager.setReceivePreviewUpdates(true),
    /update channel cannot change while an update is active/,
  );
});

test("reports a confirmed download that later fails", async () => {
  const updater = new FakeUpdater();
  const results = [];
  const manager = new UpdateManager({
    updater,
    isPackaged: true,
    onInteractiveResult: async (result) => results.push(result),
  });
  updater.downloadUpdate = async () => {
    updater.downloads += 1;
    const error = new Error("signature rejected");
    updater.emit("error", error);
    throw error;
  };

  await manager.check(true);
  updater.emit("update-available", { version: "1.2.0" });
  await flushAsync();

  assert.equal(manager.getState().status, "available");
  assert.deepEqual(results, [{ kind: "error", error: "signature rejected" }]);
});

test("an asynchronous install error clears the installing state", async () => {
  const updater = new FakeUpdater();
  const results = [];
  const manager = new UpdateManager({
    updater,
    isPackaged: true,
    onInteractiveResult: async (result) => results.push(result),
  });

  updater.emit("update-downloaded", { version: "1.2.0" });
  assert.equal(await manager.install(), true);
  updater.emit("error", new Error("signature rejected"));

  assert.equal(manager.getState().status, "idle");
  assert.deepEqual(results, [{ kind: "install-error", error: "signature rejected", restartRequired: true }]);
});

test("preparation failure is recoverable without reusing a handed-off native installer", async () => {
  const updater = new FakeUpdater(), results = [];
  const manager = new UpdateManager({ updater, isPackaged: true,
    beforeInstall: async () => { throw new Error('cleanup failed'); }, onInteractiveResult: async result => results.push(result) });
  updater.emit('update-downloaded', { version: '1.2.0' });
  assert.equal(await manager.install(), false);
  assert.equal(updater.installs, 0);
  assert.deepEqual(results, [{ kind: 'install-error', error: 'cleanup failed', restartRequired: false }]);
});
