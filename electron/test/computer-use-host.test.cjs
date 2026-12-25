const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough, Writable } = require("node:stream");
const test = require("node:test");

const { ComputerUseHost } = require("../computer-use-host.cjs");
const { ComputerUseBridgeServer } = require("../computer-use-bridge-server.cjs");

test("ComputerUseHost serializes requests to the sequential helper", async () => {
  const fake = new FakeHelper();
  const host = createHost(fake);
  const permissions = host.permissions();
  const apps = host.listApps();
  await fake.waitForRequests(1);

  assert.equal(fake.requests.length, 1);
  assert.equal(fake.requests[0].command, "permissions");
  fake.respond(fake.requests[0].id, { accessibility: false, screenRecording: true });
  await fake.waitForRequests(2);

  assert.equal(fake.requests[1].command, "list_apps");
  fake.respond(fake.requests[1].id, { apps: ["TextEdit"] });

  assert.deepEqual(await permissions, { accessibility: false, screenRecording: true });
  assert.deepEqual(await apps, { apps: ["TextEdit"] });
  await host.stop();
});

test("ComputerUseHost preserves structured helper errors", async () => {
  const fake = new FakeHelper();
  const host = createHost(fake);
  const result = host.observe({ bundleID: "com.apple.TextEdit" });
  await fake.waitForRequests(1);
  fake.fail(fake.requests[0].id, {
    code: "computer_permission_required",
    message: "permission required: accessibility",
    permission: "accessibility",
    retryable: false,
    outcome: "not_started",
  });

  await assert.rejects(result, (error) => {
    assert.equal(error.code, "computer_permission_required");
    assert.equal(error.permission, "accessibility");
    assert.equal(error.outcome, "not_started");
    return true;
  });
  await host.stop();
});

test("interrupted background pointer evidence reaches the HTTP caller without replay", { timeout: 5000 }, async (t) => {
  const fake = new FakeHelper();
  const host = createHost(fake);
  const bridge = new ComputerUseBridgeServer(host, { platform: "darwin" });
  t.after(async () => { await bridge.stop(); await host.stop(); });
  const { url, token } = await bridge.start();
  const response = fetch(`${url}/computer/pointer`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ sessionID: "test", appID: "com.example.App", windowID: 42, action: "click", x: 0.2, y: 0.3 }),
  });
  await fake.waitForRequests(1);
  const pointerProgress = { eventsPosted: 2, eventsPlanned: 2, appActiveBefore: false, appActiveAfter: true };
  fake.fail(fake.requests[0].id, {
    code: "computer_background_unavailable", message: "interrupted", outcome: "unknown", pointerProgress,
  });
  const res = await response;
  assert.equal(res.status, 409);
  const result = await res.json();
  assert.equal(result.outcome, "unknown");
  assert.equal(result.retryable, false);
  assert.deepEqual(result.pointerProgress, pointerProgress);
  assert.deepEqual(fake.requests.map(request => request.command), ["pointer"]);
});

test("ComputerUseHost sends lifecycle commands", async () => {
  const fake = new FakeHelper();
  const host = createHost(fake);
  const launched = host.useApp({ bundleID: "com.apple.calculator", foreground: false });
  const quit = host.quitApp({ bundleID: "com.apple.calculator", pid: 42 });
  await fake.waitForRequests(1);
  assert.equal(fake.requests[0].command, "use_app");
  assert.equal(fake.requests[0].params.foreground, false);
  fake.respondLaunch(fake.requests[0].id, { bundleID:"com.apple.calculator", pid: 42, newlyLaunched: true, windows: [{ windowID: 7 }] });
  await fake.waitForRequests(2);
  assert.equal(fake.requests[1].command, "quit_app");
  fake.respond(fake.requests[1].id, { pid: 42, closed: true });
  assert.equal((await launched).newlyLaunched, true);
  assert.equal((await quit).closed, true);
  await host.stop();
});

