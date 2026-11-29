import { newClientID } from "@/lib/id";
import { create } from "zustand";
import { APIError } from "@/api/client";
import type { QueryClient } from "@tanstack/react-query";
import type { SheetContent, SheetOperation } from "@/contracts/studio";
import policy from "@/contracts/studio.json";
import {
  getSheet,
  invalidateStudioItems,
  studioKeys,
  writeSheet,
} from "./client";
import { applySheetOperations, parseSheetCell } from "./sheetModel";

type CellEdit = { rowID: string; columnID: string; text: string };
type Draft = {
  operations: SheetOperation[];
  cells: Record<string, CellEdit>;
  batch?: { clientRequestID: string; operations: SheetOperation[] };
  saving?: boolean;
  error?: string;
};
// Only unsaved raw inputs and operations. All views project them over the same
// canonical Query result; a request keeps its ID and payload until acknowledged.
export const useSheetDrafts = create<{
  drafts: Record<string, Draft | undefined>;
}>(() => ({ drafts: {} }));
const timers = new Map<string, ReturnType<typeof setTimeout>>();
export const sheetCellKey = (rowID: string, columnID: string) =>
  `${rowID}/${columnID}`;
const emptyDraft = (): Draft => ({ operations: [], cells: {} });
function put(id: string, draft?: Draft) {
  useSheetDrafts.setState((s) => {
    const drafts = { ...s.drafts };
    if (draft) drafts[id] = draft;
    else delete drafts[id];
    return { drafts };
  });
}
function schedule(id: string, token: string, client: QueryClient) {
  clearTimeout(timers.get(id));
  timers.set(
    id,
    setTimeout(() => {
      void saveSheetDraft(id, token, client);
    }, policy.autosaveMS),
  );
}
export function discardSheetDraft(id: string) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  put(id);
}
export function editSheetCell(
  id: string,
  rowID: string,
  columnID: string,
  text: string,
  token: string,
  client: QueryClient,
) {
  const draft = useSheetDrafts.getState().drafts[id] ?? emptyDraft();
  const protectedCount = draft.batch?.operations.length ?? 0;
  const operations = draft.operations.filter(
    (op, index) =>
      index < protectedCount ||
      op.kind !== "set_cell" ||
      op.rowID !== rowID ||
      op.columnID !== columnID,
  );
  put(id, {
    ...draft,
    operations,
    cells: {
      ...draft.cells,
      [sheetCellKey(rowID, columnID)]: { rowID, columnID, text },
    },
    error: undefined,
  });
  schedule(id, token, client);
}
export function projectSheet(content: SheetContent) {
  const draft = useSheetDrafts.getState().drafts[content.itemID];
  return draft?.operations.length
    ? applySheetOperations(content.body, draft.operations)
    : content.body;
}
function commitCells(id: string, client: QueryClient): Draft {
  const draft = useSheetDrafts.getState().drafts[id] ?? emptyDraft();
  const content = client.getQueryData<SheetContent>(studioKeys.content(id));
  if (!content) throw new Error("sheet.error.unavailable");
  const body = projectSheet(content);
  const operations = Object.values(draft.cells).map((edit): SheetOperation => {
    const column = body.columns.find((c) => c.id === edit.columnID);
    if (!column || !body.rows.some((r) => r.id === edit.rowID))
      throw new Error("sheet.error.deleted");
    return {
      kind: "set_cell",
      rowID: edit.rowID,
      columnID: edit.columnID,
      value: parseSheetCell(column, edit.text),
    };
  });
  if (draft.operations.length + operations.length > policy.maxSheetOperations)
    throw new Error("sheet.error.batchSize");
  applySheetOperations(body, operations);
  return {
    ...draft,
    operations: [...draft.operations, ...operations],
    cells: {},
    error: undefined,
  };
}
export function enqueueSheetOperations(
  id: string,
  operations: SheetOperation[],
  token: string,
  client: QueryClient,
) {
  if (operations.length > policy.maxSheetOperations)
    throw new Error("sheet.error.batchSize");
  const draft = commitCells(id, client);
  const content = client.getQueryData<SheetContent>(studioKeys.content(id))!;
  const combined = [...draft.operations, ...operations];
  if (combined.length > policy.maxSheetOperations)
    throw new Error("sheet.error.batchSize");
  applySheetOperations(content.body, combined);
  put(id, { ...draft, operations: combined });
  schedule(id, token, client);
}
export async function saveSheetDraft(
  id: string,
  token: string,
  client: QueryClient,
): Promise<boolean> {
  clearTimeout(timers.get(id));
  timers.delete(id);
  let draft = useSheetDrafts.getState().drafts[id];
  if (!draft) return true;
  if (draft.saving) return false;
  try {
    // Keep a failed/uncertain batch unchanged for an idempotent retry. Raw input
    // typed afterwards is converted only after that batch is acknowledged.
    if (!draft.batch) draft = commitCells(id, client);
    if (!draft.operations.length) {
      if (!Object.keys(draft.cells).length) put(id);
      return true;
    }
    const batch = draft.batch ?? {
      clientRequestID: newClientID(),
      operations: draft.operations,
    };
    put(id, { ...draft, batch, saving: true, error: undefined });
    const saved = await writeSheet(token, id, batch);
    // A read begun before this write must neither replace its acknowledgement
    // nor satisfy the fresh read below by Query request deduplication.
    await client.cancelQueries({ queryKey: studioKeys.content(id) });
    const latest = useSheetDrafts.getState().drafts[id];
    if (!latest) return false; // Deleted while the request was in flight.
    const remaining = {
      operations: latest.operations.slice(batch.operations.length),
      cells: latest.cells,
    };
    put(
      id,
      remaining.operations.length || Object.keys(remaining.cells).length
        ? remaining
        : undefined,
    );
    client.setQueryData(studioKeys.content(id), saved);
    // An idempotent retry may return an older version than an external edit.
    await client.fetchQuery({
      queryKey: studioKeys.content(id),
      queryFn: () => getSheet(token, id),
      staleTime: 0,
    });
    void invalidateStudioItems(client);
    if (useSheetDrafts.getState().drafts[id]) schedule(id, token, client);
    return true;
  } catch (error) {
    const latest = useSheetDrafts.getState().drafts[id];
    if (latest)
      put(id, {
        ...latest,
        batch:
          error instanceof APIError && error.status >= 400 && error.status < 500
            ? undefined
            : latest.batch,
        saving: false,
        error: error instanceof Error ? error.message : String(error),
      });
    void client.invalidateQueries({ queryKey: studioKeys.content(id) });
    return false;
  }
}

export function sheetExportBody(id: string, client: QueryClient) {
  const draft = commitCells(id, client);
  return applySheetOperations(
    client.getQueryData<SheetContent>(studioKeys.content(id))!.body,
    draft.operations,
  );
}
