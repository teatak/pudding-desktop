import { create } from "zustand";
import { defaultConversationLayout, parseConversationLayout, type ConversationLayout } from "../studio/conversationLayout";

const storageKey = "pudding.studioConversationLayout.shared.v1";
function readSharedLayout(): ConversationLayout {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) || "null");
    const layout = parseConversationLayout(raw);
    if (layout) return layout;
  } catch { /* ignore */ }
  return defaultConversationLayout;
}

export const useStudioConversationStore = create<{
  layout: ConversationLayout;
  // Live surfaces join App's existing SSE ownership; never open duplicate streams.
  sessions: Record<string, string>;
  setSession: (surface: string, sessionID?: string) => void;
  update: (patch: Partial<ConversationLayout>) => void;
}>((set) => ({
  layout: readSharedLayout(),
  sessions: {},
  setSession: (surface, sessionID) => set((state) => {
    if (state.sessions[surface] === sessionID) return state;
    const sessions = { ...state.sessions };
    if (sessionID) sessions[surface] = sessionID;
    else delete sessions[surface];
    return { sessions };
  }),
  update: (patch) => set((state) => {
    const layout = { ...state.layout, ...patch };
    try { localStorage.setItem(storageKey, JSON.stringify(layout)); } catch { /* Preferences must not block editing. */ }
    return { layout };
  }),
}));

// Studio has one shared conversation surface; this is its resolved live target.
export function useStudioSessionID() {
  return useStudioConversationStore(state => Object.values(state.sessions)[0] || "");
}