test("ComputerUseHost sends pointer actions", async () => {
  const fake = new FakeHelper();
  const host = createHost(fake);
  const pointer = host.pointer({
    bundleID: "com.example.App", windowID: 42, action: "click", x: 0.12, y: 0.34,
    button: "left", clickCount: 2,
  });
  await fake.waitForRequests(1);
  assert.equal(fake.requests[0].command, "pointer");
  assert.equal(fake.requests[0].params.x, 0.12);
  assert.equal(fake.requests[0].params.clickCount, 2);
  fake.respond(fake.requests[0].id, { bundleID: "com.example.App", action: "click", completed: true, x: 0.12, y: 0.34, button: "left", clickCount: 2 });
  assert.equal((await pointer).completed, true);
  await host.stop();
});

test("ComputerUseHost requests installed application identity", async () => {
  const fake = new FakeHelper();
  const host = createHost(fake);
  const identity = host.applicationIdentity({ bundleID: "com.apple.Notes", locale: "zh-CN" });
  await fake.waitForRequests(1);
  assert.equal(fake.requests[0].command, "app_identity");
  assert.deepEqual(fake.requests[0].params, { bundleID: "com.apple.Notes", locale: "zh-CN" });
  fake.respond(fake.requests[0].id, {
    bundleID: "com.apple.Notes",
    name: "备忘录",
    iconPNGBase64: "cG5n",
  });
  assert.deepEqual(await identity, {
    bundleID: "com.apple.Notes",
    name: "备忘录",
    iconPNGBase64: "cG5n",
  });
  await host.stop();
});

test("ComputerUseHost terminates a desynchronized helper", async () => {
  const fake = new FakeHelper();
  const host = createHost(fake);
  const result = host.listApps();
  await fake.waitForRequests(1);
  fake.stdout.write("not-json\n");

  await assert.rejects(result, (error) => error.code === "computer_helper_crashed");
  assert.equal(fake.killed, true);
});

test("ComputerUseHost starts a fresh helper after a crash", async () => {
  const first = new FakeHelper();
  const second = new FakeHelper();
  const helpers = [first, second];
  const host = new ComputerUseHost({
    binaryPath: "/fake/helper",
    platform: "darwin",
    spawnProcess: () => helpers.shift(),
  });
  const failed = host.listApps();
  await first.waitForRequests(1);
  first.stdout.write("not-json\n");
  await assert.rejects(failed, (error) => error.code === "computer_helper_crashed");

  const recovered = host.permissions();
  await second.waitForRequests(1);
  second.respond(second.requests[0].id, { accessibility: false, screenRecording: true });
  assert.deepEqual(await recovered, { accessibility: false, screenRecording: true });
  assert.equal(helpers.length, 0);
  await host.stop();
});

test("ComputerUseHost terminates the helper on timeout", async () => {
  const fake = new FakeHelper();
  const host = createHost(fake, { defaultTimeoutMs: 10 });

  await assert.rejects(host.listApps(), (error) => {
    assert.equal(error.code, "computer_action_timeout");
    assert.equal(error.outcome, "not_started");
    return true;
  });
  assert.equal(fake.killed, true);
});

test("ComputerUseHost rejects an already cancelled request before spawning", async () => {
  const controller = new AbortController();
  controller.abort();
  let spawnCount = 0;
  const host = new ComputerUseHost({
    binaryPath: "/fake/helper",
    platform: "darwin",
    spawnProcess: () => {
      spawnCount += 1;
      return new FakeHelper();
    },
  });

  await assert.rejects(host.listApps({ signal: controller.signal }), (error) => {
    assert.equal(error.code, "computer_action_cancelled");
    assert.equal(error.outcome, "not_started");
    return true;
  });
  assert.equal(spawnCount, 0);
});

