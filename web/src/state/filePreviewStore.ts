import { create } from "zustand";

import type { TurnFileChange } from "@/api/client";
import { desktopBridge } from "@/lib/desktopBridge";
import { turnFileDiffChanges } from "@/lib/turnFileChanges";
import { fileWorkspaceTabKey, openWorkspaceTab, setWorkspaceOpen } from "@/state/workspaceStore";

type TextPreview = {
  callID?: string;
  content: string;
  focusLine?: number;
  lineStart: number;
  lineStep: 1 | -1;
  source: "code-location" | "diagnostic" | "read" | "search" | "slice" | "write";
  truncated: boolean;
};

type DiffPreview = {
  source: "turn-diff";
  turnID: string;
  fileChanges: TurnFileChange[];
  selectedFileChangeID?: string;
};

type LocalFilePreview = {
  source: "local-file";
  size: number;
  src?: string;
  dropped?: File;
  tooLarge?: boolean;
};

export type FilePreviewInput = { path: string; sessionID: string } & (TextPreview | DiffPreview | LocalFilePreview | { source: "image"; image: File } | { source: "pdf"; file: File });
export type FilePreview = FilePreviewInput & { id: string; openedAt: number };

type FilePreviewReveal = {
  previewID: string;
  serial: number;
  sessionID: string;
};

type FilePreviewState = {
  pendingReveal?: FilePreviewReveal;
  previews: Record<string, FilePreview[] | undefined>;
  clearPreviews: () => void;
  closePreview: (sessionID: string, previewID: string) => void;
  consumeReveal: (serial: number) => void;
  openPreview: (preview: FilePreviewInput) => string;
  selectFileChange: (sessionID: string, previewID: string, changeID: string) => void;
};

let revealSerial = 0;
let previewSerial = 0;
const EMPTY_PREVIEWS: FilePreview[] = [];

// A preview can outlive the mounted viewer while another tab is selected.
function releaseMedia(preview?: FilePreview) {
  if (preview?.source === "local-file" && preview.src) void desktopBridge()?.releaseLocalMedia?.(preview.src);
}

const useFilePreviewStore = create<FilePreviewState>((set) => ({
  previews: {},
  clearPreviews: () => set(state => {
    for (const previews of Object.values(state.previews)) previews?.forEach(releaseMedia);
    return { pendingReveal: undefined, previews: {} };
  }),
  closePreview: (sessionID, previewID) =>
    set((state) => {
      const sessionPreviews = state.previews[sessionID] || [];
      releaseMedia(sessionPreviews.find(preview => preview.id === previewID));
      const remaining = sessionPreviews.filter((preview) => preview.id !== previewID);
      if (remaining.length > 0) {
        return {
          previews: { ...state.previews, [sessionID]: remaining },
          pendingReveal: state.pendingReveal?.previewID === previewID ? undefined : state.pendingReveal,
        };
      }
      const { [sessionID]: _closed, ...previews } = state.previews;
      return {
        previews,
        pendingReveal: state.pendingReveal?.previewID === previewID ? undefined : state.pendingReveal,
      };
    }),
  consumeReveal: (serial) =>
    set((state) => (state.pendingReveal?.serial === serial ? { pendingReveal: undefined } : state)),
  openPreview: (preview) => {
    let openedPreviewID = "";
    set((state) => {
      const openedAt = Date.now();
      const sessionPreviews = state.previews[preview.sessionID] || [];
      const existing = sessionPreviews.find((entry) => entry.path === preview.path && (entry.source === "image") === (preview.source === "image"));
      if (!existing) {
        previewSerial += 1;
      } else if (preview.source !== "local-file" || existing.source !== "local-file" || preview.src !== existing.src) {
        releaseMedia(existing);
      }
      openedPreviewID = existing?.id || `file-preview-${previewSerial}`;
      revealSerial += 1;
      const openedPreview: FilePreview = { ...preview, id: openedPreviewID, openedAt };
      return {
        pendingReveal: { previewID: openedPreviewID, serial: revealSerial, sessionID: preview.sessionID },
        previews: {
          ...state.previews,
          [preview.sessionID]: existing
            ? sessionPreviews.map((entry) => (entry.id === existing.id ? openedPreview : entry))
            : [...sessionPreviews, openedPreview],
        },
      };
    });
    return openedPreviewID;
  },
  selectFileChange: (sessionID, previewID, changeID) =>
    set((state) => ({
      previews: {
        ...state.previews,
        [sessionID]: (state.previews[sessionID] || []).map((preview) =>
          preview.id === previewID && preview.source === "turn-diff" ? { ...preview, selectedFileChangeID: changeID } : preview,
        ),
      },
    })),
}));

