const {
  app,
  autoUpdater: nativeAutoUpdater,
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  dialog,
  clipboard,
  ipcMain,
  nativeImage,
  nativeTheme,
  safeStorage,
  screen,
  session,
  shell,
  systemPreferences,
  webContents,
} = require("electron");
if (process.platform === "win32" && app?.commandLine) {
  app.commandLine.appendSwitch("enable-features", "FluentOverlayScrollbars");
}
const { createScheduledTaskNotifier } = require("./scheduled-task-notifications.cjs");
const { createBackgroundNotifier, deliverNotification } = require("./background-notifications.cjs");
// Only macOS self-updates. Store packages use StoreUpdateQuery; unpacked Windows
// development builds must never create an NSIS updater, even with a feed override.
const autoUpdater = process.platform === "darwin" ? require("electron-updater").autoUpdater : null;
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const packageMetadata = require("../package.json");
const { createWidgetBuildQueue } = require("./widget-build.cjs");
const { WidgetDevelopment } = require("./widget-development.cjs");
const { widgetPartition, hardenWidgetWebview, configureWidgetSession, configureWidgetGuest, captureWidgetGuest } = require("./widget-webview.cjs");
const { guestsForHost, openGuestDevTools, openOrChooseGuestDevTools, guestDevToolsShortcut } = require("./guest-devtools.cjs");
const { operateWidgetGuest } = require("./widget-page-operations.cjs");
const { WidgetPermissionController } = require("./widget-permissions.cjs");
const { createWidgetPermissionPrompts } = require("./widget-permission-prompts.cjs");
const { WidgetNotifications } = require("./widget-notifications.cjs");
require("./widget-protocol.cjs");

const { createWidgetMCPBridge } = require("./widget-mcp-bridge.cjs");
const { BrowserBridgeServer } = require("./browser-bridge-server.cjs");
const {
  BrowserCredentialController,
  BrowserCredentialVault,
  parseChromePasswordCSV,
} = require("./browser-credentials.cjs");
const { resolveBrowserFavicon } = require("./browser-favicon.cjs");
const { BrowserHost } = require("./browser-host.cjs");
const { prepareBrowserPresentation } = require("./browser-presentation.cjs");
const { configureManagedBrowserPermissions, managedBrowserPartition } = require("./browser-permissions.cjs");
const { hardenManagedBrowserWebview } = require("./browser-webview-security.cjs");
const { probePuddingDaemon, requireDaemonUI } = require("./daemon-health.cjs");
const { installConsoleFileLogging } = require("./file-logger.cjs");
const { buildEditContextMenuTemplate } = require("./context-menu.cjs");
const { mainWindowChrome, windowsTitleBarOverlay, hidesMainWindowOnClose, windowsTrayImage, applicationMenuEntries, popupApplicationMenu } = require("./window-chrome.cjs");
const { ComputerUseBridgeServer } = require("./computer-use-bridge-server.cjs");
const { ComputerUseHost } = require("./computer-use-host.cjs");
const { ComputerUsePreview } = require("./computer-use-preview.cjs");
const { ComputerUsePermissionCoordinator } = require("./computer-use-permissions.cjs");
const {
  DesktopPermissionController,
  desktopPermissionSettingsURL,
} = require("./desktop-permissions.cjs");
const { nativeText, normalizeNativeLocale } = require("./native-i18n.cjs");
const { ProjectFileWatcher } = require("./project-file-watcher.cjs");
const { UpdateManager, updateStatuses, hasUpdateFeed, updateSimulationOptions } = require("./update-manager.cjs");
const { createStoreUpdates, storeUpdateDialogOptions, windowOwner } = require("./windows-store-updates.cjs");
const { installStoreUpdate: runStoreInstall } = require("./store-install.cjs");
const { hasRunningUpdateWork } = require("./update-activity.cjs");
const { attachStoreUpdateStatus } = require("./store-update-window.cjs");
const { readPreviewUpdatePreference, writePreviewUpdatePreference } = require("./update-preferences.cjs");
const { createSystemTerminalOpener } = require("./system-terminal.cjs");
const { createPowerShellInstaller } = require("./powershell-installer.cjs");
const { createLocalFileBrowserOpener } = require("./local-file-browser.cjs");
const { readLocalImageForPreview } = require("./local-image-preview.cjs");
const { readLocalFileForPreview, openSystemFile } = require("./local-file-preview.cjs");
const { createLocalMedia, openProjectMedia } = require("./local-media.cjs");
const localMedia = createLocalMedia();
const { createBrowserFileConfirmation } = require("./browser-file-confirmation.cjs");
const { PluginCredentialBridge } = require("./plugin-credential-bridge.cjs");
const { RemoteAccessController } = require("./remote-access.cjs");
const { resolveRuntimeProfile } = require("./runtime-profile.cjs");
const { StartupLifecycle } = require("./startup-lifecycle.cjs");
const { createStartupRecovery, recoveryModel } = require("./startup-recovery.cjs");

// Validate before logging, preferences, protocol registration or a daemon can
// touch disk. Packaged development builds must remain development builds.
const runtimeProfile = (() => {
  try {
    return resolveRuntimeProfile({isPackaged: app.isPackaged, metadata: packageMetadata,
      env: process.env, homeDir: os.homedir(), appDataDir: app.getPath("appData")});
  } catch (error) {
    const locale = process.env.PUDDING_LOCALE || Intl.DateTimeFormat().resolvedOptions().locale;
    dialog.showErrorBox(nativeText(locale, "startupFailedTitle"), `${nativeText(locale, "startupFailedMessage")}\n\n${error.message}`);
    app.exit(1);
    throw error;
  }
})();
// The child daemon receives the same resolved home, including its own logs.
process.env.PUDDING_HOME = runtimeProfile.home;
const pluginCredentialBridge = new PluginCredentialBridge({ home: runtimeProfile.home, safeStorage });

const widgetPermissionPrompts = createWidgetPermissionPrompts();
const widgetPermissions = new WidgetPermissionController({
  filePath: path.join(runtimeProfile.home, "config", "widget-permissions.json"),
  writeText: text => clipboard.writeText(text),
  prompt: widgetPermissionPrompts.prompt,
  cancelPrompt: widgetPermissionPrompts.cancel,
  blocked: ({ owner, itemID }, permission) => owner.send("pudding:widget:clipboard-blocked", { itemID, permission }),
  forgotten: ({ guest }) => widgetNotifications.closeGuest(guest),
  changed: (itemID, decision, permission) => {
    widgetPermissionPrompts.cancel({ itemID, permission });
    if (permission === "notifications.show" && decision === "denied") widgetNotifications.closeItem(itemID);
    broadcastToTrustedRenderers("pudding:widget:permissions-updated", { itemID, decision, permission });
  },
});
const widgetNotifications = new WidgetNotifications({ permissions: widgetPermissions, Notification,
  open: ({ owner, itemID, sessionID }) => {
    const window = BrowserWindow.fromWebContents(owner);
    if (window.isMinimized()) window.restore();
    window.show(); window.focus();
    owner.send("pudding:widget:notification-click", { itemID, sessionID });
  },
});

const repoRoot = app.isPackaged ? path.join(process.resourcesPath, "app") : path.resolve(__dirname, "..");
const browserPreloadPath = path.join(__dirname, "browser-preload.cjs");
const appDisplayName = process.platform === "win32" ? runtimeProfile.name : "Pudding";
const repositoryURL = "https://github.com/teatak/pudding";
const issueTrackerURL = `${repositoryURL}/issues`;
installConsoleFileLogging({ logsDir: path.join(puddingHomePath(), "logs"), prefix: "electron" });
process.on("uncaughtExceptionMonitor", (error, origin) => {
  console.error(`[electron] uncaught exception origin=${origin}`, error);
});
const releasePageOverride = normalizeUpdatePageURL(process.env.PUDDING_UPDATE_DOWNLOAD_URL);
const releasePageURL = releasePageOverride || `${repositoryURL}/releases/latest`;
const openSystemTerminal = createSystemTerminalOpener({ spawn });
const installPowerShell = createPowerShellInstaller({ spawn, openExternal: (url) => shell.openExternal(url) });

app.setName(appDisplayName);
app.setPath("userData", runtimeProfile.userData);
if (process.platform === "win32" && !process.windowsStore) app.setAppUserModelId(runtimeProfile.appId);
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
}

const daemonAddr = runtimeProfile.daemonAddr;
const apiBase = runtimeProfile.apiBase;
const devURL = trimTrailingSlash(process.env.PUDDING_DEV_URL || "");
const composerTestState = app.isPackaged ? "" : String(process.env.PUDDING_COMPOSER_TEST_STATE || "").trim();
const remoteAccess = new RemoteAccessController({ apiBase, getToken: readDaemonToken, safeStorage,
  preferencesPath: previewUpdatePreferencePath(), staticDir: path.join(repoRoot, "web", "dist", "remote") });
console.info("[electron] starting", {
  version: packageMetadata.version,
  channel: runtimeProfile.release ? (packageMetadata.puddingReleaseChannel || "stable") : "dev",
  packaged: app.isPackaged,
  buildChannel: runtimeProfile.channel,
  home: puddingHomePath(),
  daemonAddr,
  composerTestState: composerTestState || undefined,
});
const oauthReturnScheme = runtimeProfile.protocol;
const macTrafficLightPosition = { x: 16, y: 16 };
const defaultWindowBounds = { width: 1440, height: 920 };
// 最小窗口宽 = 专注/普通共用的对话下限 380 + 专注工作区下限 220 + 1px 分隔条,
// 再留少量余量。对应 web 侧的 minimumChatPaneWidth / focusWorkspaceMinimumWidth,
// 两边改动需要同步。
const minWindowBounds = { width: 620, height: 480 };
const browserFaviconCache = new Map();
const browserAutomationLifecycleWaiters = new Map();
const browserCredentialFillWaiters = new Map();
let mainWindow = null;
let scheduledTaskNotifier = null;
let scheduledTaskToken = "";
let themePreference = normalizeThemePreference(process.env.PUDDING_THEME || "system");
nativeTheme.themeSource = themePreference;
const browserHost = new BrowserHost(
  (snapshot) => {
    if (snapshot?.status === "lost") {
      browserCredentials.release(snapshot);
    }
    broadcastToTrustedRenderers("pudding:browser:updated", snapshot);
  },
  (cursor) => {
    broadcastToTrustedRenderers("pudding:browser:cursor", cursor);
  },
  (event, target) => requestBrowserAutomationLifecycle("start", event, target),
  (request) => {
    broadcastToTrustedRenderers("pudding:browser:webview-required", request);
  },
  (event, target) => requestBrowserAutomationLifecycle("end", event, target),
  {
    options: () => ({ backgroundColor: themeBackgroundColor() }),
    showPrompt: (contents, data, signal) => require('./browser-prompt.cjs').showBrowserPrompt(contents, data, signal, shellLocale),
    showPermission: (contents, data, signal) => require('./browser-permission-prompt.cjs').showBrowserPermission(contents, data, signal, shellLocale),
    showNetworkAuth: (contents, data, signal) => require('./browser-network-auth-prompt.cjs').showBrowserNetworkAuth(contents, data, signal, shellLocale),
    showRecovery: (contents, data, signal) => require('./browser-recovery-prompt.cjs').showBrowserRecovery(contents, data, signal, shellLocale),
    permissionsChanged: () => broadcastToTrustedRenderers('pudding:browser:permissions-changed', {}),
    downloadHistoryFile:path.join(runtimeProfile.home,'browser','downloads.json'),
    downloadsChanged:event=>broadcastToTrustedRenderers('pudding:browser:downloads-changed',event),
    chooseWebAuthnAccount: (contents, data, signal) => require('./browser-webauthn-picker.cjs').showWebAuthnAccounts(contents, data, signal, shellLocale),
    confirmLeave: (contents) => {
      const owner = BrowserWindow.fromWebContents(contents.hostWebContents || contents) || mainWindow;
      const options = {
        type: "warning",
        title: nativeText(shellLocale, "browserLeaveTitle"),
        message: nativeText(shellLocale, "browserLeaveMessage"),
        buttons: [nativeText(shellLocale, "browserLeaveConfirm"), nativeText(shellLocale, "browserLeaveStay")],
        defaultId: 1, cancelId: 1, noLink: true,
      };
      return (owner ? dialog.showMessageBoxSync(owner, options) : dialog.showMessageBoxSync(options)) === 0;
    },
    resolveFavicon: (request) => resolveCachedBrowserFavicon(request, { allowCrossOrigin: true }),
    created: (window) => {
      window.setBackgroundColor(themeBackgroundColor());
      bindEditContextMenu(window.webContents, window);
    },
    blockedNavigation: ({ url, window }) => {
      if (!handleOAuthReturnURL(url)) {
        return false;
      }
      if (window && !window.isDestroyed()) {
        window.close();
      }
      return true;
    },
    selectionChanged: (selection) => {
      broadcastToTrustedRenderers("pudding:browser:selection-updated", selection);
    },
    foundInPage: (result) => {
      broadcastToTrustedRenderers("pudding:browser:found-in-page", result);
    },
    interaction: (interaction) => {
      broadcastToTrustedRenderers("pudding:browser:interaction", interaction);
    },
  },
);
const browserCredentialVault = new BrowserCredentialVault({
  filePath: path.join(puddingHomePath(), "browser", "credentials.vault"),
  safeStorage,
});
const browserCredentials = new BrowserCredentialController({ vault: browserCredentialVault });
const browserBridgeServer = new BrowserBridgeServer(browserHost, process.platform === "win32"
  ? signal => require("./desktop-camera.cjs").capturePhoto(getMediaWindow(), signal)
  : undefined);
