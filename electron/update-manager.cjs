const fs = require("node:fs");
const path = require("node:path");
const { gt } = require("semver");

function hasUpdateFeed(feedURL, resourcesPath) {
  return Boolean(feedURL) || fs.existsSync(path.join(resourcesPath, "app-update.yml"));
}

function updateSimulationOptions({ isPackaged, platform = process.platform, env = process.env }) {
  return !isPackaged && env.PUDDING_UPDATE_TEST_STATE === "available"
    ? { simulatedVersion: "99.0.0-test", simulatedSource: platform === "win32" ? "store" : "self" }
    : {};
}

const updateStatuses = Object.freeze({
  unavailable: "unavailable",
  idle: "idle",
  checking: "checking",
  available: "available",
  downloading: "downloading",
  downloaded: "downloaded",
  preparing: "preparing",
  installing: "installing",
});

class UpdateManager {
  constructor({
    updater,
    nativeUpdater = null,
    store = null,
    isPackaged,
    disabled = false,
    receivePreviewUpdates = false,
    feedURL = "",
    simulatedVersion = "",
    simulatedSource = "self",
    initialDelayMs = 15_000,
    intervalMs = 6 * 60 * 60 * 1_000,
    beforeInstall = async () => {},
    onError = () => {},
    onInteractiveResult = async () => {},
    onSimulatedInstall = async () => {},
    onStateChange = () => {},
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
  }) {
    this.updater = updater;
    this.nativeUpdater = nativeUpdater;
    this.store = store;
    this.isPackaged = Boolean(isPackaged);
    this.feedURL = String(feedURL || "").trim();
    this.simulatedVersion = cleanVersion(simulatedVersion);
    this.simulated = Boolean(this.simulatedVersion);
    this.receivePreviewUpdates = !store && Boolean(receivePreviewUpdates);
    this.enabled = this.simulated || Boolean((store || updater) && this.isPackaged && !disabled);
    this.storeCheckPromise = null;
    this.selfCheckPromise = null;
    this.initialDelayMs = initialDelayMs;
    this.intervalMs = intervalMs;
    this.beforeInstall = beforeInstall;
    this.onError = onError;
    this.onInteractiveResult = onInteractiveResult;
    this.onSimulatedInstall = onSimulatedInstall;
    this.onStateChange = onStateChange;
    this.setTimeoutFn = setTimeoutFn;
    this.clearTimeoutFn = clearTimeoutFn;
    this.timer = null;
    this.scheduleGeneration = 0;
    this.checkGeneration = 0;
    this.downloadGeneration = 0;
    this.downloadAttempt = 0;
    this.started = false;
    this.interactiveCheck = false;
    this.downloadInteractive = false;
    this.installPromise = null;
    this.installHandedOff = false;
    this.state = {
      source: this.simulated ? simulatedSource : store ? "store" : "self",
      status: this.enabled ? updateStatuses.idle : updateStatuses.unavailable,
      receivePreviewUpdates: this.receivePreviewUpdates,
      version: this.simulatedVersion,
      percent: null,
      downloadMode: null,
    };

    if (this.enabled && !this.simulated && !this.store) {
      this.configureUpdater();
      this.bindUpdaterEvents();
    }
  }

  configureUpdater() {
    this.updater.autoDownload = false;
    // Stage the verified update for a normal quit, but never quit automatically.
    this.updater.autoInstallOnAppQuit = true;
    this.configureUpdaterChannel();
    if (this.feedURL) {
      this.updater.setFeedURL({ provider: "generic", url: this.feedURL });
    }
  }

  configureUpdaterChannel() {
    this.updater.channel = this.receivePreviewUpdates ? "beta" : "latest";
    this.updater.allowPrerelease = this.receivePreviewUpdates;
    // electron-updater enables downgrades whenever channel is assigned.
    this.updater.allowDowngrade = false;
  }

