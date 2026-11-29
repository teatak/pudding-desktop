import { createContext } from "react";
import type { WidgetRequest } from "./WidgetFrame";

export type WidgetRegistration = {
  key: string; sessionID: string; identity: string; html: string; title: string;
  active: boolean; preview: boolean; element: HTMLDivElement | null;
  onRequest: (request: WidgetRequest) => Promise<unknown>;
  onError: (error: string) => void;
};
export type WidgetViewport = { target: string; element: HTMLDivElement };
type RuntimeContext = {
  mainTargets: ReadonlySet<string>;
  register: (id: string, registration: WidgetRegistration) => () => void;
  registerViewport: (id: string, viewport: WidgetViewport) => () => void;
};
export const WidgetRuntimeContext = createContext<RuntimeContext | null>(null);
export const widgetRuntimeKey = (sessionID: string, identity: string) => `${sessionID}:${identity}`;