const widgetMCPBridge = createWidgetMCPBridge({
  ipcMain, assertTrustedSender, home: puddingHomePath(),
  nativeConfig: () => ({ command: resolveDaemonBinary(), args: ["mcp", "--home", puddingHomePath()] }),
  onStatusChanged: () => broadcastToTrustedRenderers("pudding:mcp:status-changed"),
  launcherAppIdentity: process.platform === "darwin" ? async pid => {
    try {
      return await computerUseHost.launcherAppIdentity(pid);
    } catch (error) {
      console.warn("[mcp] Could not read the launcher's app identity:", error.message);
      return undefined;
    }
  } : undefined,
  sessionCommand: async (action, body, credential, signal) => {
    const response = await fetch(apiBase + "/agent-mcp/" + action, {
      method: "POST", redirect: "error", signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + await readDaemonToken(), "X-Pudding-Binding": credential },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.detail || result.error || response.statusText);
    if (action === "connect") {
      broadcastToTrustedRenderers("pudding:mcp:invite-redeemed", body.invite);
      broadcastToTrustedRenderers("pudding:mcp:status-changed");
    }
    if (action === "connect" || action === "disconnect") broadcastToTrustedRenderers("pudding:mcp:bindings-changed");
    return result;
  },
});
const computerUseHost = new ComputerUseHost({ binaryPath: resolveComputerUseHelperBinary() });
const computerUsePreview = new ComputerUsePreview({ binaryPath: resolveComputerUseHelperBinary(), host: computerUseHost });
let computerUsePermissionCoordinator = null;
async function openDesktopPermissionSettings(permission) {
  const url = desktopPermissionSettingsURL(permission);
  if (!url) {
    return false;
  }
  await shell.openExternal(url);
  return true;
}
const desktopPermissionController = new DesktopPermissionController({
  computerUseHost,
  systemPreferences,
  openSettings: openDesktopPermissionSettings,
  restartComputerUse: () => computerUseHost.restart(),
  onStateChange: (state) => {
    broadcastToTrustedRenderers("pudding:desktop:permissions-updated", state);
    computerUsePermissionCoordinator?.reconcile(state);
  },
});
computerUsePermissionCoordinator = new ComputerUsePermissionCoordinator({
  permissions: desktopPermissionController,
  restartHelper: () => computerUseHost.restart(),
  onGuideChange: (guide) => {
    broadcastToTrustedRenderers("pudding:desktop:computer-use-permission-guide", guide);
  },
});
const computerUseBridgeServer = new ComputerUseBridgeServer(computerUseHost, {
  permissionCoordinator: computerUsePermissionCoordinator,
  onActivity: (target) => computerUsePreview.noteActivity(target),
});
const projectFileWatcher = new ProjectFileWatcher();

let daemonProcess = null;
let daemonStartupPromise = null;
let quitting = false;
let quitRequested = false;
let shutdownPromise = null;
let shutdownComplete = false;
let windowsSessionEnding = false;
let storeUpdateWindow = null;
let storeUpdateActive = false;
let storeUpdateClosing = false;
let appTray = null;
let shellLocale = "en";
let startupError = null;
let sessionsConfigured = false;
let daemonAvailable = false;
const notifyBackground = createBackgroundNotifier({
  Notification, app, getWindow: getMainWindow, getLocale: () => shellLocale, deliver: deliverNotification,
  open: async (request) => {
    let window = getMainWindow();
    if (!window) {
      window = createMainWindow();
      await loadRenderer(window, await readDaemonToken());
    }
    showMainWindow(window);
    if (request.runID) {
      window.webContents.send("pudding:scheduled-task:open", { sessionID: request.sessionID, runID: request.runID });
    } else {
      window.webContents.send("pudding:session:open", { sessionID: request.sessionID });
    }
  },
});
const pendingOAuthReturnURLs = [];
const updateFeedURL = normalizeUpdateFeedURL(process.env.PUDDING_UPDATE_FEED_URL);
const storedPreviewUpdatePreference = readPreviewUpdatePreference(previewUpdatePreferencePath());
const receivePreviewUpdates =
  normalizeOptionalBoolean(process.env.PUDDING_RECEIVE_PREVIEW_UPDATES) ??
  storedPreviewUpdatePreference ??
  packageMetadata.puddingReleaseChannel === "preview";
const nativeStoreUpdates = process.windowsStore ? createStoreUpdates({
  helperPath: path.join(repoRoot, "bin", "StoreUpdateQuery.exe"),
  openExternal: (url) => shell.openExternal(url),
  onIdentity: reconcileStoreUpdate,
}) : null;
const updateManager = new UpdateManager({
  updater: autoUpdater,
  nativeUpdater: process.platform === "darwin" ? nativeAutoUpdater : null,
  store: nativeStoreUpdates ? {
    check: () => nativeStoreUpdates.check(),
    downloadSilent: (progress) => nativeStoreUpdates.downloadSilent(progress),
    download: (progress) => {
      const owner = getMainWindow() || startupRecovery.getWindow();
      if (owner) showMainWindow(owner);
      return nativeStoreUpdates.download(windowOwner(owner), progress);
    },
    install: installStoreUpdate,
    open: openStoreAndQuit,
  } : null,
  isPackaged: app.isPackaged && runtimeProfile.release,
  // Store builds query their own package availability, never the GitHub feed.
  disabled: process.env.PUDDING_DISABLE_UPDATE_CHECK === "1" || (!process.windowsStore && !hasUpdateFeed(updateFeedURL, process.resourcesPath)),
  receivePreviewUpdates,
  feedURL: updateFeedURL,
  ...updateSimulationOptions({ isPackaged: app.isPackaged }),
  beforeInstall: prepareForUpdateInstall,
  onError: (error) => console.warn("[electron] update failed", error),
  onInteractiveResult: showInteractiveUpdateResult,
  onSimulatedInstall: showSimulatedUpdateResult,
  onStateChange: (state) => {
    if (app.isReady()) {
      updateApplicationMenu();
      broadcastToTrustedRenderers("pudding:desktop:update-state", state);
      startupRecovery.render();
    }
  },
});

const startupRecovery = createStartupRecovery({
  BrowserWindow, ipcMain,
  getModel: () => recoveryModel({ error: startupError, phase: startup.state, update: updateManager.getState(),
    locale: shellLocale, logsDir: path.join(puddingHomePath(), "logs") }),
  actions: {
    retry: () => quitting || storeUpdateActive ? false : startup.start(),
    update: () => updateManager.getState().status === updateStatuses.available ? updateManager.download()
      : updateManager.getState().status === updateStatuses.downloaded ? updateManager.install() : updateManager.check(true),
    download: openUpdateDownloadPage,
    logs: openLogsDirectory,
  },
  onError: error => { console.error("[electron] recovery failed", error); startupError = error; startupRecovery.render(); },
});
const startup = new StartupLifecycle({
  start: startDesktop,
  cleanup: async () => {
    // A partially loaded UI must not survive a failed attempt. The recovery UI
    // is independent and remains available throughout cleanup/update download.
    getMainWindow()?.destroy();
    await stopDesktopResources();
  },
  onState: (state, error) => {
    if (state === "failed") {
      startupError = error;
      console.error("[electron] startup failed", error);
      startupRecovery.show();
    } else if (state === "ready") startupRecovery.close();
    startupRecovery.render();
  },
});

if (hasSingleInstanceLock) {
  registerOAuthReturnProtocol();
  captureOAuthReturnArgs(process.argv);
}

app.on("open-url", (event, rawURL) => {
  event.preventDefault();
  handleOAuthReturnURL(rawURL);
});

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock || quitting) {
    return;
  }
  setApplicationIcon();
  app.setAboutPanelOptions({
    applicationName: appDisplayName,
    applicationVersion: packageMetadata.version,
  });
  shellLocale = getSystemLocale();
  if (process.windowsStore) {
    try {
      const result = require(path.join(repoRoot, "bin", "StoreRestart.node"));
      if (result !== 0) throw new Error(`RegisterApplicationRestart returned ${result}`);
      console.info("[electron] registered main process for Store update restart");
    } catch (error) { console.warn("[electron] Store restart registration unavailable", error); }
  }
  updateApplicationMenu();
  updateManager.start();
  app.on("activate", activateApplication);
  await startup.start();
});

async function startDesktop(signal) {
  signal.throwIfAborted();
  if (!sessionsConfigured) {
    session.defaultSession.protocol.handle("pudding-media", localMedia.handle);
    configureWidgetSession(session.fromPartition(widgetPartition), widgetPermissions);
    const webAuthn = require('./browser-webauthn.cjs').configureBrowserWebAuthn(app, runtimeProfile.appId);
    console.info('[electron] browser WebAuthn', webAuthn);
    configureManagedBrowserPermissions(session.fromPartition(managedBrowserPartition), browserHost.permissions);
    if (process.platform === "darwin" || process.platform === "win32") {
      require("./live-screen.cjs").configureLiveScreen(session.defaultSession, getMediaWindow);
    }
    sessionsConfigured = true;
  }
  // Wait for both starters even if one fails, before tearing down their resources.
  const bridges = await Promise.allSettled([browserBridgeServer.start(), computerUseBridgeServer.start()]);
  signal.throwIfAborted();
  const failure = bridges.find(result => result.status === "rejected");
  if (failure) throw failure.reason;
  const token = await ensureDaemon(bridges[0].value, bridges[1].value, signal);
  signal.throwIfAborted();
  await widgetMCPBridge.start();
  signal.throwIfAborted();
  await remoteAccess.resume().catch(() => console.warn("[electron] remote access initialization failed"));
  signal.throwIfAborted();
  const window = createMainWindow();
  createTray();
  const cancelLoad = () => window.destroy();
  signal.addEventListener("abort", cancelLoad, { once: true });
  try { await loadRenderer(window, token); }
  finally { signal.removeEventListener("abort", cancelLoad); }
  signal.throwIfAborted();
  console.info("[electron] ready");
  flushPendingOAuthReturnURLs();
}

app.on("second-instance", (_event, commandLine) => {
  captureOAuthReturnArgs(commandLine);
  activateApplication();
});

function activateApplication() {
  void refreshComputerUsePermissions();
  if (!hasSingleInstanceLock || quitting) {
    return;
  }
  const window = getMainWindow() || startupRecovery.getWindow();
  if (window) {
    showMainWindow(window);
    return;
  }
  if (startup.state === "failed") startupRecovery.show();
  else void startup.start();
}

async function refreshComputerUsePermissions() {
  if (!computerUsePermissionCoordinator.currentGuide() && !desktopPermissionController.currentState().supported) {
    return;
  }
  try {
    await computerUsePermissionCoordinator.refresh();
  } catch (error) {
    console.warn("[electron] Computer Use permission refresh failed", error);
  }
}

app.on("window-all-closed", () => {
  if (!hidesMainWindowOnClose(process.platform) && !quitting && startup.state !== "starting") {
    app.quit();
  }
});

app.on("before-quit", (event) => {
  if (storeUpdateActive && !windowsSessionEnding && !storeUpdateClosing) {
    event.preventDefault();
    return;
  }
  quitting = true;
  quitRequested = true;
  const window = getMainWindow();
  if (window) {
    saveWindowState(window);
  }
});

// beforeunload may cancel closing a window. Keep its daemon and bridges alive
// until Electron confirms that every window has closed.
app.on("will-quit", (event) => {
  updateManager.stop();
  projectFileWatcher.closeAll();
  if (shutdownComplete) {
    return;
  }
  event.preventDefault();
  const stopping = startup.stop({ permanent: true });
  if (shutdownPromise) {
    return;
  }
  console.info("[electron] shutting down");
  shutdownPromise = stopping
    .catch((error) => console.error("[electron] shutdown failed", error))
    .finally(() => {
      shutdownComplete = true;
      app.quit();
    });
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    console.info(`[electron] received ${signal}, requesting graceful shutdown`);
    app.quit();
  });
}

// The source launcher owns this IPC channel. Windows GUI processes cannot use
// stdin as a lifetime pipe: it reports EOF immediately, even with a live parent.
// Disconnect also handles a crashed launcher without force-killing the daemon.
if (!app.isPackaged && hasSingleInstanceLock && process.env.PUDDING_DEV_LAUNCHER === "1") {
  process.once("disconnect", () => app.quit());
}

nativeTheme.on("updated", () => {
  broadcastThemeState();
});

function createMainWindow() {
  const savedBounds = readWindowState();
  const backgroundSmoke = !app.isPackaged && process.env.PUDDING_SMOKE_BACKGROUND === "1";
  const window = new BrowserWindow({
    ...savedBounds,
    show: !backgroundSmoke,
    minWidth: minWindowBounds.width,
    minHeight: minWindowBounds.height,
    title: nativeAppName(),
    backgroundColor: themeBackgroundColor(),
    ...mainWindowChrome(process.platform, nativeTheme.shouldUseDarkColors, macTrafficLightPosition),
    webPreferences: {
      backgroundThrottling: !backgroundSmoke,
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
  });
  mainWindow = window;
  window.webContents.on("did-navigate", localMedia.clear);
  if (process.platform === "win32") {
    window.setMenuBarVisibility(false);
    // Restart Manager sends session-end when an update is committed. Start quit
    // synchronously so Electron does not take its immediate process-exit path;
    // will-quit then waits for the managed daemon and bridges. A query alone
    // must neither stop services nor veto an update that may still be canceled.
    window.on("session-end", handleWindowsSessionEnd);
  }
  window.webContents.on("will-prevent-unload", (event) => {
    if (windowsSessionEnding) event.preventDefault();
    else { quitting = false; quitRequested = false; }
  });
  window.on("focus", () => void refreshComputerUsePermissions());
  window.once("closed", () => {
    if (mainWindow === window) {
      localMedia.clear();
      mainWindow = null;
    }
  });

  bindEditContextMenu(window.webContents, window);
  const widgetSession = session.fromPartition(widgetPartition);
  window.webContents.on("will-attach-webview", (event, webPreferences, params) => {
    if (hardenWidgetWebview(event, webPreferences, params)) return;
    if (!hardenManagedBrowserWebview(
      event,
      webPreferences,
      params,
      managedBrowserPartition,
      browserPreloadPath,
      (url) => browserHost.allowsAttachmentURL(url),
    )) {
      console.warn("[electron] blocked unmanaged browser webview attachment");
    }
  });
  window.webContents.on("did-attach-webview", (_event, guestContents) => {
    configureWidgetGuest(guestContents, widgetSession, openAllowedExternalURL);
    bindEditContextMenu(guestContents, window);
    const isBrowserGuest = guestContents.session === session.fromPartition(managedBrowserPartition);
    guestContents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown") return;
      const isCmdOrCtrl = process.platform === "darwin" ? input.meta : input.control;
      const devToolsTarget = guestDevToolsShortcut(input, process.platform, isBrowserGuest);
      if (!app.isPackaged && devToolsTarget) {
        event.preventDefault();
        if (devToolsTarget === "focused") openGuestDevTools(guestContents);
        else if (devToolsTarget === "widget") showWidgetDevTools();
        else sendDesktopMenuCommand("inspect-browser-tab");
        return;
      }
      if (!isCmdOrCtrl) return;
      if (!app.isPackaged) {
        if (input.key?.toLowerCase() === "r") {
          event.preventDefault();
          reloadApplication(Boolean(input.shift));
          return;
        }
      }
      if (input.key === "0") {
        event.preventDefault();
        changeApplicationZoom(0);
        return;
      }
      if (input.key === "=" || input.key === "+") {
        event.preventDefault();
        changeApplicationZoom(0.5);
        return;
      }
      if (input.key === "-") {
        event.preventDefault();
        changeApplicationZoom(-0.5);
        return;
      }
    });
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    openAllowedExternalURL(url);
    return { action: "deny" };
  });

  // Persist only bounded conversation diagnostics from our own renderer.
  window.webContents.on("console-message", ({ level, message, frame }) => {
    if (level !== "error" || !message.startsWith("[pudding:conversation-error] ")) return;
    if (frame !== window.webContents.mainFrame || !isTrustedRendererURL(frame.url)) return;
    console.error(message.slice(0, 8192));
  });

  window.webContents.on("will-navigate", (event, url) => {
    if (isTrustedRendererURL(url)) {
      return;
    }
    event.preventDefault();
    openAllowedExternalURL(url);
  });
  window.webContents.on("did-finish-load", () => {
    if (isTrustedRendererURL(window.webContents.getURL())) {
      window.webContents.send("pudding:theme:updated", themeState());
      window.webContents.send("pudding:desktop:update-state", updateManager.getState());
      sendShellFullscreenState(window);
    }
  });
  bindWindowState(window);
  bindShellState(window);
  window.on("close", (event) => {
    saveWindowState(window);
    if (hidesMainWindowOnClose(process.platform) && !quitting) {
      window.webContents.send("pudding:desktop:window-closing");
      event.preventDefault();
      if (window.isFullScreen()) {
        window.once("leave-full-screen", () => {
          if (!window.isDestroyed()) {
            window.hide();
          }
        });
        window.setFullScreen(false);
      } else {
        window.hide();
      }
      return;
    }
  });

  return window;
}

