import type { Locale } from "@/i18n/locales";
import type { RemoteDevice, RemotePairing } from "@/contracts/api";
type DirectoryPickerOptions = {
  buttonLabel?: string;
  message?: string;
  title?: string;
};

export type DesktopMenuCommand = "new-session" | "search-conversation" | "search-sessions" | "settings" | "inspect-browser-tab" | "reopen-browser-tab";
export type DesktopEditorCommand = "copy" | "cut" | "delete" | "paste" | "pasteAndMatchStyle" | "redo" | "selectAll" | "undo";

export type DesktopEditorContextMenuRequest = {
  canCopy: boolean;
  canCut: boolean;
  canDelete: boolean;
  canRedo: boolean;
  canSelectAll: boolean;
  canUndo: boolean;
  selectionText: string;
};

export type DesktopUpdateState = {
  source: "self" | "store";
  status: "unavailable" | "idle" | "checking" | "available" | "downloading" | "downloaded" | "preparing" | "installing";
  receivePreviewUpdates: boolean;
  version: string;
  percent: number | null;
  downloadMode: "automatic" | "manual" | null;
};

export type DesktopPermissionState = {
	supported: boolean;
	accessibility: boolean;
	screenRecording: boolean;
	camera: boolean;
	microphone: boolean;
};

export type DesktopPermission = "accessibility" | "screenRecording" | "camera" | "microphone";

export type ComputerUsePermission = "accessibility" | "screenRecording";

export type ComputerUsePermissionGuide = {
  requestID: string;
  required: ComputerUsePermission[];
  restartRequired: boolean;
  permissions: Array<{ permission: ComputerUsePermission; allowed: boolean }>;
};

export type DesktopApplicationIdentity = {
  appID: string;
  name: string;
  iconURL: string;
};

export type RemoteAccessMode = "lan" | "relay";
export type RemoteAccessSettings = {
  enabled: boolean;
  lan: { enabled: boolean; port: number };
  relay: { enabled: boolean; url: string; credentialConfigured: boolean };
};
export type RemoteAccessDevice = RemoteDevice;
export type RemoteAccessStatus = {
  settings: RemoteAccessSettings; desktopID: string; detectedLANAddress: string; lanHostname: string;
  lan: { state: "disabled" | "connected" | "error"; url?: string; ipURL?: string; error?: string };
  relay: { state: "disabled" | "connecting" | "connected" | "error"; url?: string; error?: string };
  devices: RemoteAccessDevice[];
  pairings: RemotePairing[];
};
export type RemoteAccessBridge = {
  getStatus: () => Promise<RemoteAccessStatus>;
  saveSettings: (settings: Omit<RemoteAccessSettings, "relay"> & { relay: { enabled: boolean; url: string; credential?: string } }) => Promise<RemoteAccessStatus>;
  createPairing: (mode: RemoteAccessMode, useIP?: boolean) => Promise<{ id: string; code: string; expiresAt: string; url: string }>;
  cancelPairing: (id: string) => Promise<void>; revokeDevice: (id: string) => Promise<void>;
};
export function remoteAccessBridge() { return desktopBridge()?.remoteAccess; }

export type WidgetMCPRequest = {
  id: string; externalID: string; method: "tools/list" | "tools/call";
  params: { name?: string; arguments?: Record<string, unknown> };
};
export type WidgetMCPClient = {
  id: string; name: string; connected: boolean;
  profile?: { model: string; provider: string };
};

export type ContentPDFRequest = { html: string };

export type LocalWidgetSource = {
  id: string; directory: string; name: string; files: Record<string, string>;
  clientRequestID: string; itemID?: string;
};
export type LocalWidgetDevelopmentEvent =
  | { kind: "state"; enabled: boolean }
  | { kind: "source"; snapshot: LocalWidgetSource }
  | { kind: "error"; id: string; message: string }
  | { kind: "stopped"; id: string };
