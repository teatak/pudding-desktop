import { z } from "zod";
import { isConnectedWidgetSession, registerWidgetPageSessions } from "./widgetConnections";

const interactionError = z.discriminatedUnion("code", [
  z.object({
    code: z.literal("widget_state_conflict"),
    message: z.string().max(2000),
    executed: z.literal(false),
    expectedStateVersion: z.number().int().nonnegative(),
    actualStateVersion: z.number().int().nonnegative(),
  }).strict(),
  z.object({
    code: z.literal("widget_interaction_failed"),
    message: z.string().max(2000),
  }).strict(),
  z.object({
    code: z.literal("widget_interaction_paused"),
    message: z.string().max(2000),
    executed: z.literal(false),
    targetID: z.string(),
    reason: z.string().optional(),
    nextStep: z.string(),
  }).strict(),
]);

export class WidgetInteractionError extends Error {
  readonly detail: z.infer<typeof interactionError>;

  constructor(raw: unknown) {
    const detail = interactionError.parse(raw);
    super(detail.message);
    this.detail = detail;
  }
}

// Execution metadata only. State and storage remain owned by the SDK and Core.
export const widgetObserveIncludes = ["text", "interfaces", "controls", "screenshot"] as const;
export type WidgetPageOperation =
  | { action: "observe"; include: (typeof widgetObserveIncludes)[number][]; offset?: number }
  | { action: "click"; selector?: string; x?: number; y?: number }
  | { action: "type"; selector: string; text: string; clear: boolean }
  | { action: "scroll"; selector?: string; deltaX: number; deltaY: number };
export type WidgetInteraction =
  | WidgetPageOperation
  | {
      action: "invoke";
      name: string;
      input: Record<string, unknown>;
      expectedStateVersion: number;
    };
export type WidgetTarget = {
  targetID: string;
  runID?: string;
  sessionID: string;
  itemID: string;
  revisionHash: string;
  bindingVersion: number;
  title: string;
};
export type WidgetActor = {
  participantID: string;
  runID: string;
  notificationID?: string;
};
type Entry = {
  target: WidgetTarget;
  available: () => boolean;
  execute: (
    operation: WidgetInteraction,
    sessionID: string,
    actor?: WidgetActor,
  ) => Promise<unknown>;
  tail: Promise<unknown>;
};
const targets = new Map<string, Entry>();

// A visible Studio conversation grants access to that item's library page only.
// Keep this independent of target IDs so refreshing the guest retains the grant.
export function registerStudioWidgetSession(itemID: string, sessionID: string) {
  return registerWidgetPageSessions(itemID, "library", [sessionID]);
}

// External access is selected only by the trusted MCP bridge, never tool input.
// Core authorization below still enforces page validity and run membership.
type Access = "session" | "external";
function canAccessTarget(target: WidgetTarget, sessionID: string, access: Access) {
  return access === "external" || target.sessionID === sessionID || !!target.runID || isConnectedWidgetSession(target.itemID, target.sessionID, sessionID);
}

export function registerWidgetTarget(
  target: WidgetTarget,
  available: Entry["available"],
  execute: Entry["execute"],
) {
  const entry = { target, available, execute, tail: Promise.resolve() };
  targets.set(target.targetID, entry);
  return () => {
    if (targets.get(target.targetID) === entry) targets.delete(target.targetID);
  };
}
export function listWidgetTargets(sessionID: string, access: Access = "session") {
  return [...targets.values()]
    .filter(
      (entry) =>
        canAccessTarget(entry.target, sessionID, access) &&
        entry.available(),
    )
    .map((entry) => entry.target);
}
export async function runWidgetInteraction(
  sessionID: string,
  targetID: string,
  operation: WidgetInteraction,
  authorize: (target: WidgetTarget) => Promise<WidgetActor | void>,
  access: Access = "session",
) {
  const entry = targets.get(targetID);
  if (!entry) throw new Error("Widget target expired; discover targets again. Reloading replaces the target ID without discarding saved page state. Check the discovered status before assuming the page was closed.");
  const check = () => {
    if (
      targets.get(targetID) !== entry ||
      !canAccessTarget(entry.target, sessionID, access) ||
      !entry.available()
    )
      throw new Error(
        "Widget target unavailable; open it in this session and discover targets again",
      );
  };
  check();
  const result = entry.tail
    .catch(() => {})
    .then(async () => {
      check();
      const runID = entry.target.runID;
      const actor = await authorize(entry.target);
      check(); // Closing, hiding or reloading while authorization was in flight revokes the operation.
      if (entry.target.runID !== runID)
        throw new Error("Widget participation changed; discover targets again");
      const value = await entry.execute(
        operation,
        sessionID,
        actor || undefined,
      );
      check();
      return value;
    });
  entry.tail = result;
  return result;
}

export function bindWidgetTarget(targetID: string, runID?: string) {
  const entry = targets.get(targetID);
  if (entry) entry.target.runID = runID;
}
