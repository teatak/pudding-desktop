import type { QueryClient } from "@tanstack/react-query";
import type { UIContextPart } from "@/state/uiContextStore";
import { savePageDraft, usePageDrafts } from "./page/drafts";
import { saveSheetDraft, useSheetDrafts } from "./sheetDrafts";

// Both split composers reference the displayed resource, including its local
// draft. Never silently send a model to a stale saved copy or overwrite a conflict.
export async function prepareStudioUIContext(context: UIContextPart, token: string, client: QueryClient, saveFirstMessage: string) {
  if (context.surface !== "studio" || context.resource !== "studio_item" || !context.id) return;
  const id = context.id;
  if (context.kind === "page") {
    if (usePageDrafts.getState().drafts[id]) await savePageDraft(id, token, client);
    if (usePageDrafts.getState().drafts[id]) throw new Error(saveFirstMessage);
  } else if (context.kind === "sheet") {
    if (useSheetDrafts.getState().drafts[id]) await saveSheetDraft(id, token, client);
    if (useSheetDrafts.getState().drafts[id]) throw new Error(saveFirstMessage);
  }
}
