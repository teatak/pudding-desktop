import assert from "node:assert/strict";
import test from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";
const server = await createTestViteServer();
const { createScheduledTaskRequest } = await server.ssrLoadModule("/contracts/api.ts");
const { groupTimelinePoints, loadScheduledTaskDayRuns } = await server.ssrLoadModule("/src/lib/scheduledTaskTimeline.ts");

const task = {
  requestID: "create-1", name: "Daily report", prompt: "Summarize today's news",
  schedule: { kind: "daily", timezone: "Asia/Singapore", time: "09:00" },
};

test("scheduled task creation requires exactly one session target and a model for a new session", () => {
  assert.equal(createScheduledTaskRequest.safeParse({ ...task, sessionID: "existing" }).success, true);
  assert.equal(createScheduledTaskRequest.safeParse({ ...task, newSession: { provider: "configured", model: "model" } }).success, true);
  for (const target of [{}, { sessionID: "" }, { newSession: { provider: "configured", model: "" } }, { sessionID: "existing", newSession: { provider: "configured", model: "model" } }]) {
    assert.equal(createScheduledTaskRequest.safeParse({ ...task, ...target }).success, false);
  }
});

test("a single Cron rule survives create, update and display with its original timezone", async () => {
  const { patchScheduledTaskRequest, taskSchedule } = await server.ssrLoadModule("/contracts/api.ts");
  const { scheduleLabel } = await server.ssrLoadModule("/src/lib/scheduledTasks.ts");
  const { translate } = await server.ssrLoadModule("/src/i18n/index.ts");
  const t = (key: string, values?: Record<string, number>) => translate(key, values, "zh-CN");
  const schedule = { kind: "cron", timezone: "Asia/Shanghai", cron: "0 * * * *" };
  const created = createScheduledTaskRequest.parse({ ...task, sessionID: "existing", schedule });
  assert.deepEqual(created.schedule, schedule);
  const updated = { ...schedule, cron: "0 9,18 * * 1-5", startsAt: "2027-01-02T20:00:00+08:00", endsAt: "2027-01-08T18:00:00+08:00" };
  assert.deepEqual(patchScheduledTaskRequest.parse({ revision: 1, schedule: updated }).schedule, updated);
  const label = scheduleLabel(updated, "zh-CN", t);
  assert.ok(label.endsWith(updated.cron));
  assert.match(label, /09:00.*18:00.*星期一.*星期五/);
  assert.equal(scheduleLabel({ ...schedule, cron: "5 * * * *" }, "zh-CN", t), t("schedule.cronMinute", { minute: 5 }) + " · 5 * * * *");
  assert.equal(taskSchedule.safeParse({ ...updated, endsAt: updated.startsAt }).success, true);
  assert.equal(taskSchedule.safeParse({ ...updated, endsAt: "2027-01-02T11:59:00Z" }).success, false);
  assert.equal(taskSchedule.safeParse({ kind: "once", timezone: "UTC", at: updated.endsAt, startsAt: updated.startsAt }).success, false);
  for (const invalid of [{ cron: undefined }, { cron: "@hourly" }, { cron: "0 0 * * * *" }, { time: "12:00" }, { kind: "daily" }]) {
    assert.equal(taskSchedule.safeParse({ ...schedule, ...invalid }).success, false);
  }
});

test("Cron descriptions use the active language and avoid previews of unsupported syntax", async () => {
  const { describeCron } = await server.ssrLoadModule("/src/lib/scheduleCron.ts");
  const { supportedLocales } = await server.ssrLoadModule("/src/i18n/locales.ts");
  const { translate } = await server.ssrLoadModule("/src/i18n/index.ts");
  const descriptions = new Set();
  for (const locale of supportedLocales) {
    const t = (key: string, values?: Record<string, number>) => translate(key, values, locale);
    const text = describeCron("*/15 9-17 * SEP MON-FRI", locale, t);
    assert.match(text, /15/);
    descriptions.add(text);
    assert.equal(describeCron("0 * * * *", locale, t), t("schedule.cronHourly"));
  }
  assert.equal(descriptions.size, supportedLocales.length);
  for (const cron of ["5 *", "0 0 * * * *", "0 9 * * 7", "0 9 * * 1-7", "0 0 L * *", "*/0 * * * *", "60 * * * *"]) {
    assert.equal(describeCron(cron, "zh-CN", translate), "", cron);
  }
});

