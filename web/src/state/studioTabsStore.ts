import { create } from "zustand";
import { persist } from "zustand/middleware";

export const recentShortcutLimit = 16;
export type WidgetVisit = { id: string; openedAt: number };

type StudioTabsState = {
  tabs: string[];
  lastSelectedID?: string;
  recentWidgets: WidgetVisit[];
  recordWidgetOpen: (id: string) => void;
  select: (id: string) => void;
  close: (id: string) => void;
  prune: (validIDs: Iterable<string>) => void;
  move: (active: string, over: string) => void;
};

// Persist open-tab UI state across restarts; studio items still come from the API.
export const useStudioTabsStore = create<StudioTabsState>()(
  persist(
    (set) => ({
      tabs: [],
      recentWidgets: [],
      recordWidgetOpen: (id) =>
        set(({ recentWidgets }) => ({
          recentWidgets: [
            { id, openedAt: Date.now() },
            ...recentWidgets.filter(visit => visit.id !== id),
          ].slice(0, recentShortcutLimit),
        })),
      select: (id) =>
        set((state) => {
          const alreadyOpen = state.tabs.includes(id);
          if (alreadyOpen && state.lastSelectedID === id) return state;
          return {
            tabs: alreadyOpen ? state.tabs : [...state.tabs, id],
            lastSelectedID: id,
          };
        }),
      close: (id) =>
        set((state) => {
          const index = state.tabs.indexOf(id);
          if (index < 0) return state;
          const tabs = state.tabs.filter((tab) => tab !== id);
          return {
            tabs,
            lastSelectedID:
              state.lastSelectedID === id
                ? tabs[Math.min(index, tabs.length - 1)]
                : state.lastSelectedID,
          };
        }),
      prune: (validIDs) =>
        set((state) => {
          const valid = new Set(validIDs);
          const tabs = state.tabs.filter((tab) => valid.has(tab));
          const recentWidgets = state.recentWidgets.filter(visit => valid.has(visit.id));
          const lastSelectedID =
            state.lastSelectedID && valid.has(state.lastSelectedID)
              ? state.lastSelectedID
              : tabs[tabs.length - 1];
          if (
            tabs.length === state.tabs.length &&
            recentWidgets.length === state.recentWidgets.length &&
            lastSelectedID === state.lastSelectedID
          ) {
            return state;
          }
          return { tabs, lastSelectedID, recentWidgets };
        }),
      // 与工作区标签相同的 arrayMove 语义：拖到哪个标签上就占它的位置，向左向右都成立。
      move: (active, over) =>
        set((state) => {
          const from = state.tabs.indexOf(active);
          const to = state.tabs.indexOf(over);
          if (from < 0 || to < 0 || from === to) return state;
          const tabs = [...state.tabs];
          tabs.splice(to, 0, ...tabs.splice(from, 1));
          return { tabs };
        }),
    }),
    {
      name: "pudding-studio-tabs",
      partialize: ({ tabs, lastSelectedID, recentWidgets }) => ({ tabs, lastSelectedID, recentWidgets }),
    },
  ),
);
