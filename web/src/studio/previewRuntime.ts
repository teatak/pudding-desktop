import { useSyncExternalStore } from "react";
import { AUTOMATION_PREVIEW_DISMISS_DELAY_MS } from "../lib/automationPreview";

export type WidgetPreviewTarget = { sessionID: string; id: string; mountID: string; revisionHash: string };
export type WidgetInteractionPreview = {
  kind: "interaction"; sessionID: string; ownerSessionID: string; id: string;
  revisionHash: string; bindingVersion: number; targetID: string; title: string;
  phase: "interacting" | "complete";
};
export type WidgetPreviewActivity =
  | (WidgetPreviewTarget & { kind: "source"; phase: "preview" | "inspecting" | "complete" })
  | WidgetInteractionPreview;
let previews: Record<string, WidgetPreviewActivity> = {};
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const publish = (next: typeof previews) => { previews = next; for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const getWidgetPreviews = () => previews;
export const useWidgetPreviews = () => useSyncExternalStore(subscribe, getWidgetPreviews);

function expire(activity: WidgetPreviewActivity) {
  clearTimeout(timers.get(activity.sessionID));
  timers.set(activity.sessionID, setTimeout(() => {
    if (previews[activity.sessionID] === activity) closeWidgetPreview(activity.id, activity.revisionHash, activity.sessionID);
  }, AUTOMATION_PREVIEW_DISMISS_DELAY_MS));
}
export function showWidgetPreview(target: WidgetPreviewTarget) {
  const activity: WidgetPreviewActivity = { ...target, kind: "source", phase: "preview" };
  publish({ ...previews, [target.sessionID]: activity });
  expire(activity);
}
export function closeWidgetPreview(id?: string, revisionHash?: string, sessionID?: string) {
  const next = { ...previews };
  for (const [session, activity] of Object.entries(next)) {
    if ((id && activity.id !== id) || (revisionHash && activity.revisionHash !== revisionHash) || (sessionID && session !== sessionID)) continue;
    clearTimeout(timers.get(session)); timers.delete(session); delete next[session];
  }
  publish(next);
}
export async function withWidgetPreviewInspection<T>(target: WidgetPreviewTarget, inspect: () => Promise<T>): Promise<T> {
  clearTimeout(timers.get(target.sessionID));
  const activity: WidgetPreviewActivity = { ...target, kind: "source", phase: "inspecting" };
  publish({ ...previews, [target.sessionID]: activity });
  try { return await inspect(); }
  finally {
    if (previews[target.sessionID] === activity) {
      const completed: WidgetPreviewActivity = { ...activity, phase: "complete" };
      publish({ ...previews, [target.sessionID]: completed });
      expire(completed);
    }
  }
}

// A shared guest has one native surface. Use the authorized presentation
// session; never create an authoring preview or another page.
export async function withWidgetInteractionPreview<T>(
  target: Omit<WidgetInteractionPreview, "kind" | "phase">,
  execute: () => Promise<T>,
): Promise<T> {
  closeWidgetInteractionPreview(target.targetID);
  clearTimeout(timers.get(target.sessionID));
  const activity: WidgetInteractionPreview = { ...target, kind: "interaction", phase: "interacting" };
  publish({ ...previews, [target.sessionID]: activity });
  try { return await execute(); }
  finally {
    if (previews[target.sessionID] === activity) {
      const completed: WidgetInteractionPreview = { ...activity, phase: "complete" };
      publish({ ...previews, [target.sessionID]: completed });
      expire(completed);
    }
  }
}

export function closeWidgetInteractionPreview(targetID: string) {
  const next = { ...previews };
  let changed = false;
  for (const [session, activity] of Object.entries(next)) {
    if (activity.kind !== "interaction" || activity.targetID !== targetID) continue;
    clearTimeout(timers.get(session)); timers.delete(session); delete next[session];
    changed = true;
  }
  if (changed) publish(next);
}
