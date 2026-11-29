const path = require("node:path");
const { nativeText } = require("./native-i18n.cjs");
const { startupErrorOptions } = require("./startup-error.cjs");
const channel = "pudding:startup-recovery";

function recoveryModel({ error, phase, update, locale, logsDir }) {
  const text = key => nativeText(locale, key);
  const failure = startupErrorOptions(error || "", locale, logsDir);
  const store = update.source === "store";
  const updateKey = { checking: "checkingForUpdates", available: "downloadUpdate", downloading: "downloadingUpdate",
    downloaded: store ? "storeInstallUpdate" : "restartToUpdate",
    preparing: store ? "storePreparingTitle" : "restartingToUpdate",
    installing: store ? "storeInstallingTitle" : "restartingToUpdate" }[update.status] || "checkForUpdates";
  const installing = ["preparing", "installing"].includes(update.status);
  return { locale, title: failure.title, message: failure.message, hint: text("startupRecoveryHint"), detail: failure.detail,
    retry: text(phase === "starting" ? "startupRetrying" : "startupRetry"),
    retryDisabled: phase === "starting" || phase === "stopping" || installing,
    update: text(updateKey), updateDisabled: ["checking", "downloading", "preparing", "installing"].includes(update.status),
    status: [update.version, update.status === "downloading" && update.downloadMode === "manual" && update.percent != null
      ? `${Math.round(update.percent)}%` : ""].filter(Boolean).join(" · "),
    download: text("downloadLatest"), logs: text("showLogs") };
}

function createStartupRecovery({ BrowserWindow, ipcMain, getModel, actions, onError, onClosed = () => {} }) {
  let window = null;
  function render() {
    if (window && !window.isDestroyed()) window.webContents.send(channel, getModel());
  }
  ipcMain.handle(channel, async (event, action) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error("untrusted recovery sender");
    }
    if (!Object.hasOwn(actions, action)) throw new Error("unknown recovery action");
    const model = getModel();
    if ((action === "retry" && model.retryDisabled) || (action === "update" && model.updateDisabled)) return;
    try { await actions[action](); }
    catch (error) { onError(error); }
  });
  return {
    getWindow: () => window,
    render,
    show() {
      if (window && !window.isDestroyed()) {
        window.show(); window.focus(); return window;
      }
      window = new BrowserWindow({ width: 620, height: 520, minWidth: 480, minHeight: 420, show: false,
        title: getModel().title,
        webPreferences: { preload: path.join(__dirname, "startup-recovery-preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false } });
      const owner = window;
      owner.setMenuBarVisibility(false);
      owner.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      owner.webContents.on("will-navigate", event => event.preventDefault());
      owner.webContents.on("will-attach-webview", event => event.preventDefault());
      owner.webContents.on("did-finish-load", render);
      owner.once("ready-to-show", () => owner.show());
      owner.once("closed", () => { if (window === owner) window = null; onClosed(); });
      void owner.loadFile(path.join(__dirname, "startup-recovery.html")).catch(onError);
      return owner;
    },
    close() { window?.destroy(); },
  };
}

module.exports = { createStartupRecovery, recoveryModel };