test("ComputerUseHost aborts an in-flight action and starts a fresh helper", async () => {
  const first = new FakeHelper();
  const second = new FakeHelper();
  const helpers = [first, second];
  const host = new ComputerUseHost({
    binaryPath: "/fake/helper",
    platform: "darwin",
    spawnProcess: () => helpers.shift(),
  });
  const controller = new AbortController();
  const action = host.act(
    { bundleID: "com.example.App", windowID: 42, elementID: "button", action: "press" },
    { signal: controller.signal },
  );
  await first.waitForRequests(1);
  controller.abort();

  await assert.rejects(action, (error) => {
    assert.equal(error.code, "computer_action_cancelled");
    assert.equal(error.outcome, "unknown");
    return true;
  });
  assert.equal(first.killed, true);
  first.respond(first.requests[0].id, { completed: true });

  const recovered = host.permissions();
  await second.waitForRequests(1);
  second.respond(second.requests[0].id, { accessibility: true, screenRecording: true });
  assert.deepEqual(await recovered, { accessibility: true, screenRecording: true });
  assert.equal(helpers.length, 0);
  await host.stop();
});

test("ComputerUseHost drains an in-flight pointer before reporting cancellation", async () => {
  const fake = new FakeHelper();
  const host = createHost(fake);
  const controller = new AbortController();
  const action = host.pointer(
    { bundleID: "com.example.App", windowID: 42, action: "drag", x: 1, y: 2, toX: 3, toY: 4 },
    { signal: controller.signal },
  );
  const rejected = assert.rejects(action, (error) => {
    assert.equal(error.code, "computer_action_cancelled");
    assert.equal(error.outcome, "unknown");
    return true;
  });
  await fake.waitForRequests(1);
  controller.abort();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(fake.killed, false);
  fake.respond(fake.requests[0].id, { completed: true });
  await rejected;
  assert.equal(fake.killed, false);
  await host.stop();
});

test("ComputerUseHost terminates a pointer that does not drain after timeout", async () => {
  const fake = new FakeHelper();
  const host = createHost(fake, { defaultTimeoutMs: 10, pointerDrainTimeoutMs: 10 });

  await assert.rejects(
    host.pointer({ bundleID: "com.example.App", windowID: 42, action: "click", x: 1, y: 2 }),
    (error) => {
      assert.equal(error.code, "computer_action_timeout");
      assert.equal(error.outcome, "unknown");
      return true;
    },
  );
  assert.equal(fake.killed, true);
});

test("ComputerUseHost cancels a queued request without stopping the active helper", async () => {
  const fake = new FakeHelper();
  const host = createHost(fake);
  const first = host.permissions();
  const controller = new AbortController();
  const queued = host.listApps({ signal: controller.signal });
  await fake.waitForRequests(1);
  controller.abort();

  fake.respond(fake.requests[0].id, { accessibility: true, screenRecording: true });
  assert.deepEqual(await first, { accessibility: true, screenRecording: true });
  await assert.rejects(queued, (error) => {
    assert.equal(error.code, "computer_action_cancelled");
    assert.equal(error.outcome, "not_started");
    return true;
  });
  assert.equal(fake.requests.length, 1);
  assert.equal(fake.killed, false);
  await host.stop();
});

test("ComputerUseHost refreshes the helper only after earlier requests have completed", async (t) => {
  const first = new FakeHelper();
  const second = new FakeHelper();
  const helpers = [first, second];
  const host = createHost(first, { spawnProcess: () => helpers.shift() });
  t.after(() => host.stop());
  const pointer = host.pointer({ bundleID: "com.example.App", windowID: 42, action: "click", x: 1, y: 2 });
  const beforeRestart = host.listApps();
  const restarted = host.restart();
  const afterRestart = host.observe({ bundleID: "com.example.App", windowID: 42 });
  await first.waitForRequests(1);
  assert.equal(first.exitCode, null);
  first.respond(first.requests[0].id, { completed: true });
  assert.equal((await pointer).completed, true);
  await first.waitForRequests(2);
  assert.equal(first.requests[1].command, "list_apps");
  assert.equal(first.exitCode, null);
  first.respond(first.requests[1].id, { apps: [] });
  assert.deepEqual(await beforeRestart, { apps: [] });
  await restarted;
  assert.equal(first.exitCode, 0);
  assert.equal(first.killed, false);
  await second.waitForRequests(1);
  assert.equal(second.requests[0].command, "observe");
  second.respond(second.requests[0].id, { elements: [] });
  assert.deepEqual(await afterRestart, { elements: [] });
});

