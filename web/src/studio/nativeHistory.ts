import { newClientID } from "@/lib/id";
import type { QueryClient } from "@tanstack/react-query";
import type { PageContent, SheetContent } from "@/contracts/studio";
import { getSheet, invalidateStudioItems, studioKeys, writeSheet } from "./client";
import { getPage, writePage } from "@/studio/page/client";
import { savePageDraft, usePageDrafts } from "./page/drafts";
import { saveSheetDraft, useSheetDrafts } from "./sheetDrafts";

// Restoration appends a complete snapshot. Save local edits first so they also
// remain recoverable; never use the old selective inverse/row-undo path.
export async function restoreNativeVersion(
  token: string,
  id: string,
  kind: "page" | "note" | "sheet",
  revision: string,
  client: QueryClient,
) {
  const hasDraft = () => (kind === "note" || kind === "page")
    ? !!usePageDrafts.getState().drafts[id]
    : !!useSheetDrafts.getState().drafts[id];
  if (hasDraft()) {
    await (kind === "sheet" ? saveSheetDraft : savePageDraft)(id, token, client);
  }
  if (hasDraft()) throw new Error("studio.ai.saveFirst");
  const cached = () => client.getQueryData<PageContent | SheetContent>(studioKeys.content(id));
  const beforeRead = cached()?.revisionID;
  const current = await (kind === "sheet" ? getSheet : getPage)(token, id);
  // An edit may have autosaved while the read was pending, clearing its draft.
  if (hasDraft() || cached()?.revisionID !== beforeRead)
    throw new Error("editor.restoreChanged");
  const saved = await (kind === "sheet" ? writeSheet : writePage)(token, id, {

    clientRequestID: newClientID(),
    expectedHash: current.contentHash,
    restoreRevision: revision,
  });
  await client.cancelQueries({ queryKey: studioKeys.content(id) });
  client.setQueryData(studioKeys.content(id), saved);
  await invalidateStudioItems(client);
}
