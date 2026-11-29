import { request } from "@/api/client";
import { z } from "zod";
import {
  widgetPageOpen,
  widgetData,
  widgetPageSelection,
} from "@/contracts/widget";
export const openWidgetPage = (
  token: string,
  itemID: string,
  scope: string,
  revisionHash: string,
  targetID: string,
) =>
  request(
    token,
    `/studio/items/${encodeURIComponent(itemID)}/pages`,
    widgetPageOpen,
    { method: "POST", body: JSON.stringify({ scope, revisionHash, targetID }) },
  );
export const writeWidgetPage = (
  token: string,
  id: string,
  targetID: string,
  input: unknown,
  signal: AbortSignal,
) =>
  request(token, `/widget-pages/${encodeURIComponent(id)}`, widgetData, {
    method: "PUT",
    body: JSON.stringify({ ...(input as object), targetID }),
    signal,
  });
export const closeWidgetPages = (
  token: string,
  itemID: string,
  scope: string,
) =>
  request(
    token,
    `/studio/items/${encodeURIComponent(itemID)}/pages`,
    z.object({ closed: z.boolean() }),
    { method: "DELETE", body: JSON.stringify({ scope }) },
  );

export const widgetPageSelectionKey = (itemID: string, scope: string) =>
  ["widget-page-selection", itemID, scope] as const;
export const selectWidgetPage = (
  token: string,
  itemID: string,
  scope: string,
  revisionHash?: string,
) =>
  request(
    token,
    `/studio/items/${encodeURIComponent(itemID)}/pages/select`,
    widgetPageSelection,
    { method: "POST", body: JSON.stringify({ scope, revisionHash }) },
  );
export const authorizeWidgetPage = (
  token: string,
  itemID: string,
  revisionHash: string,
  targetID: string,
) =>
  request(
    token,
    `/studio/items/${encodeURIComponent(itemID)}/pages/authorize`,
    z.object({ authorized: z.boolean() }),
    { method: "POST", body: JSON.stringify({ revisionHash, targetID }) },
  );