  bindUpdaterEvents() {
    this.updater.on("checking-for-update", () => {
      if (this.state.status === updateStatuses.idle) {
        this.setState({ status: updateStatuses.checking, percent: null });
      }
    });
    this.updater.on("update-available", (info) => {
      if (this.checkGeneration !== this.scheduleGeneration) return;
      const interactive = this.takeInteractiveCheck();
      const version = cleanVersion(info?.version);
      // The feed compares against the running app, which can be several releases
      // behind the version already staged for the next restart.
      if (this.state.status === updateStatuses.downloaded && (this.installPromise || !gt(version, this.state.version))) {
        return;
      }
      this.setState({ status: updateStatuses.available, version, percent: null,
        downloadMode: interactive ? "manual" : "automatic" });
      void this.startDownload({ interactive });
    });
    this.updater.on("update-not-available", () => {
      if (this.checkGeneration !== this.scheduleGeneration) return;
      const interactive = this.takeInteractiveCheck();
      if (this.state.status === updateStatuses.downloaded) return;
      this.setState({ status: updateStatuses.idle, version: "", percent: null, downloadMode: null });
      if (interactive) {
        void this.onInteractiveResult({ kind: "up-to-date" });
      }
    });
    this.updater.on("download-progress", (progress) => {
      if (this.downloadGeneration !== this.scheduleGeneration) return;
      this.setState({
        status: updateStatuses.downloading,
        percent: clampPercent(progress?.percent),
      });
    });
    this.updater.on("update-downloaded", (info) => {
      if (this.downloadGeneration !== this.scheduleGeneration) return;
      this.interactiveCheck = false;
      this.setState({
        // electron-updater emits this after ZIP download, before Squirrel has
        // verified/staged it. Only the native event means normal quit can install.
        status: this.nativeUpdater ? updateStatuses.downloading : updateStatuses.downloaded,
        version: cleanVersion(info?.version) || this.state.version,
        percent: 100,
      });
    });
    this.nativeUpdater?.on("update-downloaded", () => {
      if (this.downloadGeneration === this.scheduleGeneration && this.state.status === updateStatuses.downloading) {
        this.setState({ status: updateStatuses.downloaded, percent: 100 });
      }
    });
    this.updater.on("error", (error) => {
      // A query also rejects its promise. Handle that failure at the call site
      // while the staged update is still waiting for a restart.
      if (this.selfCheckPromise && this.state.status === updateStatuses.downloaded) return;
      if (this.state.status !== updateStatuses.installing &&
        this.checkGeneration !== this.scheduleGeneration && this.downloadGeneration !== this.scheduleGeneration) {
        this.onError(error);
        return;
      }
      this.handleError(error);
    });
  }

  getState() {
    return { ...this.state };
  }

  setReceivePreviewUpdates(enabled) {
    if (this.store && enabled) throw new Error("Microsoft Store updates do not use the preview release channel");
    const next = Boolean(enabled);
    if (next === this.receivePreviewUpdates) {
      return this.getState();
    }
    if (
      this.state.status === updateStatuses.checking ||
      this.state.status === updateStatuses.available ||
      this.state.status === updateStatuses.downloading ||
      this.state.status === updateStatuses.downloaded ||
      this.state.status === updateStatuses.preparing ||
      this.state.status === updateStatuses.installing
    ) {
      throw new Error("update channel cannot change while an update is active");
    }

    this.receivePreviewUpdates = next;
    this.interactiveCheck = false;
    if (this.enabled && !this.simulated) {
      this.configureUpdaterChannel();
    }
    this.setState({
      status: this.enabled ? updateStatuses.idle : updateStatuses.unavailable,
      receivePreviewUpdates: next,
      version: "",
      percent: null,
      downloadMode: null,
    });
    return this.getState();
  }

  start() {
    if (!this.enabled || this.started) {
      return;
    }
    this.started = true;
    this.onStateChange(this.getState());
    this.schedule(this.initialDelayMs);
  }

  stop() {
    this.started = false;
    this.scheduleGeneration += 1;
    if (this.timer) {
      this.clearTimeoutFn(this.timer);
      this.timer = null;
    }
  }

