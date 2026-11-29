import type { QueryClient } from "@tanstack/react-query";
import { savePageDraft, usePageDrafts } from "./page/drafts";
import { saveSheetDraft, useSheetDrafts } from "./sheetDrafts";

type SavingStore = {
  getState: () => { drafts: Record<string, { saving?: boolean } | undefined> };
  subscribe: (listener: () => void) => () => void;
};
async function waitForSave(store: SavingStore, id: string) {
  if (!store.getState().drafts[id]?.saving) return;
  await new Promise<void>(resolve => {
    const unsubscribe = store.subscribe(() => {
      if (!store.getState().drafts[id]?.saving) { unsubscribe(); resolve(); }
    });
  });
}

export async function saveStudioDrafts(id: string, token: string, client: QueryClient) {
  await waitForSave(usePageDrafts, id);
  if (usePageDrafts.getState().drafts[id]) await savePageDraft(id, token, client);
  await waitForSave(useSheetDrafts, id);
  if (useSheetDrafts.getState().drafts[id]) await saveSheetDraft(id, token, client);
  return !usePageDrafts.getState().drafts[id] && !useSheetDrafts.getState().drafts[id];
}
