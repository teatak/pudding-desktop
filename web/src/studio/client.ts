import type { StudioIcon as StudioIconValue } from "@/contracts/studio";
import { newClientID } from "@/lib/id";
import { z } from "zod";
import { APIError, request } from "@/api/client";
import {
  studioItem,
  sheetContent,
  studioItemRevision,
  studioItemsResponse,
  studioItemRevisionsResponse,
} from "@/contracts/studio";
import {
  widgetLinkInput,
  widgetDraft,
  widgetDraftOpened,
  widgetData,
  type WidgetData,
  widgetLinksResponse,
  type WidgetLinkInput,
  widgetAction,
  widgetActionsResponse,
  widgetRevisionResponse,
  widgetBuildResult,
  widgetQueryResult,
  type WidgetBuildResult,
} from "@/contracts/widget";

const base = (id: string) => `/studio/items/${encodeURIComponent(id)}`;
export const studioKeys = {
  all: ["studio"] as const,
  archived: ["studio", "archived"] as const,
  detail: (id: string) => ["studio", id] as const,
  content: (id: string) => ["studio", id, "content"] as const,
  edits: (id: string) => ["studio", id, "edit-operations"] as const,
  revisions: (id: string) => ["studio", id, "revisions"] as const,
};
export const listStudioItems = (token: string) =>
  request(token, "/studio/items", studioItemsResponse);
export const listArchivedStudioItems = (token: string) =>
  request(token, "/studio/items?scope=archived", studioItemsResponse);
export const archiveStudioItem = (token: string, id: string, expectedRevision: number) =>
  request(token, `${base(id)}/archive`, studioItem, { method: "POST", body: JSON.stringify({ expectedRevision }) });
export const restoreStudioItem = (token: string, id: string, expectedRevision: number) =>
  request(token, `${base(id)}/restore`, studioItem, { method: "POST", body: JSON.stringify({ expectedRevision }) });
export const getStudioItem = (token: string, id: string) =>
  request(token, base(id), studioItem);
export const createWidget = (
  token: string,
  name: string,
  sourceSessionID?: string,
  appearance?: { icon: StudioIconValue; iconColor: string },
  creation?: { clientRequestID: string; initialFiles: Record<string, string> },
) =>
  request(token, "/studio/items", studioItem, {
    method: "POST",
    body: JSON.stringify({ kind: "widget", name, sourceSessionID, ...appearance, ...creation }),
  });
export const updateItemAppearance = (
  token: string,
  id: string,
  expectedRevision: number,
  icon: StudioIconValue,
  iconColor: string,
) => request(token, `${base(id)}/appearance`, studioItem, {
  method: "PATCH",
  body: JSON.stringify({ expectedRevision, icon, iconColor }),
});
export const deleteStudioItem = (
  token: string,
  id: string,
  expectedRevision: number,
) =>
  request(token, base(id), z.object({ deleted: z.string() }), {
    method: "DELETE",
    body: JSON.stringify({ expectedRevision }),
  });
export const listItemRevisions = (token: string, id: string) =>
  request(token, `${base(id)}/revisions`, studioItemRevisionsResponse);
export const readWidgetRevision = (
  token: string,
  id: string,
  hash: string,
) =>
  request(
    token,
    `${base(id)}/revisions/${encodeURIComponent(hash)}`,
    widgetRevisionResponse,
  );
export const startWidgetDraft = (
  token: string,
  id: string,
  copyName: string,
  clientRequestID?: string,
) => request(token, `${base(id)}/draft`, widgetDraftOpened, { method: "POST", body: JSON.stringify({copyName,clientRequestID}) });
export const writeWidgetDraftFile = (
  token: string,
  id: string,
  path: string,
  content: string | null,
  expectedDraftHash: string,
) => request(token, `${base(id)}/draft/file`, widgetDraft, {
  method: "PUT",
  body: JSON.stringify({ path, content, expectedDraftHash }),
});
export const commitWidgetDraft = (
  token: string,
  id: string,
  expectedDraftHash: string,
  clientRequestID: string = newClientID(),
) =>
  request(token, `${base(id)}/draft/commit`, studioItem, {
    method: "POST",
    body: JSON.stringify({ expectedDraftHash, clientRequestID }),
  });
export const activateWidget = (
  token: string,
  id: string,
  expectedRevision: number,
  revisionHash: string,
) =>
  request(token, `${base(id)}/activate`, studioItem, {
    method: "POST",
    body: JSON.stringify({ expectedRevision, revisionHash }),
  });
export const bindWidget = (
  token: string,
  id: string,
  expectedRevision: number,
  revisionHash: string,
  bindings: Record<string, string>,
) =>
  request(token, `${base(id)}/bindings`, studioItem, {
    method: "PUT",
    body: JSON.stringify({ expectedRevision, revisionHash, bindings }),
  });
export const queryWidget = (
  token: string,
  id: string,
  revisionHash: string,
  bindingVersion: number,
  operationID: string,
  params: Record<string, unknown>,
  signal: AbortSignal,
) =>
  request(
    token,
    `${base(id)}/queries/${encodeURIComponent(operationID)}`,
    widgetQueryResult,
    {
      method: "POST",
      body: JSON.stringify({ revisionHash, bindingVersion, params }),
      signal,
    },
  ).catch(error => {
    if (error instanceof TypeError && !signal.aborted) throw new APIError(0, "network_error");
    throw error;
  });