function bindEditContextMenu(contents, ownerWindow) {
  contents.on("context-menu", (event, params) => {
    event.preventDefault();
    const excludedLinkOrigins = [];
    for (const candidate of [devURL, apiBase]) {
      try {
        if (candidate) excludedLinkOrigins.push(new URL(candidate).origin);
      } catch {}
    }
    const template = buildEditContextMenuTemplate(contents, params, nativeMenuText, {
      platform: process.platform,
      openExternal: (url) => void openAllowedExternalURL(url),
      copyText: (value) => clipboard.writeText(value),
      excludedLinkOrigins,
      dev: !app.isPackaged,
    });
    if (template.length === 0 || ownerWindow.isDestroyed()) {
      return;
    }
    Menu.buildFromTemplate(template).popup({
      window: ownerWindow,
      ...(params.frame ? { frame: params.frame } : {}),
      ...(process.platform !== "darwin" && params.menuSourceType ? { sourceType: params.menuSourceType } : {}),
    });
  });
}

function createTray() {
  if (appTray) {
    updateTrayMenu();
    return appTray;
  }
  const icon = trayIcon();
  if (icon.isEmpty()) {
    console.warn("[electron] tray icon not found");
    return null;
  }
  appTray = new Tray(icon);
  appTray.setToolTip(nativeAppName());
  // Windows opens the app on a left click; the context menu stays on right click.
  if (process.platform === "win32") {
    appTray.on("click", () => activateApplication());
  }
  updateTrayMenu();
  return appTray;
}

function applicationIconPath() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "AppIcon.png") : "",
    path.join(repoRoot, "assets", process.platform === "win32" ? "windows" : "macos", "AppIcon.png"),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return "";
}

function setApplicationIcon() {
  if (process.platform !== "darwin" || !app.dock) {
    return;
  }
  const iconFile = applicationIconPath();
  if (iconFile) {
    const image = nativeImage.createFromPath(iconFile);
    if (!image.isEmpty()) {
      app.dock.setIcon(image);
      return;
    }
  }
  console.warn("[electron] application icon not found");
}


function updateTrayMenu() {
  if (!appTray) {
    return;
  }
  appTray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: nativeMenuText("openApp"),
        // Recreates the window if it was destroyed while Pudding kept running.
        click: () => activateApplication(),
      },
      { type: "separator" },
      {
        label: nativeMenuText("quitApp"),
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
}

function trayIcon() {
  if (process.platform === "win32") {
    const iconFile = applicationIconPath();
    const source = iconFile ? nativeImage.createFromPath(iconFile) : nativeImage.createEmpty();
    return source.isEmpty() ? source : windowsTrayImage(nativeImage, source);
  }
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "TrayTemplate.png") : "",
    path.join(repoRoot, "assets", "macos", "TrayTemplate.png"),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) {
      continue;
    }
    const image = nativeImage.createFromPath(candidate);
    if (!image.isEmpty()) {
      const resized = image.resize({ width: 22, height: 22, quality: "best" });
      resized.setTemplateImage(true);
      return resized;
    }
  }
  return nativeImage.createEmpty();
}

// View zoom belongs to the shell. Native zoom roles target the focused guest
// instead when an embedded browser or Widget currently owns keyboard focus.
function changeApplicationZoom(delta) {
  const contents = getMainWindow()?.webContents;
  if (!contents) return;
  contents.setZoomLevel(delta === 0 ? 0 : contents.getZoomLevel() + delta);
}

function reloadApplication(force = false) {
  const contents = getMainWindow()?.webContents;
  if (!contents) return;
  if (force) {
    contents.reloadIgnoringCache();
  } else {
    contents.reload();
  }
}

function toggleApplicationDevTools() {
  const window = getMainWindow();
  if (!window || window.isDestroyed()) return;
  window.webContents.toggleDevTools();
}

function showWidgetDevTools() {
  const window = getMainWindow();
  if (!window || window.isDestroyed()) return;
  const guests = guestsForHost(webContents.getAllWebContents(), window.webContents, session.fromPartition(widgetPartition));
  if (!guests.length) {
    console.info(`[electron] no attached guest to inspect in ${widgetPartition}`);
    return;
  }
  openOrChooseGuestDevTools(guests, items => Menu.buildFromTemplate(items).popup({ window }));
}

function updateApplicationMenu() {
  const template = [];
  const updateItem = updateMenuItem();
  if (process.platform === "darwin") {
    template.push({
      label: nativeAppName(),
      submenu: [
        { label: nativeMenuText("about"), role: "about" },
        { type: "separator" },
        updateItem,
        {
          accelerator: "CmdOrCtrl+,",
          label: nativeMenuText("settings"),
          click: () => sendDesktopMenuCommand("settings"),
        },
        { type: "separator" },
        { label: nativeMenuText("services"), role: "services" },
        { type: "separator" },
        { label: nativeMenuText("hideApp"), role: "hide" },
        { label: nativeMenuText("hideOthers"), role: "hideOthers" },
        { label: nativeMenuText("showAll"), role: "unhide" },
        { type: "separator" },
        { label: nativeMenuText("quitApp"), role: "quit" },
      ],
    });
  }

  const fileSubmenu = [
    {
      accelerator: "CmdOrCtrl+N",
      label: nativeMenuText("newSession"),
      click: () => sendDesktopMenuCommand("new-session"),
    },
    {
      accelerator: "CmdOrCtrl+K",
      label: nativeMenuText("searchSessions"),
      click: () => sendDesktopMenuCommand("search-sessions"),
    },
    {
      id: "reopen-browser-tab",
      accelerator: "CmdOrCtrl+Shift+T",
      label: nativeMenuText("reopenBrowserTab"),
      click: () => sendDesktopMenuCommand("reopen-browser-tab"),
    },
    { type: "separator" },
    { label: nativeMenuText("closeWindow"), role: "close" },
  ];
  if (process.platform !== "darwin") {
    fileSubmenu.push({ type: "separator" }, { label: nativeMenuText("quitApp"), role: "quit" });
  }
  template.push({ id: "file", label: nativeMenuText("file"), submenu: fileSubmenu });
  template.push({
    id: "edit",
    label: nativeMenuText("edit"),
    submenu: [
      { label: nativeMenuText("undo"), role: "undo" },
      { label: nativeMenuText("redo"), role: "redo" },
      { type: "separator" },
      { label: nativeMenuText("cut"), role: "cut" },
      { label: nativeMenuText("copy"), role: "copy" },
      { label: nativeMenuText("paste"), role: "paste" },
      { label: nativeMenuText("pasteAndMatchStyle"), role: "pasteAndMatchStyle" },
      { label: nativeMenuText("delete"), role: "delete" },
      { label: nativeMenuText("selectAll"), role: "selectAll" },
      { type: "separator" },
      {
        accelerator: "CmdOrCtrl+F",
        label: nativeMenuText("searchConversation"),
        click: () => sendDesktopMenuCommand("search-conversation"),
      },
    ],
  });

  const viewSubmenu = [];
  if (!app.isPackaged) {
    viewSubmenu.push(
      {
        id: "app-reload",
        label: nativeMenuText("reload"),
        accelerator: "CmdOrCtrl+R",
        click: () => reloadApplication(false),
      },
      {
        id: "app-force-reload",
        label: nativeMenuText("forceReload"),
        accelerator: "CmdOrCtrl+Shift+R",
        click: () => reloadApplication(true),
      },
      {
        id: "app-toggle-devtools",
        label: nativeMenuText("toggleDevTools"),
        accelerator: process.platform === "darwin" ? "Alt+Command+I" : "Ctrl+Shift+I",
        click: () => toggleApplicationDevTools(),
      },
      {
        id: "widget-open-devtools",
        label: nativeMenuText("widgetDevTools"),
        accelerator: "CmdOrCtrl+Alt+Shift+I",
        click: showWidgetDevTools,
      },
      {
        id: "browser-open-devtools",
        label: nativeMenuText("browserDevTools"),
        accelerator: "CmdOrCtrl+Alt+Shift+B",
        click: () => sendDesktopMenuCommand("inspect-browser-tab"),
      },
      { type: "separator" },
    );
  }
  viewSubmenu.push(
    { id: "app-zoom-reset", label: nativeMenuText("actualSize"), accelerator: "CmdOrCtrl+0", click: () => changeApplicationZoom(0) },
    { id: "app-zoom-in", label: nativeMenuText("zoomIn"), accelerator: "CmdOrCtrl+Plus", click: () => changeApplicationZoom(0.5) },
    { id: "app-zoom-out", label: nativeMenuText("zoomOut"), accelerator: "CmdOrCtrl+-", click: () => changeApplicationZoom(-0.5) },
    { type: "separator" },
    { label: nativeMenuText("fullScreen"), role: "togglefullscreen" },
  );
  template.push({ id: "view", label: nativeMenuText("view"), submenu: viewSubmenu });

  const windowSubmenu = [{ label: nativeMenuText("minimize"), role: "minimize" }];
  if (process.platform === "darwin") {
    windowSubmenu.push(
      { label: nativeMenuText("zoomWindow"), role: "zoom" },
      { type: "separator" },
      { label: nativeMenuText("bringAllToFront"), role: "front" },
    );
  }
  template.push({
    id: "window",
    label: nativeMenuText("window"),
    role: process.platform === "darwin" ? "windowMenu" : undefined,
    submenu: windowSubmenu,
  });
  const helpSubmenu = [
    {
      label: nativeMenuText("puddingHelp"),
      click: () => void shell.openExternal(repositoryURL),
    },
    {
      label: nativeMenuText("downloadLatest"),
      click: () => void openUpdateDownloadPage(),
    },
    {
      label: nativeMenuText("reportIssue"),
      click: () => void shell.openExternal(issueTrackerURL),
    },
    { type: "separator" },
    {
      label: nativeMenuText("showLogs"),
      click: () => void openLogsDirectory(),
    },
  ];
  if (process.platform !== "darwin") {
    helpSubmenu.unshift(updateItem, { type: "separator" });
    helpSubmenu.push({ type: "separator" }, { id: "about", label: nativeMenuText("about"), role: "about" });
  }
  template.push({ id: "help", label: nativeMenuText("help"), role: "help", submenu: helpSubmenu });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  if (process.platform === "win32") {
    mainWindow?.setMenuBarVisibility(false);
    broadcastToTrustedRenderers("pudding:desktop:application-menu:updated", applicationMenuEntries(Menu.getApplicationMenu()));
  }
}

function updateMenuItem() {
  const state = updateManager.getState();
  if (state.status === updateStatuses.available) {
    return {
      label: nativeMenuText(state.source === "store" ? "storeDownloadUpdate" : "downloadUpdate"),
      click: () => void updateManager.download(),
    };
  }
  if ([updateStatuses.downloaded, updateStatuses.preparing, updateStatuses.installing].includes(state.status)) {
    return {
      enabled: state.status === updateStatuses.downloaded,
      label: nativeMenuText(state.source === "store" ? state.status === updateStatuses.downloaded ? "storeInstallUpdate" : "storePreparingTitle" : state.status === updateStatuses.installing ? "restartingToUpdate" : "restartToUpdate"),
      click: () => void activateUpdate(),
    };
  }
  const busy = state.status === updateStatuses.checking || state.status === updateStatuses.downloading;
  return {
    enabled: !busy,
    label: nativeMenuText(state.status === updateStatuses.downloading ? "downloadingUpdate" : busy ? "checkingForUpdates" : "checkForUpdates"),
    click: () => void updateManager.check(true),
  };
}

function getSystemLocale() {
  return normalizeNativeLocale(process.env.PUDDING_LOCALE || app.getPreferredSystemLanguages()[0] || app.getLocale());
}

function setShellLocale(locale) {
  shellLocale = normalizeNativeLocale(locale);
  const window = getMainWindow();
  if (window) {
    window.setTitle(nativeAppName());
  }
  appTray?.setToolTip(nativeAppName());
  updateApplicationMenu();
  updateTrayMenu();
  return shellLocale;
}

