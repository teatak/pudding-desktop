import { create } from "zustand";
import { persist } from "zustand/middleware";

type RailGroupState = {
  collapsed: Record<string, boolean>;
  setExpanded: (key: string, expanded: boolean) => void;
};

// Keys identify the module and group, independently of translated labels or filtering.
export const useRailGroupStore = create<RailGroupState>()(persist((set) => ({
  collapsed: {},
  setExpanded: (key, expanded) => set(state => ({ collapsed: { ...state.collapsed, [key]: !expanded } })),
}), {
  name: "pudding-rail-groups",
  partialize: ({ collapsed }) => ({ collapsed }),
}));
