const { execFile, spawn } = require("node:child_process");
const { nativeText } = require("./native-i18n.cjs");

const storeProductURL = "ms-windows-store://pdp/?ProductId=9P0T8NV49C51";

function createStoreUpdates({ helperPath, openExternal, execute = execFile, launch = spawn, onIdentity = async () => {} }) {
  return {
    check: () => new Promise((resolve, reject) => {
      execute(helperPath, [], { windowsHide: true, timeout: 30_000, maxBuffer: 8192 }, async (error, stdout, stderr) => {
        if (error) {
          reject(new Error(String(stderr || error.message).trim()));
          return;
        }
        try {
          const result = JSON.parse(stdout);
          if (typeof result?.available !== "boolean") throw new Error("Invalid Microsoft Store update query result");
          if (typeof result.packageFamily === "string" && /^\d+\.\d+\.\d+\.\d+$/.test(result.installedVersion)) await onIdentity(result);
          resolve(result.available);
        } catch (error) { reject(error); }
      });
    }),
    async download(owner, onProgress) {
      const operation = startStoreOperation({ helperPath, command: "download", owner, onProgress, launch });
      try { return await operation.result; }
      finally { await operation.dispose(); }
    },
    async downloadSilent(onProgress) {
      const operation = startStoreOperation({ helperPath, command: "download-silent", onProgress, launch });
      try { return await operation.result; }
      finally { await operation.dispose(); }
    },
    async prepareInstall(owner, onProgress) {
      const operation = startStoreOperation({ helperPath, command: "install", owner, onProgress, launch });
      try {
        const metadata = await operation.ready;
        return { metadata, commit: () => operation.commit(), dispose: () => operation.dispose() };
      } catch (error) { await operation.dispose(); throw error; }
    },
    open: () => openExternal(storeProductURL),
  };
}

function windowOwner(window) {
  if (!window || window.isDestroyed()) throw new Error("Pudding update window is unavailable");
  const handle = window.getNativeWindowHandle();
  return { hwnd: (handle.length === 8 ? handle.readBigUInt64LE() : BigInt(handle.readUInt32LE())).toString(), pid: process.pid };
}

