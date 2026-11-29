import { useContext, useId, useLayoutEffect, useRef } from "react";
import { WidgetRuntimeContext, widgetRuntimeKey } from "./runtimeContext";

export type WidgetRequest = {
  method:
    | "query"
    | "action"
    | "requestAgent"
    | "linksList"
    | "linksCreate"
    | "linksRemove"
    | "exportFile"
    | "stateWrite"
    | "storageRead"
    | "storageWrite"
    | "interactionCandidates"
    | "interactionRemoveCandidate"
    | "interactionConnect"
    | "interactionControl"
    | "interactionNotify"
    | "interactionRequests";
  targetID?: string;
  operationID?: string;
  params: Record<string, unknown>;
  signal: AbortSignal;
};

// A viewport registers ownership; the provider keeps the native guest mounted.
export function WidgetFrame({ html, identity, title, sessionID = "library", visible = true,
  inspectionSurface = "main", onRequest, onError }: {
  html: string; identity: string; title: string; sessionID?: string; visible?: boolean;
  inspectionSurface?: "main" | "preview";
  onRequest: (request: WidgetRequest) => Promise<unknown>;
  onError?: (error: string) => void;
}) {
  const context = useContext(WidgetRuntimeContext);
  if (!context) throw new Error("WidgetRuntimeProvider is missing");
  const registrationID = useId();
  const element = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onRequest, onError });
  callbacks.current = { onRequest, onError };
  const { register } = context;
  useLayoutEffect(() => register(registrationID, {
    key: widgetRuntimeKey(sessionID, identity), sessionID, identity, html, title,
    active: visible, preview: inspectionSurface === "preview", element: element.current,
    onRequest: (request) => callbacks.current.onRequest(request),
    onError: (error) => callbacks.current.onError?.(error),
  }), [register, registrationID, sessionID, identity, html, title, visible, inspectionSurface]);
  return inspectionSurface === "preview" ? null
    : <div ref={element} data-widget-viewport className="absolute inset-0" />;
}
