const { contextBridge, ipcRenderer, webUtils } = require("electron");

// Windows still photos use Chromium's camera in the isolated preload world.
// Own a separate video-only track so a shot never stops an active Live share.
ipcRenderer.on("pudding:desktop:camera", async ({ ports: [port] }) => {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  let stream;
  let cancelled = false;
  const release = () => {
    stream?.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    port.close();
  };
  port.onmessage = () => {
    cancelled = true;
    release();
  };
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    if (cancelled) return;
    video.srcObject = stream;
    await video.play();
    if (cancelled) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d", { alpha: false }).drawImage(video, 0, 0);
    const jpeg = canvas.toDataURL("image/jpeg", 0.9).split(",")[1];
    port.postMessage(jpeg ? { jpeg } : { error: "camera_failed" });
  } catch (err) {
    const error = err.name === "NotAllowedError" ? "camera_permission_denied"
      : ["NotFoundError", "NotReadableError"].includes(err.name) ? "camera_unavailable" : "camera_failed";
    if (!cancelled) port.postMessage({ error });
  } finally {
    release();
  }
});

contextBridge.exposeInMainWorld("puddingElectronWidget", {
  operate: (webContentsID, input) => ipcRenderer.invoke("pudding:widget:operate", webContentsID, input),
  capture: (webContentsID) => ipcRenderer.invoke("pudding:widget:capture", webContentsID),
  compile: (request) => ipcRenderer.invoke("pudding:widget:compile", request),
});

const oauthReturnListeners = new Set();
const pendingOAuthReturnPayloads = [];
ipcRenderer.on("pudding:oauth:connected", (_event, payload) => {
  if (oauthReturnListeners.size === 0) {
    pendingOAuthReturnPayloads.push(payload);
    if (pendingOAuthReturnPayloads.length > 8) {
      pendingOAuthReturnPayloads.shift();
    }
    return;
  }
  for (const listener of oauthReturnListeners) {
    listener(payload);
  }
});

contextBridge.exposeInMainWorld("puddingElectronTheme", {
  getState: () => ipcRenderer.invoke("pudding:theme:get"),
  setTheme: (theme) => ipcRenderer.invoke("pudding:theme:set", theme),
  onUpdated: (listener) => {
    const wrapped = (_event, state) => listener(state);
    ipcRenderer.on("pudding:theme:updated", wrapped);
    return () => ipcRenderer.off("pudding:theme:updated", wrapped);
  },
});

contextBridge.exposeInMainWorld("puddingElectronShell", {
  isFullscreen: () => ipcRenderer.invoke("pudding:shell:is-fullscreen"),
  onFullscreenChanged: (listener) => {
    const wrapped = (_event, fullscreen) => listener(Boolean(fullscreen));
    ipcRenderer.on("pudding:shell:fullscreen", wrapped);
    return () => ipcRenderer.off("pudding:shell:fullscreen", wrapped);
  },
});

const scheduledTaskOpenListeners = new Set();
let pendingScheduledTaskOpen = null;
ipcRenderer.on("pudding:scheduled-task:open", (_event, payload) => {
  if (!payload || typeof payload.sessionID !== "string" || typeof payload.runID !== "string") return;
  if (!scheduledTaskOpenListeners.size) pendingScheduledTaskOpen = payload;
  else for (const listener of scheduledTaskOpenListeners) listener(payload);
});

