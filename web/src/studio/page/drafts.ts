import {mergePageBlockHints,pageBlockHintsChanged} from "./structure";
import { newClientID } from "@/lib/id";
import { create } from "zustand";
import type { QueryClient } from "@tanstack/react-query";
import type { PageContent, PageWrite, PageBlockHint } from "@/contracts/studio";
import policy from "@/contracts/studio.json";
import { APIError } from "@/api/client";
import { mergeMarkdownDraft } from "@/components/markdown/sourceRanges";
import { studioKeys, invalidateStudioItems } from "../client";
import { getPage, writePage } from "@/studio/page/client";

type Draft = {
  body: string;
  blockHints?: PageBlockHint[];
  base: PageContent;
  saving?: boolean;
  error?: string;
  conflict?: boolean;
  pendingWrite?: PageWrite;
};
// Only unsaved editing buffers live here. The REST query remains authoritative.
export const usePageDrafts = create<{
  drafts: Record<string, Draft | undefined>;
}>(() => ({ drafts: {} }));
const timers = new Map<string, ReturnType<typeof setTimeout>>();
function put(id: string, draft?: Draft) {
  usePageDrafts.setState((s) => {
    const drafts = { ...s.drafts };
    if (draft) drafts[id] = draft;
    else delete drafts[id];
    return { drafts };
  });
}
export function discardPageDraft(id: string) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  put(id);
}
export function changePageDraft(
  id: string,
  body: string,
  base: PageContent,
  token: string,
  client: QueryClient,
  blockHints?: PageBlockHint[],
) {
  const current = usePageDrafts.getState().drafts[id];
  put(id, { ...current, body, blockHints, base: current?.base ?? base, error: undefined });
  clearTimeout(timers.get(id));
  timers.set(
    id,
    setTimeout(() => {
      void savePageDraft(id, token, client);
    }, policy.autosaveMS),
  );
}
export async function savePageDraft(
  id: string,
  token: string,
  client: QueryClient,
  overwrite = false,
) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  const draft = usePageDrafts.getState().drafts[id];
  if (!draft || draft.saving || (draft.conflict && !overwrite)) return false;
  put(id, { ...draft, saving: true, error: undefined });
  try {
    const base = overwrite ? await getPage(token, id) : draft.base;
    const pending = !overwrite && draft.pendingWrite ? draft.pendingWrite : {
      clientRequestID: newClientID(),
      expectedHash: base.contentHash,
      body: draft.body,
      blockHints: draft.blockHints,
    };
    const beforeWrite = usePageDrafts.getState().drafts[id];
    if (!beforeWrite) return false;
    const needsWrite = !!draft.pendingWrite || draft.body !== base.body || pageBlockHintsChanged(base.structure,draft.blockHints);
    if (needsWrite) put(id, { ...beforeWrite, pendingWrite: pending });
    const saved = needsWrite ? await writePage(token, id, pending) : base;
    await client.cancelQueries({ queryKey: studioKeys.content(id) });
    const latest = usePageDrafts.getState().drafts[id];
    if (!latest) return false; // The document was deleted while saving.
    put(
      id,
      latest.body === saved.body && !pageBlockHintsChanged(saved.structure,latest.blockHints)
        ? undefined
        : { ...latest, base: saved, saving: false, conflict: false, pendingWrite: undefined },
    );
    client.setQueryData(studioKeys.content(id), saved);
    void invalidateStudioItems(client);
    if (usePageDrafts.getState().drafts[id])
      timers.set(
        id,
        setTimeout(() => {
          void savePageDraft(id, token, client);
        }, policy.autosaveMS),
      );
    return true;
  } catch (error) {
    const latest = usePageDrafts.getState().drafts[id];
    if (!latest) return false;
    const conflict = error instanceof APIError && error.status === 409;
    put(id, {
      ...latest,
      saving: false,
      conflict,
      pendingWrite: conflict ? undefined : latest.pendingWrite,
      error: conflict ? undefined : String(error),
    });
    if (conflict)
      void client.invalidateQueries({ queryKey: studioKeys.detail(id) });
    return false;
  }
}
export function observePage(id: string, latest: PageContent, token?: string, client?: QueryClient) {
  const draft = usePageDrafts.getState().drafts[id];
  if (
    draft &&
    !draft.saving &&
    !draft.pendingWrite &&
    (latest.revisionID !== draft.base.revisionID || latest.contentHash !== draft.base.contentHash)
  ) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    const merged = mergeMarkdownDraft(draft.base.body, draft.body, latest.body);
    const blockHints = merged === undefined ? null
      : mergePageBlockHints(draft.body, merged, draft.blockHints, latest, draft.base);
    if (merged === undefined || blockHints === null) {
      put(id, { ...draft, conflict: true });
      return;
    }
    put(id, merged === latest.body && !pageBlockHintsChanged(latest.structure, blockHints) ? undefined
      : { ...draft, body: merged, blockHints, base: latest, conflict: false });
    if (usePageDrafts.getState().drafts[id] && token && client)
      timers.set(id, setTimeout(() => { void savePageDraft(id, token, client); }, policy.autosaveMS));
  }
}
export async function preserveAndLoadPage(
  id: string,
  token: string,
  client: QueryClient,
) {
  const draft = usePageDrafts.getState().drafts[id];
  if (!draft || draft.saving) return;
  clearTimeout(timers.get(id));
  timers.delete(id);
  put(id, { ...draft, saving: true });
  try {
    const current = await writePage(token, id, {
      clientRequestID: newClientID(),
      body: draft.body,
      blockHints: draft.blockHints,
      expectedHash: draft.base.contentHash,
      preserveOnly: true,
    });
    await client.cancelQueries({ queryKey: studioKeys.content(id) });
    const latest = usePageDrafts.getState().drafts[id];
    if (!latest) return;
    put(
      id,
      latest.body === draft.body
        ? undefined : { ...latest, saving: false, pendingWrite: undefined },
    );
    client.setQueryData(studioKeys.content(id), current);
    void invalidateStudioItems(client);
  } catch (error) {
    const latest = usePageDrafts.getState().drafts[id];
    if (!latest) return;
    put(id, {
      ...latest,
      saving: false,
      error: String(error),
    });
    throw error;
  }
}
