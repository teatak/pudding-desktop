// Local exports include bounded base64 file data; other RPC limits are unchanged.
export const maxWidgetExportRequestBytes = 12 * 1024 * 1024;

export async function executePreparedWidgetAction(
  action: { confirmationRequired?: boolean },
  signal: AbortSignal,
  confirm: () => Promise<unknown>,
  execute: () => Promise<unknown>,
) {
  signal.throwIfAborted();
  // Older hosts omit the field and must retain their confirmation flow.
  return action.confirmationRequired === false ? execute() : confirm();
}

type RequestState = {
  method: string;
  visible: boolean;
  connected: boolean;
  bytes: number;
  maxBytes: number;
};

export function widgetRequestRejection(request: RequestState) {
  if (request.bytes > (request.method === "exportFile" ? maxWidgetExportRequestBytes : request.maxBytes))
    return {
      code: "request_too_large",
      message: "Widget request exceeds the payload size limit",
    };
  // Candidates are read-only opening context. Hidden/preloaded pages initialize
  // before their viewport is shown and must not permanently lose this one read.
  if (
    !request.visible &&
    request.method !== "interactionCandidates" &&
    (!request.connected ||
      ![
        "interactionNotify",
        "interactionRequests",
        "stateWrite",
        "storageRead",
        "storageWrite",
      ].includes(request.method))
  )
    return {
      code: "widget_hidden",
      message: "Open the widget before performing this action",
    };
  return null;
}

// A queued activity mutation still belongs to the run/caller that submitted it.
export function widgetQueuedRunRejection(method: string, queuedRunID: string | undefined,
  currentRunID: string | undefined, actorRunID?: string) {
  const runBound = ["interactionNotify", "interactionRequests", "interactionControl", "interactionConnect"].includes(method);
  if ((actorRunID !== undefined && actorRunID !== currentRunID) || (runBound && queuedRunID !== currentRunID))
    return { code: "widget_run_changed", message: "Widget run changed while the request was waiting" };
  return null;
}