// Only a real activation of a chat link may supply a file to the desktop
// preview. Capture its destination before the renderer's asynchronous lookup.
let clickedImage;
let clickedText;
let systemFileClick;
function rememberClickedFile(event) {
  if (!event.isTrusted) return;
  // Opening a file can launch an installer. A link click only previews it.
  const button = event.type === "click" && event.target.closest?.("button[data-open-system-file]");
  if (button) {
    const click = { event, path: button.dataset.openSystemFile };
    systemFileClick = click;
    setTimeout(() => { if (systemFileClick === click) systemFileClick = null; }, 0);
    return;
  }
  const imageLink = event.target.closest?.("a[data-chat-image-path]");
  const imageSessionID = imageLink?.closest("[data-chat-image-session]")?.dataset.chatImageSession;
  if (imageSessionID) {
    const click = { event, path: imageLink.dataset.chatImagePath, sessionID: imageSessionID };
    clickedImage = click;
    setTimeout(() => { if (clickedImage === click) clickedImage = null; }, 0);
  }
  const textLink = event.target.closest?.("a[data-chat-text-path]");
  const textSessionID = textLink?.closest("[data-chat-image-session]")?.dataset.chatImageSession;
  if (textSessionID) {
    const click = { event, path: textLink.dataset.chatTextPath, sessionID: textSessionID };
    clickedText = click;
    setTimeout(() => { if (clickedText === click) clickedText = null; }, 0);
  }
}
window.addEventListener("click", event => { if (event.button === 0) rememberClickedFile(event); }, true);
window.addEventListener("auxclick", event => { if (event.button === 1) rememberClickedFile(event); }, true);
window.addEventListener("keydown", event => { if (event.key === "Enter") rememberClickedFile(event); }, true);