// A result is authoritative only after a clean helper exit. Progress, including
// 100%, and an EOF during package replacement are not proof of installation.
function startStoreOperation({ helperPath, command, owner, onProgress = () => {}, launch = spawn, readyTimeoutMs = 30000 }) {
  if (!["download", "download-silent", "install"].includes(command)) throw new Error("Invalid Store operation");
  const silent = command === "download-silent";
  if (!silent && (!owner || !/^[1-9]\d*$/.test(String(owner.hwnd)) || !Number.isSafeInteger(owner.pid) || owner.pid <= 0)) {
    throw new Error("A valid Pudding owner window is required");
  }
  const args = silent ? [command] : [command, String(owner.hwnd), String(owner.pid)];
  const child = launch(helperPath, args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  let resolveReady, rejectReady, resolveResult, rejectResult, resolveClosed;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  const result = new Promise((resolve, reject) => { resolveResult = resolve; rejectResult = reject; });
  // The helper can fail while its caller is saving documents/stopping services.
  void ready.catch(() => {}); void result.catch(() => {});
  const closed = new Promise(resolve => { resolveClosed = resolve; });
  let buffer = "", stderr = "", metadata = null, terminal = null, failed = null, committed = false, hasClosed = false, disposal;
  const fail = (error, knownFailure = false) => {
    if (failed) return;
    if (committed && !knownFailure) error.code = "STORE_UPDATE_UNKNOWN";
    failed = error;
    clearTimeout(timer);
    rejectReady(error); rejectResult(error);
  };
  const timer = setTimeout(() => {
    fail(new Error("Microsoft Store helper did not become ready"));
    child.kill();
  }, readyTimeoutMs);
  child.stdin.on("error", fail);
  child.once("error", fail);
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-8192); });
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", chunk => {
    try {
      buffer += chunk;
      if (buffer.length > 65536) throw new Error("Oversized Microsoft Store helper output");
      let newline;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
        const value = JSON.parse(line);
        if (value.protocol !== 1 || terminal) throw new Error("Invalid Microsoft Store helper protocol");
        if (value.event === "error" && typeof value.message === "string" && Number.isInteger(value.code)) {
          fail(new Error(`${value.message} (0x${(value.code >>> 0).toString(16).toUpperCase()})`), true);
        } else if (value.event === "ready" && !metadata) {
          if (typeof value.packageFamily !== "string" || !/^\d+\.\d+\.\d+\.\d+$/.test(value.installedVersion)) throw new Error("Invalid Store package metadata");
          if (command === "install" && typeof value.requiresConfirmation !== "boolean") throw new Error("Missing Store installation consent mode");
          metadata = value;
          clearTimeout(timer); resolveReady(value);
        } else if (value.event === "progress" && metadata) {
          if (!Number.isFinite(value.percent)) throw new Error("Invalid Store progress");
          if (command === "install") {
            if (!committed || !Number.isFinite(value.packagePercent) || ![
              "Pending", "Downloading", "Deploying", "Completed", "Canceled", "OtherError",
              "ErrorLowBattery", "ErrorWiFiRecommended", "ErrorWiFiRequired",
            ].includes(value.state)) throw new Error("Invalid Store installation progress");
            onProgress({ state: value.state, percent: Math.max(0, Math.min(100, value.packagePercent)) });
          } else onProgress(Math.max(0, Math.min(100, value.percent)));
        } else if (value.event === "result" && (["completed", "canceled", "no-update"].includes(value.state) || (silent && value.state === "requires-user"))) {
          if (value.state !== "no-update" && (!metadata || (command === "install" && !committed))) throw new Error("Unexpected Store result");
          terminal = value.state;
          clearTimeout(timer);
        } else throw new Error("Unexpected Microsoft Store helper event");
      }
    } catch (error) { fail(error); child.kill(); }
  });
  child.once("close", (code, signal) => {
    hasClosed = true; clearTimeout(timer); resolveClosed();
    if (code !== 0 || signal || !terminal || buffer.trim()) {
      fail(new Error(stderr.trim() || `Microsoft Store helper exited without a valid result (${code}, ${signal || "no signal"})`));
    } else if (!failed) { resolveReady(metadata); resolveResult(terminal); }
  });
  return {
    ready, result,
    commit() {
      if (failed) return Promise.reject(failed);
      if (!metadata) return result; // Store/external update removed the offer.
      if (!committed) { committed = true; child.stdin.write("install\n"); }
      return result;
    },
    dispose() {
      if (!disposal) disposal = (async () => {
        if (hasClosed) return;
        child.stdin.end();
        const killTimer = setTimeout(() => child.kill(), 2000);
        try { await closed; } finally { clearTimeout(killTimer); }
      })();
      return disposal;
    },
  };
}

function storeUpdateDialogOptions(result, locale) {
  const text = key => nativeText(locale, key);
  const available = result.kind === "store-available";
  const current = result.kind === "store-up-to-date";
  const openFailed = result.kind === "store-open-error";
  const unavailable = result.kind === "unavailable";
  const downloaded = result.kind === "downloaded";
  const downloadFailed = result.kind === "store-download-error";
  const installFailed = result.kind === "store-install-error";
  return {
    buttons: openFailed ? [text("ok")] : available || downloaded
      ? [text(downloaded ? "storeInstallUpdate" : "storeDownloadUpdate"), text("openStoreUpdate"), text("notNow")]
      : [text("ok"), text("openStoreUpdate")],
    cancelId: available || downloaded ? 2 : 0,
    defaultId: downloaded ? 2 : 0,
    noLink: true,
    type: available || downloaded || current || unavailable ? "info" : "warning",
    title: text(available ? "updatesStoreAvailableTitle" : downloaded || downloadFailed ? "updatesStoreTitle" : installFailed ? "updateInstallFailedTitle" : current ? "upToDateTitle" : unavailable ? "updatesStoreTitle" : openFailed ? "updatesStoreOpenFailedTitle" : "updateCheckFailedTitle"),
    message: text(available ? "updatesStoreAvailableMessage" : downloaded ? "storeInstallMessage" : downloadFailed ? "storeDownloadFailedMessage" : installFailed ? "storeInstallFailedMessage" : current ? "updatesStoreCurrentMessage" : unavailable ? "updatesStoreMessage" : openFailed ? "updatesStoreOpenFailedMessage" : "updatesStoreCheckFailedMessage"),
    ...(result.error ? { detail: result.error } : {}),
  };
}

module.exports = { createStoreUpdates, storeProductURL, storeUpdateDialogOptions, windowOwner, startStoreOperation };
