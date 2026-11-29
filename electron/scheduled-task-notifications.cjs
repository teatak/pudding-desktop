// Notifications are observations of canonical run state; they never drive execution.
const { nativeText } = require("./native-i18n.cjs");
function createScheduledTaskNotifier({ fetchJSON, notify, getLocale = () => "en", intervalMs = 5000 }) {
  let timer = null;
  let stopped = true;
  let inFlight = null;
  let initialized = false;
  const latest = new Map();
  const active = new Map();
  function observe(run, baseline) {
    if (!run) return;
    const waiting =
      run.status === "awaiting_approval" || run.status === "awaiting_input";
    const terminal = run.status === "completed" || run.status === "failed";
    if (
      [
        "pending",
        "queued",
        "running",
        "awaiting_approval",
        "awaiting_input",
      ].includes(run.status)
    )
      active.set(run.id, run);
    else active.delete(run.id);
    if (!waiting && !terminal) return;
    if (!stopped) {
      try {
        // Baselines and deduplication belong to the shared native delivery boundary.
        const kind = { completed: "completed", failed: "failed", awaiting_approval: "approval", awaiting_input: "input" }[run.status];
        notify({ kind, id: waiting ? run.attentionID : run.turnID || run.id, sessionID: run.sessionID,
          title: run.name, body: nativeText(getLocale(), `scheduledTask_${run.status}`), runID: run.id }, { baseline });
      } catch {
        /* OS notification availability never affects task state. */
      }
    }
  }
  async function scan() {
    const { tasks } = await fetchJSON("/scheduled-tasks?includeDeleted=true");
    if (stopped) return;
    const observed = new Set();
    for (const task of tasks) {
      const previous = latest.get(task.id);
      if (initialized && task.latestRun && previous !== task.latestRun.id) {
        let offset = 0,
          done = false;
        do {
          const page = await fetchJSON(
            `/scheduled-tasks/${encodeURIComponent(task.id)}/runs?offset=${offset}`,
          );
          if (stopped) return;
          for (const run of page.runs) {
            observe(run, false);
            observed.add(run.id);
            if (run.id === previous) {
              done = true;
              break;
            }
          }
          if (!page.hasMore || !previous) done = true;
          offset += 50;
        } while (!done);
      }
      for (const run of [task.latestRun, task.activeRun]) {
        observe(run, !initialized);
        if (run) observed.add(run.id);
      }
      latest.set(task.id, task.latestRun?.id);
    }
    for (const [id, run] of [...active]) {
      if (observed.has(id)) continue;
      try {
        observe(
          await fetchJSON(
            `/sessions/${encodeURIComponent(run.sessionID)}/scheduled-task-runs/${encodeURIComponent(id)}`,
          ),
          false,
        );
      } catch (error) {
        if (error.status === 404) active.delete(id);
        else throw error;
      }
      if (stopped) return;
    }
    initialized = true;
  }
  function poll() {
    if (stopped || inFlight) return inFlight || Promise.resolve();
    inFlight = scan().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }
  return {
    start() {
      if (!stopped) return;
      stopped = false;
      void poll().catch(() => {});
      timer = setInterval(() => {
        void poll().catch(() => {});
      }, intervalMs);
      timer.unref?.();
    },
    stop() {
      stopped = true;
      clearInterval(timer);
      timer = null;
    },
    poll,
  };
}
module.exports = { createScheduledTaskNotifier };
