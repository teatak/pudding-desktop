const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  createScheduledTaskNotifier,
} = require("../scheduled-task-notifications.cjs");
const { createBackgroundNotifier } = require("../background-notifications.cjs");
function nativeNotifier(sent, getWindow = () => null) {
  class Notification {
    static isSupported() { return true; }
    constructor(options) { this.options = options; }
    on() {}
  }
  return createBackgroundNotifier({ Notification, getWindow, getLocale: () => "en", app: null, open() {},
    deliver: ({notification}) => sent.push(notification.options) });
}
test("task notifications deduplicate attention and completion, retaining an active run hidden by skipped periods", async () => {
  const sent = [];
  const run = {
    id: "run",
    taskID: "task",
    sessionID: "session",
    turnID: "turn",
    status: "completed",
  };
  let snapshot = { tasks: [{ id: "task", latestRun: { ...run, id: "old", turnID: "old-turn" } }] };
  let recovered = { ...run, status: "completed" };
  const notifier = createScheduledTaskNotifier({
    fetchJSON: async (path) =>
      path.includes("scheduled-task-runs/")
        ? recovered
        : path.includes("/runs?")
          ? { runs: [run], hasMore: false }
          : snapshot,
    notify: nativeNotifier(sent),
    intervalMs: 1e8,
  });
  notifier.start();
  await notifier.poll();
  assert.deepEqual(sent, []);
  run.status = "awaiting_approval";
  run.attentionID = "approval-1";
  snapshot = { tasks: [{ id: "task", latestRun: run, activeRun: run }] };
  await notifier.poll();
  await notifier.poll();
  assert.deepEqual(sent.map(n => n.body), ["Scheduled task needs approval"]);
  run.status = "running";
  await notifier.poll();
  run.status = "awaiting_approval";
  await notifier.poll();
  assert.deepEqual(sent.map(n => n.body), ["Scheduled task needs approval"]);
  snapshot = {
    tasks: [
      {
        id: "task",
        latestRun: { ...run, id: "skip", status: "skipped" },
        activeRun: run,
      },
    ],
  };
  await notifier.poll();
  snapshot.tasks[0].activeRun = undefined;
  await notifier.poll();
  await notifier.poll();
  assert.deepEqual(sent.map(n => n.body), ["Scheduled task needs approval", "Scheduled task completed"]);
  notifier.stop();
});
test("stop suppresses pending snapshot requests", async () => {
  let resolve;
  let count = 0;
  const notifier = createScheduledTaskNotifier({
    fetchJSON: () => new Promise((r) => (resolve = r)),
    notify: () => {
      count++;
      throw Error("denied");
    },
    intervalMs: 1e8,
  });
  notifier.start();
  notifier.stop();
  resolve({ tasks: [{ id: "t", latestRun: { id: "r", status: "failed" } }] });
  await notifier.poll();
  assert.equal(count, 0);
});

test("scheduled snapshots share live notification identities and reconsider foreground approvals", async () => {
  const sent = [];
  let focused = true;
  const notify = nativeNotifier(sent, () => ({isFocused: () => focused, isVisible: () => true, isMinimized: () => false}));
  const run = { id: "run", name: "News", sessionID: "owner", turnID: "turn", status: "awaiting_approval", attentionID: "approval" };
  const notifier = createScheduledTaskNotifier({ fetchJSON: async () => ({tasks: [{id: "task", latestRun: run, activeRun: run}]}),
    notify, intervalMs: 1e8 });
  notifier.start();
  try {
    await notifier.poll();
    assert.equal(sent.length, 0);
    focused = false;
    await notifier.poll();
    assert.equal(sent.length, 1, "an existing approval is delivered once the app is in the background");
    assert.equal(notify({kind: "approval", id: run.attentionID, sessionID: run.sessionID, title: "News", body: "Run command"}), false);
    run.status = "completed";
    assert.equal(notify({kind: "completed", id: run.turnID, sessionID: run.sessionID, title: "News", body: "Done"}), true);
    await notifier.poll();
    await notifier.poll();
    assert.equal(sent.length, 2, "SSE completion and the scheduled snapshot use the same turn ID, regardless of old attentionID");
  } finally { notifier.stop(); }
});