test("ended recurring schedules show the time limit separately from the last run", async () => {
  const { scheduledTaskStatus } = await server.ssrLoadModule("/src/lib/scheduledTasks.ts");
  const ended = { state: "ended", schedule: { kind: "cron", cron: "5 * * * *", endsAt: "2027-01-08T18:00:00Z" }, latestRun: { status: "completed" } };
  assert.equal(scheduledTaskStatus(ended), "ended");
  assert.equal(scheduledTaskStatus({ ...ended, schedule: { kind: "once" } }), "completed");
  assert.equal(scheduledTaskStatus({ ...ended, latestRun: { status: "failed" } }), "failed");
  assert.equal(scheduledTaskStatus({ ...ended, activeRun: { status: "awaiting_approval" } }), "awaiting_approval");
});

test("run history explains a local agent start refusal and preserves other failure details", async () => {
  const { scheduledRunReason } = await server.ssrLoadModule("/src/lib/scheduledTasks.ts");
  const { translate } = await server.ssrLoadModule("/src/i18n/index.ts");
  const t = (key: string, values?: Record<string, string>) => translate(key, values, "zh-CN");
  const refusal = "local Agent conversations require an interactive desktop request";
  const run = { source: "scheduled", status: "failed", handoff: "failed", reason: refusal };
  for (const action of [t("schedule.run"), t("schedule.runAgain")]) {
    assert.equal(scheduledRunReason(run, action, t), t("schedule.localAgentStartDeclined", { action }));
    const codex = { ...run, reason: "Codex requires a manual start for scheduled tasks" };
    assert.equal(scheduledRunReason(codex, action, t), t("schedule.codexManualRun", { action }));
  }
  const action = t("schedule.run");
  assert.equal(scheduledRunReason({ ...run, reason: "session archived" }, action, t), "session archived");
  assert.equal(scheduledRunReason({ ...run, handoff: "submitted", detail: refusal }, action, t), refusal);
});

test("today's timeline reads all pages, includes repeated runs and stops at the accepted-day boundary", async () => {
  const start = Date.parse("2026-11-15T00:00:00Z"), end = start + 86400000;
  const run = (id: string, hour: number, extra = {}) => ({ id, taskID: "one-task",
    scheduledFor: new Date(start + hour * 3600000).toISOString(),
    acceptedAt: new Date(start + hour * 3600000).toISOString(), status: "completed", ...extra });
  const offsets: number[] = [];
  const result = await loadScheduledTaskDayRuns(async (offset: number) => {
    offsets.push(offset);
    return offset === 0
      ? { runs: [run("afternoon", 15), run("morning", 9)], hasMore: true }
      : { runs: [run("missed-range", -24, { acceptedAt: new Date(start + 3600000).toISOString(), skippedThrough: new Date(start + 1800000).toISOString(), status: "skipped" }), run("yesterday", -1)], hasMore: true };
  }, start, end);
  assert.deepEqual(offsets, [0, 2]);
  assert.deepEqual(result.map((run: { id: string }) => run.id), ["missed-range", "morning", "afternoon"]);
});

test("daily history includes the start, excludes the end and surfaces paging failures", async () => {
  const start = Date.parse("2026-11-15T00:00:00Z"), end = start + 86400000;
  const result = await loadScheduledTaskDayRuns(async () => ({ runs: [
    { id: "next-day", scheduledFor: new Date(end).toISOString(), acceptedAt: new Date(end).toISOString() },
    { id: "midnight", scheduledFor: new Date(start).toISOString(), acceptedAt: new Date(start).toISOString() },
    { id: "previous-day", scheduledFor: new Date(start - 1).toISOString(), acceptedAt: new Date(start - 1).toISOString() },
  ], hasMore: false }), start, end);
  assert.deepEqual(result.map((run: { id: string }) => run.id), ["midnight"]);
  await assert.rejects(loadScheduledTaskDayRuns(async () => { throw new Error("offline"); }, start, end), /offline/);
});

test("timeline clusters overlapping runs without losing identity, and separates them when space permits", () => {
  const points = [{ id: "later", at: 60 }, { id: "first", at: 20 }, { id: "same-time", at: 20 }, { id: "nearby", at: 22 }];
  const ids = (width: number) => groupTimelinePoints(points, 0, 100, width).map((group: { points: typeof points }) => group.points.map(point => point.id));
  assert.deepEqual(ids(500), [["first", "same-time", "nearby"], ["later"]]);
  assert.deepEqual(ids(2000), [["first", "same-time"], ["nearby"], ["later"]]);
  assert.deepEqual(points.map(point => point.id), ["later", "first", "same-time", "nearby"]);
  assert.deepEqual(groupTimelinePoints([], 0, 100, 500), []);
});

test("timeline buttons remain inside the axis at both day boundaries", () => {
  const groups = groupTimelinePoints([{ at: 0 }, { at: 1 }, { at: 99 }, { at: 100 }], 0, 100, 500);
  assert.deepEqual(groups.map((group: { points: unknown[]; left: number }) => [group.points.length, group.left]), [[2, 12], [2, 488]]);
});