function nativeAppName() {
  if (process.platform === "win32" && !runtimeProfile.release) return runtimeProfile.name;
  return nativeText(shellLocale, "appName");
}

function nativeMenuText(key, values = {}) {
  return nativeText(shellLocale, key, { app: nativeAppName(), ...values });
}

function sendDesktopMenuCommand(command) {
  const window = getMainWindow();
  if (!window || window.isDestroyed()) {
    return;
  }
  showMainWindow(window);
  if (isTrustedRendererURL(window.webContents.getURL())) {
    window.webContents.send("pudding:desktop:menu-command", command);
  }
}

async function showInteractiveUpdateResult(result) {
  if (quitRequested || windowsSessionEnding || storeUpdateClosing) return;
  if (updateManager.getState().source === "store") {
    const response = await showUpdateMessage(storeUpdateDialogOptions(result, shellLocale), true);
    if (quitRequested || windowsSessionEnding || storeUpdateClosing) return;
    if (result.kind === "store-available") {
      if (response.response === 0) await updateManager.download();
      if (response.response === 1) await updateManager.openStore();
    } else if (result.kind === "downloaded") {
      if (response.response === 0) await updateManager.install();
      if (response.response === 1) await updateManager.openStore();
    } else if (result.kind !== "store-open-error" && response.response === 1) await updateManager.openStore();
    return;
  }
  if (result.kind === "development" || result.kind === "unavailable") {
    const text = result.kind === "development" ? "updatesDevOnly" : process.windowsStore ? "updatesStore" : "updatesUnavailable";
    await showUpdateMessage(
      {
        buttons: [nativeMenuText("ok")],
        message: nativeMenuText(`${text}Message`),
        title: nativeMenuText(`${text}Title`),
        type: "info",
      },
      true,
    );
    return;
  }
  if (result.kind === "up-to-date") {
    await showUpdateMessage(
      {
        buttons: [nativeMenuText("ok")],
        message: nativeText(shellLocale, "upToDateMessage", { version: app.getVersion() }),
        title: nativeMenuText("upToDateTitle"),
        type: "info",
      },
      true,
    );
    return;
  }
  if (result.kind === "downloaded") {
    return;
  }
  const installError = result.kind === "install-error";
  console.warn(`[electron] ${installError ? "update install" : "update check"} failed`, result.error || result.kind);
  await showUpdateMessage(
    {
      buttons: [nativeMenuText("ok")],
      detail: String(result.error || ""),
      message: installError && result.restartRequired ? nativeMenuText("updateRestartAfterFailure")
        : nativeMenuText(installError ? "updateInstallFailedMessage" : "updateCheckFailedMessage"),
      title: nativeMenuText(installError ? "updateInstallFailedTitle" : "updateCheckFailedTitle"),
      type: "warning",
    },
    true,
  );
  if (installError && !quitRequested && !windowsSessionEnding && !storeUpdateClosing) {
    if (result.restartRequired) {
      // MacUpdater leaves a native update-downloaded listener after handing off
      // to Squirrel. A fresh shell prevents it from firing during a later retry.
      await startup.stop({ permanent: true });
      if (quitRequested || windowsSessionEnding) return;
      app.relaunch();
      app.quit();
      return;
    }
    // No relaunch loop when the installed Core cannot run. Retain the shell's
    // update/recovery path, even if cleanup or the native installer failed.
    quitting = false;
    shutdownPromise = null;
    shutdownComplete = false;
    updateManager.start();
    if (!getMainWindow()) await startup.resume();
  }
}

function showSimulatedUpdateResult() {
  return showUpdateMessage(
    {
      buttons: [nativeMenuText("ok")],
      message: nativeMenuText("updateSimulationMessage"),
      title: nativeMenuText("updateSimulationTitle"),
      type: "info",
    },
    true,
  );
}

function showUpdateMessage(options, bringToFront) {
  const window = getMainWindow() || startupRecovery.getWindow();
  if (window && !window.isDestroyed() && (bringToFront || window.isVisible())) {
    if (bringToFront) {
      showMainWindow(window);
    }
    return dialog.showMessageBox(window, options);
  }
  return dialog.showMessageBox(options);
}

async function activateUpdate() {
  return updateManager.install();
}

async function openUpdateDownloadPage() {
  try {
    await shell.openExternal(updateDownloadPageURL(updateManager.getState()));
    return true;
  } catch (error) {
    console.warn("[electron] open update download page failed", error);
    return false;
  }
}

async function openLogsDirectory() {
  const logsDir = path.join(puddingHomePath(), "logs");
  try {
    await fsp.mkdir(logsDir, { recursive: true });
    const error = await shell.openPath(logsDir);
    if (error) {
      throw new Error(error);
    }
  } catch (error) {
    console.warn("[electron] open logs directory failed", error);
  }
}

function getMainWindow() {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

function getMediaWindow() {
  const window = getMainWindow();
  return window && !window.webContents.isDestroyed() && isTrustedRendererURL(window.webContents.getURL()) ? window : null;
}

function showMainWindow(window) {
  if (window.isMinimized()) {
    window.restore();
  }
  window.show();
  window.focus();
}

function registerOAuthReturnProtocol() {
  // The Store package declares pudding:// in its manifest. HKCU writes from a
  // packaged process are virtualized, so a runtime registration would be
  // invisible to Windows.
  if (process.env.PUDDING_DEV_REGISTER_OAUTH === "0" || process.windowsStore) {
    return;
  }
  if (process.platform === "darwin" && !app.isPackaged) {
    console.info("[electron] using macOS pudding-dev OAuth relay");
    return;
  }
  try {
    let registered = false;
    if (process.defaultApp) {
      const scriptPath = path.resolve(process.argv[1] || path.join(repoRoot, "electron", "main.cjs"));
      registered = app.setAsDefaultProtocolClient(oauthReturnScheme, process.execPath, [scriptPath]);
    } else {
      registered = app.setAsDefaultProtocolClient(oauthReturnScheme);
    }
    if (!registered) {
      console.warn(`[electron] oauth return protocol registration failed scheme=${oauthReturnScheme}`);
    }
  } catch (error) {
    console.warn("[electron] register oauth return protocol failed", error);
  }
}

function captureOAuthReturnArgs(args) {
  for (const value of Array.isArray(args) ? args : []) {
    if (typeof value === "string" && value.startsWith(`${oauthReturnScheme}://`)) {
      handleOAuthReturnURL(value);
    }
  }
}

function handleOAuthReturnURL(rawURL) {
  const payload = oauthReturnPayload(rawURL);
  if (!payload) {
    return false;
  }
  if (startup.state !== "ready") {
    pendingOAuthReturnURLs.push(rawURL);
    return true;
  }
  processOAuthReturn(payload);
  return true;
}

function flushPendingOAuthReturnURLs() {
  if (pendingOAuthReturnURLs.length === 0) {
    return;
  }
  const urls = pendingOAuthReturnURLs.splice(0);
  for (const rawURL of urls) {
    const payload = oauthReturnPayload(rawURL);
    if (payload) {
      processOAuthReturn(payload);
    }
  }
}

function processOAuthReturn(payload) {
  const window = getMainWindow();
  if (window) {
    if (payload.kind === "codex" && process.platform === "darwin") app.focus({ steal: true });
    showMainWindow(window);
  }
  broadcastToTrustedRenderers("pudding:oauth:connected", payload);
}

function oauthReturnPayload(rawURL) {
  try {
    const url = new URL(String(rawURL || ""));
    if (url.protocol !== `${oauthReturnScheme}:` || url.hostname !== "oauth") {
      return null;
    }
    if (url.pathname === "/return/codex") {
      return { kind: "codex" };
    }
    if (!url.pathname.startsWith("/connected/")) {
      return null;
    }
    return {
      kind: "plugin",
      provider: decodeURIComponent(url.pathname.slice("/connected/".length)),
      ticket: url.searchParams.get("ticket") || "",
      state: url.searchParams.get("state") || "",
      error: url.searchParams.get("error") || "",
    };
  } catch {
    return null;
  }
}

function bindWindowState(window) {
  let timer = null;
  const scheduleSave = () => {
    if (timer) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      saveWindowState(window);
    }, 400);
  };

  window.on("resize", scheduleSave);
  window.on("move", scheduleSave);
  window.on("maximize", scheduleSave);
  window.on("unmaximize", scheduleSave);
  window.on("leave-full-screen", scheduleSave);
}

function bindShellState(window) {
  window.on("enter-full-screen", () => sendShellFullscreenState(window));
  window.on("leave-full-screen", () => sendShellFullscreenState(window));
}

function sendShellFullscreenState(window) {
  if (!window || window.webContents.isDestroyed() || !isTrustedRendererURL(window.webContents.getURL())) {
    return;
  }
  window.webContents.send("pudding:shell:fullscreen", window.isFullScreen());
}

function readWindowState() {
  try {
    const raw = fs.readFileSync(windowStatePath(), "utf8");
    const state = JSON.parse(raw);
    const bounds = normalizeWindowBounds(state?.bounds || state);
    if (bounds && windowBoundsVisible(bounds)) {
      return bounds;
    }
  } catch {
    // Missing or invalid state should fall back to the default window size.
  }
  return { ...defaultWindowBounds };
}