export async function buildWidget(
  token: string,
  id: string,
  hash: string,
): Promise<WidgetBuildResult> {
  const source = await readWidgetRevision(token, id, hash);
  if (!window.puddingElectronWidget)
    throw new Error("Desktop widget runtime unavailable");
  const result = widgetBuildResult.parse(
    await window.puddingElectronWidget.compile({
      revisionHash: hash,
      files: source.package.files,
    }),
  );
  if (result.ok) {
    const { revisionHash, sdkVersion, compilerVersion, dependencyHash, ok } =
      result;
    await request(token, `${base(id)}/build-receipts`, z.unknown(), {
      method: "POST",
      body: JSON.stringify({
        revisionHash,
        sdkVersion,
        compilerVersion,
        dependencyHash,
        ok,
      }),
    });
  }
  return result;
}

declare global {
  interface Window {
    puddingElectronWidget?: {
      operate: (webContentsID: number, input: import("./interactionRuntime").WidgetPageOperation) => Promise<unknown>;
      capture: (webContentsID: number) => Promise<string>;
      compile: (request: {
        revisionHash: string;
        files: Record<string, string>;
      }) => Promise<unknown>;
    };
  }
}

export const prepareWidgetAction = (
  token: string,
  id: string,
  revisionHash: string,
  bindingVersion: number,
  operationID: string,
  params: Record<string, unknown>,
  clientRequestID: string,
  targetID: string,
) =>
  request(
    token,
    `${base(id)}/actions/${encodeURIComponent(operationID)}/prepare`,
    widgetAction,
    {
      method: "POST",
      body: JSON.stringify({
        revisionHash,
        bindingVersion,
        params,
        clientRequestID,
        targetID,
      }),
    },
  );
export const executeWidgetAction = (
  token: string,
  id: string,
  actionID: string,
) =>
  request(
    token,
    `${base(id)}/action-runs/${encodeURIComponent(actionID)}/execute`,
    widgetAction,
    { method: "POST", body: JSON.stringify({ confirm: true }) },
  );
export const listWidgetActions = (token: string, id: string) =>
  request(token, `${base(id)}/actions`, widgetActionsResponse);

export const listWidgetLinks = (token: string, id: string) =>
  request(token, `${base(id)}/links`, widgetLinksResponse);
export const createWidgetLink = (
  token: string,
  id: string,
  expectedRevision: number,
  revisionHash: string,
  link: WidgetLinkInput,
) =>
  request(token, `${base(id)}/links`, widgetLinksResponse, {
    method: "POST",
    body: JSON.stringify({
      ...widgetLinkInput.parse(link),
      expectedRevision,
      revisionHash,
      confirm: true,
    }),
  });
export const removeWidgetLink = (
  token: string,
  id: string,
  expectedRevision: number,
  linkID: string,
) =>
  request(
    token,
    `${base(id)}/links/${encodeURIComponent(linkID)}`,
    widgetLinksResponse,
    {
      method: "DELETE",
      body: JSON.stringify({ expectedRevision, confirm: true }),
    },
  );

export const invalidateStudioItems = (
  client: import("@tanstack/react-query").QueryClient,
) =>
  Promise.all([
    client.invalidateQueries({ queryKey: studioKeys.all }),
    client.invalidateQueries({ queryKey: ["library"] }),
    client.invalidateQueries({
      predicate: (q) =>
        q.queryKey[0] === "session" && q.queryKey[2] === "studio",
    }),
  ]);

export const renameStudioItem = (token: string, item: import("@/contracts/studio").StudioItem, name: string, nameMode?: "auto" | "manual") =>
  request(token, base(item.id), studioItem, {
    method: "PATCH", body: JSON.stringify({ name, expectedRevision: item.revision, ...(nameMode ? { nameMode } : {}) }),
  });

export const getSheet = (token: string, id: string) =>
  request(token, `${base(id)}/content`, sheetContent);
export const writeSheet = (token: string, id: string, input: import("@/contracts/studio").SheetWrite) =>
  request(token, `${base(id)}/operations`, sheetContent, { method: "POST", body: JSON.stringify(input) });
export const readSheetRevision = (token: string, id: string, revision: string) =>
  request(token, `${base(id)}/revisions/${encodeURIComponent(revision)}`,
    z.object({ kind: z.literal("sheet"), revision: studioItemRevision }));

export const readWidgetData = (token: string, id: string, signal?: AbortSignal) =>
  request(token, `${base(id)}/data`, widgetData, { signal });
export const writeWidgetData = (token: string, id: string, revisionHash: string, expectedVersion: number, data: WidgetData["data"], targetID: string, signal?: AbortSignal) =>
  request(token, `${base(id)}/data`, widgetData, {
    method: "PUT", signal, body: JSON.stringify({ revisionHash, expectedVersion, data, targetID }),
  });

export const installWidgetPackage = (token:string,input:{
 packageJSON:string;packageHash:string;registryURL:string;packageID:string;version:string;
 mode:'install'|'upgrade';clientRequestID:string;locale:string;itemID?:string;expectedRevision?:number;
}) => request(token,'/studio/items/install',studioItem,{method:'POST',body:JSON.stringify(input)});