  schedule(delayMs) {
    const generation = this.scheduleGeneration;
    this.timer = this.setTimeoutFn(async () => {
      // A canceled callback may already be queued, or its check may finish after
      // a stop/start cycle. Neither may touch the new polling chain.
      if (!this.started || generation !== this.scheduleGeneration) return;
      this.timer = null;
      try {
        await this.check(false);
      } finally {
        if (this.started && generation === this.scheduleGeneration) {
          this.schedule(this.intervalMs);
        }
      }
    }, delayMs);
    this.timer?.unref?.();
  }

  async check(interactive = false) {
    if (this.simulated) {
      if (![updateStatuses.idle, updateStatuses.available].includes(this.state.status)) return false;
      this.setState({ status: updateStatuses.checking, version: this.simulatedVersion, percent: null });
      this.setState({ status: updateStatuses.available, downloadMode: interactive ? "manual" : "automatic" });
      return this.startDownload({ interactive });
    }
    if (!this.enabled) {
      if (interactive) {
        await this.onInteractiveResult({ kind: this.isPackaged ? "unavailable" : "development" });
      }
      return false;
    }
    const { status } = this.state;
    if (this.openStorePromise || [updateStatuses.downloading, updateStatuses.preparing, updateStatuses.installing].includes(status)) return false;
    if (interactive && status === updateStatuses.downloaded) {
      await this.onInteractiveResult(this.store ? { kind: "downloaded" } : { kind: "downloaded", version: this.state.version });
      return false;
    }
    if (this.store) {
      if (this.storeCheckPromise) {
        if (interactive) this.interactiveCheck = true;
        return this.storeCheckPromise;
      }
      if (status === updateStatuses.downloaded) {
        // The silent Store helper queries the current offer itself. Store
        // owns the package cache and only reports availability to the app.
        return this.startDownload({ interactive: false, silent: true });
      }
      this.interactiveCheck = Boolean(interactive);
      this.storeCheckPromise = this.checkStore(this.scheduleGeneration);
      try { return await this.storeCheckPromise; }
      finally { this.storeCheckPromise = null; }
    }
    if (this.selfCheckPromise) {
      if (interactive) this.interactiveCheck = true;
      return this.selfCheckPromise;
    }
    if (status === updateStatuses.available && interactive) {
      return this.download();
    }
    if (status === updateStatuses.checking) return false;

    this.checkGeneration = this.scheduleGeneration;
    this.interactiveCheck = Boolean(interactive);
    if (status === updateStatuses.idle) {
      this.setState({ status: updateStatuses.checking, percent: null });
    }
    const generation = this.checkGeneration;
    this.selfCheckPromise = Promise.resolve().then(() => {
      if (generation !== this.scheduleGeneration) return false;
      return this.updater.checkForUpdates().then(() => generation === this.scheduleGeneration);
    }).catch(error => {
      if (generation === this.scheduleGeneration) {
        if (this.state.status === updateStatuses.downloaded) this.onError(error);
        else if (this.state.status === updateStatuses.checking) this.handleError(error);
      }
      return false;
    });
    try {
      return await this.selfCheckPromise;
    } finally {
      this.selfCheckPromise = null;
    }
  }

  async install() {
    if (this.installPromise) {
      return this.installPromise;
    }
    const installPromise = this.finishInstall();
    this.installPromise = installPromise;
    try {
      return await installPromise;
    } finally {
      if (this.installPromise === installPromise) {
        this.installPromise = null;
      }
    }
  }

  async checkStore(generation) {
    const downloadAttempt = this.downloadAttempt;
    if (this.state.status !== updateStatuses.available) {
      this.setState({ status: updateStatuses.checking, percent: null });
    }
    try {
      const available = await this.store.check();
      if (generation !== this.scheduleGeneration || downloadAttempt !== this.downloadAttempt || ![updateStatuses.checking, updateStatuses.available].includes(this.state.status) || this.openStorePromise) {
        this.takeInteractiveCheck();
        return false;
      }
      const interactive = this.takeInteractiveCheck();
      const downloadMode = interactive ? "manual" : "automatic";
      this.setState({ status: available ? updateStatuses.available : updateStatuses.idle, version: "", percent: null,
        downloadMode: available ? downloadMode : null });
      if (available) {
        // Never fall back to the consent UI from an automatic download. The
        // manual rail action is the only path allowed to request that UI.
        await this.download({ interactive: false, silent: true, downloadMode });
      }
      if (interactive) {
        if (generation !== this.scheduleGeneration) return false;
        const kind = this.state.status === updateStatuses.downloaded ? "downloaded"
          : this.state.status === updateStatuses.available ? "store-available"
          : this.state.status === updateStatuses.idle ? "store-up-to-date" : null;
        if (kind) await this.onInteractiveResult({ kind });
      }
      return true;
    } catch (error) {
      if (generation !== this.scheduleGeneration || downloadAttempt !== this.downloadAttempt || ![updateStatuses.checking, updateStatuses.available].includes(this.state.status)) {
        this.takeInteractiveCheck(); this.onError(error); return false;
      }
      this.handleError(error);
      return false;
    }
  }

