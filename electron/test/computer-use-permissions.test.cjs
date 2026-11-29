const assert = require("node:assert/strict");
const { getEventListeners } = require("node:events");
const test = require("node:test");

const { ComputerUseError } = require("../computer-use-host.cjs");
const { ComputerUsePermissionCoordinator } = require("../computer-use-permissions.cjs");
const { DesktopPermissionController } = require("../desktop-permissions.cjs");

test("focus refresh restarts only after a settings authorization request and stops once granted", async () => {
  let granted = false;
  let cachedGranted = false;
  let restarts = 0;
  const permissions = new DesktopPermissionController({
    computerUseHost: {
      permissions: async () => ({ accessibility: true, screenRecording: cachedGranted }),
    },
    systemPreferences: { getMediaAccessStatus: () => "denied" },
    platform: "darwin",
    restartComputerUse: async () => {
      restarts += 1;
      cachedGranted = granted;
    },
  });
  const coordinator = new ComputerUsePermissionCoordinator({ permissions });

  await coordinator.refresh();
  assert.equal(restarts, 0);
  await permissions.request("screenRecording");
  assert.equal(coordinator.currentGuide(), null);
  granted = true;
  assert.equal((await permissions.refresh()).screenRecording, false);
  assert.equal(restarts, 0);
  assert.equal((await coordinator.refresh()).screenRecording, true);
  assert.equal(restarts, 1);
  await coordinator.refresh();
  assert.equal(restarts, 1);
});

test("authorization refreshes share a queued restart and resume waiters only after it finishes", async () => {
  let releaseRestart;
  const restartGate = new Promise((resolve) => { releaseRestart = resolve; });
  let accessibility = false;
  let restarts = 0;
  let reads = 0;
  let calls = 0;
  const permissions = new DesktopPermissionController({
    computerUseHost: {
      permissions: async () => {
        reads += 1;
        return { accessibility, screenRecording: true };
      },
    },
    systemPreferences: { getMediaAccessStatus: () => "denied" },
    platform: "darwin",
    restartComputerUse: async () => {
      restarts += 1;
      await restartGate;
      accessibility = true;
    },
  });
  const coordinator = new ComputerUsePermissionCoordinator({ permissions });
  const operation = coordinator.run(["accessibility"], async () => {
    calls += 1;
    return "completed";
  });
  await nextTurn();
  const first = coordinator.refresh();
  const second = coordinator.refresh();
  await nextTurn();
  assert.equal(restarts, 1);
  assert.equal(reads, 1);
  assert.equal(calls, 0);
  releaseRestart();
  await Promise.all([first, second]);
  assert.equal(await operation, "completed");
  assert.equal(reads, 2);
  assert.equal(calls, 1);
  assert.equal(coordinator.currentGuide(), null);
});

test("Computer Use permission guide resumes the pending operation after authorization", async () => {
  const permissions = new FakePermissions({ accessibility: false, screenRecording: true });
  const guides = [];
  let calls = 0;
  const coordinator = new ComputerUsePermissionCoordinator({
    permissions,
    onGuideChange: (guide) => guides.push(guide),
  });

  const result = coordinator.run(["accessibility", "screenRecording"], async () => {
    calls += 1;
    return "completed";
  });
  await nextTurn();
  assert.equal(calls, 0);
  assert.equal(guides.at(-1).permissions.find((item) => item.permission === "accessibility").allowed, false);

  permissions.state.accessibility = true;
  await coordinator.refresh();
  assert.equal(await result, "completed");
  assert.equal(calls, 1);
  assert.equal(guides.at(-1), null);
});