export type BrowserPermission = {
  id: string;
  permission: "camera" | "microphone" | "location" | "clipboardRead" | "clipboardWrite";
  decision: "allowed" | "denied";
  origin: string;
  topOrigin: string;
  sessionID: string;
  tabID: string;
  windowID: string;
};
export type BrowserSiteInfo = {
  sessionID: string; tabID: string; pageID: string; origin: string;
  connection: "https" | "http" | "file" | "internal" | "loading" | "error" | "warning";
  errorCode?: string;
  certificate?: {protocol: string; issuer: string; issuerOrganization?: string; subject: string; validFrom: number; validTo: number};
  permissions: BrowserPermission[];
  canClear: boolean;
};
export type BrowserSiteAction = Pick<BrowserSiteInfo, "sessionID" | "tabID" | "pageID" | "origin">;
export type BrowserDownload = {
  id: string; sessionID: string; tabID: string; windowID: string;
  url: string; filename: string; sourceTitle?: string;
  state: "progressing" | "completed" | "failed" | "cancelled";
  receivedBytes: number; totalBytes: number; startedAt: string; finishedAt?: string;
  error?: string; errorCode?: string; path?: string;
  fileStatus?: "available" | "missing" | "unavailable";
};
export type BrowserDownloadList = {
  downloads: BrowserDownload[];
  historyError: {operation:"read" | "write"; message:string} | null;
  historyLimit: number;
};
type LocalFileInfo = { path: string; size: number; src?: string };
export type ProjectMediaResult = { src: string } | { reason: "denied" | "unavailable" | "unsupported" };