  async openStore() {
    if (this.simulated) return false;
    if (!this.store || this.openStorePromise || [updateStatuses.downloading, updateStatuses.preparing, updateStatuses.installing].includes(this.state.status)) return false;
    this.openStorePromise = true;
    try {
      return await this.store.open() !== false;
    } catch (error) {
      this.onError(error);
      await this.onInteractiveResult({ kind: "store-open-error", error: errorMessage(error) });
      return false;
    } finally { this.openStorePromise = false; }
  }

  async download(options = {}) {
    // A cached offer may be getting refreshed. Wait for that query so its late
    // metadata/error cannot overwrite or invalidate a manually started download.
    const generation = this.scheduleGeneration;
    if (this.selfCheckPromise) {
      const downloadAttempt = this.downloadAttempt;
      if (options.interactive !== false) this.interactiveCheck = true;
      await this.selfCheckPromise;
      if (generation !== this.scheduleGeneration) return false;
      // The query may have started and already failed a download. One click
      // must not start a second attempt just because the offer is available again.
      if (downloadAttempt !== this.downloadAttempt) return this.state.status === updateStatuses.downloaded;
      if (this.state.status === updateStatuses.downloaded) return true;
    }
    return this.startDownload(options);
  }

  async startDownload({ interactive = true, silent = false, downloadMode = interactive ? "manual" : "automatic" } = {}) {
    const initialState = this.state;
    const refreshingStoreDownload = this.store && silent && initialState.status === updateStatuses.downloaded;
    if (!this.enabled || (initialState.status !== updateStatuses.available && !refreshingStoreDownload) || this.openStorePromise) {
      return false;
    }
    this.downloadInteractive = interactive;
    // A new download supersedes any older Store query, even if it fails quickly.
    this.downloadAttempt += 1;
    const generation = this.scheduleGeneration;
    this.downloadGeneration = generation;
    this.setState({ status: updateStatuses.downloading, percent: 0, downloadMode });
    if (this.simulated) return this.simulateDownload(generation);
    if (this.store) {
      try {
        const progress = percent => {
          if (generation === this.scheduleGeneration) this.setState({ percent: clampPercent(percent) });
        };
        const result = await (silent ? this.store.downloadSilent(progress) : this.store.download(progress));
        if (generation !== this.scheduleGeneration) return false;
        if (!["completed", "canceled", "no-update"].includes(result) && !(silent && result === "requires-user")) throw new Error("Invalid Store download result");
        if (refreshingStoreDownload && result === "requires-user") {
          // Store declined before starting a transfer. Its existing Install
          // action resolves the current offer, even if it needs consent.
          this.setState(initialState);
          return false;
        }
        this.setState({ status: result === "completed" ? updateStatuses.downloaded : result === "no-update" ? updateStatuses.idle : updateStatuses.available,
          percent: result === "completed" ? 100 : null, downloadMode: result === "completed" ? downloadMode : null });
        return result === "completed";
      } catch (error) {
        this.onError(error);
        if (generation !== this.scheduleGeneration) return false;
        this.setState({ status: updateStatuses.available, percent: null, downloadMode: null });
        if (interactive) await this.onInteractiveResult({ kind: "store-download-error", error: errorMessage(error) });
        return false;
      }
    }
    try {
      await this.updater.downloadUpdate();
      return true;
    } catch (error) {
      if (generation === this.scheduleGeneration && [updateStatuses.downloading, updateStatuses.downloaded].includes(this.state.status)) {
        this.handleError(error);
      }
      return false;
    }
  }