test("ComputerUseHost shutdown still cancels a queued refresh and queued requests", async (t) => {
  const fake = new FakeHelper();
  const host = createHost(fake);
  t.after(() => host.stop());
  const active = assert.rejects(host.pointer({ action: "click" }), { code: "computer_action_cancelled", outcome: "unknown" });
  const restart = assert.rejects(host.restart(), { code: "computer_action_cancelled", outcome: "not_started" });
  const queued = assert.rejects(host.listApps(), { code: "computer_action_cancelled", outcome: "not_started" });
  await fake.waitForRequests(1);
  await host.stop();
  await Promise.all([active, restart, queued]);
  assert.equal(fake.requests.length, 1);
});

test("ComputerUseHost never dispatches a launch cancelled while queued", async (t) => {
  const fake = new FakeHelper();
  const host = createHost(fake);
  t.after(() => host.stop());
  const permissions = host.permissions();
  const controller = new AbortController();
  const launch = assert.rejects(host.useApp({ bundleID: "com.example.App" }, { signal: controller.signal }), {
    code: "computer_action_cancelled", outcome: "not_started",
  });
  await fake.waitForRequests(1);
  controller.abort();
  fake.respond(fake.requests[0].id, { accessibility: true });
  await permissions;
  await launch;
  assert.equal(fake.requests.length, 1);
  assert.equal(fake.killed, false);
});

for (const foregroundError of [undefined, {
  code: "computer_activation_failed", message: "activation failed", outcome: "unknown", retryable: false,
}]) {
  test(`ComputerUseHost reclaims a cancelled launch before later requests${foregroundError ? " after activation failure" : ""}`, async (t) => {
    const fake = new FakeHelper();
    const host = createHost(fake);
    t.after(() => host.stop());
    const controller = new AbortController();
    const launch = assert.rejects(host.useApp({ bundleID: "com.example.App", foreground: true }, { signal: controller.signal }), {
      code: "computer_action_cancelled", outcome: "unknown", retryable: false,
    });
    const later = host.listApps();
    await fake.waitForRequests(1);
    controller.abort();
    assert.equal(fake.killed, false);
    assert.equal(fake.requests.length, 1);
    fake.respondLaunch(fake.requests[0].id, { bundleID: "com.example.App", pid: 42, newlyLaunched: true, foregroundError });
    await fake.waitForRequests(2);
    assert.equal(fake.requests[1].command, "quit_app");
    assert.deepEqual(fake.requests[1].params, { bundleID: "com.example.App", pid: 42 });
    fake.respond(fake.requests[1].id, { bundleID: "com.example.App", pid: 42, closed: true });
    await launch;
    await fake.waitForRequests(3);
    assert.equal(fake.requests[2].command, "list_apps");
    fake.respond(fake.requests[2].id, { apps: [] });
    await later;
    assert.equal(fake.killed, false);
  });
}

for (const scenario of [
  { name: "pre-existing process", newlyLaunched: false },
  { name: "different bundle", newlyLaunched: true, bundleID: "com.other.App", warning: true },
  { name: "invalid PID", newlyLaunched: true, pid: 0, warning: true },
  { name: "explicit pre-existing PID", newlyLaunched: true, requestedPID: 42, warning: true },
]) {
  test(`ComputerUseHost never quits an unowned cancelled launch: ${scenario.name}`, async (t) => {
    const warnings = t.mock.method(console, "warn", () => {});
    const fake = new FakeHelper();
    const host = createHost(fake);
    t.after(() => host.stop());
    const controller = new AbortController();
    const launch = assert.rejects(host.useApp({
      bundleID: "com.example.App", ...(scenario.requestedPID ? { pid: scenario.requestedPID } : {}),
    }, { signal: controller.signal }), { code: scenario.newlyLaunched ? "computer_helper_crashed" : "computer_action_cancelled", outcome: "unknown" });
    await fake.waitForRequests(1);
    controller.abort();
    fake.respond(fake.requests[0].id, {
      bundleID: scenario.bundleID ?? "com.example.App", pid: scenario.pid ?? 42, newlyLaunched: scenario.newlyLaunched,
    });
    await launch;
    assert.equal(fake.requests.length, 1);
    assert.equal(fake.killed, false);
    assert.equal(warnings.mock.callCount(), 0);
  });
}