type ElectronDesktopBridge = {
  browserAuthentication?: {
    reset: () => Promise<{closedPages:number}>;
  };
  browserSiteInfo?: {
    get: (request: {sessionID: string; tabID: string}) => Promise<BrowserSiteInfo>;
    clear: (request: BrowserSiteAction) => Promise<{origin: string}>;
    revoke: (request: BrowserSiteAction & {permissionID: string}) => Promise<void>;
  };
  browserSiteData?: {
    list: () => Promise<string[]>;
    clear: (origin: string) => Promise<{origin: string}>;
  };
  browserDownloads?: {
    list: () => Promise<BrowserDownloadList>;
    cancel: (request:{downloadID:string}) => Promise<unknown>;
    reveal: (request:{downloadID:string}) => Promise<void>;
    remove: (request:{downloadID:string}) => Promise<{removed:number}>;
    clear: () => Promise<{removed:number}>;
    onChanged: (listener:(change?:{sessionID?:string})=>void) => () => void;
  };
  browserPermissions?: {
    list: () => Promise<BrowserPermission[]>;
    revoke: (id: string) => Promise<void>;
    onChanged: (listener: () => void) => () => void;
  };
  widgetDevelopment?: {
    state: () => Promise<{ enabled: boolean }>;
    setEnabled: (enabled: boolean) => Promise<{ enabled: boolean }>;
    choose: (labels: { title: string; buttonLabel: string }) => Promise<LocalWidgetSource | null>;
    read: (id: string) => Promise<LocalWidgetSource>;
    bind: (id: string, itemID: string | null) => Promise<string>;
    stop: (id: string) => Promise<void>;
    onUpdated: (listener: (event: LocalWidgetDevelopmentEvent) => void) => () => void;
  };
  widgetMCP?: {
    config?: () => Promise<{ command: string; args: string[] }>;
    status?: () => Promise<{ connectedCount: number; hasBound: boolean }>;
    onStatusChanged?: (listener: () => void) => () => void;
    onBindingsChanged: (listener: () => void) => () => void;
    onInviteRedeemed: (invite: string, listener: () => void) => () => void;
    clients: () => Promise<WidgetMCPClient[]>;
    removeClient: (id: string) => Promise<void>;
    onClientsChanged: (listener: () => void) => () => void;
    respond: (response: { id: string; result?: unknown; error?: string }) => Promise<void>;
    onRequest: (listener: (request: WidgetMCPRequest) => void) => () => void;
    onCancel: (listener: (id: string) => void) => () => void;
  };
  widgetPermissions?: {
    onBlocked: (listener: (value: { itemID: string; permission: WidgetPermissionName }) => void) => () => void;
    respondToPrompt: (response: { id: string; decision: "granted" | "denied" }) => Promise<boolean>;
    onPrompt: (listener: (prompt: WidgetPermissionPrompt | null) => void) => () => void;
    register: (webContentsID: number, input: { itemID: string; title: string; visible: boolean; interactive: boolean; sessionID?: string }) => Promise<WidgetClipboardPermission>;
    visibility: (webContentsID: number, visible: boolean) => Promise<void>;
    unregister: (webContentsID: number) => Promise<void>;
    get: (itemID: string, permission?: WidgetPermissionName) => Promise<WidgetClipboardPermission>;
    set: (itemID: string, decision: "granted" | "denied", permission?: WidgetPermissionName) => Promise<WidgetClipboardPermission>;
    onUpdated: (listener: (value: { itemID: string; decision: WidgetClipboardPermission; permission: WidgetPermissionName }) => void) => () => void;
  };
  widgetNotifications?: { onClicked: (listener: (value: { itemID: string; sessionID: string }) => void) => () => void };
  remoteAccess?: RemoteAccessBridge;
  getApplicationMenu: () => Promise<Array<{ id: string; label: string }>>;
  getAppVersion: () => Promise<string>;
  popupApplicationMenu: (request: {
    id: string;
    x: number;
    y: number;
    items?: Array<{ id: string; x: number; y: number; width: number; height: number }>;
  }) => Promise<boolean>;
  onApplicationMenuUpdated: (listener: (entries: Array<{ id: string; label: string }>) => void) => () => void;
  onApplicationMenuActive?: (listener: (activeId: string | null) => void) => () => void;
  subscribeComputerPreview?: (request: { sessionID: string; turnID: string; visible: boolean }) => Promise<void>;
  acknowledgeComputerPreview?: (request: { sessionID: string; turnID: string; version: number }) => void;
  revealComputerPreview?: (request: { sessionID: string; turnID: string; windowID: number }) => Promise<boolean>;
  onComputerPreview?: (listener: (preview: DesktopComputerPreview) => void) => () => void;
  getDroppedFilePath?: (file: File) => string;
  getHomeDirectory?: () => Promise<string>;
	getApplicationIdentity?: (appID: string, locale: string) => Promise<DesktopApplicationIdentity | null>;
	getDesktopPermissions?: () => Promise<DesktopPermissionState>;
	requestDesktopPermission?: (permission: DesktopPermission) => Promise<DesktopPermissionState>;
	openDesktopPermissionSettings?: (permission: DesktopPermission) => Promise<boolean>;
  getComputerUsePermissionGuide?: () => Promise<ComputerUsePermissionGuide | null>;
  denyComputerUsePermissionGuide?: (requestID: string) => Promise<boolean>;
  restartDesktopApp?: () => Promise<boolean>;
  onMainWindowClosing?: (listener: () => void) => () => void;
  onDesktopPermissionsUpdated?: (listener: (state: DesktopPermissionState) => void) => () => void;
  onComputerUsePermissionGuide?: (listener: (guide: ComputerUsePermissionGuide | null) => void) => () => void;
  getUpdateState?: () => Promise<DesktopUpdateState>;
  openStoreUpdate?: () => Promise<boolean>;
  setPreviewUpdatesEnabled?: (enabled: boolean) => Promise<DesktopUpdateState>;
  downloadUpdate?: () => Promise<boolean>;
  activateUpdate?: () => Promise<boolean>;
  onScheduledTaskOpen?: (listener: (target: {sessionID: string; runID: string}) => void) => () => void;
  onMenuCommand?: (listener: (command: DesktopMenuCommand) => void) => () => void;
  onOAuthConnected?: (listener: (payload: OAuthReturnPayload) => void) => () => void;
  onUpdateState?: (listener: (state: DesktopUpdateState) => void) => () => void;
  openExternal: (url: string) => Promise<boolean>;
  openSystemTerminal?: (path: string) => Promise<boolean>;
  installPowerShell?: () => Promise<PowerShellInstallStart | false>;
  exportPDF?: (request: ContentPDFRequest) => Promise<Uint8Array>;
  saveNewFile?: (request: { sessionID: string; filename: string; content: string }) => Promise<
    | { kind: "canceled" }
    | { kind: "exists" }
    | { kind: "external"; path: string }
    | { kind: "workspace"; rootID: string; parentPath: string; name: string }
  >;
  saveExport?: (request: {filename:string;data:string}) => Promise<{saved:boolean;path?:string}>;
  saveToDownloads?: (request: {filename:string;data:string}) => Promise<{saved:boolean;path?:string;filename?:string}>;
  takeClickedImagePreview?: () => null | ((resolvedPath: string) => Promise<
    | { ok: true; bytes: ArrayBuffer; name: string; type: string }
    | { ok: false; reason: "denied" | "changed" | "not_found" | "too_large" | "unsupported" }
  >);
  takeClickedFilePreview?: () => null | ((resolvedPath: string) => Promise<
    | { ok: true; content: string; name: string }
    | { ok: true; file: LocalFileInfo }
    | { ok: false; reason: "denied" | "changed" | "not_found" | "too_large" | "unsupported"; file?: LocalFileInfo }
  >);
  openProjectMedia?: (request: { sessionID: string; rootID: string; path: string }) => Promise<ProjectMediaResult>;
  releaseLocalMedia?: (url: string) => Promise<void>;
  openSystemFile?: (path: string) => Promise<boolean>;
  revealPath?: (path: string) => Promise<boolean>;
  openLiveDiagnostics?: () => Promise<boolean>;
  showEditorContextMenu?: (request: DesktopEditorContextMenuRequest) => Promise<DesktopEditorCommand | null>;
  pickDirectories: (options?: DirectoryPickerOptions) => Promise<string[]>;
  setLocale?: (locale: Locale) => Promise<string>;
  getSystemLocale?: () => Promise<Locale>;
  notifyIfBackground?: (request: BackgroundNotificationRequest) => Promise<boolean>;
  onSessionOpen?: (listener: (target: { sessionID: string }) => void) => () => void;
};

