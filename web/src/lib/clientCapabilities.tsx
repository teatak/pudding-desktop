import { createContext, useContext } from "react";
import { desktopBridge } from "@/lib/desktopBridge";
import type { RemoteMode } from "@/remote/protocol";
import { isWindowsShell } from "@/state/shell";

export const desktopCapabilities = {
  autoFocusComposer: true,
  nativeActions: true, voice: true, workspace: true, configuration: true,
  modelSettings: true, sessionManagement: true, sessionApprovalMode: true,
  studio: true, tasks: true, plugins: true, projects: true,
  embeddedBrowser: true, widgetRuntime: true, gitWrite: true,
};
export const remoteCapabilities = {
  autoFocusComposer: true,
  nativeActions: false, voice: false, workspace: true, configuration: false,
  modelSettings: true, sessionManagement: false, sessionApprovalMode: false,
  studio: true, tasks: true, plugins: true, projects: true,
  embeddedBrowser: false, widgetRuntime: false, gitWrite: false,
};
export type ClientCapabilities = typeof desktopCapabilities;
export function browserCapabilities(
  authorization: { device: { mode: RemoteMode }; canSetApprovalMode?: boolean } | undefined,
  hasHoverInput: boolean,
): ClientCapabilities {
  return {
    ...remoteCapabilities,
    autoFocusComposer: hasHoverInput,
    sessionApprovalMode: authorization?.device.mode === "relay" && authorization.canSetApprovalMode === true,
  };
}

export const ClientCapabilitiesContext = createContext<ClientCapabilities>(desktopCapabilities);
export function useClientCapabilities() { return useContext(ClientCapabilitiesContext); }

export function useCanCall() {
  const capabilities = useClientCapabilities();
  return capabilities.voice && capabilities.nativeActions && Boolean(desktopBridge()) &&
    (isWindowsShell() || /^Mac/.test(navigator.platform));
}

export function hasComposerModel(resolvedModel: unknown) {
  return Boolean(resolvedModel);
}