export function openFilePreview(preview: FilePreviewInput) {
  const previewID = useFilePreviewStore.getState().openPreview(preview);
  if (preview.source === "turn-diff") {
    // Whether a turn diff belongs in the project tab depends on the resolved
    // workspace roots. Let WorkspacePane choose once that server state is ready.
    setWorkspaceOpen(preview.sessionID, true);
    return;
  }
  openWorkspaceTab(preview.sessionID, fileWorkspaceTabKey(previewID));
}

const loadingImages = new Map<string, Promise<void>>();

export function openImageFilePreview(sessionID: string, path: string, load: () => Promise<File | undefined>, show = openFilePreview) {
  const existing = useFilePreviewStore.getState().previews[sessionID]?.find(entry => entry.source === "image" && entry.path === path);
  if (existing) {
    show(existing);
    return Promise.resolve();
  }
  const key = JSON.stringify([sessionID, path]);
  const pending = loadingImages.get(key);
  if (pending) return pending;
  const request: Promise<void> = load().then(image => {
    if (image && loadingImages.get(key) === request) show({ source: "image", sessionID, path, image });
  }).finally(() => {
    if (loadingImages.get(key) === request) loadingImages.delete(key);
  });
  loadingImages.set(key, request);
  return request;
}

export function openTurnFileChanges(sessionID: string, turnID: string, changes: TurnFileChange[], selectedChangeID?: string) {
  const diffableChanges = turnFileDiffChanges(changes);
  if (!diffableChanges.length) {
    return;
  }
  const path = `turn-diff://${turnID}`;
  const previous = useFilePreviewStore.getState().previews[sessionID]?.find(entry => entry.path === path);
  const preferredID = selectedChangeID ?? (previous?.source === "turn-diff" ? previous.selectedFileChangeID : undefined);
  const selectedChange = diffableChanges.find((change) => change.id === preferredID) || diffableChanges[0];
  openFilePreview({
    fileChanges: diffableChanges,
    path,
    selectedFileChangeID: selectedChange.id,
    sessionID,
    source: "turn-diff",
    turnID,
  });
}

export function selectTurnFileChange(sessionID: string, previewID: string, changeID: string) {
  useFilePreviewStore.getState().selectFileChange(sessionID, previewID, changeID);
}

export function closeFilePreview(sessionID: string, previewID: string) {
  useFilePreviewStore.getState().closePreview(sessionID, previewID);
}

export function clearFilePreviews() {
  loadingImages.clear();
  useFilePreviewStore.getState().clearPreviews();
}

export function consumeFilePreviewReveal(serial: number) {
  useFilePreviewStore.getState().consumeReveal(serial);
}

export function useFilePreviews(sessionID?: string) {
  return useFilePreviewStore((state) => (sessionID ? state.previews[sessionID] || EMPTY_PREVIEWS : EMPTY_PREVIEWS));
}

export function useFilePreviewReveal(primarySessionID?: string, secondarySessionID?: string) {
  return useFilePreviewStore((state) => {
    const reveal = state.pendingReveal;
    return reveal && (reveal.sessionID === primarySessionID || reveal.sessionID === secondarySessionID)
      ? reveal
      : undefined;
  });
}