function saveWindowState(window) {
  if (!window || window.isDestroyed() || window.isFullScreen()) {
    return;
  }
  const bounds = normalizeWindowBounds(window.getBounds());
  if (!bounds) {
    return;
  }
  try {
    const file = windowStatePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ bounds, updatedAt: new Date().toISOString() }, null, 2)}\n`);
  } catch (error) {
    console.warn("[electron] save window state failed", error);
  }
}

function windowStatePath() {
  return path.join(app.getPath("userData"), "window-state.json");
}

function normalizeWindowBounds(value) {
  const width = Math.round(Number(value?.width));
  const height = Math.round(Number(value?.height));
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    return null;
  }
  const bounds = {
    width: Math.max(minWindowBounds.width, width),
    height: Math.max(minWindowBounds.height, height),
  };
  const x = Math.round(Number(value?.x));
  const y = Math.round(Number(value?.y));
  if (Number.isFinite(x) && Number.isFinite(y)) {
    bounds.x = x;
    bounds.y = y;
  }
  return bounds;
}

function windowBoundsVisible(bounds) {
  if (!Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) {
    return true;
  }
  const displays = screen.getAllDisplays();
  if (displays.length === 0) {
    return true;
  }
  return displays.some((display) => rectsIntersect(display.workArea, bounds));
}

function rectsIntersect(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function broadcastToTrustedRenderers(channel, payload) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.webContents.isDestroyed() && isTrustedRendererURL(window.webContents.getURL())) {
      window.webContents.send(channel, payload);
    }
  }
}

function broadcastCredentialState(context, state) {
  broadcastToTrustedRenderers("pudding:browser:credential-state", {
    ...state,
    sessionID: context.sessionID,
    tabID: context.tabID,
  });
}

function broadcastCredentialsChanged() {
  broadcastToTrustedRenderers("pudding:browser:credentials-changed", { updatedAt: new Date().toISOString() });
}

function emptyBrowserCredentialState() {
  const availability = browserCredentialVault.availability();
  return { ...availability, origin: "", formDetected: false, credentials: [], prompt: null };
}

function browserCredentialContextIsBlank(context) {
  try {
    const url = new URL(context?.url || "");
    return url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  } catch {
    return true;
  }
}

function credentialPayloadMatchesContext(payload, context) {
  try {
    return String(payload?.origin || "") === new URL(context?.url || "").origin;
  } catch {
    return false;
  }
}

function sendCredentialFill(request, credential) {
  const context = browserHost.credentialContext(request);
  if (new URL(context.url).origin !== credential.origin || !context.webContentsID) {
    throw new Error("browser credential origin mismatch");
  }
  const requestID = `credential_fill_${crypto.randomUUID().replaceAll("-", "")}`;
  return new Promise((resolve, reject) => {
    let settled = false;
    const complete = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      browserCredentialFillWaiters.delete(requestID);
      if (result.ok) {
        resolve(result);
      } else {
        reject(new Error(result.reason || "browser credential fill failed"));
      }
    };
    const timer = setTimeout(() => complete({ ok: false, reason: "credential_fill_timeout" }), 2_000);
    timer.unref?.();
    browserCredentialFillWaiters.set(requestID, { complete, webContentsID: context.webContentsID });
    try {
      browserHost.sendCredentialMessage(request, "pudding:browser:credential-fill", {
        requestID,
        origin: credential.origin,
        username: credential.username,
        password: credential.password,
      });
    } catch (error) {
      browserCredentialFillWaiters.delete(requestID);
      clearTimeout(timer);
      settled = true;
      reject(error);
    }
  });
}

function requestBrowserAutomationLifecycle(phase, event, target) {
  const channel = `pudding:browser:automation-${phase}`;
  const rendererEvent = event || {};
  if (event?.action !== "click" && event?.action !== "screenshot" && event?.action !== "press-key" && event?.action !== "hover" && event?.action !== "drag" && event?.action !== "type" && event?.action !== "select") {
    broadcastToTrustedRenderers(channel, rendererEvent);
    return undefined;
  }
  const sender = target?.hostWebContents;
  if (!sender || sender.isDestroyed() || !isTrustedRendererURL(sender.getURL())) {
    broadcastToTrustedRenderers(channel, rendererEvent);
    return false;
  }
  const requestID = `browser_automation_${crypto.randomUUID().replaceAll("-", "")}`;
  return new Promise((resolve, reject) => {
    let settled = false;
    const complete = (ok, diagnostics) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      browserAutomationLifecycleWaiters.delete(requestID);
      if (!ok && phase === "start" && diagnostics?.reason === "host_input_active") {
        reject(new Error("browser_webview_not_ready: user is typing, retry after they pause"));
        return;
      }
      if (!ok && phase === "start" && event.action === "screenshot") {
        const owner = sender.isDestroyed() ? null : BrowserWindow.fromWebContents(sender);
        const reason = diagnostics?.reason || "renderer_rejected";
        const code = reason === "ack_timeout" || reason === "renderer_timeout"
          ? "browser_screenshot_prepare_timeout" : "browser_screenshot_prepare_failed";
        const state = {
          reason, sessionID: event.sessionID, tabID: event.tabID,
          windowVisible: owner?.isVisible(), windowMinimized: owner?.isMinimized(),
          renderer: diagnostics,
        };
        console.warn("[browser] screenshot preparation failed", state);
        reject(Object.assign(new Error(`${code}: ${JSON.stringify(state)}`), {code}));
        return;
      }
      resolve(Boolean(ok));
    };
    const timer = setTimeout(() => complete(false, {reason: "ack_timeout"}), 1_500);
    timer.unref?.();
    browserAutomationLifecycleWaiters.set(requestID, { complete, senderID: sender.id });
    try {
      sender.send(channel, { ...rendererEvent, requestID });
    } catch {
      complete(false, {reason: "ipc_send_failed"});
    }
  });
}

for (const [name, action] of Object.entries({
  status: () => remoteAccess.getStatus(),
  save: (settings) => remoteAccess.saveSettings(settings),
  pair: (mode, useIP) => remoteAccess.createPairing(mode, useIP),
  cancel: (id) => remoteAccess.cancelPairing(id),
  revoke: (id) => remoteAccess.revokeDevice(id),
})) {
  ipcMain.handle(`pudding:remote-access:${name}`, async (event, ...args) => {
    assertTrustedSender(event);
    if (event.senderFrame !== event.sender.mainFrame) throw new Error("untrusted renderer frame");
    try { return await action(...args); } catch (failure) { throw new Error(failure.code || "remote_access_failed"); }
  });
}

ipcMain.handle("pudding:theme:get", (event) => {
  assertTrustedSender(event);
  return themeState();
});

ipcMain.handle("pudding:widget:capture", async (event, webContentsID) => {
  assertTrustedSender(event);
  if (!Number.isInteger(webContentsID)) throw new Error("Invalid widget capture target");
  return captureWidgetGuest(event.sender, webContents.fromId(webContentsID), session.fromPartition(widgetPartition));
});
ipcMain.handle("pudding:widget:permissions-register", (event, webContentsID, input) => {
  assertTrustedSender(event);
  if (!Number.isInteger(webContentsID)) throw new Error("Invalid widget permission target");
  const guest = webContents.fromId(webContentsID);
  if (event.senderFrame !== event.sender.mainFrame || guest?.session !== session.fromPartition(widgetPartition))
    throw new Error("Invalid widget permission target");
  return widgetPermissions.register(event.sender, guest, input);
});
ipcMain.handle("pudding:widget:permissions-visibility", (event, webContentsID, visible) => {
  assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame || !Number.isInteger(webContentsID)) throw new Error("Invalid widget permission target");
  widgetPermissions.visibility(event.sender, webContents.fromId(webContentsID), visible);
});
ipcMain.handle("pudding:widget:permissions-unregister", (event, webContentsID) => {
  assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame || !Number.isInteger(webContentsID)) throw new Error("Invalid widget permission target");
  widgetPermissions.unregister(event.sender, webContents.fromId(webContentsID));
});
ipcMain.handle("pudding:widget:permissions-get", (event, itemID, permission) => {
  assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame) throw new Error("Invalid widget permission target");
  return widgetPermissions.get(itemID, permission);
});
ipcMain.handle("pudding:widget:permission-prompt:subscribe", event => {
  assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame) throw new Error("untrusted frame");
  widgetPermissionPrompts.publish(event.sender);
});
ipcMain.handle("pudding:widget:permission-prompt:respond", (event, response) => {
  assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame) throw new Error("untrusted frame");
  return widgetPermissionPrompts.respond(event.sender, response);
});
ipcMain.handle("pudding:widget:permissions-set", (event, itemID, decision, permission) => {
  assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame) throw new Error("Invalid widget permission target");
  return widgetPermissions.set(itemID, decision, permission);
});
for (const [name, execute] of Object.entries({
  "show": (guest, input) => widgetNotifications.show(guest, input),
  "permission": guest => widgetNotifications.getPermission(guest),
  "request-permission": guest => widgetNotifications.requestPermission(guest),
})) ipcMain.handle(`pudding:widget:notifications:${name}`, (event, input) => {
  if (event.senderFrame !== event.sender.mainFrame || event.sender.session !== session.fromPartition(widgetPartition))
    throw new Error("Invalid widget notification caller");
  return execute(event.sender, input);
});
ipcMain.handle("pudding:widget:clipboard-write", async (event, text) => {
  // This endpoint accepts only registered widget guests, never an item ID from their scripts.
  if (event.senderFrame !== event.sender.mainFrame || event.sender.session !== session.fromPartition(widgetPartition))
    throw new Error("Invalid widget clipboard caller");
  await widgetPermissions.copy(event.sender, text);
});
ipcMain.handle("pudding:widget:operate", async (event, webContentsID, input) => {
  assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame || !Number.isInteger(webContentsID)) throw new Error("Invalid widget interaction target");
  return operateWidgetGuest(event.sender, webContents.fromId(webContentsID), session.fromPartition(widgetPartition), input);
});
const enqueueWidgetBuild = createWidgetBuildQueue();
let widgetDevelopment;
function localWidgetDevelopment() {
  if (!widgetDevelopment) widgetDevelopment = new WidgetDevelopment({
    filePath: path.join(puddingHomePath(), "config", "widget-development.json"),
    chooseDirectory: async (owner, labels) => {
      const options = { properties: ["openDirectory"] };
      for (const key of ["title", "buttonLabel"]) if (typeof labels?.[key] === "string") options[key] = labels[key].slice(0, 200);
      const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(owner), options);
      return result.canceled ? null : result.filePaths[0];
    },
    emit: (owner, value) => { if (!owner.isDestroyed()) owner.send("pudding:widget-development:updated", value); },
  });
  return widgetDevelopment;
}
for (const [name, invoke] of Object.entries({
  state: service => service.state(),
  "set-enabled": (service, owner, enabled) => {
    const state = service.setEnabled(enabled);
    for (const window of BrowserWindow.getAllWindows()) if (!window.webContents.isDestroyed() && isTrustedRendererURL(window.webContents.getURL()))
      window.webContents.send("pudding:widget-development:updated", { kind: "state", ...state });
    return state;
  },
  choose: (service, owner, labels) => service.choose(owner, labels),
  read: (service, owner, id) => service.snapshot(owner, id),
  bind: (service, owner, id, itemID) => service.bind(owner, id, itemID),
  stop: (service, owner, id) => service.stop(owner, id),
})) ipcMain.handle(`pudding:widget-development:${name}`, (event, ...args) => {
  assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame) throw new Error("untrusted renderer frame");
  return invoke(localWidgetDevelopment(), event.sender, ...args);
});
ipcMain.handle("pudding:widget:compile", async (event, request) => {
  assertTrustedSender(event);
  return enqueueWidgetBuild(request);
});

ipcMain.handle("pudding:theme:set", (event, theme) => {
  assertTrustedSender(event);
  themePreference = normalizeThemePreference(theme);
  nativeTheme.themeSource = themePreference;
  broadcastThemeState();
  return themeState();
});

ipcMain.handle("pudding:shell:is-fullscreen", (event) => {
  const window = assertTrustedSender(event);
  return window.isFullScreen();
});

ipcMain.handle("pudding:desktop:application-menu:get", (event) => {
  assertTrustedSender(event);
  return process.platform === "win32" ? applicationMenuEntries(Menu.getApplicationMenu()) : [];
});

ipcMain.handle("pudding:desktop:app-version", (event) => {
  assertTrustedSender(event);
  return packageMetadata.version;
});

ipcMain.handle("pudding:desktop:application-menu:popup", (event, request) => {
  const window = assertTrustedSender(event);
  if (process.platform !== "win32" || window !== mainWindow) return false;
  return popupApplicationMenu(Menu.getApplicationMenu(), window, request, {
    getCursorScreenPoint: () => screen.getCursorScreenPoint(),
    onActiveMenuChanged: (activeId) => {
      if (!window.isDestroyed()) {
        window.webContents.send("pudding:desktop:application-menu:active", activeId);
      }
    },
  });
});

ipcMain.handle("pudding:desktop:open-external", async (event, rawURL) => {
  assertTrustedSender(event);
  const url = String(rawURL || "").trim();
  if (!isAllowedExternalURL(url)) {
    return false;
  }
  await shell.openExternal(url);
  return true;
});

ipcMain.handle("pudding:desktop:export-pdf", (event, request) => {
  const owner = assertTrustedSender(event);
  return require("./content-print.cjs").exportPDF(owner, request);
});

ipcMain.handle("pudding:desktop:save-new-file", async (event, request) => {
  const owner = assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame || !request ||
      typeof request.sessionID !== "string" || !request.sessionID ||
      typeof request.filename !== "string" || typeof request.content !== "string") {
    throw new Error("Invalid file save request");
  }
  const { roots } = await requestFileAPI(`/sessions/${encodeURIComponent(request.sessionID)}/project/save-roots`, "POST");
  const preferred = roots.find(root => !root.temporary) ?? roots[0];
  const { canceled, filePath } = await dialog.showSaveDialog(owner, {
    defaultPath: path.join(preferred.path, path.basename(request.filename)),
    properties: ["createDirectory", "showOverwriteConfirmation"],
  });
  if (canceled || !filePath) return { kind: "canceled" };

  // Resolve the directory the user picked, including macOS /var -> /private/var.
  const parent = await fsp.realpath(path.dirname(filePath));
  const name = path.basename(filePath);
  for (const root of roots.sort((a, b) => b.path.length - a.path.length)) {
    const relative = path.relative(root.path, parent);
    if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep)) continue;
    return { kind: "workspace", rootID: root.id, parentPath: relative.split(path.sep).join("/") || ".", name };
  }

  // Never accept an external destination from the renderer or add it to session roots.
  try {
    await fsp.writeFile(path.join(parent, name), request.content, { flag: "wx" });
  } catch (error) {
    if (error.code === "EEXIST") return { kind: "exists" };
    throw error;
  }
  return { kind: "external", path: filePath };
});

ipcMain.handle("pudding:desktop:save-export", async (event, request) => {
  const owner = assertTrustedSender(event);
  if (!request || typeof request.filename !== "string" || request.filename.length > 200 || typeof request.data !== "string" || request.data.length > 64 * 1024 * 1024 || !/^[A-Za-z0-9+/]*={0,2}$/.test(request.data)) throw new Error("Invalid export");
  const { canceled, filePath } = await dialog.showSaveDialog(owner, { defaultPath: path.basename(request.filename) });
  if (canceled || !filePath) return { saved: false };
  await fsp.writeFile(filePath, Buffer.from(request.data, "base64"));
  return { saved: true, path: filePath };
});

ipcMain.handle("pudding:desktop:save-to-downloads", async (event, request) => {
  assertTrustedSender(event);
  if (!request || typeof request.filename !== "string" || request.filename.length > 200 || typeof request.data !== "string" || request.data.length > 64 * 1024 * 1024 || !/^[A-Za-z0-9+/]*={0,2}$/.test(request.data)) throw new Error("Invalid download");
  const baseName = path.basename(request.filename).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").replace(/^\.+/, "").trim() || "image";
  const downloadsDir = app.getPath("downloads");
  await fsp.mkdir(downloadsDir, { recursive: true });
  const ext = path.extname(baseName);
  const stem = ext ? baseName.slice(0, -ext.length) : baseName;
  const buffer = Buffer.from(request.data, "base64");
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const candidateName = attempt === 0 ? baseName : `${stem} (${attempt})${ext}`;
    const candidatePath = path.join(downloadsDir, candidateName);
    try {
      await fsp.writeFile(candidatePath, buffer, { flag: "wx" });
      return { saved: true, path: candidatePath, filename: candidateName };
    } catch (error) {
      if (error && error.code === "EEXIST") continue;
      throw error;
    }
  }
  throw new Error("Could not allocate unique download filename");
});

ipcMain.handle("pudding:desktop:open-live-diagnostics", async (event) => {
  assertTrustedSender(event);
  const dir = path.join(puddingHomePath(), "diagnostics", "live");
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  return (await shell.openPath(dir)) === "";
});

ipcMain.handle("pudding:desktop:reveal-path", async (event, rawPath) => {
  assertTrustedSender(event);
  const target = String(rawPath || "").trim();
  if (!path.isAbsolute(target)) {
    return false;
  }
  let info;
  try {
    info = await fsp.stat(target);
  } catch {
    return false;
  }
  if (info.isDirectory()) {
    return (await shell.openPath(target)) === "";
  }
  shell.showItemInFolder(target);
  return true;
});

ipcMain.handle("pudding:desktop:open-system-terminal", async (event, rawPath) => {
  assertTrustedSender(event);
  const target = String(rawPath || "").trim();
  if (!path.isAbsolute(target)) {
    return false;
  }
  let info;
  try {
    info = await fsp.stat(target);
  } catch {
    return false;
  }
  if (!info.isDirectory()) {
    return false;
  }
  return openSystemTerminal(target);
});

ipcMain.handle("pudding:desktop:powershell:install", async (event) => {
  assertTrustedSender(event);
  return installPowerShell();
});

ipcMain.handle("pudding:desktop:get-home-directory", (event) => {
  assertTrustedSender(event);
  return os.homedir();
});


ipcMain.handle("pudding:desktop:application-identity", async (event, rawAppID, rawLocale) => {
  assertTrustedSender(event);
  const appID = String(rawAppID || "").trim();
  if (!isValidBundleID(appID) || typeof rawLocale !== "string" || !rawLocale.trim()) {
    return null;
  }
  try {
    const identity = await computerUseHost.applicationIdentity({ bundleID: appID, locale: normalizeNativeLocale(rawLocale) });
    const iconPNGBase64 = String(identity?.iconPNGBase64 || "").trim();
    return {
      appID,
      name: String(identity?.name || appID),
      iconURL: iconPNGBase64 ? `data:image/png;base64,${iconPNGBase64}` : "",
    };
  } catch {
    return null;
  }
});

ipcMain.handle("pudding:desktop:permissions:get", (event) => {
  assertTrustedSender(event);
  return desktopPermissionController.refresh();
});

ipcMain.handle("pudding:desktop:permissions:request", (event, permission) => {
  assertTrustedSender(event);
  return desktopPermissionController.request(permission);
});

ipcMain.handle("pudding:desktop:permissions:open-settings", async (event, permission) => {
  assertTrustedSender(event);
  return desktopPermissionController.openPermissionSettings(permission);
});

ipcMain.handle("pudding:desktop:computer-use-permission-guide:get", (event) => {
  assertTrustedSender(event);
  return computerUsePermissionCoordinator.currentGuide();
});

ipcMain.handle("pudding:desktop:computer-preview:subscribe", (event, request) => {
  assertTrustedSender(event);
  computerUsePreview.subscribe(event.sender, request);
});
ipcMain.on("pudding:desktop:computer-preview:ack", (event, request) => {
  assertTrustedSender(event);
  computerUsePreview.acknowledge(event.sender, request);
});
ipcMain.handle("pudding:desktop:computer-preview:reveal", (event, request) => {
  assertTrustedSender(event);
  return computerUsePreview.reveal(event.sender, request);
});

ipcMain.handle("pudding:desktop:computer-use-permission-guide:deny", (event, requestID) => {
  assertTrustedSender(event);
  return computerUsePermissionCoordinator.deny(requestID);
});

ipcMain.handle("pudding:desktop:restart", (event) => {
  assertTrustedSender(event);
  app.relaunch();
  app.quit();
  return true;
});

ipcMain.handle("pudding:desktop:notify-if-background", (event, request) => {
  assertTrustedSender(event);
  return notifyBackground(request);
});

ipcMain.handle("pudding:desktop:editor-context-menu", (event, request) => {
  const window = assertTrustedSender(event);
  const selectionText = String(request?.selectionText || "").slice(0, 16 * 1024);
  let command = null;
  const template = buildEditContextMenuTemplate(event.sender, {
    editFlags: {
      canCopy: Boolean(request?.canCopy),
      canCut: Boolean(request?.canCut),
      canDelete: Boolean(request?.canDelete),
      canPaste: true,
      canRedo: Boolean(request?.canRedo),
      canSelectAll: Boolean(request?.canSelectAll),
      canUndo: Boolean(request?.canUndo),
    },
    isEditable: true,
    selectionText,
  }, nativeMenuText, {
    platform: process.platform,
    openExternal: (url) => void shell.openExternal(url),
    runEditCommand: (next) => {
      command = next;
    },
  });
  if (template.length === 0 || window.isDestroyed()) {
    return null;
  }
  return new Promise((resolve) => {
    Menu.buildFromTemplate(template).popup({
      window,
      callback: () => resolve(command),
    });
  });
});

ipcMain.handle("pudding:desktop:set-locale", (event, locale) => {
  assertTrustedSender(event);
  return setShellLocale(locale);
});

ipcMain.handle("pudding:desktop:get-system-locale", (event) => {
  assertTrustedSender(event);
  return getSystemLocale();
});

ipcMain.handle("pudding:desktop:update:get-state", (event) => {
  assertTrustedSender(event);
  return updateManager.getState();
});

ipcMain.handle("pudding:desktop:update:open-store", async (event) => {
  assertTrustedSender(event);
  return updateManager.openStore();
});

ipcMain.handle("pudding:desktop:update:download", async (event) => {
  assertTrustedSender(event);
  return updateManager.download();
});

ipcMain.handle("pudding:desktop:update:activate", async (event) => {
  assertTrustedSender(event);
  return activateUpdate();
});

ipcMain.handle("pudding:desktop:update:set-preview", async (event, enabled) => {
  assertTrustedSender(event);
  const previous = updateManager.getState().receivePreviewUpdates;
  const next = updateManager.setReceivePreviewUpdates(Boolean(enabled));
  try {
    writePreviewUpdatePreference(previewUpdatePreferencePath(), next.receivePreviewUpdates);
  } catch (error) {
    updateManager.setReceivePreviewUpdates(previous);
    throw error;
  }
  if (next.receivePreviewUpdates !== previous && next.status === updateStatuses.idle) {
    void updateManager.check(false);
  }
  return next;
});

ipcMain.handle("pudding:desktop:pick-directories", async (event, options) => {
  const window = assertTrustedSender(event);
  const result = await dialog.showOpenDialog(window, {
    buttonLabel: stringOption(options?.buttonLabel),
    message: stringOption(options?.message),
    properties: ["openDirectory", "multiSelections", "createDirectory"],
    title: stringOption(options?.title),
  });
  return result.canceled ? [] : result.filePaths;
});

ipcMain.handle("pudding:project-file:watch", (event, request) => {
  assertTrustedSender(event);
  return projectFileWatcher.subscribe(event.sender, request);
});

ipcMain.handle("pudding:project-file:unwatch", (event, request) => {
  assertTrustedSender(event);
  return projectFileWatcher.unsubscribe(event.sender, request);
});

const browserFileConfirmation = createBrowserFileConfirmation();
async function requestFileAPI(route, method = "GET") {
  const response = await fetch(apiBase + route, {
    method, headers: { Authorization: `Bearer ${await readDaemonToken()}` },
  });
  if (!response.ok) throw Object.assign(new Error(`file request failed: ${response.status}`), { status: response.status });
  return response.status === 204 ? undefined : response.json();
}
ipcMain.handle("pudding:desktop:preview-local-image", (event, request) => {
  assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame) throw new Error("untrusted frame");
  return readLocalImageForPreview(request, async () =>
    (await requestFileAPI(`/sessions/${encodeURIComponent(request.sessionID)}/project/tree`)).roots);
});
ipcMain.handle("pudding:desktop:preview-local-file", (event, request) => {
  assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame) throw new Error("untrusted frame");
  return readLocalFileForPreview(request, () =>
    requestFileAPI(`/sessions/${encodeURIComponent(request.sessionID)}/project/tree`), localMedia);
});
ipcMain.handle("pudding:desktop:open-project-media", (event, request) => {
  assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame) throw new Error("untrusted frame");
  return openProjectMedia(request, requestFileAPI, localMedia);
});
ipcMain.handle("pudding:desktop:release-local-media", (event, url) => {
  assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame) throw new Error("untrusted frame");
  localMedia.remove(url);
});
ipcMain.handle("pudding:desktop:open-system-file", (event, filename) => {
  assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame) throw new Error("untrusted frame");
  return openSystemFile(filename, shell);
});
ipcMain.handle("pudding:browser:file-confirmation:subscribe", (event) => {
  const owner = assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame) throw new Error("untrusted frame");
  browserFileConfirmation.publish(owner);
});
ipcMain.handle("pudding:browser:file-confirmation:respond", (event, request) => {
  const owner = assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame) throw new Error("untrusted frame");
  return browserFileConfirmation.respond(owner, request);
});
const openLocalBrowserFile = createLocalFileBrowserOpener({
  host: browserHost,
  requestAPI: requestFileAPI,
  confirm: browserFileConfirmation.confirm,
});

ipcMain.handle("pudding:browser:open-local-file", (event, request) => {
  const owner = assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame) throw new Error("untrusted frame");
  return openLocalBrowserFile(owner, request);
});

ipcMain.handle("pudding:browser:ensure", (event, request) => {
  assertTrustedSender(event);
  return browserHost.ensure(untrustedBrowserRequest(request));
});

ipcMain.handle("pudding:browser:create-tab", (event, request) => {
  assertTrustedSender(event);
  return browserHost.createTab(untrustedBrowserRequest(request), { userNavigation: true });
});

ipcMain.handle("pudding:browser:resolve-favicon", (event, request) => {
  assertTrustedSender(event);
  return resolveCachedBrowserFavicon(request);
});

ipcMain.handle("pudding:browser:webview-register", (event, request) => {
  assertTrustedSender(event);
  const target = webContents.fromId(Number(request?.webContentsID));
  if (!target || target.getType() !== "webview" || target.hostWebContents !== event.sender) {
    throw new Error("browser webview target not found");
  }
  return browserHost.registerWebContents(untrustedBrowserRequest(request), target);
});

ipcMain.handle("pudding:browser:automation-lifecycle-complete", (event, request) => {
  assertTrustedSender(event);
  const requestID = String(request?.requestID || "").trim();
  const waiter = browserAutomationLifecycleWaiters.get(requestID);
  if (!waiter || waiter.senderID !== event.sender.id) {
    return false;
  }
  const value = request?.diagnostics;
  const diagnostics = value ? {
    reason: ["renderer_timeout", "host_input_active"].includes(value.reason) ? value.reason : "renderer_rejected",
    visibility: value.visibility === "hidden" ? "hidden" : "visible",
    runtimeFound: Boolean(value.runtimeFound),
    viewportReady: Boolean(value.viewportReady),
    webviewReady: Boolean(value.webviewReady),
  } : undefined;
  waiter.complete(Boolean(request?.ok), diagnostics);
  return true;
});

ipcMain.handle("pudding:browser:prepare-presentation", (event, request) => {
  assertTrustedSender(event);
  return prepareBrowserPresentation(event.sender, webContents.fromId(Number(request?.webContentsID)), request);
});

ipcMain.handle("pudding:browser:load-url", (event, request) => {
  assertTrustedSender(event);
  return browserHost.openUserURL(untrustedBrowserRequest(request));
});

ipcMain.handle("pudding:browser:back", (event, request) => {
  assertTrustedSender(event);
  return browserHost.navigateUserTab(request || {}, "back");
});

ipcMain.handle("pudding:browser:forward", (event, request) => {
  assertTrustedSender(event);
  return browserHost.navigateUserTab(request || {}, "forward");
});

ipcMain.handle("pudding:browser:reload", (event, request) => {
  assertTrustedSender(event);
  return browserHost.navigateUserTab(request || {}, "reload");
});

ipcMain.handle("pudding:browser:stop", (event, request) => {
  assertTrustedSender(event);
  return browserHost.stop(untrustedBrowserRequest(request));
});

ipcMain.handle("pudding:browser:read-selection", (event, request) => {
  assertTrustedSender(event);
  return browserHost.readSelection(request || {});
});

ipcMain.handle("pudding:browser:find", (event, request) => {
  assertTrustedSender(event);
  return browserHost.findInPage(untrustedBrowserRequest(request));
});

ipcMain.handle("pudding:browser:stop-find", (event, request) => {
  assertTrustedSender(event);
  return browserHost.stopFindInPage(untrustedBrowserRequest(request));
});

ipcMain.handle("pudding:browser:get-zoom", (event, request) => {
  assertTrustedSender(event);
  return browserHost.getZoom(untrustedBrowserRequest(request));
});

ipcMain.handle("pudding:browser:zoom", (event, request) => {
  assertTrustedSender(event);
  return browserHost.zoom(untrustedBrowserRequest(request));
});

ipcMain.handle("pudding:browser:print", (event, request) => {
  assertTrustedSender(event);
  return browserHost.print(untrustedBrowserRequest(request));
});

ipcMain.on("pudding:browser:selection-changed", (event, payload) => {
  const selection = browserHost.noteSelection(event.sender, payload);
  if (selection) {
    broadcastToTrustedRenderers("pudding:browser:selection-updated", selection);
  }
});

ipcMain.on("pudding:browser:credential-form", (event, payload) => {
  const context = browserHost.contextForWebContents(event.sender);
  if (!context) {
    return;
  }
  void browserCredentials
    .noteForm(context, Boolean(payload?.detected))
    .then((state) => broadcastCredentialState(context, state))
    .catch((error) => {
      if (!browserCredentialContextIsBlank(context)) {
        console.warn("[electron] browser credential form detection failed", error);
      }
    });
});

ipcMain.on("pudding:browser:credential-focus", (event, payload) => {
  const context = browserHost.contextForWebContents(event.sender);
  if (!context || !credentialPayloadMatchesContext(payload, context)) {
    return;
  }
  browserHost.discardCredentialUserGesture(event.sender);
  void browserCredentials
    .state(context)
    .then((state) => {
      browserHost.sendCredentialMessage(
        { sessionID: context.sessionID, tabID: context.tabID },
        "pudding:browser:credential-suggestions",
        {
          origin: state.origin,
          credentials: state.available ? state.credentials : [],
          title: nativeText(shellLocale, "browserAccountsForSite"),
          manageLabel: nativeText(shellLocale, "browserManagePasswords"),
          dark: themeState().resolved === "dark",
        },
      );
    })
    .catch((error) => console.warn("[electron] browser credential suggestions failed", error));
});

ipcMain.on("pudding:browser:credential-fill-request", (event, payload) => {
  const context = browserHost.contextForWebContents(event.sender);
  if (
    !context ||
    !credentialPayloadMatchesContext(payload, context) ||
    !browserHost.consumeCredentialUserGesture(event.sender)
  ) {
    return;
  }
  const request = { sessionID: context.sessionID, tabID: context.tabID };
  void browserCredentials
    .fill(context, payload?.credentialID)
    .then((credential) => sendCredentialFill(request, credential))
    .catch((error) => console.warn("[electron] browser credential fill request failed", error));
});

ipcMain.on("pudding:browser:credential-manage-request", (event) => {
  const context = browserHost.contextForWebContents(event.sender);
  if (!context || !browserHost.consumeCredentialUserGesture(event.sender)) {
    return;
  }
  broadcastToTrustedRenderers("pudding:browser:credential-manage", {
    sessionID: context.sessionID,
    tabID: context.tabID,
  });
});

ipcMain.on("pudding:browser:credential-candidate", (event, payload) => {
  const context = browserHost.contextForWebContents(event.sender);
  if (!context) {
    return;
  }
  void browserCredentials
    .noteCandidate(context, payload)
    .then(() => browserCredentials.state(context))
    .then((state) => broadcastCredentialState(context, state))
    .catch((error) => console.warn("[electron] browser credential candidate rejected", error));
});

ipcMain.on("pudding:browser:credential-fill-result", (event, payload) => {
  const requestID = String(payload?.requestID || "").trim();
  const waiter = browserCredentialFillWaiters.get(requestID);
  if (!waiter || waiter.webContentsID !== event.sender.id) {
    return;
  }
  browserCredentialFillWaiters.delete(requestID);
  waiter.complete({
    ok: Boolean(payload?.ok),
    reason: String(payload?.reason || ""),
  });
});

ipcMain.handle("pudding:browser:credentials:get-state", async (event, request) => {
  assertTrustedSender(event);
  const context = browserHost.credentialContextIfLive(untrustedBrowserRequest(request));
  if (!context || browserCredentialContextIsBlank(context)) {
    return emptyBrowserCredentialState();
  }
  return browserCredentials.state(context);
});

require('./browser-download-ipc.cjs').registerBrowserDownloadIPC(ipcMain, {
  downloads:browserHost.downloads,
  authorize:event=>{
    assertTrustedSender(event);
    if(event.senderFrame!==event.sender.mainFrame) throw new Error('untrusted download sender');
  },
});

require('./browser-site-data.cjs').registerBrowserSiteDataIPC(ipcMain, {
  siteData: browserHost.siteData,
  authorize: event => {
    assertTrustedSender(event);
    if (event.senderFrame !== event.sender.mainFrame) throw new Error('untrusted website data sender');
  },
});

require('./browser-auth-reset.cjs').registerBrowserAuthResetIPC(ipcMain, {
  authReset:browserHost.authReset,
  authorize:event=>{
    assertTrustedSender(event);
    if(event.senderFrame!==event.sender.mainFrame) throw new Error('untrusted browser authentication reset sender');
  },
});

require('./browser-site-info.cjs').registerBrowserSiteInfoIPC(ipcMain, {
  siteInfo: browserHost.siteInfo,
  authorize: event => {
    assertTrustedSender(event);
    if (event.senderFrame !== event.sender.mainFrame) throw new Error('untrusted website information sender');
  },
});

ipcMain.handle('pudding:browser:permissions:list', event => {
  assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame) throw new Error('untrusted permission sender');
  return browserHost.permissions.list();
});
ipcMain.handle('pudding:browser:permissions:revoke', (event, id) => {
  assertTrustedSender(event);
  if (event.senderFrame !== event.sender.mainFrame || typeof id !== 'string') throw new Error('invalid permission request');
  return browserHost.permissions.revoke(id);
});

ipcMain.handle("pudding:browser:credentials:list", async (event) => {
  assertTrustedSender(event);
  const availability = browserCredentialVault.availability();
  if (!availability.available) {
    return { ...availability, credentials: [], neverSaveOrigins: [] };
  }
  return { ...availability, ...(await browserCredentialVault.list()) };
});

ipcMain.handle("pudding:browser:credentials:save", async (event, request) => {
  assertTrustedSender(event);
  const context = browserHost.credentialContext(untrustedBrowserRequest(request));
  const credential = await browserCredentials.commit(context, request?.pendingID);
  broadcastCredentialsChanged();
  broadcastCredentialState(context, await browserCredentials.state(context));
  return credential;
});

ipcMain.handle("pudding:browser:credentials:dismiss", async (event, request) => {
  assertTrustedSender(event);
  const context = browserHost.credentialContext(untrustedBrowserRequest(request));
  await browserCredentials.dismiss(context, request?.pendingID, Boolean(request?.neverSave));
  broadcastCredentialsChanged();
  broadcastCredentialState(context, await browserCredentials.state(context));
});

ipcMain.handle("pudding:browser:credentials:delete", async (event, request) => {
  assertTrustedSender(event);
  await browserCredentialVault.delete(request?.credentialID);
  broadcastCredentialsChanged();
});

ipcMain.handle("pudding:browser:credentials:clear", async (event) => {
  assertTrustedSender(event);
  await browserCredentialVault.clear();
  broadcastCredentialsChanged();
});

ipcMain.handle("pudding:browser:credentials:allow-origin", async (event, request) => {
  assertTrustedSender(event);
  await browserCredentialVault.setNeverSave(request?.origin, false);
  broadcastCredentialsChanged();
});

ipcMain.handle("pudding:browser:credentials:import-chrome", async (event) => {
  assertTrustedSender(event);
  const window = BrowserWindow.fromWebContents(event.sender) || getMainWindow();
  const result = await dialog.showOpenDialog(window, {
    title: nativeText(shellLocale, "browserImportPasswordsTitle"),
    properties: ["openFile"],
    filters: [{ name: "CSV", extensions: ["csv"] }],
  });
  if (result.canceled || result.filePaths.length !== 1) {
    return { canceled: true, imported: 0, updated: 0, unchanged: 0, skipped: 0, sourceDeleted: false };
  }
  const sourcePath = result.filePaths[0];
  const csv = await fsp.readFile(sourcePath, "utf8");
  const parsed = parseChromePasswordCSV(csv);
  const imported = await browserCredentialVault.importRecords(parsed.records);
  broadcastCredentialsChanged();
  const deleteResult = await dialog.showMessageBox(window, {
    type: "warning",
    title: nativeText(shellLocale, "browserDeletePasswordCSVTitle"),
    message: nativeText(shellLocale, "browserDeletePasswordCSVMessage"),
    detail: nativeText(shellLocale, "browserDeletePasswordCSVDetail"),
    buttons: [nativeText(shellLocale, "browserDeletePasswordCSVDelete"), nativeText(shellLocale, "browserDeletePasswordCSVKeep")],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  let sourceDeleted = false;
  if (deleteResult.response === 0) {
    await fsp.rm(sourcePath);
    sourceDeleted = true;
  }
  return { canceled: false, ...imported, skipped: parsed.skipped, sourceDeleted };
});

ipcMain.handle("pudding:browser:list-tabs", (event, request) => {
  assertTrustedSender(event);
  return browserHost.listTabs(request || {});
});

ipcMain.handle("pudding:browser:close-session", (event, request) => {
  assertTrustedSender(event);
  return browserHost.closeSession(request || {});
});

ipcMain.handle("pudding:browser:close-tab", (event, request) => {
  assertTrustedSender(event);
  return browserHost.closeTab(request || {});
});

function startScheduledTaskNotifications(token) {
  if (scheduledTaskNotifier && scheduledTaskToken === token) return;
  scheduledTaskNotifier?.stop();
  scheduledTaskToken = token;
  scheduledTaskNotifier = createScheduledTaskNotifier({
    fetchJSON: async (pathname) => {
      const response = await fetch(apiBase + pathname, {headers: {Authorization: `Bearer ${token}`}, signal: AbortSignal.timeout(10000)});
      if (!response.ok) { const error = new Error("scheduled task snapshot unavailable"); error.status = response.status; throw error; }
      return response.json();
    },
    notify: notifyBackground,
    getLocale: () => shellLocale,
  });
  scheduledTaskNotifier.start();
}

async function loadRenderer(window, token) {
  startScheduledTaskNotifications(token);
  const rendererBase = devURL || apiBase;
  const url = new URL(rendererBase);
  url.pathname = "/";
  url.searchParams.set("token", token);
  url.searchParams.set("api", apiBase);
  url.searchParams.set("shell", desktopShell());
  const state = themeState();
  url.searchParams.set("theme", state.theme);
  url.searchParams.set("resolvedTheme", state.resolved);
  url.searchParams.set("locale", shellLocale);
  if (!app.isPackaged) {
    url.searchParams.set("composerTestState", composerTestState || "off");
  }
  await window.loadURL(url.toString());
}

async function ensureDaemon(browserBridge, computerBridge, signal) {
  if (daemonStartupPromise) {
    return daemonStartupPromise;
  }
  const attempt = startOrAttachDaemon(browserBridge, computerBridge, signal);
  daemonStartupPromise = attempt;
  try {
    return await attempt;
  } finally {
    if (daemonStartupPromise === attempt) {
      daemonStartupPromise = null;
    }
  }
}

async function startOrAttachDaemon(browserBridge, computerBridge, signal) {
  signal?.throwIfAborted();
  await pluginCredentialBridge.start();
  signal?.throwIfAborted();
  const attachedToken = await readUsableToken();
  signal?.throwIfAborted();
  if (attachedToken) {
    daemonAvailable = true;
    if (!devURL) await requireDaemonUI(apiBase);
    signal?.throwIfAborted();
    console.info(`[electron] attached to daemon addr=${daemonAddr}`);
    return attachedToken;
  }

  const daemonBin = resolveDaemonBinary();
  if (!daemonBin) {
    throw new Error("puddingd binary not found. Run `make desktop-dev` so the dev binary is built first.");
  }

  console.info(`[electron] starting managed daemon addr=${daemonAddr} binary=${daemonBin}`);
  const daemonArgs = ["-addr", daemonAddr];
  if (!devURL) daemonArgs.push("-ui-dir", path.join(repoRoot, "web", "dist"));
  const child = spawn(daemonBin, daemonArgs, {
    cwd: repoRoot,
    env: {
      ...process.env,
      PUDDING_OAUTH_RETURN_SCHEME: oauthReturnScheme,
      PUDDING_ELECTRON_MANAGED: "1",
      PUDDING_ELECTRON_BROWSER_BRIDGE_URL: browserBridge?.url || "",
      PUDDING_ELECTRON_BROWSER_BRIDGE_TOKEN: browserBridge?.token || "",
      PUDDING_ELECTRON_COMPUTER_BRIDGE_URL: computerBridge?.url || "",
      PUDDING_ELECTRON_COMPUTER_BRIDGE_TOKEN: computerBridge?.token || "",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  daemonProcess = child;
  child.stdin.on("error", () => {});

  let ready = false;
  let stderrTail = "";
  child.stdout.on("data", (chunk) => process.stdout.write(`[puddingd] ${chunk}`));
  child.stderr.on("data", (chunk) => {
    stderrTail = `${stderrTail}${chunk}`.slice(-4_000);
    process.stderr.write(`[puddingd] ${chunk}`);
  });
  const exited = new Promise((_, reject) => {
    child.once("error", (error) => {
      if (daemonProcess === child) {
        daemonProcess = null;
        daemonAvailable = false;
      }
      reject(new Error(`failed to start puddingd: ${error.message}`));
    });
    child.once("exit", (code, signal) => {
      if (daemonProcess === child) {
        daemonProcess = null;
        daemonAvailable = false;
      }
      const error = daemonExitError(code, signal, stderrTail);
      if (!ready) {
        reject(error);
        return;
      }
      if (!quitting && !child.puddingStopping && startup.state !== "starting") {
        console.error(`[electron] ${error.message}`);
        app.quit();
      } else {
        console.info(`[electron] managed daemon exited code=${code} signal=${signal}`);
      }
    });
  });

  const readiness = new AbortController();
  const readinessSignal = signal ? AbortSignal.any([signal, readiness.signal]) : readiness.signal;
  try {
    const token = await Promise.race([waitForDaemon(readinessSignal), exited]);
    signal?.throwIfAborted();
    if (child.exitCode !== null) {
      throw daemonExitError(child.exitCode, child.signalCode, stderrTail);
    }
    ready = true;
    daemonAvailable = true;
    console.info(`[electron] managed daemon ready addr=${daemonAddr}`);
    return token;
  } catch (error) {
    if (daemonProcess === child && child.exitCode === null) {
      await stopManagedDaemonAndWait();
    }
    throw error;
  } finally {
    readiness.abort();
  }
}

function daemonExitError(code, signal, stderr) {
  const detail = String(stderr || "").trim();
  const suffix = detail ? `: ${detail}` : "";
  return new Error(`managed daemon exited code=${code} signal=${signal}${suffix}`);
}

async function readUsableToken() {
  try {
    const token = await readDaemonToken();
    if (!token) {
      return "";
    }
    if (await probePuddingDaemon(apiBase, token)) {
      return token;
    }
  } catch {
    return "";
  }
  return "";
}

async function waitForDaemon(signal) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < 15000) {
    signal?.throwIfAborted();
    try {
      const token = await readDaemonToken();
      if (token && (await probePuddingDaemon(apiBase, token))) {
        signal?.throwIfAborted();
        return token;
      }
    } catch (error) {
      lastError = error;
    }
    await delay(250);
  }
  throw new Error(`daemon did not become ready: ${lastError?.message || "timeout"}`);
}

async function readDaemonToken() {
  const token = (await fsp.readFile(daemonTokenPath(), "utf8")).trim();
  return token;
}

function daemonTokenPath() {
  return path.join(puddingHomePath(), "daemon.token");
}

function puddingHomePath() {
  return runtimeProfile.home;
}

function previewUpdatePreferencePath() {
  return path.join(puddingHomePath(), "config", "desktop-preferences.json");
}

function resolveDaemonBinary() {
  const exe = process.platform === "win32" ? "puddingd.exe" : "puddingd";
  const packagedCandidates = [
    process.env.PUDDING_DAEMON_BIN,
    path.join(repoRoot, "bin", exe),
  ].filter(Boolean);
  const devCandidates = [
    process.env.PUDDING_DAEMON_BIN,
    path.join(repoRoot, "bin", exe),
    process.resourcesPath ? path.join(process.resourcesPath, exe) : "",
  ].filter(Boolean);
  const candidates = app.isPackaged ? packagedCandidates : devCandidates;

  return candidates.find((candidate) => fs.existsSync(candidate)) || "";
}

function resolveComputerUseHelperBinary() {
  if (process.platform !== "darwin") {
    return "";
  }
  return [
    process.env.PUDDING_COMPUTER_USE_HELPER_BIN,
    path.join(repoRoot, "bin", "Pudding Computer Use.app", "Contents", "MacOS", "PuddingComputerUseHelper"),
  ]
    .filter(Boolean)
    .find((candidate) => fs.existsSync(candidate)) || "";
}

function handleWindowsSessionEnd() {
  if (windowsSessionEnding) return;
  windowsSessionEnding = true;
  console.info("[electron] Windows confirmed session end");
  // Must be synchronous: Electron otherwise immediately terminates the process.
  app.quit();
}

function createStoreUpdateWindow(handoff = false) {
  storeUpdateActive = true;
  storeUpdateClosing = false;
  const window = new BrowserWindow({ width: 500, height: 280, useContentSize: true, resizable: false, show: handoff,
    title: nativeMenuText("updatesStoreTitle"), backgroundColor: themeBackgroundColor(),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  storeUpdateWindow = window;
  window.setMenuBarVisibility(false);
  window.on("session-end", handleWindowsSessionEnd);
  window.on("close", event => { if (storeUpdateActive && !windowsSessionEnding) event.preventDefault(); });
  if (handoff) attachStoreUpdateStatus(window, nativeMenuText, { handoff, locale: shellLocale });
  return window;
}

function closeStoreUpdateWindow() {
  storeUpdateActive = false;
  storeUpdateWindow?.destroy();
  storeUpdateWindow = null;
}

function showStoreUpdateMessage(options) {
  return storeUpdateWindow.isVisible()
    ? dialog.showMessageBox(storeUpdateWindow, options)
    : dialog.showMessageBox(options);
}

async function checkStoreShutdown(handoff = false) {
  const busy = await hasUpdateWork();
  if (!busy && !handoff) return true;
  const result = await showUpdateMessage({
    type: busy ? "warning" : "info", noLink: true,
    title: nativeMenuText("updatesStoreTitle"),
    message: nativeMenuText(busy ? "storeUpdateBusyMessage" : "storeHandoffMessage"),
    buttons: busy ? [nativeMenuText("ok")] : [nativeMenuText("openStoreUpdate"), nativeMenuText("notNow")],
    cancelId: busy ? 0 : 1, defaultId: busy ? 0 : 1,
  }, true);
  return !busy && result.response === 0;
}

async function hasUpdateWork() {
  // Do not turn an unreadable *running* Core into "idle". Only the known failed,
  // never-attached/now-exited startup case can install without the Core API.
  if (startup.state === "failed" && !daemonAvailable && !daemonProcess) return false;
  return hasRunningUpdateWork({ apiBase, token: await readDaemonToken() });
}

async function closeMainWindowForUpdate() {
  quitting = true;
  const window = getMainWindow();
  if (!window) return true;
  saveWindowState(window);
  const contents = window.webContents;
  return new Promise(resolve => {
    const finish = allowed => {
      window.off("closed", onClosed);
      contents.off("will-prevent-unload", onPrevented);
      if (!allowed) quitting = false;
      resolve(allowed);
    };
    const onClosed = () => finish(true);
    const onPrevented = () => finish(false);
    window.once("closed", onClosed);
    contents.once("will-prevent-unload", onPrevented);
    window.close();
  });
}

async function prepareStoreResources() {
  if (!await closeMainWindowForUpdate()) return false;
  // Store preparation, handoff confirmation and beforeunload may take time. Read
  // again at the shutdown boundary; new work must keep the existing daemon alive.
  if (await hasUpdateWork()) {
    await showStoreUpdateMessage({ type: "warning", noLink: true,
      title: nativeMenuText("updatesStoreTitle"), message: nativeMenuText("storeUpdateBusyMessage"),
      buttons: [nativeMenuText("ok")], cancelId: 0, defaultId: 0 });
    return false;
  }
  updateManager.stop();
  shutdownPromise ||= startup.stop();
  await shutdownPromise;
  shutdownComplete = true;
  return true;
}

async function restoreStoreResources() {
  if (windowsSessionEnding) return;
  try {
    if (shutdownPromise) {
      await shutdownPromise.catch(() => {});
      shutdownPromise = null;
      shutdownComplete = false;
      if (daemonProcess && daemonProcess.exitCode === null) throw new Error("The previous daemon has not stopped; Pudding cannot safely resume");
    }
    quitting = false;
    updateManager.start();
    if (!getMainWindow()) await startup.resume();
  } catch (error) {
    console.error("[electron] unable to resume after Store update", error);
    await showStoreUpdateMessage({ type: "error", title: nativeMenuText("startupFailedTitle"),
      message: nativeMenuText("storeRecoveryFailedMessage"), detail: String(error.message), buttons: [nativeMenuText("startupClose")] });
    storeUpdateClosing = true;
    storeUpdateActive = false;
    shutdownComplete = false;
    shutdownPromise = null;
    app.quit();
    throw error;
  }
}

const storeUpdateRecordPath = () => path.join(puddingHomePath(), "config", "store-update.json");
let storeUpdateRecordChecked = false;
async function reconcileStoreUpdate(identity) {
  if (storeUpdateRecordChecked) return;
  storeUpdateRecordChecked = true;
  try {
    const record = JSON.parse(await fsp.readFile(storeUpdateRecordPath(), "utf8"));
    const before = String(record.fromVersion || "").split(".").map(Number);
    const after = identity.installedVersion.split(".").map(Number);
    const differing = after.findIndex((part, index) => part !== before[index]);
    const updated = record.packageFamily === identity.packageFamily && before.length === 4 && differing >= 0 && after[differing] > before[differing];
    console.info("[electron] previous Store update", { updated, fromVersion: record.fromVersion, installedVersion: identity.installedVersion });
    await clearStoreUpdateRecord();
  } catch (error) { if (error.code !== "ENOENT") console.warn("[electron] unable to reconcile previous Store update", error); }
}
async function recordStoreUpdate(metadata) {
  await fsp.mkdir(path.dirname(storeUpdateRecordPath()), { recursive: true });
  await fsp.writeFile(storeUpdateRecordPath(), JSON.stringify({ packageFamily: metadata.packageFamily,
    fromVersion: metadata.installedVersion, requestedAt: new Date().toISOString() }) + "\n", { mode: 0o600 });
}
async function clearStoreUpdateRecord() { await fsp.rm(storeUpdateRecordPath(), { force: true }); }

async function installStoreUpdate(onInstalling) {
  if (!await checkStoreShutdown()) return "canceled";
  const owner = createStoreUpdateWindow();
  let status;
  try {
    return await runStoreInstall({ store: nativeStoreUpdates, owner: windowOwner(owner),
      prepare: prepareStoreResources,
      restore: async () => { status?.show("restoring"); await restoreStoreResources(); },
      onInstalling: requiresConfirmation => {
        if (requiresConfirmation) {
          status = attachStoreUpdateStatus(owner, nativeMenuText, { locale: shellLocale });
          status.show("confirming");
          owner.show();
        }
        onInstalling();
      },
      onProgress: progress => status?.progress(progress),
      record: recordStoreUpdate, clearRecord: clearStoreUpdateRecord, isEnding: () => windowsSessionEnding,
      completed: () => { storeUpdateClosing = true; storeUpdateActive = false; app.quit(); },
      unknown: async error => {
        console.warn("[electron] Store installation result is unknown", error);
        await showStoreUpdateMessage({ type: "warning", title: nativeMenuText("updatesStoreTitle"),
          message: nativeMenuText("storeUnknownMessage"), buttons: [nativeMenuText("startupClose")] });
        storeUpdateClosing = true;
        storeUpdateActive = false;
        app.quit();
      },
    });
  } finally { closeStoreUpdateWindow(); }
}

async function openStoreAndQuit() {
  if (!await checkStoreShutdown(true)) return false;
  createStoreUpdateWindow(true);
  let completed = false;
  try {
    if (!await prepareStoreResources()) return false;
    await nativeStoreUpdates.open();
    completed = true;
    storeUpdateClosing = true;
    storeUpdateActive = false;
    app.quit();
    return true;
  } finally {
    try { if (!completed && !windowsSessionEnding) await restoreStoreResources(); }
    finally { closeStoreUpdateWindow(); }
  }
}

async function prepareForUpdateInstall() {
  if (!await closeMainWindowForUpdate()) return false;
  updateManager.stop();
  shutdownPromise ||= startup.stop();
  await shutdownPromise;
  // quitAndInstall owns the following quit/relaunch sequence. Do not turn it
  // into the ordinary delayed app.quit path in the will-quit handler.
  shutdownComplete = true;
  return true;
}

async function stopDesktopResources() {
  scheduledTaskNotifier?.stop();
  scheduledTaskNotifier = null;
  scheduledTaskToken = "";
  computerUsePreview.stop();
  const results = await Promise.allSettled([
    remoteAccess.stop(),
    stopManagedDaemonAndWait().finally(() => pluginCredentialBridge.stop()),
    browserBridgeServer.stop(),
    widgetMCPBridge.stop(),
    computerUseBridgeServer.stop(),
    computerUseHost.stop(),
  ]);
  const failure = results.find((result) => result.status === "rejected");
  if (failure) {
    throw failure.reason;
  }
}

function stopManagedDaemonAndWait(graceMs = 7_000) {
  const child = daemonProcess;
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }
  child.puddingStopping = true;
  return new Promise((resolve, reject) => {
    let forceTimer = null;
    let failureTimer = null;
    let forceKiller = null;
    let settled = false;
    const cleanup = () => {
      clearTimeout(forceTimer);
      clearTimeout(failureTimer);
      child.off("exit", finish);
    };
    const finish = () => {
      if (forceKiller && forceKiller.exitCode === null) return;
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve();
    };
    child.once("exit", finish);
    child.stdin.end();
    forceTimer = setTimeout(() => {
      if (child.exitCode !== null) {
        finish();
        return;
      }
      if (process.platform === "win32") {
        // Windows ChildProcess.kill terminates only the daemon. Include its
        // managed descendants so a stuck LSP/MCP process cannot hold the package.
        forceKiller = spawn(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"),
          ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
        forceKiller.once("error", error => console.error("[electron] managed process tree termination failed", error));
        forceKiller.once("exit", () => { if (child.exitCode !== null || child.signalCode !== null) finish(); });
      } else child.kill("SIGKILL");
      failureTimer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(new Error("managed daemon did not stop before shutdown"));
      }, 1_000);
    }, graceMs);
  });
}

function themeState() {
  return {
    theme: themePreference,
    resolved: nativeTheme.shouldUseDarkColors ? "dark" : "light",
  };
}

function broadcastThemeState() {
  const state = themeState();
  if (process.platform === "win32" && mainWindow) {
    mainWindow.setTitleBarOverlay(windowsTitleBarOverlay(nativeTheme.shouldUseDarkColors));
  }
  for (const window of BrowserWindow.getAllWindows()) {
    window.setBackgroundColor(themeBackgroundColor());
    if (!window.webContents.isDestroyed() && isTrustedRendererURL(window.webContents.getURL())) {
      window.webContents.send("pudding:theme:updated", state);
    }
  }
}

function themeBackgroundColor() {
  return nativeTheme.shouldUseDarkColors ? "#191919" : "#ffffff";
}

function normalizeThemePreference(theme) {
  return theme === "light" || theme === "dark" || theme === "system" ? theme : "system";
}

function isTrustedRendererURL(rawURL) {
  try {
    const target = new URL(rawURL);
    return [devURL, apiBase]
      .filter(Boolean)
      .some((base) => target.origin === new URL(base).origin);
  } catch {
    return false;
  }
}

function assertTrustedSender(event) {
  const window = BrowserWindow.fromWebContents(event.sender);
  const senderURL = event.senderFrame?.url || event.sender.getURL();
  if (!window || window.webContents !== event.sender || !isTrustedRendererURL(senderURL)) {
    throw new Error("untrusted renderer");
  }
  return window;
}

function untrustedBrowserRequest(request) {
  return { ...(request || {}), _fileAuthorized: false, fileRoot: "", fileRoots: [] };
}

function isAllowedExternalURL(rawURL) {
  try {
    const url = new URL(rawURL);
    return url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:";
  } catch {
    return false;
  }
}

function isValidBundleID(value) {
  return value.length <= 255 && /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)+$/i.test(value);
}

function openAllowedExternalURL(rawURL) {
  const url = String(rawURL || "").trim();
  if (!isAllowedExternalURL(url)) {
    return false;
  }
  void shell.openExternal(url).catch((error) => {
    console.warn("[electron] open external URL failed", error);
  });
  return true;
}

function resolveCachedBrowserFavicon(request = {}, { allowCrossOrigin = false } = {}) {
  const url = String(request.url || "").trim();
  const pageURL = String(request.pageURL || "").trim();
  // Only BrowserHost's observed page icons may use a CDN. Renderer requests
  // retain the same-origin policy and cannot opt in through their payload.
  const key = `${allowCrossOrigin}\n${pageURL}\n${url}`;
  const cached = browserFaviconCache.get(key);
  if (cached) {
    return cached;
  }
  const pending = resolveBrowserFavicon({
    url,
    pageURL,
    allowCrossOrigin,
    fetch: (resource, init) => session.fromPartition(managedBrowserPartition).fetch(resource, init),
    nativeImage,
  }).then((resolvedURL) => {
    if (!resolvedURL && browserFaviconCache.get(key) === pending) {
      browserFaviconCache.delete(key);
    }
    return resolvedURL;
  });
  browserFaviconCache.set(key, pending);
  if (browserFaviconCache.size > 128) {
    browserFaviconCache.delete(browserFaviconCache.keys().next().value);
  }
  return pending;
}

function normalizeUpdateFeedURL(rawURL) {
  const clean = String(rawURL || "").trim();
  if (!clean) {
    return "";
  }
  try {
    const url = new URL(clean);
    const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
      throw new Error("update feed must use HTTPS or loopback HTTP");
    }
    return url.toString().replace(/\/$/, "");
  } catch (error) {
    console.warn("[electron] ignoring invalid PUDDING_UPDATE_FEED_URL", error);
    return "";
  }
}

function normalizeUpdatePageURL(rawURL) {
  const clean = String(rawURL || "").trim();
  if (!clean) {
    return "";
  }
  try {
    const url = new URL(clean);
    const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
      throw new Error("update download page must use HTTPS or loopback HTTP");
    }
    return url.toString();
  } catch (error) {
    console.warn("[electron] ignoring invalid PUDDING_UPDATE_DOWNLOAD_URL", error);
    return "";
  }
}

function normalizeOptionalBoolean(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "1" || normalized === "true") {
    return true;
  }
  if (normalized === "0" || normalized === "false") {
    return false;
  }
  return null;
}

function updateDownloadPageURL(state) {
  if (releasePageOverride) {
    return releasePageOverride;
  }
  const version = String(state?.version || "").trim();
  if (state?.receivePreviewUpdates && /^\d+\.\d+\.\d+-beta\.\d+$/.test(version)) {
    return `${repositoryURL}/releases/tag/v${encodeURIComponent(version)}`;
  }
  return releasePageURL;
}

function stringOption(value) {
  const text = String(value || "").trim();
  return text || undefined;
}

function trimTrailingSlash(value) {
  return String(value || "").replace(/\/+$/, "");
}

function desktopShell() {
  return process.platform === "darwin" ? "electron-mac" : process.platform === "win32" ? "electron-windows" : "electron";
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
