import { create } from "zustand";
import { persist } from "zustand/middleware";

type SeasonalDecorState = {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
};

/** 本地持久化输入框节日装饰开关，默认开启，可在输入框快捷关闭并在设置中重新打开 */
export const useSeasonalDecorStore = create<SeasonalDecorState>()(
  persist(
    (set) => ({
      enabled: true,
      setEnabled: (enabled) => set({ enabled }),
    }),
    {
      name: "pudding-seasonal-decor",
      version: 1,
      partialize: ({ enabled }) => ({ enabled }),
    },
  ),
);