  async simulateDownload(generation) {
    for (const percent of [8, 19, 33, 48, 64, 79, 91, 100]) {
      await new Promise((resolve) => this.setTimeoutFn(resolve, 250));
      if (generation !== this.scheduleGeneration || this.state.status !== updateStatuses.downloading) {
        return false;
      }
      this.setState({ percent });
    }
    this.setState({ status: updateStatuses.downloaded });
    return true;
  }

  async finishInstall() {
    if (this.state.status === updateStatuses.downloaded && this.selfCheckPromise) {
      // Let the outstanding feed check finish before handing off to the installer.
      const generation = this.scheduleGeneration;
      await this.selfCheckPromise;
      if (generation !== this.scheduleGeneration) return false;
    }
    if (!this.enabled || this.state.status !== updateStatuses.downloaded || this.openStorePromise) {
      return false;
    }

    if (this.simulated) {
      const downloadedState = this.getState();
      this.setState({ status: updateStatuses.installing });
      try { await this.onSimulatedInstall(downloadedState); return true; }
      finally { this.setState(downloadedState); }
    }

    if (this.store) {
      this.setState({ status: updateStatuses.preparing, percent: null });
      try {
        const result = await this.store.install(() => this.setState({ status: updateStatuses.installing }));
        if (!["completed", "pending", "canceled", "no-update"].includes(result)) throw new Error("Invalid Store install result");
        if (result === "canceled" || result === "no-update") this.setState({ status: result === "no-update" ? updateStatuses.idle : updateStatuses.downloaded, percent: null });
        return result === "completed" || result === "pending";
      } catch (error) {
        this.onError(error);
        this.setState({ status: updateStatuses.downloaded, percent: null });
        await this.onInteractiveResult({ kind: "store-install-error", error: errorMessage(error) });
        return false;
      }
    }

    const downloadedState = this.getState();
    this.installHandedOff = false;
    this.setState({ status: updateStatuses.installing });
    try {
      if (await this.beforeInstall() === false) {
        this.setState(downloadedState);
        return false;
      }
      this.stop();
      this.installHandedOff = true;
      this.updater.quitAndInstall(false, true);
      return true;
    } catch (error) {
      this.onError(error);
      this.setState({ status: updateStatuses.idle, version: "", percent: null, downloadMode: null });
      await this.onInteractiveResult({ kind: "install-error", error: errorMessage(error), restartRequired: this.installHandedOff });
      return false;
    }
  }

  handleError(error) {
    this.onError(error);
    const installing = this.state.status === updateStatuses.installing;
    // Mac's native staging can still fail after the ZIP download event.
    const downloading = [updateStatuses.downloading, updateStatuses.downloaded].includes(this.state.status);
    const interactive = this.takeInteractiveCheck() || (downloading && this.downloadInteractive);
    this.downloadInteractive = false;
    if (this.state.status === updateStatuses.available && !interactive) {
      return;
    }
    this.setState({ status: downloading ? updateStatuses.available : updateStatuses.idle,
      version: downloading ? this.state.version : "", percent: null, downloadMode: null });
    if (installing) {
      void this.onInteractiveResult({ kind: "install-error", error: errorMessage(error), restartRequired: this.installHandedOff });
    } else if (interactive) {
      void this.onInteractiveResult({ kind: "error", error: errorMessage(error) });
    }
  }

  takeInteractiveCheck() {
    const interactive = this.interactiveCheck;
    this.interactiveCheck = false;
    return interactive;
  }

  setState(patch) {
    this.state = { ...this.state, ...patch };
    this.onStateChange(this.getState());
  }
}

function cleanVersion(value) {
  return String(value || "").trim();
}

function clampPercent(value) {
  const percent = Number(value);
  if (!Number.isFinite(percent)) {
    return null;
  }
  return Math.max(0, Math.min(100, Math.round(percent)));
}

function errorMessage(error) {
  return String(error?.message || error || "update failed");
}

module.exports = { UpdateManager, updateStatuses, hasUpdateFeed, updateSimulationOptions };