export type OAuthReturnPayload = { kind: "codex" } | {
  kind: "plugin";
  provider: string;
  ticket?: string;
  state?: string;
  error?: string;
};

type NativePathFile = File & { path?: string };
export type WidgetClipboardPermission = "prompt" | "granted" | "denied";
export type WidgetPermissionName = "clipboard.write" | "notifications.show";
export type WidgetPermissionPrompt = { id: string; itemID: string; title: string; permission: WidgetPermissionName };

declare global {
  interface Window {
    puddingElectronDesktop?: ElectronDesktopBridge;
  }
}

export async function openExternalURL(url: string) {
  const clean = url.trim();
  if (!clean) {
    return;
  }
  const bridge = desktopBridge();
  if (bridge) {
    try {
      if (await bridge.openExternal(clean)) {
        return;
      }
    } catch {
      // Fall through to browser fallback.
    }
  }
  window.open(clean, "_blank", "noopener,noreferrer");
}

export async function revealDesktopPath(path: string) {
  const clean = path.trim();
  const bridge = desktopBridge();
  if (!clean || !bridge?.revealPath) {
    return false;
  }
  try {
    return await bridge.revealPath(clean);
  } catch {
    return false;
  }
}

export async function openDesktopTerminal(path: string) {
  const clean = path.trim();
  const bridge = desktopBridge();
  if (!clean || !bridge?.openSystemTerminal) {
    return false;
  }
  try {
    return await bridge.openSystemTerminal(clean);
  } catch {
    return false;
  }
}

// "winget" runs the installer in a visible console; "guide" opened the official
// instructions because winget is unavailable.
export type PowerShellInstallStart = { method: "winget" | "guide" };

export async function installDesktopPowerShell(): Promise<PowerShellInstallStart | false> {
  const bridge = desktopBridge();
  if (!bridge?.installPowerShell) {
    return false;
  }
  try {
    return await bridge.installPowerShell();
  } catch {
    return false;
  }
}

