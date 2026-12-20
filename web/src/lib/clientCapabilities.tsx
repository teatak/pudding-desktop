import { createContext, useContext } from "react";
import { desktopBridge } from "@/lib/desktopBridge";
import { isWindowsShell } from "@/state/shell";

export const desktopCapabilities = {
  autoFocusComposer: true,
  // initShellMode runs after imports. Windows Core has no voice runtime.
  get voice() { return !isWindowsShell(); },
  nativeActions: true, workspace: true, configuration: true,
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

export function useCanCall() {
  const capabilities = useClientCapabilities();
  return capabilities.voice && capabilities.nativeActions && Boolean(desktopBridge()) && /^Mac/.test(navigator.platform);
}

export function hasComposerModel(resolvedModel: unknown) {
  return Boolean(resolvedModel);
}
