import { createContext, useContext } from "react";

export const desktopCapabilities = {
  autoFocusComposer: true,
  nativeActions: true, voice: true, workspace: true, configuration: true,
  modelSettings: true, sessionManagement: true,
  studio: true, tasks: true, plugins: true, projects: true,
  embeddedBrowser: true, widgetRuntime: true, gitWrite: true,
};
export const remoteCapabilities = {
  autoFocusComposer: true,
  nativeActions: false, voice: false, workspace: true, configuration: false,
  modelSettings: true, sessionManagement: false,
  studio: true, tasks: true, plugins: true, projects: true,
  embeddedBrowser: false, widgetRuntime: false, gitWrite: false,
};
export type ClientCapabilities = typeof desktopCapabilities;
export const ClientCapabilitiesContext = createContext<ClientCapabilities>(desktopCapabilities);
export function useClientCapabilities() { return useContext(ClientCapabilitiesContext); }

export function hasComposerModel(resolvedModel: unknown) {
  return Boolean(resolvedModel);
}