test("ComputerUseHost logs an unconfirmed cancelled-launch quit without forcing the app closed", async (t) => {
  const warnings = t.mock.method(console, "warn", () => {});
  const fake = new FakeHelper();
  const host = createHost(fake);
  t.after(() => host.stop());
  const controller = new AbortController();
  const launch = assert.rejects(host.useApp({ bundleID: "com.example.App" }, { signal: controller.signal }), {
    code: "computer_action_cancelled", outcome: "unknown", retryable: false,
  });
  await fake.waitForRequests(1);
  controller.abort();
  fake.respondLaunch(fake.requests[0].id, { bundleID: "com.example.App", pid: 42, newlyLaunched: true });
  await fake.waitForRequests(2);
  fake.respond(fake.requests[1].id, { bundleID: "com.example.App", pid: 42, closed: false });
  await launch;
  assert.equal(fake.requests.length, 2);
  assert.equal(fake.killed, false);
  assert.equal(warnings.mock.callCount(), 1);
  assert.deepEqual(warnings.mock.calls[0].arguments[1], {
    bundleID: "com.example.App", pid: 42,
    error: "normal quit did not confirm that the launched app closed",
  });
});

for (const cancelled of [false,true]) {
  test(`ComputerUseHost rejects an unreported launch without claiming or quitting it (cancelled=${cancelled})`, async t => {
    const fake=new FakeHelper(),host=createHost(fake),controller=new AbortController();
    t.after(()=>host.stop());
    const result=assert.rejects(host.useApp({bundleID:"com.example.App"},{signal:controller.signal}),{
      code:"computer_helper_crashed",outcome:"unknown",
    });
    await fake.waitForRequests(1);if(cancelled)controller.abort();
    fake.respond(fake.requests[0].id,{bundleID:"com.example.App",pid:42,newlyLaunched:true});
    await result;assert.equal(fake.requests.length,1);
  });
}

test("ComputerUseHost retains a successful reported launch without quitting or completing early", async (t) => {
  const fake = new FakeHelper(), host = createHost(fake);
  t.after(() => host.stop());
  let settled = false;
  const launch = host.useApp({bundleID:"com.example.App"}).then(value=>{settled=true;return value;});
  await fake.waitForRequests(1);
  const result={bundleID:"com.example.App",pid:42,newlyLaunched:true};
  fake.stdout.write(JSON.stringify({id:fake.requests[0].id,event:"app_launched",result})+"\n");
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(settled,false);
  fake.respond(fake.requests[0].id,result);
  assert.deepEqual(await launch,result);
  assert.equal(fake.requests.length,1);
});

test("ComputerUseHost shutdown after launch progress never starts another helper for cleanup", async () => {
  const fake = new FakeHelper();let spawns=0;
  const host = createHost(fake,{spawnProcess:()=>{spawns++;return fake;}});
  const launch=assert.rejects(host.useApp({bundleID:"com.example.App"}),{code:"computer_action_cancelled",outcome:"unknown"});
  await fake.waitForRequests(1);
  fake.stdout.write(JSON.stringify({id:fake.requests[0].id,event:"app_launched",result:{bundleID:"com.example.App",pid:42,newlyLaunched:true}})+"\n");
  await host.stop();await launch;
  assert.equal(spawns,1);assert.equal(fake.requests.length,1);
});

