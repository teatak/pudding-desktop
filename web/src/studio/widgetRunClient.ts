import { request } from "@/api/client";
import {
  widgetRun,
  widgetParticipant,
  type WidgetRun,
} from "@/contracts/widget";
const path = (id: string) => `/widget-runs/${encodeURIComponent(id)}`;
export const createWidgetRun = (
  token: string,
  itemID: string,
  input: {
    targetID: string;
    revisionHash: string;
    bindingVersion: number;
    participants: { sessionID?: string; externalID?: string; name?: string }[];
  },
) =>
  request(
    token,
    `/studio/items/${encodeURIComponent(itemID)}/runs`,
    widgetRun,
    { method: "POST", body: JSON.stringify(input) },
  );
export const getWidgetRun = (token: string, id: string) =>
  request(token, path(id), widgetRun);
export const changeWidgetRun = (
  token: string,
  id: string,
  action: "pause" | "resume" | "stop" | "heartbeat",
  signal?: AbortSignal,
) =>
  request(token, path(id), widgetRun, {
    method: "PATCH",
    body: JSON.stringify({ action }),
    signal,
  });
export const authorizeWidgetRun = (
  token: string,
  id: string,
  sessionID: string,
  notificationID?: string,
) =>
  request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/widget-runs/${encodeURIComponent(id)}/authorize`,
    widgetParticipant,
    { method: "POST", body: JSON.stringify({ notificationID }) },
  );
export const notifyWidgetRun = (
  token: string,
  id: string,
  notification: unknown,
  stateVersion: number,
  actor?: string,
) =>
  request(token, `${path(id)}/notifications`, widgetRun, {
    method: "POST",
    body: JSON.stringify({ notification, stateVersion, actor }),
  });
export const setWidgetRequests = (
  token: string,
  id: string,
  requests: unknown,
) =>
  request(token, `${path(id)}/requests`, widgetRun, {
    method: "PUT",
    body: JSON.stringify({ requests }),
  });
// Keep session IDs and provider/CLI diagnostics in the trusted desktop UI.
export function publicWidgetRun(run: WidgetRun) {
  return {
    ...run,
    receipts: run.receipts.map(receipt => ({
      ...receipt,
      deliveries: receipt.deliveries.map(({ error, ...delivery }) => delivery),
    })),
    participants: run.participants.map(({ sessionID, externalID, ...participant }) => ({
      ...participant,
      kind: externalID ? "external" : sessionID ? "session" : "human",
    })),
  };
}

export const setWidgetParticipants = (
  token: string,
  id: string,
  participants: { sessionID?: string; externalID?: string; name?: string }[],
) =>
  request(token, `${path(id)}/participants`, widgetRun, {
    method: "PUT",
    body: JSON.stringify({ participants }),
  });

export const authorizeExternalWidgetRun = (
  token: string, id: string, externalID: string, notificationID?: string,
) => request(token, `${path(id)}/authorize-external`, widgetParticipant, {
  method: "POST", body: JSON.stringify({ externalID, notificationID }),
});