test("concurrent permission requests share one guide and both resume once", async () => {
  const permissions = new FakePermissions({ accessibility: false, screenRecording: true });
  const guides = [];
  const coordinator = new ComputerUsePermissionCoordinator({ permissions, onGuideChange: guide => guides.push(guide) });
  const controllers = [new AbortController(), new AbortController()];
  const calls = [];
  const requests = controllers.map((controller, index) => coordinator.run(["accessibility"], async () => {
    calls.push(index);
    return index;
  }, { signal: controller.signal }));
  await nextTurn();
  assert.equal(new Set(guides.filter(Boolean).map(guide => guide.requestID)).size, 1);
  assert.deepEqual(calls, []);

  permissions.state.accessibility = true;
  await coordinator.refresh();
  assert.deepEqual(await Promise.all(requests), [0, 1]);
  assert.deepEqual(calls, [0, 1]);
  assert.equal(coordinator.currentGuide(), null);
  for (const controller of controllers) assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

test("permission grants resume only requests whose complete requirement is satisfied", async () => {
  const permissions = new FakePermissions({ accessibility: false, screenRecording: false });
  const coordinator = new ComputerUsePermissionCoordinator({ permissions });
  const calls = [];
  const accessibility = coordinator.run(["accessibility"], async () => calls.push("accessibility"));
  const capture = coordinator.run(["accessibility", "screen_recording"], async () => calls.push("capture"));
  await nextTurn();
  const requestID = coordinator.currentGuide().requestID;
  assert.deepEqual(coordinator.currentGuide().required, ["accessibility", "screenRecording"]);

  permissions.state.accessibility = true;
  await coordinator.refresh();
  await accessibility;
  assert.deepEqual(calls, ["accessibility"]);
  assert.equal(coordinator.currentGuide().requestID, requestID);
  permissions.state.screenRecording = true;
  await coordinator.refresh();
  await capture;
  assert.deepEqual(calls, ["accessibility", "capture"]);
  assert.equal(coordinator.currentGuide(), null);
});

test("cancelling one permission waiter preserves other requests and detaches its signal", async () => {
  const permissions = new FakePermissions({ accessibility: false, screenRecording: false });
  const coordinator = new ComputerUsePermissionCoordinator({ permissions });
  const controller = new AbortController();
  const cancelled = coordinator.run(["accessibility"], async () => assert.fail("cancelled operation ran"), { signal: controller.signal });
  const rejected = assert.rejects(cancelled, error => error.code === "computer_action_cancelled" && error.outcome === "not_started");
  const remaining = coordinator.run(["screenRecording"], async () => "capture");
  await nextTurn();
  const requestID = coordinator.currentGuide().requestID;
  controller.abort();
  await rejected;
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  assert.equal(coordinator.currentGuide().requestID, requestID);
  assert.deepEqual(coordinator.currentGuide().required, ["screenRecording"]);
  permissions.state.screenRecording = true;
  await coordinator.refresh();
  assert.equal(await remaining, "capture");
  assert.equal(coordinator.currentGuide(), null);
});

test("denying a shared guide rejects every waiter with its own permissions and ignores stale denial", async () => {
  const permissions = new FakePermissions({ accessibility: false, screenRecording: false });
  const coordinator = new ComputerUsePermissionCoordinator({ permissions });
  const required = [["accessibility"], ["screenRecording"]];
  const controllers = required.map(() => new AbortController());
  const requests = required.map((permissions, index) => coordinator.run(permissions, async () => assert.fail("denied operation ran"), { signal: controllers[index].signal }));
  const settled = Promise.allSettled(requests);
  await nextTurn();
  const oldID = coordinator.currentGuide().requestID;
  assert.equal(coordinator.deny(oldID), true);
  for (const [index, result] of (await settled).entries()) {
    assert.equal(result.status, "rejected");
    assert.equal(result.reason.code, "computer_permission_denied");
    assert.deepEqual(result.reason.permissions, required[index]);
    assert.equal(getEventListeners(controllers[index].signal, "abort").length, 0);
  }
  assert.equal(coordinator.currentGuide(), null);
  const next = coordinator.run(["accessibility"], async () => "next");
  await nextTurn();
  assert.notEqual(coordinator.currentGuide().requestID, oldID);
  assert.equal(coordinator.deny(oldID), false);
  permissions.state.accessibility = true;
  await coordinator.refresh();
  assert.equal(await next, "next");
});

test("restart waiters remain pending while normal permission requests resume independently", async () => {
  const permissions = new FakePermissions({ accessibility: true, screenRecording: false });
  const coordinator = new ComputerUsePermissionCoordinator({ permissions });
  const controller = new AbortController();
  const restart = coordinator.run(["accessibility"], async () => { throw permissionError("accessibility"); }, { signal: controller.signal });
  const rejected = assert.rejects(restart, error => error.code === "computer_action_cancelled");
  const screen = coordinator.run(["screenRecording"], async () => "screen");
  await nextTurn();
  assert.equal(coordinator.currentGuide().restartRequired, true);
  permissions.state.screenRecording = true;
  await coordinator.refresh();
  assert.equal(await screen, "screen");
  assert.equal(coordinator.currentGuide().restartRequired, true);
  controller.abort();
  await rejected;
  assert.equal(coordinator.currentGuide(), null);
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

test("Computer Use permission guide retries a not-started permission failure exactly once", async () => {
  const permissions = new FakePermissions({ accessibility: true, screenRecording: true });
  const coordinator = new ComputerUsePermissionCoordinator({ permissions });
  let calls = 0;
  let pendingGuide;
  coordinator.onGuideChange = (guide) => {
    pendingGuide = guide;
  };
  const result = coordinator.run(["accessibility"], async () => {
    calls += 1;
    if (calls === 1) {
      permissions.state.accessibility = false;
      throw permissionError("accessibility");
    }
    return "retried";
  });
  await nextTurn();
  assert.equal(pendingGuide.required[0], "accessibility");
  permissions.state.accessibility = true;
  await coordinator.refresh();
  assert.equal(await result, "retried");
  assert.equal(calls, 2);
});

test("denying the runtime guide returns a structured permission denial", async () => {
  const permissions = new FakePermissions({ accessibility: false, screenRecording: false });
  const coordinator = new ComputerUsePermissionCoordinator({ permissions });
  const result = coordinator.run(["accessibility", "screenRecording"], async () => "unused");
  await nextTurn();
  const guide = coordinator.currentGuide();
  assert.equal(coordinator.deny(guide.requestID), true);
  await assert.rejects(result, (error) => {
    assert.equal(error.code, "computer_permission_denied");
    assert.deepEqual(error.permissions, ["accessibility", "screenRecording"]);
    assert.equal(error.outcome, "not_started");
    return true;
  });
});

for (const code of ["computer_window_raise_failed", "computer_permission_required"]) {
  test(`uncertain foreground failure ${code} is returned without retry or permission guide`, async () => {
    const permissions = new FakePermissions({ accessibility: true, screenRecording: true });
    let calls = 0;
    let restarts = 0;
    const guides = [];
    const coordinator = new ComputerUsePermissionCoordinator({
      permissions,
      restartHelper: async () => { restarts += 1; },
      onGuideChange: (guide) => guides.push(guide),
    });
    const failure = new ComputerUseError("window raise failed after activation", {
      code, permission: "accessibility", outcome: "unknown",
    });
    await assert.rejects(coordinator.run(["screenRecording"], async () => {
      calls += 1;
      throw failure;
    }), (error) => error === failure);
    assert.equal(calls, 1);
    assert.equal(restarts, 0);
    assert.deepEqual(guides, []);
    assert.equal(coordinator.currentGuide(), null);
  });
}

test("restart is offered only after granted state and a Helper restart still fail", async () => {
  const permissions = new FakePermissions({ accessibility: true, screenRecording: true });
  let helperRestarts = 0;
  let calls = 0;
  const coordinator = new ComputerUsePermissionCoordinator({
    permissions,
    restartHelper: async () => {
      helperRestarts += 1;
    },
  });
  const result = coordinator.run(["accessibility"], async () => {
    calls += 1;
    throw permissionError("accessibility");
  });
  await nextTurn();
  await nextTurn();
  const guide = coordinator.currentGuide();
  assert.equal(helperRestarts, 1);
  assert.equal(calls, 3);
  assert.equal(guide.restartRequired, true);
  coordinator.deny(guide.requestID);
  await assert.rejects(result, (error) => error.code === "computer_permission_denied");
});

function permissionError(permission) {
  return new ComputerUseError(`permission required: ${permission}`, {
    code: "computer_permission_required",
    permission,
    outcome: "not_started",
  });
}

function nextTurn() {
  return new Promise((resolve) => setImmediate(resolve));
}

class FakePermissions {
  constructor(state) {
    this.state = { supported: true, ...state };
  }

  async refresh() {
    return { ...this.state };
  }
}
