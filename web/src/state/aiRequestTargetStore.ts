import { create } from "zustand";

const STORAGE_KEY = "pudding.aiRequestTargets";

export type StudioRequest = {
  sessionID: string;
  clientMessageID: string;
  turnID?: string;
};

function readTargets(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}");
    return Object.fromEntries(
      // Empty means explicitly unselected; it must not fall back to the author
      // conversation again after an archive, restore or application restart.
      Object.entries(parsed).filter(([key, value]) => key && typeof value === "string"),
    ) as Record<string, string>;
  } catch {
    return {};
  }
}

// Only explicit destination preferences are persisted, never request text or retry payloads.
export const useAIRequestTargetStore = create<{
  byResource: Record<string, string>;
  requests: Record<string, StudioRequest>;
  select: (resourceKey: string, sessionID: string) => void;
  track: (resourceKey: string, request: StudioRequest) => void;
}>((set) => ({
  byResource: readTargets(),
  // Navigation keeps request identities only. Replies/status always come from REST.
  requests: {},
  track: (resourceKey, request) => set((state) => ({
    requests: { ...state.requests, [resourceKey]: request },
  })),
  select: (resourceKey, sessionID) => set((state) => {
    const byResource = { ...state.byResource, [resourceKey]: sessionID };
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(byResource));
    } catch {
      // Match other UI preferences: unavailable storage does not block the current window.
    }
    return { byResource };
  }),
}));