for (const cancelled of [false, true]) {
  test(`ComputerUseHost reclaims reported launch after timeout (cancelled=${cancelled}) before advancing queue`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const first = new FakeHelper(), second = new FakeHelper();
    const helpers = [first, second];
    const host = createHost(first, { defaultTimeoutMs: 100, spawnProcess: () => helpers.shift() });
    t.after(() => host.stop());
    const controller = new AbortController();
    const launch = assert.rejects(host.useApp({ bundleID: "com.example.App" }, { signal: controller.signal }), {
      code: "computer_action_timeout", outcome: "unknown",
    });
    const later = host.listApps();
    await first.waitForRequests(1);
    first.stdout.write(JSON.stringify({ id: first.requests[0].id, event: "app_launched",
      result: { bundleID: "com.example.App", pid: 42, newlyLaunched: true } }) + "\n");
    if (cancelled) controller.abort();
    t.mock.timers.tick(100);
    await second.waitForRequests(1);
    assert.equal(first.killed, true);
    assert.equal(second.requests[0].command, "quit_app");
    assert.deepEqual(second.requests[0].params, { bundleID: "com.example.App", pid: 42 });
    assert.equal(second.requests.length, 1, "later request must wait for cleanup");
    second.respond(second.requests[0].id, { bundleID: "com.example.App", pid: 42, closed: true });
    await launch;
    await second.waitForRequests(2);
    assert.equal(second.requests[1].command, "list_apps");
    second.respond(second.requests[1].id, { apps: [] });
    await later;
  });
}

for (const identity of [
  { bundleID: "com.other.App", pid: 42, newlyLaunched: true },
  { bundleID: "com.example.App", pid: 0, newlyLaunched: true },
  { bundleID: "com.example.App", pid: 42, newlyLaunched: false },
]) {
  test(`ComputerUseHost rejects invalid launch progress without quitting any app: ${JSON.stringify(identity)}`, async (t) => {
    const fake = new FakeHelper(), host = createHost(fake);
    t.after(() => host.stop());
    const launch = assert.rejects(host.useApp({ bundleID: "com.example.App" }), {
      code: "computer_helper_crashed", outcome: "unknown",
      message: "helper returned an invalid newly launched app identity",
    });
    await fake.waitForRequests(1);
    fake.stdout.write(JSON.stringify({ id: fake.requests[0].id, event: "app_launched", result: identity }) + "\n");
    await launch;
    assert.equal(fake.requests.length, 1);
    assert.equal(fake.killed, true);
  });
}

test("ComputerUseHost keeps cancelled launch settlement bounded by its original timeout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = new FakeHelper();
  const second = new FakeHelper();
  const helpers = [first, second];
  const host = createHost(first, { defaultTimeoutMs: 100, spawnProcess: () => helpers.shift() });
  t.after(() => host.stop());
  const controller = new AbortController();
  const launch = assert.rejects(host.useApp({ bundleID: "com.example.App" }, { signal: controller.signal }), {
    code: "computer_action_timeout", outcome: "unknown",
  });
  const later = host.permissions();
  await first.waitForRequests(1);
  controller.abort();
  t.mock.timers.tick(100);
  await launch;
  assert.equal(first.killed, true);
  await second.waitForRequests(1);
  second.respond(second.requests[0].id, { accessibility: true });
  await later;
});

test("HTTP cancellation after launch dispatch reclaims the late process in the same host queue slot", { timeout: 5_000 }, async (t) => {
  const fake = new FakeHelper();
  const host = createHost(fake);
  const bridge = new ComputerUseBridgeServer(host, { platform: "darwin" });
  t.after(async () => { await bridge.stop(); await host.stop(); });
  let reportAbort;
  const aborted = new Promise(resolve => { reportAbort = resolve; });
  const useApp = host.useApp.bind(host);
  host.useApp = (params, options) => {
    options.signal.addEventListener("abort", reportAbort, { once: true });
    return useApp(params, options);
  };
  const identity = await bridge.start();
  const controller = new AbortController();
  const request = fetch(`${identity.url}/computer/apps/use`, {
    method: "POST",
    headers: { authorization: `Bearer ${identity.token}`, "content-type": "application/json" },
    body: JSON.stringify({ sessionID: "cancelled-launch", appID: "com.example.App", foreground: true }),
    signal: controller.signal,
  });
  const disconnected = assert.rejects(request, { name: "AbortError" });
  await fake.waitForRequests(1);
  controller.abort();
  await disconnected;
  await aborted;
  const later = host.listApps();
  fake.respondLaunch(fake.requests[0].id, { bundleID: "com.example.App", pid: 42, newlyLaunched: true });
  await fake.waitForRequests(2);
  assert.equal(fake.requests[1].command, "quit_app");
  fake.respond(fake.requests[1].id, { bundleID: "com.example.App", pid: 42, closed: true });
  await fake.waitForRequests(3);
  assert.equal(fake.requests[2].command, "list_apps");
  fake.respond(fake.requests[2].id, { apps: [] });
  await later;
  assert.equal(fake.killed, false);
});

