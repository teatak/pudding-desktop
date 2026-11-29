import { create } from "zustand";

type Request = { clientMessageID: string; serial: number };
let serial = 0;
export const useQueuedInputRevealStore = create<{
  pending: Record<string, Request | undefined>;
  request: (sessionID: string, clientMessageID: string) => void;
  consume: (sessionID: string, serial: number) => void;
}>((set) => ({
  pending: {},
  request: (sessionID, clientMessageID) =>
    set((state) => ({
      pending: {
        ...state.pending,
        [sessionID]: { clientMessageID, serial: ++serial },
      },
    })),
  consume: (sessionID, serial) =>
    set((state) => {
      if (state.pending[sessionID]?.serial !== serial) return state;
      const { [sessionID]: _used, ...pending } = state.pending;
      return { pending };
    }),
}));
