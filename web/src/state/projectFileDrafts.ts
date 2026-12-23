import { create } from "zustand";
import { z } from "zod";
import { newClientID } from "@/lib/id";
import { apiURL } from "./apiBase";
import { usesCookieAuthentication } from "./apiTransport";

export const UNTITLED_ROOT = "untitled";

const schema = z.object({
  id: z.string(), sessionID: z.string(), rootID: z.string(), path: z.string(),
  baseContent: z.string(), baseRevision: z.string(), content: z.string(),
  externalRevision: z.string().optional(),
  submittedContent: z.string().optional(),
});
export type ProjectFileDraft = z.infer<typeof schema>;
export type FileDraftContent = Pick<ProjectFileDraft, "baseContent" | "baseRevision" | "content" | "externalRevision" | "submittedContent">;
const needsRecovery = (draft: FileDraftContent) => draft.content !== draft.baseContent || (draft.submittedContent !== undefined && draft.content !== draft.submittedContent);
type Selection = { rootID: string; path: string };
export const projectFileDraftKey = (sessionID: string, file: Selection) => JSON.stringify([sessionID, file.rootID, file.path]);
export const useProjectFileDrafts = create<{ drafts: Record<string, ProjectFileDraft> }>(() => ({ drafts: {} }));
export const getProjectFileDraft = (sessionID: string, file: Selection) => useProjectFileDrafts.getState().drafts[projectFileDraftKey(sessionID, file)];
export function putProjectFileDraft(sessionID: string, file: Selection, content?: FileDraftContent) {
  const key = projectFileDraftKey(sessionID, file);
  useProjectFileDrafts.setState(state => {
    const current = state.drafts[key];
    const next = content && (file.rootID === UNTITLED_ROOT || needsRecovery(content)) ? { ...content, rootID: file.rootID, path: file.path, sessionID, id: current?.id ?? newClientID() } : undefined;
    if (!next && !current) return state;
    if (next && current && Object.keys(next).every(k => next[k as keyof ProjectFileDraft] === current[k as keyof ProjectFileDraft])) return state;
    const drafts = { ...state.drafts };
    if (next) drafts[key] = next; else delete drafts[key];
    return { drafts };
  });
}
export function clearProjectFileDrafts() { useProjectFileDrafts.setState({ drafts: {} }); }
export const hasUnsavedChanges = (draft: ProjectFileDraft) => draft.rootID !== UNTITLED_ROOT || draft.content !== "";
export const hasProjectFileDrafts = () => Object.values(useProjectFileDrafts.getState().drafts).some(hasUnsavedChanges);

let disposeCurrent: (() => void) | undefined;
// Local storage is already isolated by the desktop user-data profile. Do not
// bind it to the managed daemon's ephemeral port. Remote buffers are scoped to
// the paired desktop URL and erased when that authorization expires.
export function startProjectFileDraftPersistence() {
  disposeCurrent?.();
  const endpoint = new URL(apiURL("/"), window.location.href);
  const scope = usesCookieAuthentication() ? endpoint.origin + endpoint.pathname : "desktop";
  const prefix = `pudding.project-drafts.v1:${encodeURIComponent(scope)}:`;
  let storage: Storage;
  try { storage = window.localStorage; } catch { return () => {}; }
  const drafts: Record<string, ProjectFileDraft> = {};
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(prefix)) continue;
      try {
        const draft = schema.parse(JSON.parse(storage.getItem(key) || "null"));
        if ((draft.rootID === UNTITLED_ROOT || needsRecovery(draft)) && prefix + projectFileDraftKey(draft.sessionID, draft) === key) drafts[key.slice(prefix.length)] = draft;
      } catch { /* A damaged buffer cannot hide other valid drafts. */ }
    }
  } catch { return () => {}; }
  useProjectFileDrafts.setState({ drafts });
  const pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer);
    for (const key of pending) {
      try {
        const value = useProjectFileDrafts.getState().drafts[key];
        if (value) storage.setItem(prefix + key, JSON.stringify(value)); else storage.removeItem(prefix + key);
        pending.delete(key);
      } catch { /* Keep the in-memory draft; beforeunload still protects it. */ }
    }
  };
  const unsubscribe = useProjectFileDrafts.subscribe((next, previous) => {
    for (const key of new Set([...Object.keys(next.drafts), ...Object.keys(previous.drafts)])) {
      if (next.drafts[key] !== previous.drafts[key]) pending.add(key);
    }
    clearTimeout(timer);
    // Discards and save acknowledgements must not resurrect on an immediate reload.
    if ([...pending].some(key => !next.drafts[key])) flush(); else timer = setTimeout(flush, 150);
  });
  window.addEventListener("beforeunload", flush);
  window.addEventListener("pagehide", flush);
  const dispose = () => { flush(); unsubscribe(); window.removeEventListener("beforeunload", flush); window.removeEventListener("pagehide", flush); if (disposeCurrent === dispose) disposeCurrent = undefined; };
  disposeCurrent = dispose;
  return dispose;
}
if (import.meta.hot) import.meta.hot.dispose(() => disposeCurrent?.());
