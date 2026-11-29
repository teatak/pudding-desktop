import { create } from "zustand";

import { studioWorkspaceTabKey, openWorkspaceTab } from "@/state/workspaceStore";
import { getWidgetPreviews } from "@/studio/previewRuntime";

type StudioReveal = {
  mountID: string;
  serial: number;
  revisionHash?: string;
  sessionID: string;
};

type StudioRevealState = {
  latest?: StudioReveal;
  consume: (serial: number) => void;
  request: (sessionID: string, mountID: string, preview?: { revisionHash: string }) => void;
};

let revealSerial = 0;

const useStudioRevealStore = create<StudioRevealState>((set) => ({
  consume: (serial) =>
    set((state) => (state.latest?.serial === serial ? { latest: undefined } : state)),
  request: (sessionID, mountID, preview) =>
    set(() => {
      revealSerial += 1;
      return { latest: { mountID, serial: revealSerial, sessionID, ...preview } };
    }),
}));

export function requestStudioReveal(sessionID: string, mountID: string, preview?: { revisionHash: string }) {
  useStudioRevealStore.getState().request(sessionID, mountID, preview);
}

export function openStudioReveal(sessionID: string, mountID: string) {
  const preview = getWidgetPreviews()[sessionID];
  useStudioRevealStore.getState().request(sessionID, mountID,
    preview?.kind === "source" && preview.mountID === mountID ? { revisionHash: preview.revisionHash } : undefined);
  openWorkspaceTab(sessionID, studioWorkspaceTabKey(mountID));
}

export function consumeStudioReveal(serial: number) {
  useStudioRevealStore.getState().consume(serial);
}

export function useVisibleStudioReveal(primarySessionID?: string, secondarySessionID?: string) {
  return useStudioRevealStore((state) => {
    const reveal = state.latest;
    return reveal && (reveal.sessionID === primarySessionID || reveal.sessionID === secondarySessionID)
      ? reveal
      : undefined;
  });
}
