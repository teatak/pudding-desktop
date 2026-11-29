import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { AssistantHoliday } from "@/lib/assistantSeasonal";

type SeasonalState = {
  dismissedYears: Record<AssistantHoliday, Record<string, number>>;
  dismiss: (holiday: AssistantHoliday, sessionID: string, year: number) => void;
  reset: () => void;
};

// Local reminder preferences; outfits themselves are saved in the assistant API.
export const useAssistantSeasonalStore = create<SeasonalState>()(persist(set => ({
  dismissedYears: { halloween: {}, christmas: {}, springFestival: {} },
  reset: () => set({ dismissedYears: { halloween: {}, christmas: {}, springFestival: {} } }),
  dismiss: (holiday, sessionID, year) => set(state => ({
    dismissedYears: { ...state.dismissedYears, [holiday]: { ...state.dismissedYears[holiday], [sessionID]: year } },
  })),
}), {
  // Retain the existing key and migrate its Halloween decisions instead of showing them again.
  name: "pudding-assistant-halloween",
  version: 2,
  migrate: (persisted, version) => ({
    dismissedYears: version === 0
      ? { halloween: (persisted as { dismissedYearBySession: Record<string, number> }).dismissedYearBySession, christmas: {}, springFestival: {} }
      : { ...(persisted as Pick<SeasonalState, "dismissedYears">).dismissedYears, springFestival: {} },
  }),
  partialize: ({ dismissedYears }) => ({ dismissedYears }),
}));