function takeClickedImagePreview() {
  if (!clickedImage || clickedImage.event.eventPhase === Event.NONE) return null;
  const { path, sessionID } = clickedImage;
  clickedImage = null;
  let used = false;
  return async resolvedPath => {
    if (used) return { ok: false, reason: "denied" };
    used = true;
    const result = await ipcRenderer.invoke("pudding:desktop:preview-local-image", { path, sessionID, resolvedPath });
    if (!result.ok) return result;
    // Use Chromium's image decoder for every supported format, including SVG.
    // Keep the original bytes for downloads. Never navigate to the file.
    const url = URL.createObjectURL(new Blob([result.bytes], { type: result.type }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      return result;
    } catch {
      return { ok: false, reason: "unsupported" };
    } finally {
      URL.revokeObjectURL(url);
    }
  };
}

function takeClickedFilePreview() {
  if (!clickedText || clickedText.event.eventPhase === Event.NONE) return null;
  const { path, sessionID } = clickedText;
  clickedText = null;
  let used = false;
  return async resolvedPath => {
    if (used) return { ok: false, reason: "denied" };
    used = true;
    return ipcRenderer.invoke("pudding:desktop:preview-local-file", { path, sessionID, resolvedPath });
  };
}

contextBridge.exposeInMainWorld("puddingElectronDesktop", {
  browserAuthentication: {
    reset: () => ipcRenderer.invoke('pudding:browser:auth-reset'),
  },
  browserSiteInfo: {
    get: request => ipcRenderer.invoke('pudding:browser:site-info:get', request),
    clear: request => ipcRenderer.invoke('pudding:browser:site-info:clear', request),
    revoke: request => ipcRenderer.invoke('pudding:browser:site-info:revoke', request),
  },
  browserSiteData: {
    list: () => ipcRenderer.invoke('pudding:browser:site-data:list'),
    clear: origin => ipcRenderer.invoke('pudding:browser:site-data:clear', origin),
  },
  browserDownloads: {
    list: request => ipcRenderer.invoke('pudding:browser:downloads:list',request),
    cancel: request => ipcRenderer.invoke('pudding:browser:downloads:cancel',request),
    reveal: request => ipcRenderer.invoke('pudding:browser:downloads:reveal',request),
    remove: request => ipcRenderer.invoke('pudding:browser:downloads:remove',request),
    clear: request => ipcRenderer.invoke('pudding:browser:downloads:clear',request),
    onChanged: listener => {
      const wrapped = (_event,change) => listener(change);
      ipcRenderer.on('pudding:browser:downloads-changed',wrapped);
      return () => ipcRenderer.off('pudding:browser:downloads-changed',wrapped);
    },
  },
  browserPermissions: {
    list: () => ipcRenderer.invoke('pudding:browser:permissions:list'),
    revoke: id => ipcRenderer.invoke('pudding:browser:permissions:revoke', id),
    onChanged: listener => {
      const wrapped = () => listener();
      ipcRenderer.on('pudding:browser:permissions-changed', wrapped);
      return () => ipcRenderer.off('pudding:browser:permissions-changed', wrapped);
    },
  },
  widgetDevelopment: {
    state: () => ipcRenderer.invoke("pudding:widget-development:state"),
    setEnabled: enabled => ipcRenderer.invoke("pudding:widget-development:set-enabled", enabled),
    choose: labels => ipcRenderer.invoke("pudding:widget-development:choose", labels),
    read: id => ipcRenderer.invoke("pudding:widget-development:read", id),
    bind: (id, itemID) => ipcRenderer.invoke("pudding:widget-development:bind", id, itemID),
    stop: id => ipcRenderer.invoke("pudding:widget-development:stop", id),
    onUpdated: listener => {
      const wrapped = (_event, value) => listener(value);
      ipcRenderer.on("pudding:widget-development:updated", wrapped);
      return () => ipcRenderer.off("pudding:widget-development:updated", wrapped);
    },
  },
  remoteAccess: {
    getStatus: () => ipcRenderer.invoke("pudding:remote-access:status"),
    saveSettings: (settings) => ipcRenderer.invoke("pudding:remote-access:save", settings),
    createPairing: (mode, useIP = false) => ipcRenderer.invoke("pudding:remote-access:pair", mode, useIP),
    cancelPairing: (id) => ipcRenderer.invoke("pudding:remote-access:cancel", id),
    revokeDevice: (id) => ipcRenderer.invoke("pudding:remote-access:revoke", id),
  },
  getApplicationMenu: () => ipcRenderer.invoke("pudding:desktop:application-menu:get"),
  getAppVersion: () => ipcRenderer.invoke("pudding:desktop:app-version"),
  popupApplicationMenu: (request) => ipcRenderer.invoke("pudding:desktop:application-menu:popup", request),
  onApplicationMenuUpdated: (listener) => {
    const wrapped = (_event, entries) => listener(entries);
    ipcRenderer.on("pudding:desktop:application-menu:updated", wrapped);
    return () => ipcRenderer.off("pudding:desktop:application-menu:updated", wrapped);
  },
  onApplicationMenuActive: (listener) => {
    const wrapped = (_event, activeId) => listener(activeId);
    ipcRenderer.on("pudding:desktop:application-menu:active", wrapped);
    return () => ipcRenderer.off("pudding:desktop:application-menu:active", wrapped);
  },
  onScheduledTaskOpen: (listener) => {
    scheduledTaskOpenListeners.add(listener);
    if (pendingScheduledTaskOpen) { listener(pendingScheduledTaskOpen); pendingScheduledTaskOpen = null; }
    return () => scheduledTaskOpenListeners.delete(listener);
  },
  subscribeComputerPreview: (request) => ipcRenderer.invoke("pudding:desktop:computer-preview:subscribe", request),
  acknowledgeComputerPreview: (request) => ipcRenderer.send("pudding:desktop:computer-preview:ack", request),
  revealComputerPreview: (request) => ipcRenderer.invoke("pudding:desktop:computer-preview:reveal", request),
  onComputerPreview: (listener) => {
    const wrapped = (_event, preview) => listener(preview);
    ipcRenderer.on("pudding:desktop:computer-preview", wrapped);
    return () => ipcRenderer.off("pudding:desktop:computer-preview", wrapped);
  },
  getDroppedFilePath: (file) => {
    if (!file || !webUtils?.getPathForFile) {
      return "";
    }
    try {
      return webUtils.getPathForFile(file) || "";
    } catch {
      return "";
    }
  },
  getHomeDirectory: () => ipcRenderer.invoke("pudding:desktop:get-home-directory"),
	getApplicationIdentity: (appID, locale) => ipcRenderer.invoke("pudding:desktop:application-identity", appID, locale),
	getDesktopPermissions: () => ipcRenderer.invoke("pudding:desktop:permissions:get"),
	requestDesktopPermission: (permission) => ipcRenderer.invoke("pudding:desktop:permissions:request", permission),
	openDesktopPermissionSettings: (permission) => ipcRenderer.invoke("pudding:desktop:permissions:open-settings", permission),
  getComputerUsePermissionGuide: () => ipcRenderer.invoke("pudding:desktop:computer-use-permission-guide:get"),
  denyComputerUsePermissionGuide: (requestID) => ipcRenderer.invoke("pudding:desktop:computer-use-permission-guide:deny", requestID),
  restartDesktopApp: () => ipcRenderer.invoke("pudding:desktop:restart"),
  onMainWindowClosing: (listener) => {
    const wrapped = () => listener();
    ipcRenderer.on("pudding:desktop:window-closing", wrapped);
    return () => ipcRenderer.off("pudding:desktop:window-closing", wrapped);
  },
  onDesktopPermissionsUpdated: (listener) => {
    const wrapped = (_event, state) => listener(state);
    ipcRenderer.on("pudding:desktop:permissions-updated", wrapped);
    return () => ipcRenderer.off("pudding:desktop:permissions-updated", wrapped);
  },
  onComputerUsePermissionGuide: (listener) => {
    const wrapped = (_event, guide) => listener(guide);
    ipcRenderer.on("pudding:desktop:computer-use-permission-guide", wrapped);
    return () => ipcRenderer.off("pudding:desktop:computer-use-permission-guide", wrapped);
  },
  openExternal: (url) => ipcRenderer.invoke("pudding:desktop:open-external", url),
  openSystemTerminal: (path) => ipcRenderer.invoke("pudding:desktop:open-system-terminal", path),
  installPowerShell: () => ipcRenderer.invoke("pudding:desktop:powershell:install"),
  exportPDF: (request) => ipcRenderer.invoke("pudding:desktop:export-pdf", request),
  saveNewFile: (request) => ipcRenderer.invoke("pudding:desktop:save-new-file", request),
  saveExport: (request) => ipcRenderer.invoke("pudding:desktop:save-export", request),
  saveToDownloads: (request) => ipcRenderer.invoke("pudding:desktop:save-to-downloads", request),
  takeClickedImagePreview,
  takeClickedFilePreview,
  openProjectMedia: request => ipcRenderer.invoke("pudding:desktop:open-project-media", request),
  releaseLocalMedia: url => ipcRenderer.invoke("pudding:desktop:release-local-media", url),
  openSystemFile: async path => {
    const click = systemFileClick;
    systemFileClick = null;
    if (!click || click.event.eventPhase === Event.NONE || path !== click.path) return false;
    return ipcRenderer.invoke("pudding:desktop:open-system-file", path);
  },
  widgetMCP: {
    config: () => ipcRenderer.invoke("pudding:mcp:config"),
    status: () => ipcRenderer.invoke("pudding:mcp:status"),
    onStatusChanged: listener => {
      const wrapped = () => listener();
      ipcRenderer.on("pudding:mcp:status-changed", wrapped);
      return () => ipcRenderer.off("pudding:mcp:status-changed", wrapped);
    },
    onBindingsChanged: listener => {
      const wrapped = () => listener();
      ipcRenderer.on("pudding:mcp:bindings-changed", wrapped);
      return () => ipcRenderer.off("pudding:mcp:bindings-changed", wrapped);
    },
    onInviteRedeemed: (invite, listener) => {
      const wrapped = (_event, redeemed) => { if (redeemed === invite) listener(); };
      ipcRenderer.on("pudding:mcp:invite-redeemed", wrapped);
      return () => ipcRenderer.off("pudding:mcp:invite-redeemed", wrapped);
    },
    clients: () => ipcRenderer.invoke("pudding:widget-mcp:clients"),
    removeClient: id => ipcRenderer.invoke("pudding:widget-mcp:remove-client", id),
    onClientsChanged: listener => {
      const wrapped = () => listener();
      ipcRenderer.on("pudding:widget-mcp:clients-changed", wrapped);
      return () => ipcRenderer.off("pudding:widget-mcp:clients-changed", wrapped);
    },
    respond: response => ipcRenderer.invoke("pudding:widget-mcp:respond", response),
    onRequest: listener => {
      const wrapped = (_event, request) => listener(request);
      ipcRenderer.on("pudding:widget-mcp:request", wrapped);
      void ipcRenderer.invoke("pudding:widget-mcp:subscribe");
      return () => {
        ipcRenderer.off("pudding:widget-mcp:request", wrapped);
        void ipcRenderer.invoke("pudding:widget-mcp:unsubscribe");
      };
    },
    onCancel: listener => {
      const wrapped = (_event, id) => listener(id);
      ipcRenderer.on("pudding:widget-mcp:cancel", wrapped);
      return () => ipcRenderer.off("pudding:widget-mcp:cancel", wrapped);
    },
  },
  widgetPermissions: {
    onBlocked: (listener) => {
      const wrapped = (_event, value) => listener(value);
      ipcRenderer.on("pudding:widget:clipboard-blocked", wrapped);
      return () => ipcRenderer.off("pudding:widget:clipboard-blocked", wrapped);
    },
    respondToPrompt: (response) => ipcRenderer.invoke("pudding:widget:permission-prompt:respond", response),
    onPrompt: (listener) => {
      const wrapped = (_event, prompt) => listener(prompt);
      ipcRenderer.on("pudding:widget:permission-prompt", wrapped);
      void ipcRenderer.invoke("pudding:widget:permission-prompt:subscribe");
      return () => ipcRenderer.off("pudding:widget:permission-prompt", wrapped);
    },
    register: (webContentsID, input) => ipcRenderer.invoke("pudding:widget:permissions-register", webContentsID, input),
    visibility: (webContentsID, visible) => ipcRenderer.invoke("pudding:widget:permissions-visibility", webContentsID, visible),
    unregister: (webContentsID) => ipcRenderer.invoke("pudding:widget:permissions-unregister", webContentsID),
    get: (itemID, permission) => ipcRenderer.invoke("pudding:widget:permissions-get", itemID, permission),
    set: (itemID, decision, permission) => ipcRenderer.invoke("pudding:widget:permissions-set", itemID, decision, permission),
    onUpdated: (listener) => {
      const wrapped = (_event, value) => listener(value);
      ipcRenderer.on("pudding:widget:permissions-updated", wrapped);
      return () => ipcRenderer.off("pudding:widget:permissions-updated", wrapped);
    },
  },
  widgetNotifications: {
    onClicked: listener => {
      const wrapped = (_event, value) => listener(value);
      ipcRenderer.on("pudding:widget:notification-click", wrapped);
      return () => ipcRenderer.off("pudding:widget:notification-click", wrapped);
    },
  },
  revealPath: (path) => ipcRenderer.invoke("pudding:desktop:reveal-path", path),
  openLiveDiagnostics: () => ipcRenderer.invoke("pudding:desktop:open-live-diagnostics"),
  showEditorContextMenu: (request) => ipcRenderer.invoke("pudding:desktop:editor-context-menu", request),
  setLocale: (locale) => ipcRenderer.invoke("pudding:desktop:set-locale", locale),
  getSystemLocale: () => ipcRenderer.invoke("pudding:desktop:get-system-locale"),
  getUpdateState: () => ipcRenderer.invoke("pudding:desktop:update:get-state"),
  openStoreUpdate: () => ipcRenderer.invoke("pudding:desktop:update:open-store"),
  setPreviewUpdatesEnabled: (enabled) => ipcRenderer.invoke("pudding:desktop:update:set-preview", enabled),
  downloadUpdate: () => ipcRenderer.invoke("pudding:desktop:update:download"),
  activateUpdate: () => ipcRenderer.invoke("pudding:desktop:update:activate"),
  onUpdateState: (listener) => {
    const wrapped = (_event, state) => listener(state);
    ipcRenderer.on("pudding:desktop:update-state", wrapped);
    return () => ipcRenderer.off("pudding:desktop:update-state", wrapped);
  },
  onMenuCommand: (listener) => {
    const wrapped = (_event, command) => listener(command);
    ipcRenderer.on("pudding:desktop:menu-command", wrapped);
    return () => ipcRenderer.off("pudding:desktop:menu-command", wrapped);
  },
  onOAuthConnected: (listener) => {
    oauthReturnListeners.add(listener);
    for (const payload of pendingOAuthReturnPayloads.splice(0)) {
      listener(payload);
    }
    return () => oauthReturnListeners.delete(listener);
  },
  pickDirectories: (options) => ipcRenderer.invoke("pudding:desktop:pick-directories", options),
  notifyIfBackground: (request) => ipcRenderer.invoke("pudding:desktop:notify-if-background", request),
  onSessionOpen: (listener) => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on("pudding:session:open", wrapped);
    return () => ipcRenderer.off("pudding:session:open", wrapped);
  },
});

