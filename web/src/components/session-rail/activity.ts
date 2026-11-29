import type { ScheduledTaskRun, ScheduledTaskView, Session } from "@/api/client";
import { isTurnPhaseActive, useOverlayStore } from "@/state/overlayStore";

export type SessionGroupActivity = "waiting" | "running" | "completed" | undefined;

export type ObservedScheduledRun = Pick<ScheduledTaskRun, "id" | "status">;

export function scheduledTaskCompletionChanges(
  tasks: readonly ScheduledTaskView[],
  previous: ReadonlyMap<string, ObservedScheduledRun> | null,
  activeSessionIDs: ReadonlySet<string>,
) {
  const runs = new Map<string, ObservedScheduledRun>();
  const completedSessionIDs = new Set<string>();
  const startedSessionIDs = new Set<string>();
  const settledRuns: ScheduledTaskRun[] = [];
  for (const task of tasks) {
    const run = task.latestRun;
    if (!run) continue;
    runs.set(task.id, { id: run.id, status: run.status });
    const seen = previous?.get(task.id);
    if (!previous || (seen?.id === run.id && seen.status === run.status)) continue;
    if (run.status === "completed" || run.status === "failed" || run.status === "cancelled") settledRuns.push(run);
    if (run.status === "completed") {
      if (!activeSessionIDs.has(task.sessionID)) completedSessionIDs.add(task.sessionID);
    } else if (seen?.id !== run.id && run.status !== "skipped") {
      startedSessionIDs.add(task.sessionID);
    }
  }
  return { runs, completedSessionIDs, startedSessionIDs, settledRuns };
}

export function backgroundEventSessionIDs(
  sessions: Session[],
  activeSessionIDs: ReadonlySet<string>,
  runningTurns: Record<string, string | undefined>,
  turnPhases: ReturnType<typeof useOverlayStore.getState>["turnPhases"],
  audioInputOwner?: string,
  backgroundStreaming = true,
  assistantSessionID?: string,
) {
  // Remote HTTP/1 browsers reserve their limited connections for the visible
  // session and business requests; the shared rail refreshes its REST list.
  if (!backgroundStreaming) return [];
  // The rail owns listed roots and the fixed assistant. Child streams
  // belong to the presented workspace tab; duplicating them can
  // exhaust the browser's HTTP connections and block approvals and cancellation.
  return sessions.filter((session) => !activeSessionIDs.has(session.id) && (
    session.id === assistantSessionID || session.running || session.backgroundProcessCount > 0 || session.id === audioInputOwner
    || Boolean(runningTurns[session.id]) || isTurnPhaseActive(turnPhases[session.id])
  )).map((session) => session.id);
}

export function isSessionTurnRunning(
  session: Session,
  runningTurns: Record<string, string | undefined>,
  turnPhases: ReturnType<typeof useOverlayStore.getState>["turnPhases"],
) {
  const phase = turnPhases[session.id];
  if (phase && !isTurnPhaseActive(phase)) {
    return false;
  }
  return session.running || Boolean(runningTurns[session.id]) || isTurnPhaseActive(phase);
}

export function sessionGroupActivity(
  sessions: Session[],
  runningTurns: Record<string, string | undefined>,
  turnPhases: ReturnType<typeof useOverlayStore.getState>["turnPhases"],
  completedSessions: Record<string, boolean | undefined>,
  attentionSessions: ReadonlySet<string>,
): SessionGroupActivity {
  if (sessions.some(session => attentionSessions.has(session.id))) return "waiting";
  if (sessions.some((session) => isSessionTurnRunning(session, runningTurns, turnPhases))) {
    return "running";
  }
  return sessions.some((session) => completedSessions[session.id]) ? "completed" : undefined;
}