export async function getDesktopHomeDirectory() {
  const bridge = desktopBridge();
  if (!bridge?.getHomeDirectory) {
    return "";
  }
  try {
    return String(await bridge.getHomeDirectory()).trim();
  } catch {
    return "";
  }
}

export async function getDesktopApplicationIdentity(appID: string, locale: string) {
	const clean = appID.trim();
	const bridge = desktopBridge();
	if (!clean || !bridge?.getApplicationIdentity) {
		return null;
	}
	try {
		return await bridge.getApplicationIdentity(clean, locale);
	} catch {
		return null;
	}
}

export async function getDesktopPermissions(): Promise<DesktopPermissionState> {
	const bridge = desktopBridge();
	if (!bridge?.getDesktopPermissions) {
		return { supported: false, accessibility: false, screenRecording: false, camera: false, microphone: false };
	}
	return bridge.getDesktopPermissions();
}

export async function openDesktopPermissionSettings(permission: DesktopPermission) {
	const bridge = desktopBridge();
	if (!bridge?.openDesktopPermissionSettings) {
		return false;
	}
	return bridge.openDesktopPermissionSettings(permission);
}

export async function requestDesktopPermission(permission: DesktopPermission) {
	const bridge = desktopBridge();
	if (!bridge?.requestDesktopPermission) {
		return null;
	}
	return bridge.requestDesktopPermission(permission);
}

export async function getComputerUsePermissionGuide() {
  return desktopBridge()?.getComputerUsePermissionGuide?.() ?? null;
}

export type DesktopComputerPreview = {
  sessionID: string;
  turnID: string;
  appID: string;
  windowID: number;
  pid?: number;
  version: number;
  activityVersion: number;
  expiresAt: number;
  width?: number;
  height?: number;
  name?: string;
  title?: string;
} & ({ status: "live"; imageURL: string } | { status: "loading" | "unavailable"; imageURL?: never });

export type DesktopComputerPreviewFrame = Extract<DesktopComputerPreview, { status: "live" }>;

export function subscribeComputerPreview(sessionID: string, turnID: string, visible: boolean) {
  return desktopBridge()?.subscribeComputerPreview?.({ sessionID, turnID, visible }) ?? Promise.resolve();
}
export function acknowledgeComputerPreview(preview: Pick<DesktopComputerPreview, "sessionID" | "turnID" | "version">) {
  desktopBridge()?.acknowledgeComputerPreview?.({ sessionID: preview.sessionID, turnID: preview.turnID, version: preview.version });
}
export function revealComputerPreview(preview: DesktopComputerPreview) {
  return desktopBridge()?.revealComputerPreview?.({ sessionID: preview.sessionID, turnID: preview.turnID, windowID: preview.windowID }) ?? Promise.resolve(false);
}
export function onComputerPreview(listener: (preview: DesktopComputerPreview) => void) {
  return desktopBridge()?.onComputerPreview?.(listener) ?? (() => {});
}

export async function denyComputerUsePermissionGuide(requestID: string) {
  return desktopBridge()?.denyComputerUsePermissionGuide?.(requestID) ?? false;
}

export async function restartDesktopApp() {
  return desktopBridge()?.restartDesktopApp?.() ?? false;
}

export function onDesktopPermissionsUpdated(listener: (state: DesktopPermissionState) => void) {
  return desktopBridge()?.onDesktopPermissionsUpdated?.(listener) ?? (() => {});
}

export function onComputerUsePermissionGuide(listener: (guide: ComputerUsePermissionGuide | null) => void) {
  return desktopBridge()?.onComputerUsePermissionGuide?.(listener) ?? (() => {});
}

export async function showDesktopEditorContextMenu(request: DesktopEditorContextMenuRequest) {
  const bridge = desktopBridge();
  if (!bridge?.showEditorContextMenu) {
    return null;
  }
  try {
    return await bridge.showEditorContextMenu(request);
  } catch {
    return null;
  }
}