function createHost(fake, options = {}) {
  return new ComputerUseHost({
    binaryPath: "/fake/helper",
    platform: "darwin",
    spawnProcess: () => fake,
    ...options,
  });
}

class FakeHelper extends EventEmitter {
  constructor() {
    super();
    this.exitCode = null;
    this.signalCode = null;
    this.killed = false;
    this.requests = [];
    this.waiters = [];
    this.stdout = new PassThrough();
    this.stderr = new PassThrough();
    this.stdin = new Writable({
      write: (chunk, _encoding, callback) => {
        for (const line of String(chunk).trim().split("\n")) {
          if (line) {
            this.requests.push(JSON.parse(line));
          }
        }
        this.flushWaiters();
        callback();
      },
      final: (callback) => {
        this.exitCode = 0;
        queueMicrotask(() => this.emit("exit", 0, null));
        callback();
      },
    });
  }

  respondLaunch(id, result) {
    this.stdout.write(JSON.stringify({id,event:"app_launched",result})+"\n");
    this.respond(id,result);
  }

  respond(id, result) {
    this.stdout.write(`${JSON.stringify({ id, ok: true, result })}\n`);
  }

  fail(id, error) {
    this.stdout.write(`${JSON.stringify({ id, ok: false, error })}\n`);
  }

  kill(signal) {
    this.killed = true;
    this.signalCode = signal;
    queueMicrotask(() => this.emit("exit", null, signal));
    return true;
  }

  waitForRequests(count) {
    if (this.requests.length >= count) {
      return Promise.resolve();
    }
    return new Promise((resolve) => this.waiters.push({ count, resolve }));
  }

  flushWaiters() {
    for (const waiter of this.waiters.splice(0)) {
      if (this.requests.length >= waiter.count) {
        waiter.resolve();
      } else {
        this.waiters.push(waiter);
      }
    }
  }
}

test("ComputerUseHost never reports cancelled keyboard delivery as not_started", async () => {
  const fake = new FakeHelper();
  const host = createHost(fake);
  const controller = new AbortController();
  const pending = host.keyboard({bundleID:"com.example.App",windowID:42,action:"type_text",value:"你好🙂"},{signal:controller.signal});
  const rejected = assert.rejects(pending,error=>error.code==="computer_action_cancelled"&&error.outcome==="unknown");
  await fake.waitForRequests(1);
  assert.equal(fake.requests[0].command,"keyboard");
  controller.abort();
  await rejected;
  assert.equal(fake.killed,true);
  assert.equal(fake.requests.length,1);
  await host.stop();
});

for (const interruptedBy of ["cancel", "timeout", "crash"]) {
  test(`ComputerUseHost preserves uncertain reveal outcome after ${interruptedBy}`, async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const fake = new FakeHelper();
    const host = createHost(fake, { defaultTimeoutMs: 100 });
    t.after(() => host.stop());
    const controller = new AbortController();
    const pending = host.request("reveal_window", {
      bundleID: "com.example.App", windowID: 42, pid: 123,
    }, { signal: controller.signal });
    const rejected = assert.rejects(pending, error => error.outcome === "unknown" && !error.retryable);
    await fake.waitForRequests(1);
    if (interruptedBy === "cancel") controller.abort();
    else if (interruptedBy === "timeout") t.mock.timers.tick(100);
    else fake.stdout.write("not-json\n");
    await rejected;
    assert.equal(fake.requests.length, 1, "never replay a possibly completed activation");
    assert.equal(fake.killed, true);
  });
}