contextBridge.exposeInMainWorld("puddingElectronProjectFiles", {
  watch: (request) => ipcRenderer.invoke("pudding:project-file:watch", request),
  unwatch: (request) => ipcRenderer.invoke("pudding:project-file:unwatch", request),
  onChanged: (listener) => {
    const wrapped = (_event, change) => listener(change);
    ipcRenderer.on("pudding:project-file:changed", wrapped);
    return () => ipcRenderer.off("pudding:project-file:changed", wrapped);
  },
});

contextBridge.exposeInMainWorld("puddingElectronBrowser", {
  openLocalFile: (request) => ipcRenderer.invoke("pudding:browser:open-local-file", request),
  respondToFileConfirmation: (request) => ipcRenderer.invoke("pudding:browser:file-confirmation:respond", request),
  onFileConfirmation: (listener) => {
    const wrapped = (_event, prompt) => listener(prompt);
    ipcRenderer.on("pudding:browser:file-confirmation", wrapped);
    // Replay pending state through the same ordered channel as later updates.
    void ipcRenderer.invoke("pudding:browser:file-confirmation:subscribe");
    return () => ipcRenderer.off("pudding:browser:file-confirmation", wrapped);
  },
  ensure: (request) => ipcRenderer.invoke("pudding:browser:ensure", request),
  createTab: (request) => ipcRenderer.invoke("pudding:browser:create-tab", request),
  resolveFavicon: (request) => ipcRenderer.invoke("pudding:browser:resolve-favicon", request),
  registerWebview: (request) => ipcRenderer.invoke("pudding:browser:webview-register", request),
  preparePresentation: (request) => ipcRenderer.invoke("pudding:browser:prepare-presentation", request),
  loadURL: (request) => ipcRenderer.invoke("pudding:browser:load-url", request),
  back: (request) => ipcRenderer.invoke("pudding:browser:back", request),
  forward: (request) => ipcRenderer.invoke("pudding:browser:forward", request),
  reload: (request) => ipcRenderer.invoke("pudding:browser:reload", request),
  stop: (request) => ipcRenderer.invoke("pudding:browser:stop", request),
  readSelection: (request) => ipcRenderer.invoke("pudding:browser:read-selection", request),
  findInPage: (request) => ipcRenderer.invoke("pudding:browser:find", request),
  stopFindInPage: (request) => ipcRenderer.invoke("pudding:browser:stop-find", request),
  getZoom: (request) => ipcRenderer.invoke("pudding:browser:get-zoom", request),
  zoom: (request) => ipcRenderer.invoke("pudding:browser:zoom", request),
  print: (request) => ipcRenderer.invoke("pudding:browser:print", request),
  listTabs: (request) => ipcRenderer.invoke("pudding:browser:list-tabs", request),
  closeTab: (request) => ipcRenderer.invoke("pudding:browser:close-tab", request),
  closeSession: (request) => ipcRenderer.invoke("pudding:browser:close-session", request),
  getCredentialState: (request) => ipcRenderer.invoke("pudding:browser:credentials:get-state", request),
  listCredentials: () => ipcRenderer.invoke("pudding:browser:credentials:list"),
  saveCredential: (request) => ipcRenderer.invoke("pudding:browser:credentials:save", request),
  dismissCredential: (request) => ipcRenderer.invoke("pudding:browser:credentials:dismiss", request),
  deleteCredential: (request) => ipcRenderer.invoke("pudding:browser:credentials:delete", request),
  clearCredentials: () => ipcRenderer.invoke("pudding:browser:credentials:clear"),
  allowCredentialOrigin: (request) => ipcRenderer.invoke("pudding:browser:credentials:allow-origin", request),
  importChromePasswords: () => ipcRenderer.invoke("pudding:browser:credentials:import-chrome"),
  onUpdated: (listener) => {
    const wrapped = (_event, snapshot) => listener(snapshot);
    ipcRenderer.on("pudding:browser:updated", wrapped);
    return () => ipcRenderer.off("pudding:browser:updated", wrapped);
  },
  onCursor: (listener) => {
    const wrapped = (_event, cursor) => listener(cursor);
    ipcRenderer.on("pudding:browser:cursor", wrapped);
    return () => ipcRenderer.off("pudding:browser:cursor", wrapped);
  },
  onSelectionChanged: (listener) => {
    const wrapped = (_event, selection) => listener(selection);
    ipcRenderer.on("pudding:browser:selection-updated", wrapped);
    return () => ipcRenderer.off("pudding:browser:selection-updated", wrapped);
  },
  onFoundInPage: (listener) => {
    const wrapped = (_event, result) => listener(result);
    ipcRenderer.on("pudding:browser:found-in-page", wrapped);
    return () => ipcRenderer.off("pudding:browser:found-in-page", wrapped);
  },
  onInteraction: (listener) => {
    const wrapped = (_event, interaction) => listener(interaction);
    ipcRenderer.on("pudding:browser:interaction", wrapped);
    return () => ipcRenderer.off("pudding:browser:interaction", wrapped);
  },
  onAutomationStart: (listener) => {
    const wrapped = (_event, automation) => listener(automation);
    ipcRenderer.on("pudding:browser:automation-start", wrapped);
    return () => ipcRenderer.off("pudding:browser:automation-start", wrapped);
  },
  onAutomationEnd: (listener) => {
    const wrapped = (_event, automation) => listener(automation);
    ipcRenderer.on("pudding:browser:automation-end", wrapped);
    return () => ipcRenderer.off("pudding:browser:automation-end", wrapped);
  },
  onCredentialState: (listener) => {
    const wrapped = (_event, state) => listener(state);
    ipcRenderer.on("pudding:browser:credential-state", wrapped);
    return () => ipcRenderer.off("pudding:browser:credential-state", wrapped);
  },
  onCredentialsChanged: (listener) => {
    const wrapped = (_event, change) => listener(change);
    ipcRenderer.on("pudding:browser:credentials-changed", wrapped);
    return () => ipcRenderer.off("pudding:browser:credentials-changed", wrapped);
  },
  onCredentialManage: (listener) => {
    const wrapped = (_event, request) => listener(request);
    ipcRenderer.on("pudding:browser:credential-manage", wrapped);
    return () => ipcRenderer.off("pudding:browser:credential-manage", wrapped);
  },
  completeAutomationLifecycle: (request) => ipcRenderer.invoke("pudding:browser:automation-lifecycle-complete", request),
  onWebviewRequired: (listener) => {
    const wrapped = (_event, request) => listener(request);
    ipcRenderer.on("pudding:browser:webview-required", wrapped);
    return () => ipcRenderer.off("pudding:browser:webview-required", wrapped);
  },
});
