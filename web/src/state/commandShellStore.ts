import { create } from "zustand";

import type { PowerShellInstallStart } from "@/lib/desktopBridge";

// Local installation feedback shared by composer notices. Installation state
// always comes from the daemon's /tools/command-shell status.
type CommandShellUIState = {
  install?: PowerShellInstallStart & { startedAt: number };
  installStarted: (start: PowerShellInstallStart) => void;
  installFinished: () => void;
};

export const useCommandShellStore = create<CommandShellUIState>((set) => ({
  installStarted: (start) => set({ install: { ...start, startedAt: Date.now() } }),
  installFinished: () => set({ install: undefined }),
}));
