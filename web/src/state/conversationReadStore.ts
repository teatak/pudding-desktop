import { create } from "zustand";

// Expanded transcript surfaces can acknowledge completion; compact composers
// still own their event streams without counting as a viewed conversation.
export const useConversationReadStore = create<{
  sessions: Record<string, string>;
  setSession: (surface: string, sessionID?: string) => void;
}>((set) => ({
  sessions: {},
  setSession: (surface, sessionID) => set(state => {
    if (state.sessions[surface] === sessionID) return state;
    const sessions = { ...state.sessions };
    if (sessionID) sessions[surface] = sessionID;
    else delete sessions[surface];
    return { sessions };
  }),
}));