export function onOAuthConnected(listener: (payload: OAuthReturnPayload) => void) {
  const bridge = desktopBridge();
  if (!bridge?.onOAuthConnected) {
    return () => {};
  }
  try {
    return bridge.onOAuthConnected(listener);
  } catch {
    return () => {};
  }
}

export function onDesktopMenuCommand(listener: (command: DesktopMenuCommand) => void) {
  const bridge = desktopBridge();
  if (!bridge?.onMenuCommand) {
    return () => {};
  }
  try {
    return bridge.onMenuCommand(listener);
  } catch {
    return () => {};
  }
}

export async function getDesktopUpdateState(): Promise<DesktopUpdateState> {
  const bridge = desktopBridge();
  if (!bridge?.getUpdateState) {
    return { source: "self", status: "unavailable", receivePreviewUpdates: false, version: "", percent: null, downloadMode: null };
  }
  try {
    return await bridge.getUpdateState();
  } catch {
    return { source: "self", status: "unavailable", receivePreviewUpdates: false, version: "", percent: null, downloadMode: null };
  }
}

export async function setDesktopPreviewUpdatesEnabled(enabled: boolean) {
  const bridge = desktopBridge();
  if (!bridge?.setPreviewUpdatesEnabled) {
    return null;
  }
  return bridge.setPreviewUpdatesEnabled(enabled);
}

export function onDesktopUpdateState(listener: (state: DesktopUpdateState) => void) {
  const bridge = desktopBridge();
  if (!bridge?.onUpdateState) {
    return () => {};
  }
  try {
    return bridge.onUpdateState(listener);
  } catch {
    return () => {};
  }
}

export async function activateDesktopUpdate() {
  const bridge = desktopBridge();
  if (!bridge?.activateUpdate) {
    return false;
  }
  try {
    return await bridge.activateUpdate();
  } catch {
    return false;
  }
}

export async function downloadDesktopUpdate() {
  const bridge = desktopBridge();
  if (!bridge?.downloadUpdate) {
    return false;
  }
  try {
    return await bridge.downloadUpdate();
  } catch {
    return false;
  }
}

export function getDroppedFilePath(file: File) {
  const bridge = desktopBridge();
  if (!bridge?.getDroppedFilePath) {
    return "";
  }
  try {
    return bridge.getDroppedFilePath(file).trim();
  } catch {
    return "";
  }
}

export function getLocalFilePath(file: File | null) {
  const nativeFile = file as NativePathFile | null;
  const path = (file ? getDroppedFilePath(file) : "") || (typeof nativeFile?.path === "string" ? nativeFile.path.trim() : "");
  const unc = /^\\\\(?![.?]\\)[^\\/]+\\[^\\/]+\\/.test(path);
  if (/^\/[^/]/.test(path) || /^[A-Za-z]:[\\/]/.test(path) || unc) {
    return path;
  }
  return "";
}

export async function pickDirectories(options?: DirectoryPickerOptions) {
  const bridge = desktopBridge();
  if (!bridge) {
    return [];
  }
  try {
    return await bridge.pickDirectories(options);
  } catch {
    return [];
  }
}

export function setDesktopLocale(locale: Locale) {
  const bridge = desktopBridge();
  if (!bridge?.setLocale) {
    return;
  }
  void bridge.setLocale(locale).catch(() => {});
}

export function getDesktopSystemLocale() {
  return desktopBridge()?.getSystemLocale?.();
}

export type BackgroundNotificationRequest = {
  kind: "completed" | "approval" | "input" | "failed";
  id: string;
  sessionID: string;
  title: string;
  body: string;
};

export async function notifyIfBackground(request: BackgroundNotificationRequest): Promise<boolean> {
  const bridge = desktopBridge();
  if (!bridge?.notifyIfBackground) {
    console.warn("[desktopBridge] notifyIfBackground not found on window.puddingElectronDesktop");
    return false;
  }
  try {
    const result = await bridge.notifyIfBackground(request);
    return result;
  } catch (error) {
    console.error("[desktopBridge] notifyIfBackground error:", error);
    return false;
  }
}

export function desktopBridge() {
  return typeof window === "undefined" ? undefined : window.puddingElectronDesktop;
}
