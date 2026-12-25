const {validateDrag,performDrag}=require('./browser-drag.cjs');
const { clickOptions, selectInput, evaluateJSON, performHover, performClick, performContentEditableInput, observeScript, observationScript, selectScript, typePrepareScript, typeTargetInputScript, typeCommitScript, typeResultScript, scrollTargetScript, waitForScrollResult } = require("./page-operations.cjs");
const crypto = require("node:crypto");
const { bindBrowserDialogs } = require('./browser-dialogs.cjs');
const { showBrowserPrompt } = require('./browser-prompt.cjs');
const { BrowserWebAuthn, browserInteractionGate } = require('./browser-webauthn.cjs');
const { showWebAuthnAccounts } = require('./browser-webauthn-picker.cjs');
const { checkCancellation, markInputDispatched, interruptOnDialog, interruptible, operationDelay, subscribeCancellation } = require('./browser-operation.cjs');
const {acquireBrowserCaptureAwake, waitForBrowserPaint} = require('./browser-presentation.cjs');
const { keyDefinitions, pressKey, checkPopupFocus, validateWait, waitForCondition, waitConditionScript } = require('./browser-actions.cjs');
const { frameContext, listFrames, evaluateFrameWait, targetsSubframe } = require('./browser-page-context.cjs');
const { BrowserFileContexts, BrowserDownloads, uploadFiles } = require('./browser-files.cjs');
const {BrowserPermissions} = require('./browser-permissions.cjs');
const {showBrowserPermission} = require('./browser-permission-prompt.cjs');
const {BrowserPageLifecycle,resetTargetsScript}=require('./browser-page-lifecycle.cjs');
const {browserContentsLifetime}=require('./browser-contents-lifetime.cjs');
const fs = require("node:fs");
const path = require("node:path");
const { fileURLToPath, pathToFileURL } = require("node:url");

const webviewReadyTimeoutMS = 10_000;
const cdpCommandTimeoutMS = 8_000;
const popupFocusIdleMS = 15_000;
const navigationTimeoutMS = 15_000;
const navigationSettlementDelayMS = 500;
const screenshotMaxDimension = 16_384;
const screenshotMaxPixels = 32 * 1024 * 1024;
const screenshotMaxBytes = 64 * 1024 * 1024;
const selectionMaxCharacters = 16 * 1024;
const selectionFrameReadTimeoutMS = 1_000;
const selectionBindingName = "__puddingBrowserSelectionChanged";
const tabLimits = require("./core-contracts.cjs").loadCoreContract("runtime.json").browserTabLimits;
const maxPopupWindowsTotal = 8;
const credentialUserGestureTTLMS = 1_000;
const browserZoomFactors = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
const errorPagePrefix = "about:blank#pudding-error=";

class BrowserHost {
  constructor(onUpdate, onCursor, onAutomationStart, onWebviewRequired, onAutomationEnd, windowHooks) {
    this.slots = new Map();
    this.showPrompt = windowHooks?.showPrompt || showBrowserPrompt;
    this.showRecovery = windowHooks?.showRecovery;
    this.webAuthn = new BrowserWebAuthn({
      chooseAccount: windowHooks?.chooseWebAuthnAccount || showWebAuthnAccounts,
      contentsForFrame: frame => require('electron').webContents.fromFrame(frame),
    });
    this.inputQueue = Promise.resolve();
    this.onUpdate = typeof onUpdate === "function" ? onUpdate : () => {};
    this.onCursor = typeof onCursor === "function" ? onCursor : () => {};
    this.onAutomationStart = typeof onAutomationStart === "function" ? onAutomationStart : () => {};
    this.onWebviewRequired = typeof onWebviewRequired === "function" ? onWebviewRequired : () => {};
    this.onAutomationEnd = typeof onAutomationEnd === "function" ? onAutomationEnd : () => {};
    this.confirmLeave = typeof windowHooks?.confirmLeave === "function" ? windowHooks.confirmLeave : () => false;
    this.popupWindowOptions = typeof windowHooks?.options === "function" ? windowHooks.options : () => ({});
    this.resolveFavicon = typeof windowHooks?.resolveFavicon === "function" ? windowHooks.resolveFavicon : async () => "";
    this.onPopupCreated = typeof windowHooks?.created === "function" ? windowHooks.created : () => {};
    this.onBlockedWindowNavigation = typeof windowHooks?.blockedNavigation === "function" ? windowHooks.blockedNavigation : () => false;
    this.onSelectionChanged = typeof windowHooks?.selectionChanged === "function" ? windowHooks.selectionChanged : () => {};
    this.onFoundInPage = typeof windowHooks?.foundInPage === "function" ? windowHooks.foundInPage : () => {};
    this.onInteraction = typeof windowHooks?.interaction === "function" ? windowHooks.interaction : () => {};
    this.boundPopupContents = new WeakSet();
    this.popupWindows = new Set();
    this.popupTargets = new Map();
    this.siteData = new (require('./browser-site-data.cjs').BrowserSiteData)({
      getSession: () => require('electron').session.fromPartition(require('./browser-permissions.cjs').managedBrowserPartition),
      getTargets: () => [...this.slots.values(), ...this.popupTargets.values()],
      closeTarget: slot => {
        const lost = slot.popupWindow ? null : lostSnapshot(slot);
        this.destroySlot(slot);
        if (lost) this.onUpdate(lost);
      },
    });
    this.permissions = new BrowserPermissions({
      owner:contents=>this.slotForWebContents(contents) || [...this.popupTargets.values()].find(slot=>!slot.disposed && slot.webContents===contents),
      prompt:windowHooks?.showPermission || showBrowserPermission,
      changed:windowHooks?.permissionsChanged,
    });
    this.networkAuth = new (require('./browser-network-auth.cjs').BrowserNetworkAuth)({
      owner:contents=>this.slotForWebContents(contents) || [...this.popupTargets.values()].find(slot=>!slot.disposed && slot.webContents===contents),
      prompt:windowHooks?.showNetworkAuth,
    });
    this.authReset = new (require('./browser-auth-reset.cjs').BrowserAuthReset)({
      getSession:()=>require('electron').session.fromPartition(require('./browser-permissions.cjs').managedBrowserPartition),
      getTargets:()=>[...this.slots.values(),...this.popupTargets.values()],
      cancelAuthentication:contents=>this.networkAuth.cancel(contents),
      closeTarget:slot=>{
        const lost=slot.popupWindow?null:lostSnapshot(slot);
        this.destroySlot(slot);if(lost) this.onUpdate(lost);
      },
    });
    this.downloads = new BrowserDownloads({
      slotForContents:contents=>this.slotForWebContents(contents) || [...this.popupTargets.values()].find(slot=>!slot.disposed && slot.webContents===contents),
      directory:windowHooks?.downloadDirectory,
      historyFile:windowHooks?.downloadHistoryFile,
      changed:windowHooks?.downloadsChanged,
      reveal:windowHooks?.revealDownload || (file=>require('electron').shell.showItemInFolder(file)),
    });
    this.siteInfo = new (require('./browser-site-info.cjs').BrowserSiteInfo)({
      getSlot: request => this.getSlot(request), snapshot, permissions: this.permissions, siteData: this.siteData,
    });
  }

  async ensure(request) {
    const slot = this.ensureSlot(request);
    const url = normalizeURL(request.url, slot.fileRoots);
    if (String(request.url || "").trim() && !url) {
      throw navigationNotAllowedError(request.url);
    }
    await this.requireWebContents(slot);
    slot.runtime?.guard();
    if (url && !browserURLIsBlank(url) && (slot.navigationError || !sameNormalizedURL(slot.committedURL, url, slot.fileRoots))) {
      await this.runCommand(slot, () => this.navigate(slot, url));
    }
    return snapshot(slot);
  }

  createTab(request, { userNavigation = false } = {}) {
    const url = normalizeURL(request.url, trustedFileRoots(request));
    if (String(request.url || "").trim() && !url) {
      throw navigationNotAllowedError(request.url);
    }
    const slot = this.ensureSlot({ ...request, tabID: request.tabID || newTabID() });
    if (!slot.webContents && !browserURLIsBlank(url)) {
      markSlotNavigationIntent(slot, url);
      if (userNavigation) slot.userNavigationGeneration = slot.navigationGeneration;
    }
    return snapshot(slot);
  }

  allowsFileURL(request) {
    const slot = this.getSlot(request);
    return Boolean(slot && normalizeURL(request.url, slot.fileRoots).startsWith("file:"));
  }

  allowsAttachmentURL(rawURL) {
    return [...this.slots.values()].some((slot) => (
      sameNormalizedURL(slot.displayURL, rawURL, slot.fileRoots)
      || sameNormalizedURL(slot.committedURL, rawURL, slot.fileRoots)
    ));
  }

  async loadURL(request) {
    // Automation opens in the background. User navigation has its own IPC path.
    const slot = this.ensureSlot({activate: false, ...request});
    const url = normalizeURL(request.url, slot.fileRoots);
    if (!url) {
      throw navigationNotAllowedError(request.url);
    }
    slot.openID = request.openID || "";
    if(slot.runtime?.error || slot.recovering) return this.recoverPage(slot,url);
    if (
      slot.webContents
      && !slot.webContents.isDestroyed()
      && sameNormalizedURL(slot.committedURL, url, slot.fileRoots)
    ) {
      return snapshot(slot);
    }
    let succeeded = false;
    const automation = this.createAutomation(slot, "open");
    await this.noteAutomationStart(slot, automation);
    try {
      await this.requireWebContents(slot);
      if (!sameNormalizedURL(slot.committedURL, url, slot.fileRoots)) {
        await this.runCommand(slot, () => this.navigate(slot, url));
      }
      succeeded = true;
      return snapshot(slot);
    } finally {
      await this.noteAutomationEnd(slot, automation, succeeded);
    }
  }

  async openUserURL(request) {
    const slot = this.ensureSlot(request);
    const url = normalizeURL(request.url, slot.fileRoots);
    if (url !== "about:blank" && !/^https?:\/\//.test(url)) throw navigationNotAllowedError(request.url);
    const contents = await this.requireWebContents(slot);
    if(slot.runtime?.error || slot.recovering) return this.recoverPage(slot,url);
    return this.startUserNavigation(slot, contents, url, () => contents.loadURL(url));
  }

  async navigateUserTab(request, action) {
    const slot = this.getSlot(request);
    if (!slot) throw new Error("browser tab not found");
    const contents = await this.requireWebContents(slot);
    if (action === "reload") {
      if(slot.runtime?.error || slot.recovering) return this.recoverPage(slot,request.url);
      const url = normalizeURL(request.url || slot.displayURL || slot.committedURL || "about:blank", slot.fileRoots);
      if (!url) throw navigationNotAllowedError(request.url || slot.displayURL);
      const reloadCurrent = sameNormalizedURL(slot.committedURL, url, slot.fileRoots);
      return this.startUserNavigation(slot, contents, url, () => reloadCurrent ? contents.reload() : contents.loadURL(url));
    }

    const offset = action === "back" ? -1 : 1;
    const history = contents.navigationHistory;
    if (!history.canGoToOffset(offset)) return snapshot(slot);
    const entry = history.getEntryAtIndex(history.getActiveIndex() + offset);
    const url = normalizeURL(entry.url, slot.fileRoots);
    if (!url) throw navigationNotAllowedError(entry.url);
    return this.startUserNavigation(slot, contents, url, () => history.goToOffset(offset));
  }

  beginUserNavigation(slot, url) {
    const generation = ++slot.navigationGeneration;
    rejectNavigationWaiter(slot, new Error("browser navigation superseded"));
    markSlotNavigationIntent(slot, url);
    slot.userNavigationGeneration = generation;
    this.noteUpdated(slot);
    return generation;
  }

  startUserNavigation(slot, contents, url, start) {
    slot.openID = "";
    const generation = this.beginUserNavigation(slot, url);
    // A user navigation stays in Chromium's loading lifecycle. Only browser
    // automation needs to wait for a committed page with a command deadline.
    void Promise.resolve().then(start).catch(error => {
      if (slot.disposed || slot.webContents !== contents || slot.navigationGeneration !== generation
        || !slot.loading || !sameNormalizedURL(slot.displayURL, error.url || url, slot.fileRoots)) return;
      if (isNavigationAbortCode(error.errno) || error.code === "ERR_ABORTED") {
        slot.loading = false;
        slot.displayURL = slot.committedURL || "about:blank";
        this.noteUpdated(slot);
        return;
      }
      // Normally did-fail-load already published this failure.
      this.noteNavigationFailure(slot, slot.displayURL, {
        code: error.code || "ERR_FAILED",
        description: error.message,
      });
    });
    return snapshot(slot);
  }

  async back(request) {
    const slot = this.getSlot(request);
    if (!slot) {
      throw new Error("browser tab not found");
    }
    await this.requireWebContents(slot);
    let succeeded = false;
    const automation = this.createAutomation(slot, "back");
    await this.noteAutomationStart(slot, automation);
    try {
      await this.runCommand(slot, async () => {
        const history = await this.waitForNavigationHistory(slot, Date.now() + navigationTimeoutMS);
        if (history.currentIndex > 0) {
          const entry = history.entries[history.currentIndex - 1];
          await this.navigateHistory(slot, entry.id, entry.url);
        }
      });
      succeeded = true;
      return snapshot(slot);
    } finally {
      await this.noteAutomationEnd(slot, automation, succeeded);
    }
  }

  async forward(request) {
    const slot = this.getSlot(request);
    if (!slot) {
      throw new Error("browser tab not found");
    }
    await this.requireWebContents(slot);
    let succeeded = false;
    const automation = this.createAutomation(slot, "forward");
    await this.noteAutomationStart(slot, automation);
    try {
      await this.runCommand(slot, async () => {
        const history = await this.waitForNavigationHistory(slot, Date.now() + navigationTimeoutMS);
        if (history.currentIndex + 1 < history.entries.length) {
          const entry = history.entries[history.currentIndex + 1];
          await this.navigateHistory(slot, entry.id, entry.url);
        }
      });
      succeeded = true;
      return snapshot(slot);
    } finally {
      await this.noteAutomationEnd(slot, automation, succeeded);
    }
  }

  async reload(request) {
    const slot = this.getSlot(request);
    if (!slot) {
      throw new Error("browser tab not found");
    }
    const webContents = await this.requireWebContents(slot);
    if(slot.runtime?.error || slot.recovering) return this.recoverPage(slot,request.url);
    let succeeded = false;
    const automation = this.createAutomation(slot, "reload");
    await this.noteAutomationStart(slot, automation);
    try {
      const reloadURL = normalizeURL(request.url, slot.fileRoots)
        || normalizeURL(slot.displayURL, slot.fileRoots)
        || (slot.navigationError ? (String(request.url || "").trim() || slot.displayURL) : "");
      const actualURL = normalizeURL(slot.committedURL, slot.fileRoots);
      if (reloadURL && !sameNormalizedURL(reloadURL, actualURL, slot.fileRoots)) {
        await this.runCommand(slot, () => this.navigate(slot, reloadURL, {waitForLoad:true}));
      } else {
        await this.runCommand(slot, () =>
          this.runNavigation(slot, () => {
            if (webContents.isDestroyed() || slot.webContents !== webContents) {
              throw new Error("browser webview target not found");
            }
            webContents.reload();
          }, "", {waitForLoad:true}),
        );
      }
      succeeded = true;
      return snapshot(slot);
    } finally {
      await this.noteAutomationEnd(slot, automation, succeeded);
    }
  }

  stop(request) {
    const slot = this.requireLiveSlot(request);
    this.networkAuth.cancel(slot.webContents);
    // stop() can synchronously emit did-stop-loading and clear the pending state.
    if (isUserNavigationPending(slot)) slot.displayURL = slot.committedURL || "about:blank";
    slot.webContents.stop();
    const navigationSettled = slot.pendingHistoryVisit && !browserURLIsBlank(slot.committedURL);
    slot.loading = false;
    slot.pendingHistoryVisit = false;
    cancelNavigationSettlement(slot);
    this.noteUpdated(slot, { navigationSettled });
    return snapshot(slot, { navigationSettled });
  }

  async observe(request) {
    const slot = this.requireLiveSlot(request);
    const include = request.include ?? 'both';
    const query = request.query ?? '';
    if (!['both', 'text', 'controls', 'table'].includes(include)) throw new Error('invalid include');
    const tableIndex = request.tableIndex ?? (include === 'table' ? 0 : undefined);
    if (tableIndex !== undefined && (include !== 'table' || !Number.isSafeInteger(tableIndex) || tableIndex < 0)) throw new Error('invalid tableIndex');
    if (typeof query !== 'string' || (query && !query.trim())) throw new Error('invalid query');
    const hasText = include === 'both' || include === 'text';
    const {linkFilter, mainOnly, maxTextChars} = textReadOptions(request, hasText);
    const {wholeBlock = false} = request;
    if (typeof wholeBlock !== 'boolean' || (wholeBlock && (!query || !hasText))) throw new Error('wholeBlock requires a text query');
    const maxElements = clampInt(request.maxElements, 30, 100);
    const offset = Math.max(0, Math.floor(Number(request.offset) || 0));
    const textOffset = request.textOffset ?? 0;
    const textMode = request.textMode ?? 'document';
    const optionOffset = request.optionOffset;
    if (optionOffset !== undefined && (!Number.isSafeInteger(optionOffset) || optionOffset < 0)) throw new Error('invalid optionOffset');
    if (!Number.isSafeInteger(textOffset) || textOffset < 0) throw new Error('invalid textOffset');
    if (!['document', 'viewport'].includes(textMode)) throw new Error('invalid textMode');
    return withPopupFocus(slot, async renew => {
      let succeeded = false;
      const automation = this.createAutomation(slot, "observe");
      await this.noteAutomationStart(slot, automation);
      try {
        const script = observeScript(maxTextChars, maxElements, offset, {
          structure: true, text: include !== 'controls', controls: include !== 'text',
          query, linkFilter, mainOnly, wholeBlock, textOffset, textMode, optionOffset, tableIndex,
        });
        const result = await this.runCommand(slot, async () => {
          renew();
          return evaluateJSON(await frameContext(slot, request.frameID), script);
        });
        succeeded = true;
        return {
          tab: snapshot(slot),
          windowID: slot.windowID || '',
          frameID: request.frameID || '',
          frames: listFrames(slot.webContents),
          windows: this.listWindows(slot),
          ...(include !== 'both' ? {include} : {}),
          ...(query ? {query: query.trim()} : {}),
          ...(linkFilter ? {linkFilter} : {}),
          ...(mainOnly ? {mainOnly} : {}),
          ...(wholeBlock ? {wholeBlock} : {}),
          title: String(result.title || ""),
          url: String(result.url || ""),
          readyState: String(result.readyState || ""),
          viewport: result.viewport,
          observationID: result.observationID ?? '',
          coordinateSpace: request.frameID ? 'frame_viewport_css_pixels' : 'viewport_css_pixels',
          text: String(result.text || ""),
          textChars: Math.max(0, Math.round(Number(result.textChars) || 0)),
          textMode: result.textMode,
          textOffset: result.textOffset ?? 0,
          nextTextOffset: result.nextTextOffset ?? null,
          truncated: Boolean(result.truncated),
          elements: Array.isArray(result.elements) ? result.elements : [],
          controlTree: result.controlTree,
          table: result.table,
          totalElements: result.totalElements ?? 0,
          nextOffset: result.nextOffset ?? null,
          scrollContainers: result.scrollContainers ?? [],
          unavailableFrames: result.unavailableFrames,
        };
      } finally {
        await this.noteAutomationEnd(slot, automation, succeeded);
      }
    });
  }

  async readSelection(request) {
    const slot = this.requireLiveSlot(request);
    const liveSelectionText = await this.runCommand(slot, () => readLiveSelectionText(slot));
    if (liveSelectionText) {
      slot.selectionText = liveSelectionText;
    }
    return browserSelectionResult(liveSelectionText || slot.selectionText);
  }

  findInPage(request) {
    const slot = this.requireLiveSlot(request);
    const text = String(request.text || "");
    if (!text) {
      slot.webContents.stopFindInPage("clearSelection");
      slot.findRequestID = 0;
      return { requestID: 0 };
    }
    const requestID = slot.webContents.findInPage(text, {
      forward: request.forward !== false,
      findNext: Boolean(request.findNext),
      matchCase: Boolean(request.matchCase),
    });
    slot.findRequestID = requestID;
    return { requestID };
  }

  stopFindInPage(request) {
    const slot = this.getSlot(request);
    if (!slot?.webContents || slot.webContents.isDestroyed()) {
      return { ok: true };
    }
    slot.webContents.stopFindInPage("clearSelection");
    slot.findRequestID = 0;
    return { ok: true };
  }

  getZoom(request) {
    const slot = this.requireLiveSlot(request);
    return browserZoomResult(slot.webContents.getZoomFactor());
  }

  zoom(request) {
    const slot = this.requireLiveSlot(request);
    const action = String(request.action || "");
    const current = slot.webContents.getZoomFactor();
    let target = 1;
    if (action === "in") {
      target = browserZoomFactors.find((factor) => factor > current + 0.001) || browserZoomFactors.at(-1);
    } else if (action === "out") {
      target = browserZoomFactors.findLast((factor) => factor < current - 0.001) || browserZoomFactors[0];
    } else if (action !== "reset") {
      throw new Error("browser zoom action is invalid");
    }
    slot.webContents.setZoomFactor(target);
    return browserZoomResult(target);
  }

  print(request) {
    const slot = this.requireLiveSlot(request);
    return new Promise((resolve) => {
      slot.webContents.print({ printBackground: true, usePrinterDefaultPageSize: true }, (success, failureReason) => {
        const reason = String(failureReason || "");
        resolve({
          ok: Boolean(success),
          canceled: !success && /cancel/i.test(reason),
          reason,
        });
      });
    });
  }

  noteSelection(webContents, payload) {
    for (const slot of this.slots.values()) {
      if (slot.disposed || slot.webContents !== webContents) {
        continue;
      }
      slot.selectionText = normalizeSelectionText(payload?.selectionText);
      return {
        selected: Boolean(slot.selectionText),
        selectionText: slot.selectionText,
        sessionID: slot.sessionID,
        tabID: slot.tabID,
      };
    }
    return null;
  }

  contextForWebContents(webContents) {
    const slot = this.slotForWebContents(webContents);
    return slot ? browserCredentialContext(slot) : null;
  }

  discardCredentialUserGesture(webContents) {
    const slot = this.slotForWebContents(webContents);
    if (slot) slot.credentialUserGestureAt = 0;
  }

  consumeCredentialUserGesture(webContents) {
    const slot = this.slotForWebContents(webContents);
    if (!slot) return false;
    const createdAt = slot.credentialUserGestureAt;
    slot.credentialUserGestureAt = 0;
    return slot.automatedInputDepth === 0 && createdAt > 0 && Date.now() - createdAt <= credentialUserGestureTTLMS;
  }

  slotForWebContents(webContents) {
    for (const slot of this.slots.values()) {
      if (!slot.disposed && slot.webContents === webContents) return slot;
    }
    return null;
  }

  credentialContext(request) {
    return browserCredentialContext(this.requireLiveSlot(request));
  }

  credentialContextIfLive(request) {
    const slot = this.getSlot(request);
    if (!slot || slot.disposed || !slot.webContents || slot.webContents.isDestroyed()) {
      return null;
    }
    return browserCredentialContext(slot);
  }

  sendCredentialMessage(request, channel, payload) {
    const slot = this.requireLiveSlot(request);
    if (!slot.webContents || slot.webContents.isDestroyed()) {
      throw new Error("browser webview target not found");
    }
    slot.webContents.send(channel, payload);
  }

  async screenshot(request) {
    if (request.fullPage) throw new Error("Full-page screenshots are not supported. Capture the viewport and scroll for more content.");
    if (request.frameID) throw new Error('Screenshots use the window viewport. Omit frameID and use clip for a region.');
    const slot = this.requireLiveSlot(request);
    const { viewport, dataBase64, observationID, x, y } = await withPopupFocus(slot, renew => this.runCommand(slot, async () => {
      let succeeded = false;
      const automation = this.createAutomation(slot, "screenshot");
      const releaseAwake = acquireBrowserCaptureAwake(slot.webContents);
      try {
        renew();
        const prepared = await interruptible(() => this.noteAutomationStart(slot, automation));
        checkCancellation();
        if (prepared === false) {
          throw Object.assign(new Error("browser_screenshot_prepare_failed: screenshot preparation was rejected"), {code: 'browser_screenshot_prepare_failed'});
        }
        const viewport = await viewportMetrics(slot);
        const region = screenshotRegion(request.clip, viewport, slot.webContents);
        const result = {
          viewport, x: region.x, y: region.y,
          ...await evaluateJSON(slot, observationScript()),
          dataBase64: await captureScreenshot(slot, region.rect),
        };
        succeeded = true;
        return result;
      } finally {
        try { await this.noteAutomationEnd(slot, automation, succeeded); }
        finally { releaseAwake(); }
      }
    }));
    const buffer = Buffer.from(dataBase64, "base64");
    const size = imageSize(buffer);
    return {
      tab: snapshot(slot),
      windowID: slot.windowID || '',
      mime: "image/png",
      dataBase64,
      size: buffer.length,
      width: size.width,
      height: size.height,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
      deviceScaleFactor: viewport.deviceScaleFactor,
      // The native bitmap can be clipped to the host surface even when the
      // page's layout viewport is larger. Map only the captured pixels to CSS.
      captureBounds: {
        x, y,
        width: Math.min(viewport.width - x, size.width / viewport.deviceScaleFactor),
        height: Math.min(viewport.height - y, size.height / viewport.deviceScaleFactor),
      },
      capturedAt: new Date().toISOString(),
      observationID,
    };
  }

  async dialog(request) {
    const slot = this.requireLiveSlot(request);
    // Deliberately bypass input/command queues: the renderer may be suspended.
    checkCancellation();
    if (request.action === 'inspect') {
      return {tab:snapshot(slot), action:'dialog', result:{windowID:slot.windowID || '', dialog:slot.dialogs?.read() || null}};
    }
    if (request.action !== 'respond') throw new Error('invalid browser dialog action');
    if (!slot.dialogs) throw Object.assign(new Error('browser dialog expired'), {code:'browser_dialog_expired'});
    return {tab:snapshot(slot), action:'dialog', result:slot.dialogs.respond(request)};
  }

  async click(request) {
    const slot = this.requireLiveSlot(request);
    normalizeClickMethod(request.method);
    clickOptions(request);
    return this.runInputCommand(slot, async trackPopup => {
      let lifecycleStarted = false;
      let succeeded = false;
      const automation = this.createAutomation(slot, "click");
      try {
        lifecycleStarted = true;
        const prepared = await this.noteAutomationStart(slot, automation);
        if (prepared === false) {
          throw new Error("browser_webview_not_ready: click focus preparation failed");
        }
        const page = await frameContext(slot, request.frameID);
        const target = await performClick(page, {...request, requireObservation:true}, !slot.popupWindow);
        trackPopup(page, target);
        Object.assign(target, {windowID:slot.windowID || '', frameID:request.frameID || ''});
        this.noteUpdated(slot);
        if (!request.frameID) this.noteCursor(slot, "click", target);
        succeeded = true;
        return { tab: snapshot(slot), action: "click", result: target };
      } finally {
        if (lifecycleStarted) {
          await this.noteAutomationEnd(slot, automation, succeeded);
        }
      }
    });
  }

  async drag(request) {
    const options=validateDrag(request),slot=this.requireLiveSlot(request);
    return this.runInputCommand(slot,async()=>{
      let succeeded=false;
      const automation=this.createAutomation(slot,'drag');
      try {
        if(await this.noteAutomationStart(slot,automation)===false) throw new Error('browser_webview_not_ready: drag surface preparation failed');
        const result=await performDrag(await frameContext(slot,request.frameID),request,options);
        Object.assign(result,{windowID:slot.windowID || '',frameID:request.frameID || ''});
        this.noteUpdated(slot);succeeded=true;
        return {tab:snapshot(slot),action:'drag',result};
      } finally {await this.noteAutomationEnd(slot,automation,succeeded);}
    });
  }

  async type(request) {
    const slot = this.requireLiveSlot(request);
    if (!String(request.text || "") && !request.clear) {
      throw new Error("text is required");
    }
    return this.runInputCommand(slot, async () => {
      let succeeded = false;
      const automation = this.createAutomation(slot, "type");
      automation.needsHostFocus = targetsSubframe(slot.webContents, request.frameID);
      try {
        const prepared = await this.noteAutomationStart(slot, automation);
        if (prepared === false) throw new Error('browser_webview_not_ready: input focus preparation failed');
        const page = await frameContext(slot, request.frameID);
        const expectation = await evaluateJSON(page, typePrepareScript(request));
        markInputDispatched();
        try {
          if (expectation.isContentEditable) {
            // CDP Input.insertText can edit the focused host control instead
            // of a background guest. Target the webContents directly here.
            const insert = automation.needsHostFocus || slot.popupWindow ? undefined : text =>
              withTimeout(slot.webContents.insertText(text), cdpCommandTimeoutMS, 'insertText timed out');
            await performContentEditableInput(page, request, expectation, insert);
          } else await evaluateJSON(page, typeTargetInputScript(request, expectation));
        } catch (error) {
          if (!error?.code && String(error?.message || "").includes("input outcome unknown after typing")) {
            error.code = "browser_action_outcome_unknown";
          }
          throw error;
        }
        let typed;
        try {
          if (request.commit) await evaluateJSON(page, typeCommitScript(request, expectation));
          typed = await evaluateJSON(page, typeResultScript(request, "target", expectation));
        } catch (error) {
          if (!error?.code && !String(error?.message || "").includes("did not produce the expected value")) {
            throw Object.assign(
              new Error("input outcome unknown after typing; observe before retrying: " + String(error?.message || "")),
              { code: "browser_action_outcome_unknown" },
            );
          }
          throw error;
        }
        if (!typed.matchesExpected) {
          throw new Error("browser input did not produce the expected value");
        }
        delete typed.matchesExpected;
        Object.assign(typed, {delivered:true, effect:"unverified", committed:Boolean(request.commit)});
        this.noteUpdated(slot);
        if (!request.frameID) this.noteCursor(slot, "type", typed);
        succeeded = true;
        return { tab: snapshot(slot), action: "type", result: typed };
      } finally {
        await this.noteAutomationEnd(slot, automation, succeeded);
      }
    });
  }

  async select(request) {
    const slot = this.requireLiveSlot(request);
    if (!request.selector) throw new Error("selector is required");
    selectInput(request);
    return this.runInputCommand(slot, async () => {
      let succeeded = false;
      const automation = this.createAutomation(slot, "select");
      try {
        const prepared = await this.noteAutomationStart(slot, automation);
        if (prepared === false) throw new Error('browser_webview_not_ready: select focus preparation failed');
        const page = await frameContext(slot, request.frameID);
        markInputDispatched();
        const result = await evaluateJSON(page, selectScript(request));
        this.noteUpdated(slot);
        succeeded = true;
        return {tab:snapshot(slot), action:"select", result};
      } finally {
        await this.noteAutomationEnd(slot, automation, succeeded);
      }
    });
  }

  async upload(request) {
    if (!request._fileAuthorized) throw new Error('upload files must be authorized by Core');
    const slot=this.requireLiveSlot(request);
    return this.runInputCommand(slot,async()=>{
      let succeeded=false;
      const automation=this.createAutomation(slot,'upload');
      await this.noteAutomationStart(slot,automation);
      try {
        await this.ensureDebugger(slot);
        const result=await uploadFiles(slot,request);
        succeeded=true;
        return {tab:snapshot(slot),action:'upload',result};
      } finally {await this.noteAutomationEnd(slot,automation,succeeded);}
    });
  }

  download(request) {
    return this.downloads.operate({...request,sessionID:normalizeSessionID(request.sessionID)});
  }

  async scroll(request) {
    const slot = this.requireLiveSlot(request);
    const {readText = false, skipOverlap = false} = request;
    if (typeof readText !== 'boolean') throw new Error('invalid readText');
    if (typeof skipOverlap !== 'boolean' || (skipOverlap && !readText)) throw new Error('skipOverlap requires readText');
    const options = textReadOptions(request, readText);
    if (!Number(request.deltaX) && !Number(request.deltaY)) {
      request.deltaY = 600;
    }
    options.skipOverlap = skipOverlap && request.deltaY > 0 && !request.deltaX;
    return this.runInputCommand(slot, async () => {
      let succeeded = false;
      const automation = this.createAutomation(slot, "scroll");
      await this.noteAutomationStart(slot, automation);
      try {
        const page = await frameContext(slot, request.frameID);
        const target = await evaluateJSON(page, scrollTargetScript(request));
        markInputDispatched();
        const result = await waitForScrollResult(page, request, target, readText ? options : null);
        this.noteUpdated(slot);
        if (!request.frameID) this.noteCursor(slot, "scroll", result);
        succeeded = true;
        return { tab: snapshot(slot), action: "scroll", result };
      } finally {
        await this.noteAutomationEnd(slot, automation, succeeded);
      }
    });
  }

  async pressKey(request) {
    const definitions = keyDefinitions(request);
    const slot = this.requireLiveSlot(request);
    return this.runInputCommand(slot, async trackPopup => {
      let succeeded = false;
      const automation = this.createAutomation(slot, 'press-key');
      // Direct events reach the main widget. Subframes still need CDP routing.
      automation.needsHostFocus = targetsSubframe(slot.webContents, request.frameID);
      try {
        const prepared = await this.noteAutomationStart(slot, automation);
        if (prepared === false) throw new Error('browser_webview_not_ready: keyboard focus preparation failed');
        const page = await frameContext(slot, request.frameID);
        const result = await pressKey(page, request, definitions, {
          trackPopup: !slot.popupWindow,
          direct: !slot.popupWindow && !automation.needsHostFocus,
        });
        trackPopup(page, result, definitions.at(-1).code === 'Escape');
        succeeded = true;
        return {tab: snapshot(slot), action: 'press-key', result};
      } finally {
        await this.noteAutomationEnd(slot, automation, succeeded);
      }
    });
  }

  async hover(request) {
    const slot = this.requireLiveSlot(request);
    if (!request.selector && (!Number.isFinite(request.x) || !Number.isFinite(request.y))) throw new Error('selector or x/y required for hover');
    return this.runInputCommand(slot, async trackPopup => {
      let succeeded = false;
      const automation = this.createAutomation(slot, 'hover');
      try {
        const prepared = await this.noteAutomationStart(slot, automation);
        if (prepared === false) throw new Error('browser_webview_not_ready: hover surface preparation failed');
        const page = await frameContext(slot, request.frameID);
        const result = await performHover(page, {...request, requireObservation:true}, !slot.popupWindow);
        trackPopup(page, result);
        Object.assign(result, {windowID:slot.windowID || '', frameID:request.frameID || ''});
        if (!request.frameID) this.noteCursor(slot, 'hover', result);
        succeeded = true;
        return {tab:snapshot(slot), action:'hover', result};
      } finally {
        await this.noteAutomationEnd(slot, automation, succeeded);
      }
    });
  }

  async wait(request) {
    const options = validateWait(request);
    const slot = this.requireLiveSlot(request);
    const newTarget = ['newTab', 'newWindow'].includes(options.condition);
    const script = waitConditionScript(options);
    const result = await withPopupFocus(slot, renew => {
      const read = async () => {
        this.requireLiveSlot(request);
        renew();
        if (newTarget) return this.newTargetResult(slot, request, options);
        if (request.frameID && !options.selector?.startsWith('pudding-ref:')) {
          const result = await evaluateFrameWait(slot, request.frameID, script);
          return {...JSON.parse(result.value), frameID:result.frameID, windowID:slot.windowID || ''};
        }
        return evaluateJSON(await frameContext(slot, request.frameID), script);
      };
      const wait = () => waitForCondition(slot, options, operation => this.runCommand(slot, operation), read);
      return slot.runtime ? slot.runtime.run(wait) : wait();
    });
    return {tab: snapshot(slot), action: 'wait', result};
  }

  listTabs(request) {
    const sessionID = normalizeSessionID(request.sessionID);
    return {
      tabs: Array.from(this.slots.values())
        .filter((slot) => slotBelongsToSession(slot, sessionID))
        .map(snapshot),
      processMode: "webview",
    };
  }

  newTargetResult(slot, request, options) {
    const known = new Set(options.knownIDs);
    let targets;
    if (options.condition === 'newWindow') {
      targets = this.listWindows(slot)
        .filter(target => !known.has(target.windowID) && (!request.windowID || target.parentWindowID === request.windowID))
        .map(target => ({...target, tabID:slot.tabID}));
    } else {
      targets = Array.from(this.slots.values())
        .filter(target => target.sessionID === slot.sessionID && target.openerTabID === slot.tabID &&
          (!request.windowID || target.openerWindowID === request.windowID) && !known.has(target.tabID) &&
          !target.disposed && target.webContents && !target.webContents.isDestroyed())
        .map(target => ({tabID:target.tabID, url:target.webContents.getURL(), title:target.webContents.getTitle()}));
    }
    if (options.url !== undefined) targets = targets.filter(target => target.url === options.url);
    // Return every match: callers must explicitly choose when one action opens
    // multiple windows, rather than accidentally acting on the first one.
    return {matched:targets.length > 0, condition:options.condition, targets};
  }

  async closeSession(request) {
    const sessionID = normalizeSessionID(request.sessionID);
    const closedTabIDs = [];
    for (const slot of Array.from(this.slots.values())) {
      if (!slotBelongsToSession(slot, sessionID)) continue;
      try {
        await this.closeTab({sessionID, tabID: slot.tabID});
      } catch (error) {
        // A veto stops the batch. Core must forget only the tabs already closed.
        if (closedTabIDs.length) error.closedTabIDs = closedTabIDs;
        throw error;
      }
      closedTabIDs.push(slot.tabID);
    }
  }

  // Session disposal is unconditional, unlike a user or tool close.
  releaseSession(request) {
    const sessionID = normalizeSessionID(request.sessionID);
    for (const slot of Array.from(this.slots.values())) {
      if (!slotBelongsToSession(slot, sessionID)) {
        continue;
      }
      const lost = lostSnapshot(slot);
      this.destroySlot(slot);
      this.onUpdate(lost);
    }
  }

  async revokeFileAccess(request) {
    const sessionID = normalizeSessionID(request.sessionID);
    const closedTabIDs = [];
    const slots = [...this.slots.values(), ...this.popupTargets.values()].filter((slot) => slotBelongsToSession(slot, sessionID));
    const grants = slots.map(slot => ({slot, hadFileGrant:slot.fileRoots.length > 0}));
    const decisions = grants.map(({slot, hadFileGrant}) => this.runCommand(slot, async () => {
      let currentURL = String(slot.committedURL || slot.displayURL || "").trim();
      let metadataFailed = false;
      if (slot.webContents && !slot.webContents.isDestroyed()) {
        try {
          const metadata = await evaluateJSON(slot, `(() => JSON.stringify({url: String(location.href || "")}))()`);
          currentURL = String(metadata.url || currentURL).trim();
        } catch {
          metadataFailed = true;
        }
      }
      if (!slot.parentSlot) slot.fileRoots = [];
      return { slot, close: isFileURL(currentURL) || (hadFileGrant && metadataFailed) };
    }, {allowDialog:true}));
    for (const { slot, close } of await Promise.all(decisions)) {
      if (slot.popupWindow) {
        if (close) this.destroySlot(slot);
        continue;
      }
      if (!close || this.slots.get(slot.key) !== slot) {
        continue;
      }
      const lost = lostSnapshot(slot);
      closedTabIDs.push(slot.tabID);
      this.destroySlot(slot);
      this.onUpdate(lost);
    }
    return { closedTabIDs };
  }

  async closeTab(request) {
    const slot = this.getSlot(request);
    if (!slot) return lostSnapshotFromRequest(request);
    if (slot.closing) return slot.closing;
    slot.closing = Promise.resolve().then(async () => {
      // Closing the owner destroys its popup windows, including their drafts.
      if (!slot.parentSlot) {
        for (const popup of this.listWindows(slot).reverse()) {
          await this.closeTab({sessionID: slot.sessionID, tabID: slot.tabID, windowID: popup.windowID});
        }
      }
      return this.closePage(slot);
    });
    try { return await slot.closing; }
    finally { slot.closing = null; }
  }

  closePage(slot) {
    const contents = slot.webContents;
    // Keep both the slot and its renderer mounted until native beforeunload
    // either accepts closing or the user elects to stay on this exact page.
    return new Promise((resolve, reject) => {
      checkCancellation();
      let confirmationError;
      const cleanup = () => {
        contents?.off("destroyed", closed);
        contents?.off("will-prevent-unload", prevented);
        contents?.off("-before-unload-fired", beforeUnloadFired);
      };
      const closed = () => {
        cleanup();
        if (slot.popupWindow) {
          this.destroySlot(slot);
          resolve({windowID:slot.windowID, closed:true});
          return;
        }
        const lost = lostSnapshot(slot);
        this.destroySlot(slot);
        this.onUpdate(lost);
        resolve(lost);
      };
      const prevented = (event) => {
        try {
          if (this.confirmLeave(contents)) event.preventDefault();
        } catch (error) { confirmationError = error; }
      };
      const beforeUnloadFired = (event, proceed) => {
        // Electron's web-contents.ts deliberately excludes webview guests
        // from the default veto handler. Honor Chromium's actual decision here
        // before CloseContents destroys the guest (not in will-prevent-unload).
        // https://github.com/electron/electron/blob/v44.4.5/lib/browser/api/web-contents.ts
        if (!proceed) {
          event.preventDefault();
          cleanup();
          reject(confirmationError || Object.assign(new Error("browser tab close cancelled"), { code: "browser_close_cancelled" }));
        }
      };
      if (!contents || contents.isDestroyed()) { closed(); return; }
      contents.once("destroyed", closed);
      contents.on("will-prevent-unload", prevented);
      contents.on("-before-unload-fired", beforeUnloadFired);
      try {
        // Explicitly closing a tab/window dismisses its current page dialog.
        // Otherwise Chromium waits for that modal before it can run beforeunload.
        const pending = slot.dialogs?.read();
        if (pending) slot.dialogs.respond({dialogID:pending.dialogID, accept:false});
        slot.interactions?.cancel();
        markInputDispatched();
        contents.close({ waitForBeforeUnload: true });
      }
      catch (error) { cleanup(); reject(error); }
    });
  }

  discardOpen(request) {
    const slot = this.slots.get(slotKey(request));
    if (!slot || !request.openID || slot.openID !== request.openID) return { discarded: false };
    // Roll back a rejected open, not an ordinary user close. Match and destroy
    // synchronously so a new open reusing this ID can never be removed.
    const lost = lostSnapshot(slot);
    this.destroySlot(slot);
    this.onUpdate(lost);
    return { discarded: true };
  }

  closeAll() {
    this.permissions.close();
    this.downloads.close();
    for (const slot of Array.from(this.slots.values())) {
      this.destroySlot(slot);
    }
    for (const window of this.popupWindows) {
      if (!window.isDestroyed()) {
        window.destroy();
      }
    }
    this.popupWindows.clear();
    this.webAuthn.close();
  }

  destroySlot(slot) {
    if(slot.disposed) return;
    slot.disposed = true;
    slot.runtime?.close();
    slot.recoveryPrompt?.abort();
    cancelNavigationSettlement(slot);
    if (slot.popupWindow) {
      this.popupTargets.delete(slot.windowID);
      if (!slot.popupWindow.isDestroyed()) slot.popupWindow.destroy();
      return;
    }
    for (const popup of this.popupTargets.values()) if (popup.parentSlot === slot) this.destroySlot(popup);
    this.slots.delete(slot.key);
    clearInterval(slot.webviewRequestTimer);
    slot.webviewRequestTimer = null;
    cancelNavigationSettlement(slot);
    rejectWebviewWaiters(slot, new Error("browser tab closed"));
    rejectNavigationWaiter(slot, new Error("browser tab closed"));
    if (slot.webContents && !slot.webContents.isDestroyed()) {
      detachDebugger(slot);
      slot.webContents.destroy();
    }
  }

  async registerWebContents(request, webContents) {
    if (!webContents || webContents.isDestroyed()) {
      throw new Error("browser webview target not found");
    }
    if(this.authReset.resetting) {webContents.destroy();this.authReset.guard();}
    const key = slotKey(request);
    const sessionID = normalizeSessionID(request.sessionID);
    const tabID = normalizeTabID(request.tabID);
    const existing = this.slots.get(key);
    if (!existing || existing.disposed) {
      throw new Error("stale browser webview registration");
    }
    acceptTrustedFileRoots(existing, request);
    const requestID = String(request.requestID || "");
    if (!existing.webContents && existing.webviewRequestID && requestID !== existing.webviewRequestID) {
      throw new Error("stale browser webview registration");
    }
    if (existing?.webContents === webContents) {
      await this.ensureDebugger(existing);
      clearInterval(existing.webviewRequestTimer);
      existing.webviewRequestTimer = null;
      resolveWebviewWaiters(existing);
      return snapshot(existing);
    }
    const previousURL = existing?.displayURL || "";
    const previousCreatedAt = existing?.createdAt;
    if (existing.webContents && !existing.webContents.isDestroyed()) {
      throw new Error("browser webview already registered");
    }
    // The pending slot owns the latest desired URL. A delayed renderer
    // registration must not restore the stale URL from its event payload.
    const candidatePreviousURL = browserURLIsBlank(previousURL) ? "" : normalizeURL(previousURL, existing.fileRoots);
    const candidateRequestURL = normalizeURL(request.url, existing.fileRoots) || String(request.url || "").trim();
    const targetURL = candidatePreviousURL || candidateRequestURL || "about:blank";
    const now = new Date().toISOString();
    const slot = existing;
    const initialUserNavigation = isUserNavigationPending(slot);
    Object.assign(slot, {
      key,
      sessionID,
      tabID,
      webContents,
      disposed: false,
      createdAt: previousCreatedAt || normalizeTimestamp(request.createdAt) || now,
      updatedAt: now,
      displayURL: targetURL,
      displayTitle: "",
      committedURL: "",
      committedTitle: "",
      faviconURL: "",
      faviconSourceURL: "",
      faviconResolveID: 0,
      faviconStale: false,
      navigationError: null,
      loading: !browserURLIsBlank(targetURL),
      startedUserNavigationGeneration: undefined,
      pendingHistoryVisit: false,
      cdpAttached: false,
      cdpReady: null,
      mainFrameID: "",
      mainFrameLoaderID: "",
      navigationSettlementTimer: null,
      selectionText: "",
      automatedInputDepth: 0,
      credentialUserGestureAt: 0,
      findRequestID: 0,
    });
    this.slots.set(key, slot);
    this.bindSlotEvents(slot);
    await this.ensureDebugger(slot);
    clearInterval(slot.webviewRequestTimer);
    slot.webviewRequestTimer = null;
    const hadWaiters = slot.webviewWaiters.size > 0;
    resolveWebviewWaiters(slot);
    if (!hadWaiters && targetURL && !browserURLIsBlank(targetURL) && !sameNormalizedURL(targetURL, slot.committedURL, slot.fileRoots)) {
      if (initialUserNavigation) {
        const httpReferrer = takeNavigationReferrer(slot, targetURL);
        return this.startUserNavigation(slot, webContents, targetURL, () => webContents.loadURL(targetURL, { httpReferrer }));
      }
      await this.runCommand(slot, () => this.navigate(slot, targetURL));
    }
    await this.waitForNavigationHistory(slot, Date.now() + navigationTimeoutMS);
    await this.syncInitialPageMetadata(slot).catch(() => undefined);
    this.noteUpdated(slot);
    return snapshot(slot);
  }

  getSlot(request) {
    if (request.windowID) {
      const popup = this.popupTargets.get(request.windowID);
      if (!popup || popup.disposed || popup.parentSlot.key !== slotKey(request)) throw new Error('browser popup not found or closed');
      return popup;
    }
    return this.slots.get(slotKey(request)) || null;
  }

  getTab(request) {
    const slot = this.getSlot(request);
    return slot ? snapshot(slot) : null;
  }

  async showNavigationError(request, error) {
    const slot = this.getSlot(request);
    if (!slot) return null;
    // An inert native history entry, not a second UI history stack or a file
    // grant. Forward must never open a previously missing, unapproved file.
    const url = errorPagePrefix + encodeURIComponent(JSON.stringify({ url: request.url, ...error }));
    await this.requireWebContents(slot);
    await this.runCommand(slot, () => this.navigate(slot, url));
    return snapshot(slot);
  }

  requireLiveSlot(request) {
    const slot = this.getSlot(request);
    if (!slot) {
      throw new Error("browser tab not found");
    }
    if (!slot.webContents || slot.webContents.isDestroyed()) {
      throw new Error("browser tab destroyed");
    }
    slot.runtime?.guard();
    return slot;
  }

  ensureSlot(request) {
    this.authReset.guard();
    const key = slotKey(request);
    const existing = this.slots.get(key);
    if (existing) {
      acceptTrustedFileRoots(existing, request);
      const requestURL = normalizeURL(request.url, existing.fileRoots);
      if (!existing.webContents && requestURL) {
        existing.displayURL = requestURL;
      }
      return existing;
    }
    const sessionID = normalizeSessionID(request.sessionID);
    this.assertSlotCapacity(sessionID);
    const now = new Date().toISOString();
    const fileRoots = trustedFileRoots(request);
    const slot = {
      key,
      sessionID,
      tabID: normalizeTabID(request.tabID),
      webContents: null,
      disposed: false,
      version: 0,
      createdAt: normalizeTimestamp(request.createdAt) || now,
      updatedAt: now,
      displayURL: normalizeURL(request.url, fileRoots) || "about:blank",
      displayTitle: "",
      committedURL: "",
      committedTitle: "",
      faviconURL: "",
      faviconSourceURL: "",
      faviconResolveID: 0,
      faviconStale: false,
      fileRoots,
      navigationError: null,
      loading: false,
      pendingHistoryVisit: false,
      webviewWaiters: new Set(),
      webviewRequestID: "",
      webviewRequestTimer: null,
      cdpAttached: false,
      cdpReady: null,
      commandQueue: Promise.resolve(),
      inputQueue: Promise.resolve(),
      mainFrameID: "",
      mainFrameLoaderID: "",
      navigationSettlementTimer: null,
      selectionText: "",
      automatedInputDepth: 0,
      credentialUserGestureAt: 0,
      findRequestID: 0,
      navigationGeneration: 0,
      navigationWaiter: null,
      mainFrameLoadWaiter: null,
      historyIndex: 0,
      historyEntries: [],
      activateOnCreate: request.activate !== false,
      pendingOpenNavigation: null,
    };
    slot.sendCDP = (method, params, options) => this.sendCDP(slot, method, params, options);
    this.slots.set(key, slot);
    this.requestWebview(slot);
    return slot;
  }

  assertSlotCapacity(sessionID) {
    if (this.slots.size >= tabLimits.total) {
      throw new Error("browser tab limit reached");
    }
    let sessionTabs = 0;
    for (const slot of this.slots.values()) {
      if (slotBelongsToSession(slot, sessionID)) {
        sessionTabs += 1;
      }
    }
    if (sessionTabs >= tabLimits.perSession) {
      throw new Error("browser tab limit reached");
    }
  }

  requestWebview(slot) {
    if (slot.webContents || slot.disposed) {
      return;
    }
    if (!slot.webviewRequestID) {
      slot.webviewRequestID = `webview_${crypto.randomUUID().replaceAll("-", "")}`;
    }
    if (!slot.webviewRequestTimer) {
      const announce = () => {
        if (slot.webContents || slot.disposed) {
          clearInterval(slot.webviewRequestTimer);
          slot.webviewRequestTimer = null;
          return;
        }
        this.onWebviewRequired({
          requestID: slot.webviewRequestID,
          sessionID: slot.sessionID,
          tabID: slot.tabID,
          url: slot.displayURL || "about:blank",
          createdAt: slot.createdAt,
        });
      };
      queueMicrotask(announce);
      slot.webviewRequestTimer = setInterval(announce, 500);
      slot.webviewRequestTimer.unref?.();
    }
  }

  async requireWebContents(slot) {
    if (slot.popupWindow && (slot.disposed || slot.webContents.isDestroyed())) throw new Error('browser popup not found or closed');
    if (slot.webContents && !slot.webContents.isDestroyed()) {
      return slot.webContents;
    }
    this.requestWebview(slot);
    await waitForWebview(slot);
    if (!slot.webContents || slot.webContents.isDestroyed()) {
      throw new Error("browser_webview_not_ready");
    }
    return slot.webContents;
  }

  async ensureDebugger(slot) {
    await this.requireWebContents(slot);
    checkCancellation();slot.runtime?.guard();
    if (slot.cdpAttached && slot.webContents.debugger.isAttached()) {
      return;
    }
    if (!slot.cdpReady) {
      const contents=slot.webContents,generation=slot.runtime?.generation;
      const lease=slot.runtime?.lease();
      const setup=async () => {
        const native=contents.debugger;
        const debug={
          isAttached:()=>native.isAttached(),
          attach:version=>{checkCancellation();lease?.guard();native.attach(version);},
          sendCommand:async(...args)=>{
            checkCancellation();lease?.guard();
            const result=await native.sendCommand(...args);
            checkCancellation();lease?.guard();
            return result;
          },
        };
        if (slot.popupWindow) {
          if (!debug.isAttached()) debug.attach('1.3');
          await withTimeout(Promise.all([debug.sendCommand('Page.enable'), debug.sendCommand('Runtime.enable'), debug.sendCommand('Network.enable', {maxTotalBufferSize: 0, maxResourceBufferSize: 0})]), cdpCommandTimeoutMS, 'popup debugger setup timed out');
          lease.guard();
          await withTimeout(this.webAuthn.bind(slot.webContents).setupFrames(),cdpCommandTimeoutMS,'popup authentication tracking setup timed out');
          // Frame tracking uses the native debugger. Its final reply can outlive this attachment.
          lease.guard();
          slot.cdpAttached = true;
          return;
        }
        try {
          if (!debug.isAttached()) {
            debug.attach("1.3");
          }
          await withTimeout(debug.sendCommand("Page.enable"), cdpCommandTimeoutMS, "Page.enable timed out");
          await withTimeout(debug.sendCommand('Network.enable', {maxTotalBufferSize: 0, maxResourceBufferSize: 0}), cdpCommandTimeoutMS, 'Network.enable timed out');
          await withTimeout(debug.sendCommand("Runtime.enable"), cdpCommandTimeoutMS, "Runtime.enable timed out");
          await withTimeout(this.webAuthn.bind(slot.webContents).setupFrames(),cdpCommandTimeoutMS,'authentication tracking setup timed out');
          await withTimeout(
            debug.sendCommand("Runtime.addBinding", { name: selectionBindingName }),
            cdpCommandTimeoutMS,
            "selection binding install timed out",
          );
          const selectionTracker = selectionTrackerScript();
          await withTimeout(
            debug.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: selectionTracker }),
            cdpCommandTimeoutMS,
            "selection tracker install timed out",
          );
          await withTimeout(
            debug.sendCommand("Runtime.evaluate", { expression: selectionTracker }),
            cdpCommandTimeoutMS,
            "selection tracker activation timed out",
          );
          const frameTree = await withTimeout(debug.sendCommand("Page.getFrameTree"), cdpCommandTimeoutMS, "Page.getFrameTree timed out");
          slot.mainFrameID = String(frameTree?.frameTree?.frame?.id || "");
          slot.mainFrameLoaderID = String(frameTree?.frameTree?.frame?.loaderId || "");
          const frameURL = cdpFrameURL(frameTree?.frameTree?.frame);
          slot.committedURL = normalizeURL(frameURL, slot.fileRoots);
          if (frameURL && !slot.committedURL) {
            throw navigationNotAllowedError(frameURL);
          }
          if (browserURLIsBlank(slot.displayURL) && slot.committedURL) {
            slot.displayURL = slot.committedURL;
          }
          slot.cdpAttached = true;
        } catch (error) {
          if(slot.webContents===contents && slot.runtime?.generation===generation) detachDebugger(slot);
          throw error;
        }
      };
      const pending=(slot.runtime ? slot.runtime.run(setup) : Promise.resolve().then(setup)).finally(() => {
        if(slot.cdpReady===pending) slot.cdpReady = null;
      });
      slot.cdpReady=pending;
    }
    return slot.cdpReady;
  }

  sendCDP(slot, method, params, options = {}) {
    const execute = async () => {
      checkCancellation();
      const release = (method === 'Input.dispatchMouseEvent' && params?.type === 'mouseReleased') || (method === 'Input.dispatchKeyEvent' && params?.type === 'keyUp') || (method === 'Input.dispatchDragEvent' && params?.type === 'dragCancel');
      if (!release) (slot.interactions || slot.dialogs)?.guard();
      await this.ensureDebugger(slot);
      checkCancellation();
      if ((method === 'Input.dispatchMouseEvent' && params?.type === 'mousePressed') ||
          (method === 'Input.dispatchKeyEvent' && ['keyDown', 'rawKeyDown'].includes(params?.type)) ||
          ['Page.navigate', 'Page.navigateToHistoryEntry', 'Page.reload'].includes(method)) markInputDispatched();
      options.onDispatch?.();
      return withTimeout(
        slot.webContents.debugger.sendCommand(method, params || {}, options.sessionID || undefined),
        cdpCommandTimeoutMS,
        `${method} timed out`,
      );
    };
    return execute();
  }

  runCommand(slot, operation, {allowDialog = false} = {}) {
    const execute = async () => {
      checkCancellation();
      if(slot.runtime?.needsReset) {
        const generation=slot.runtime.generation;
        await this.ensureDebugger(slot);
        const frames=(slot.webContents.mainFrame?.framesInSubtree || []).filter(frame=>!frame.detached && !frame.isDestroyed());
        await withTimeout(Promise.all(frames.map(frame=>frame.executeJavaScript(resetTargetsScript))),cdpCommandTimeoutMS,'browser observation reset timed out');
        checkCancellation();
        if(slot.runtime.generation===generation) slot.runtime.needsReset=false;
      }
      return allowDialog ? operation() : interruptOnDialog(slot.interactions || slot.dialogs, operation);
    };
    const previous=slot.commandQueue;
    const queued=()=>previous.then(execute,execute);
    const result = slot.runtime ? slot.runtime.run(queued) : queued();
    slot.commandQueue = result.catch(() => undefined);
    return result;
  }

  runInputCommand(slot, operation) {
    return slot.runtime ? slot.runtime.run(()=>this.queueInputCommand(slot,operation)) : this.queueInputCommand(slot,operation);
  }

  queueInputCommand(slot, operation) {
    checkCancellation();
    const interactions = slot.interactions || slot.dialogs;
    interactions?.guard();
    let reportDialog;
    const dialogResult = new Promise((_, reject) => { reportDialog = reject; });
    const input = async () => {
      const generation=slot.runtime?.generation;
      checkCancellation();
      interactions?.guard();
      await this.ensureDebugger(slot);
      const contents = slot.webContents;
      const debug = contents.debugger;
      const releaseAwake = acquireBrowserCaptureAwake(contents);
      // The first modal can open during focus cleanup, after the action has
      // completed. Keep reporting it until this input lease fully releases.
      const unsubscribe = interactions?.subscribe(error => {
        if (['browser_dialog_open','browser_authentication_required','browser_permission_required'].includes(error?.code)) reportDialog(error);
      });
      // Only the guest's emulated focus can span actions on a menu or popover
      // that closes on window blur.
      const loaderID = slot.mainFrameLoaderID;
      const continuing = takePopupFocus(slot);
      const canKeepFocus = () => !slot.popupWindow && !slot.loading &&
        loaderID === slot.mainFrameLoaderID && !slot.credentialUserGestureAt;
      let resetFocus = Boolean(continuing), keepFocus, callbackCompletion;
      let candidate, dismissed;
      const trackPopup = (page, result, escape = false) => {
        dismissed = escape;
        const id = result.popupCandidate;
        delete result.popupCandidate;
        if (id) candidate = {page, id};
      };
      try {
        const {response, focus} = await interruptOnDialog(interactions, () => {
          callbackCompletion = (async () => {
            if (!continuing) {
              await this.sendCDP(slot, 'Emulation.setFocusEmulationEnabled', {enabled:true}, {onDispatch:() => { resetFocus = true; }});
            }
            checkCancellation();
            const response = await operation(trackPopup);
            checkCancellation();
            let focus;
            if (canKeepFocus() && !dismissed) {
              if (candidate && await checkPopupFocus(candidate, {candidate:true, previousID:continuing?.id})) {
                focus = candidate;
              } else if (continuing && ['click', 'hover', 'press-key', 'type', 'select', 'scroll'].includes(response?.action) &&
                  await checkPopupFocus(continuing, {settle:!candidate})) {
                focus = continuing;
              }
            }
            return {response, focus};
          })();
          return callbackCompletion;
        });
        checkCancellation();
        keepFocus = focus;
        return response;
      } catch (error) {
        // The model must be able to respond while the renderer is suspended.
        // Only this page must wait for its deferred focus cleanup.
        if (['browser_dialog_open','browser_authentication_required','browser_permission_required'].includes(error.code)) reportDialog(error);
        throw error;
      } finally {
        try {
          // The interrupted callback still owns its operation's finally, which
          // releases host focus. Drain it before another input can take this page.
          // Preserve the result/error already produced by interruptOnDialog.
          await callbackCompletion?.catch(() => undefined);
          if (resetFocus && generation===slot.runtime?.generation) await interactions?.waitForClose();
          // Cleanup is independent of cancellation/dialogs. Detaching the debugger
          // already clears emulation; do not resurrect a closed renderer to reset it.
          if (resetFocus && generation===slot.runtime?.generation && slot.webContents === contents && !contents.isDestroyed() && debug.isAttached()) {
            if (keepFocus && canKeepFocus()) {
              // Each input owns its renewal, even if it kept the same popup.
              deferPopupBlur(slot, {...keepFocus});
            } else {
              await resetPageFocus(slot);
            }
          }
        } finally {unsubscribe?.();releaseAwake();}
      }
    };
    const execute = async () => {
      let completion;
      try {
        return await this.runCommand(slot, () => {
          completion = slot.runtime ? slot.runtime.run(input) : input();
          // Release the tab queue on a modal so permission revocation/closing
          // remains possible while input cleanup waits for the renderer.
          return Promise.race([completion, dialogResult]);
        }, {allowDialog:true});
      } finally {
        await completion;
      }
    };
    const enqueue = () => {
      const completion = this.inputQueue.then(execute, execute);
      // A modal must not hold the global input queue. Keep its cleanup in the
      // page's queue so new input there cannot race the old focus reset.
      this.inputQueue = Promise.race([completion, dialogResult]).catch(() => undefined);
      return completion;
    };
    // Wait for this page before reserving the global queue; a queued action on
    // a suspended page must not prevent another page from receiving input.
    const result = (slot.inputQueue || Promise.resolve()).then(enqueue, enqueue);
    slot.inputQueue = result.catch(() => undefined);
    return Promise.race([result, dialogResult]);
  }

  updateFavicon(slot, candidates, options = {}) {
    const sourceURL = (Array.isArray(candidates) ? candidates : [candidates])
      .map((candidate) => normalizeURL(candidate, slot.fileRoots))
      .find(Boolean) || "";
    if (!sourceURL) {
      return false;
    }
    const provisional = options.provisional === true;
    if (slot.faviconSourceURL === sourceURL && slot.faviconURL) {
      if (normalizeResolvedFavicon(slot.faviconURL)) slot.faviconResolveID += 1;
      if (!provisional && slot.faviconStale) {
        slot.faviconStale = false;
        return true;
      }
      return false;
    }
    const retainedFavicon = !provisional && !slot.faviconStale && normalizeResolvedFavicon(slot.faviconURL);
    if (!retainedFavicon) {
      slot.faviconSourceURL = sourceURL;
      slot.faviconURL = sourceURL;
    }
    slot.faviconStale = provisional;
    const resolveID = ++slot.faviconResolveID;
    const pageURL = normalizeURL(slot.committedURL, slot.fileRoots) || normalizeURL(slot.displayURL, slot.fileRoots);
    void Promise.resolve(this.resolveFavicon({ url: sourceURL, pageURL })).catch(() => "").then((resolvedURL) => {
      if (
        this.slots.get(slot.key) !== slot ||
        slot.disposed ||
        slot.faviconResolveID !== resolveID
      ) {
        return;
      }
      const faviconURL = normalizeResolvedFavicon(resolvedURL);
      if (!faviconURL) return;
      slot.faviconSourceURL = sourceURL;
      slot.faviconURL = faviconURL;
      slot.faviconStale = false;
      this.noteUpdated(slot);
    });
    return true;
  }

  async syncInitialPageMetadata(slot) {
    const metadata = await evaluateJSON(slot, pageMetadataScript());
    if (this.slots.get(slot.key) !== slot || slot.disposed) {
      return;
    }
    const metadataURL = normalizeURL(metadata.url, slot.fileRoots);
    const currentURL = normalizeURL(slot.committedURL, slot.fileRoots) || normalizeURL(slot.displayURL, slot.fileRoots);
    if (!metadataURL || !sameNormalizedURL(metadataURL, currentURL, slot.fileRoots)) {
      return;
    }
    const title = String(metadata.title || "").trim();
    if (!slot.committedTitle && title) {
      slot.committedTitle = title;
      slot.displayTitle = title;
    }
    if (!slot.faviconURL) {
      this.updateFavicon(slot, metadata.faviconURL);
    }
  }

  async navigate(slot, url, options = {}) {
    const targetURL = normalizeURL(url, slot.fileRoots);
    if (!targetURL) {
      throw navigationNotAllowedError(url);
    }
    markSlotNavigationIntent(slot, targetURL);
    await this.runNavigation(slot, async () => {
      const result = await this.sendCDP(slot, "Page.navigate", takeNavigationParams(slot, targetURL));
      if (result?.errorText) {
        // CDP can reject before did-fail-load arrives. Publish the same native
        // error state before callers decide whether they need separate feedback.
        this.noteNavigationFailure(slot, targetURL, {
          code: String(result.errorText).replace(/^net::/, ""),
          description: String(result.errorText),
        });
        throw new Error(`browser navigation failed: ${result.errorText}`);
      }
      return result;
    }, targetURL, options);
  }

  async navigateHistory(slot, entryID, targetURL) {
    const normalizedTargetURL = normalizeURL(targetURL, slot.fileRoots);
    if (!normalizedTargetURL) {
      throw navigationNotAllowedError(targetURL);
    }
    const deadline = Date.now() + navigationTimeoutMS;
    slot.navigationError = null;
    await this.sendCDP(slot, "Page.navigateToHistoryEntry", { entryId: entryID });
    const history = await this.waitForNavigationHistory(slot, deadline, entryID);
    const entry = history.entries[history.currentIndex];
    const committedURL = normalizeURL(entry.url, slot.fileRoots);
    if (!committedURL) {
      throw navigationNotAllowedError(entry.url);
    }
    slot.committedURL = committedURL;
    slot.displayURL = committedURL;
    slot.navigationError = errorPageDetails(committedURL) || slot.navigationError;
    this.noteUpdated(slot);
  }

  async waitForNavigationHistory(slot, deadline, entryID, generation) {
    const guard = () => {
      checkCancellation();
      if (this.slots.get(slot.key) !== slot || slot.disposed) {
        throw new Error("browser tab destroyed");
      }
      if (generation !== undefined && slot.navigationGeneration !== generation) throw new Error("browser navigation superseded");
    };
    let lastError;
    while (Date.now() < deadline) {
      guard();
      try {
        const history = await this.navigationHistory(slot, {deadline, generation});
        const current = history.entries[history.currentIndex];
        if (current && (entryID === undefined || String(current.id ?? "") === String(entryID))) {
          return history;
        }
      } catch (error) {
        guard();
        lastError = error;
        // The target can be temporarily unavailable while Chromium swaps documents.
      }
      const remaining = deadline - Date.now();
      if (remaining > 0) await operationDelay(Math.min(50, remaining));
    }
    const detail = lastError instanceof Error && lastError.message ? `: ${lastError.message}` : "";
    throw new Error(`browser history navigation timed out${detail}`);
  }

  async runNavigation(slot, command, targetURL = "", {waitForLoad = false} = {}) {
    checkCancellation();
    const deadline = Date.now() + navigationTimeoutMS;
    const webContents = slot.webContents;
    const generation = ++slot.navigationGeneration;
    cancelNavigationSettlement(slot);
    rejectNavigationWaiter(slot, new Error("browser navigation superseded"));
    const committed = createNavigationWaiter(slot, generation, targetURL);
    // A command can fail before we await its commit; keep that early rejection
    // handled while the awaited promise below still propagates the failure.
    void committed.catch(() => undefined);
    const unsubscribe = subscribeCancellation(error => rejectNavigationWaiter(slot, error, generation));
    try {
      const result = await command();
      const waiter = slot.navigationWaiter;
      if (waiter?.generation === generation) {
        waiter.commandComplete = true;
        waiter.loaderID = String(result?.loaderId || "");
        if (slot.lastMainFrameNavigation) {
          resolveNavigationWaiter(
            slot,
            slot.lastMainFrameNavigation.url,
            slot.lastMainFrameNavigation.loaderID,
            slot.lastMainFrameNavigation.sameDocument,
          );
        }
      }
      await withTimeout(committed, Math.max(1, deadline - Date.now()), "browser navigation timed out");
      const loaderID = slot.mainFrameLoaderID;
      if (slot.navigationGeneration !== generation) throw new Error("browser navigation superseded");
      await this.waitForNavigationHistory(slot, deadline, undefined, generation);
      if (waitForLoad) {
        await waitForMainFrameLoad(slot, webContents, {deadline, generation, loaderID});
      }
      this.noteUpdated(slot);
    } catch (error) {
      rejectNavigationWaiter(slot, error, generation);
      throw error;
    } finally {
      unsubscribe();
    }
  }

  async navigationHistory(slot, {deadline, generation} = {}) {
    checkCancellation();
    const contents = slot.webContents;
    const remaining = deadline === undefined ? undefined : deadline - Date.now();
    if (remaining <= 0) throw new Error("browser history navigation timed out");
    let unsubscribe;
    const cancelled = new Promise((_, reject) => { unsubscribe = subscribeCancellation(reject); });
    try {
      const pending = Promise.race([this.sendCDP(slot, "Page.getNavigationHistory"), cancelled]);
      const history = remaining === undefined ? await pending
        : await withTimeout(pending, remaining, "browser history navigation timed out");
      // A cancelled or superseded read must not publish its late CDP response.
      checkCancellation();
      if (slot.disposed || slot.webContents !== contents) throw new Error("browser tab destroyed");
      if (generation !== undefined && slot.navigationGeneration !== generation) throw new Error("browser navigation superseded");
      if (deadline !== undefined && Date.now() >= deadline) throw new Error("browser history navigation timed out");
      slot.historyIndex = Number(history?.currentIndex) || 0;
      slot.historyEntries = Array.isArray(history?.entries) ? history.entries : [];
      return { currentIndex: slot.historyIndex, entries: slot.historyEntries };
    } finally {
      unsubscribe();
    }
  }

  scheduleHistoryRefresh(slot, options) {
    void this.runCommand(slot, async () => {
      if (this.slots.get(slot.key) !== slot || slot.disposed) {
        return;
      }
      await this.waitForNavigationHistory(slot, Date.now() + navigationTimeoutMS);
      if (this.slots.get(slot.key) === slot && !slot.disposed) {
        this.noteUpdated(slot, options);
      }
    }).catch(() => undefined);
  }

  noteNavigationFailure(slot, failedURL, error) {
    if (failedURL) {
      slot.displayURL = failedURL;
      slot.displayTitle = failedURL;
    }
    slot.navigationError = error;
    slot.loading = false;
    slot.pendingHistoryVisit = false;
    cancelNavigationSettlement(slot);
    rejectNavigationWaiter(slot, new Error(`browser navigation failed: ${error.code}`));
    this.noteUpdated(slot);
    this.scheduleHistoryRefresh(slot);
  }

  scheduleNavigationSettlement(slot, webContents) {
    cancelNavigationSettlement(slot);
    const stoppedURL = slot.committedURL;
    const stoppedLoaderID = slot.mainFrameLoaderID;
    slot.navigationSettlementTimer = setTimeout(() => {
      slot.navigationSettlementTimer = null;
      if (
        slot.webContents !== webContents
        || slot.disposed
        || slot.loading
        || slot.navigationError
        || !slot.pendingHistoryVisit
        || slot.committedURL !== stoppedURL
        || slot.mainFrameLoaderID !== stoppedLoaderID
      ) {
        return;
      }
      slot.pendingHistoryVisit = false;
      this.noteUpdated(slot, { navigationSettled: true });
    }, navigationSettlementDelayMS);
  }

  bindPageLifecycle(slot) {
    const contents=slot.webContents;
    const lifetime=browserContentsLifetime(contents);
    slot.runtime=new BrowserPageLifecycle();
    const runtime=slot.runtime;
    lifetime.add(()=>{
      runtime.close();
      if(slot.webContents===contents) slot.recoveryPrompt?.abort();
    });
    const current=()=>slot.webContents===contents && !slot.disposed;
    lifetime.add(runtime.lease().subscribe(()=>{
      // A dead generation must not keep suppressing real user gestures while
      // its suspended automation callback is still waiting to run its finally.
      if (slot.webContents === contents) {
        slot.automatedInputDepth = 0;
        if (runtime.error?.code === 'browser_renderer_unresponsive') releasePopupFocus(slot);
        else takePopupFocus(slot);
      }
    }));
    const publish=()=>slot.popupWindow ? this.noteUpdated(slot.parentSlot) : this.noteUpdated(slot);
    const fail=code=>{
      if(!current()) return;
      const error=slot.runtime.fail(code);
      slot.loading=false;slot.selectionText='';slot.findRequestID=0;
      cancelNavigationSettlement(slot);rejectNavigationWaiter(slot,error);rejectWebviewWaiters(slot,error);
      if(code==='browser_renderer_crashed') {
        // Electron can keep the debugger attached after a crash. End that session
        // so recovery installs frame tracking on the new renderer.
        detachDebugger(slot);
      } else {
        slot.cdpAttached=false;slot.cdpReady=null;
      }
      publish();
      if(slot.popupWindow && this.showRecovery && !slot.recovering) {
        slot.recoveryPrompt?.abort();
        const controller=new AbortController();slot.recoveryPrompt=controller;
        void this.showRecovery(contents,{url:contents.getURL() || 'about:blank',code},controller.signal).then(async result=>{
          if(controller.signal.aborted || !current()) return;
          if(result.accept) await this.recoverPage(slot);
          else slot.popupWindow.destroy();
        }).catch(error=>console.error('browser page recovery failed',error));
      }
    };
    const recovered=()=>{
      if(!current() || !slot.runtime.error) return;
      slot.runtime.recover();slot.recoveryPrompt?.abort();publish();
    };
    lifetime.on(contents,'render-process-gone',()=>fail('browser_renderer_crashed'));
    lifetime.on(contents,'unresponsive',()=>fail('browser_renderer_unresponsive'));
    lifetime.on(contents,'responsive',()=>{if(slot.runtime.error?.code==='browser_renderer_unresponsive') recovered();});
    lifetime.on(contents,'dom-ready',recovered);
  }

  recoverPage(slot, requestedURL) {
    const contents=slot.webContents;
    const previous=slot.recovering;
    const url=normalizeURL(requestedURL || slot.recoveryURL || (slot.popupWindow?contents.getURL():slot.displayURL) || slot.committedURL || 'about:blank',slot.fileRoots);
    if(!url) throw navigationNotAllowedError(requestedURL);
    if(previous && sameNormalizedURL(slot.recoveryURL,url,slot.fileRoots)) return previous;
    const recover=async()=>{
      checkCancellation();
      if(slot.disposed || slot.webContents!==contents || contents.isDestroyed()) {
        throw Object.assign(new Error('browser page closed'),{code:'browser_page_closed'});
      }
      if(slot.runtime.error?.code==='browser_renderer_unresponsive') {
        let gone;
        const stopped=new Promise(resolve=>{gone=resolve;contents.once('render-process-gone',gone);});
        try {
          markInputDispatched();contents.forcefullyCrashRenderer();
          await withTimeout(stopped,cdpCommandTimeoutMS,'browser renderer restart timed out');
        } finally {contents.off('render-process-gone',gone);}
      }
      checkCancellation();
      this.beginUserNavigation(slot,url);
      // Explicit recovery starts a fresh GET, never replays a form POST or input.
      markInputDispatched();
      try {
        await withTimeout(contents.loadURL(url),navigationTimeoutMS,'browser recovery navigation timed out');
        checkCancellation();slot.runtime.guard();
        await this.ensureDebugger(slot);
        return snapshot(slot);
      } catch(error) {
        if(!slot.runtime.error) this.noteNavigationFailure(slot,url,{code:error.code || 'ERR_FAILED',description:error.message});
        throw error;
      }
    };
    // Different explicit URLs retain their own result and run in request order.
    // A failed/cancelled earlier recovery must not discard the next user intent.
    const pending=(previous ? previous.catch(()=>undefined).then(recover) : recover()).finally(()=>{
      if(slot.recovering===pending) {slot.recovering=null;slot.recoveryURL='';}
    });
    slot.recoveryURL=url;
    slot.recovering=pending;
    return pending;
  }

  bindSlotEvents(slot) {
    const webContents = slot.webContents;
    const lifetime=browserContentsLifetime(webContents);
    this.siteInfo.bind(slot);
    this.bindPageLifecycle(slot);
    slot.fileContexts = new BrowserFileContexts(webContents);
    this.downloads.bind(webContents);
    slot.dialogs = bindBrowserDialogs(webContents, this.showPrompt);
    slot.interactions = browserInteractionGate(slot.dialogs, this.webAuthn.bind(webContents), this.permissions.bind(webContents), this.networkAuth.bind(webContents));
    lifetime.on(webContents,"found-in-page", (_event, result) => {
      if (slot.webContents !== webContents || slot.disposed) return;
      const requestID = Number(result?.requestId) || 0;
      if (!requestID || requestID !== slot.findRequestID) return;
      this.onFoundInPage({
        sessionID: slot.sessionID,
        tabID: slot.tabID,
        requestID,
        activeMatchOrdinal: Math.max(0, Number(result?.activeMatchOrdinal) || 0),
        matches: Math.max(0, Number(result?.matches) || 0),
        finalUpdate: Boolean(result?.finalUpdate),
      });
    });
    lifetime.on(webContents,"before-mouse-event", (_event, input) => {
      if (slot.webContents !== webContents || slot.automatedInputDepth > 0 || input?.type !== "mouseDown") return;
      releasePopupFocus(slot);
      slot.credentialUserGestureAt = Date.now();
      this.onInteraction({ sessionID: slot.sessionID, tabID: slot.tabID, kind: "pointer" });
    });
    lifetime.on(webContents,"before-input-event", (_event, input) => {
      if (slot.webContents !== webContents || slot.automatedInputDepth > 0 || input?.type !== "keyDown") return;
      releasePopupFocus(slot);
      slot.credentialUserGestureAt = Date.now();
      this.onInteraction({
        sessionID: slot.sessionID,
        tabID: slot.tabID,
        kind: "keyboard",
        ...(input.key === "Escape" ? { key: "Escape" } : {}),
      });
    });
    lifetime.on(webContents,"select-bluetooth-device", (event, _devices, callback) => {
      event.preventDefault();
      callback("");
    });
    webContents.setWindowOpenHandler((details) => this.handleWindowOpen(slot, details, webContents));
    lifetime.on(webContents,"did-create-window", (window, details) => this.bindPopupWindow(slot, window, details, webContents));
    lifetime.on(webContents,"will-navigate", (event, url) => {
      if (slot.webContents !== webContents || normalizeURL(url, slot.fileRoots)) {
        return;
      }
      event.preventDefault();
      const error = navigationNotAllowedError(url);
      slot.navigationError = { code: "ERR_ACCESS_DENIED", description: error.message };
      rejectNavigationWaiter(slot, error);
      this.noteUpdated(slot);
    });
    lifetime.on(webContents,"page-title-updated", (_event, title) => {
      if (slot.webContents !== webContents) {
        return;
      }
      slot.committedTitle = String(title || "");
      slot.displayTitle = slot.committedTitle;
      this.noteUpdated(slot);
    });
    lifetime.on(webContents,"page-favicon-updated", (_event, favicons) => {
      if (slot.webContents !== webContents) {
        return;
      }
      if (Array.isArray(favicons) && favicons.length === 0) {
        // Empty updates can occur while a page replaces its icon links. Keep
        // an already decoded icon; navigation invalidates icons from old sites.
        if (!slot.faviconStale && normalizeResolvedFavicon(slot.faviconURL)) return;
        if (!slot.faviconURL && !slot.faviconSourceURL) {
          return;
        }
        slot.faviconURL = "";
        slot.faviconSourceURL = "";
        slot.faviconResolveID += 1;
        slot.faviconStale = false;
        this.noteUpdated(slot);
        return;
      }
      if (!this.updateFavicon(slot, favicons)) {
        return;
      }
      this.noteUpdated(slot);
    });
    const noteNavigationTarget = (url, isMainFrame) => {
      if (slot.webContents !== webContents || slot.disposed || isMainFrame === false) {
        return "";
      }
      cancelNavigationSettlement(slot);
      return normalizeURL(url, slot.fileRoots);
    };
    lifetime.on(webContents,"did-start-navigation", (_event, url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace && slot.webContents === webContents) releasePopupFocus(slot);
      const targetURL = noteNavigationTarget(url, isMainFrame);
      if (!targetURL) return;
      const alreadyPending = isUserNavigationPending(slot) && sameNormalizedURL(slot.displayURL, targetURL, slot.fileRoots);
      if (!isInPlace && !slot.navigationWaiter && !browserURLIsBlank(targetURL) && !alreadyPending) {
        this.beginUserNavigation(slot, targetURL);
      } else {
        slot.displayURL = targetURL;
      }
      if (!isInPlace && isUserNavigationPending(slot) && (!browserURLIsBlank(targetURL) || alreadyPending)) {
        slot.startedUserNavigationGeneration = slot.userNavigationGeneration;
      }
    });
    lifetime.on(webContents,"did-redirect-navigation", (_event, url, _isInPlace, isMainFrame) => {
      const targetURL = noteNavigationTarget(url, isMainFrame);
      if (targetURL) slot.displayURL = targetURL;
    });
    lifetime.on(webContents,"did-finish-load", () => {
      if (slot.webContents !== webContents || slot.disposed) {
        return;
      }
      slot.loading = false;
      this.scheduleNavigationSettlement(slot, webContents);
    });
    lifetime.on(webContents,"did-stop-loading", () => {
      if (slot.webContents !== webContents || slot.disposed || !isUserNavigationPending(slot)
        || slot.startedUserNavigationGeneration !== slot.userNavigationGeneration || webContents.isLoading()) return;
      slot.loading = false;
      if (slot.pendingHistoryVisit) {
        this.scheduleNavigationSettlement(slot, webContents);
      } else {
        slot.displayURL = slot.committedURL || "about:blank";
        this.noteUpdated(slot);
      }
    });
    lifetime.on(webContents,"did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (slot.webContents !== webContents || isMainFrame === false || isNavigationAbortCode(errorCode)) {
        return;
      }
      // CDP may have reported this error already, before a new navigation began.
      // Redirects update displayURL above; an older URL cannot fail the new load.
      if (validatedURL && slot.displayURL && validatedURL !== slot.displayURL
        && !sameNormalizedURL(validatedURL, slot.displayURL, slot.fileRoots)) return;
      const rawFailedURL = String(validatedURL || slot.displayURL || slot.committedURL || "").trim();
      const failedURL = normalizeURL(validatedURL, slot.fileRoots)
        || normalizeURL(slot.displayURL, slot.fileRoots)
        || normalizeURL(slot.committedURL, slot.fileRoots)
        || rawFailedURL;
      this.noteNavigationFailure(slot, failedURL, {
        code: String(errorDescription || errorCode || "ERR_FAILED"),
        description: String(errorDescription || ""),
      });
    });
    lifetime.on(webContents.debugger,"message", (_event, method, params, sessionID) => {
      if(sessionID) return; // Child CDP sessions are handled by the frame observer.
      if (slot.webContents !== webContents || slot.disposed) {
        return;
      }
      if (method === "Page.frameNavigated" && !params?.frame?.parentId) {
        const nextURL = normalizeURL(cdpFrameURL(params?.frame), slot.fileRoots);
        if (nextURL) {
          cancelNavigationSettlement(slot);
          const commandNavigationPending = Boolean(slot.navigationWaiter);
          const previousURL = slot.committedURL || slot.displayURL;
          const sameURL = sameNormalizedURL(
            previousURL,
            nextURL,
            slot.fileRoots,
          );
          slot.mainFrameID = String(params?.frame?.id || slot.mainFrameID || "");
          slot.mainFrameLoaderID = String(params?.frame?.loaderId || slot.mainFrameLoaderID || "");
          const pageError = errorPageDetails(nextURL);
          slot.loading = !pageError;
          slot.pendingHistoryVisit = !pageError;
          slot.lastMainFrameNavigation = {
            url: nextURL,
            loaderID: String(params?.frame?.loaderId || ""),
            sameDocument: false,
          };
          slot.committedURL = nextURL;
          slot.selectionText = "";
          slot.findRequestID = 0;
          slot.displayURL = nextURL;
          if (!sameURL) {
            slot.committedTitle = "";
            slot.displayTitle = "";
            slot.faviconStale = slot.faviconStale
              || (Boolean(slot.faviconURL) && !sameNormalizedOrigin(previousURL, nextURL, slot.fileRoots));
          }
          if (!slot.faviconURL || slot.faviconStale) {
            this.updateFavicon(slot, conventionalFaviconURL(nextURL), { provisional: true });
          }
          slot.navigationError = pageError;
          resolveNavigationWaiter(slot, nextURL, slot.lastMainFrameNavigation.loaderID);
          this.noteUpdated(slot);
          if (!commandNavigationPending) {
            this.scheduleHistoryRefresh(slot);
          }
        }
      } else if (method === "Page.navigatedWithinDocument") {
        if (!slot.mainFrameID || String(params?.frameId || "") !== slot.mainFrameID) {
          return;
        }
        const nextURL = normalizeURL(params?.url, slot.fileRoots);
        if (nextURL) {
          const commandNavigationPending = Boolean(slot.navigationWaiter);
          slot.committedURL = nextURL;
          slot.displayURL = nextURL;
          slot.navigationError = errorPageDetails(nextURL);
          cancelNavigationSettlement(slot);
          slot.loading = false;
          slot.pendingHistoryVisit = false;
          slot.selectionText = "";
          slot.lastMainFrameNavigation = {
            url: nextURL,
            loaderID: slot.mainFrameLoaderID,
            sameDocument: true,
          };
          resolveNavigationWaiter(slot, nextURL, slot.mainFrameLoaderID, true);
          if (commandNavigationPending) {
            this.noteUpdated(slot, { navigationSettled: !slot.navigationError });
          } else {
            this.scheduleHistoryRefresh(slot, { navigationSettled: !slot.navigationError });
          }
        }
      } else if (method === "Runtime.bindingCalled" && params?.name === selectionBindingName) {
        const selection = selectionPayload(params?.payload);
        slot.selectionText = selection.selectionText;
        this.onSelectionChanged({
          selected: Boolean(slot.selectionText),
          selectionText: slot.selectionText,
          sessionID: slot.sessionID,
          tabID: slot.tabID,
        });
      }
    });
    lifetime.on(webContents.debugger,"detach", () => {
      if (slot.webContents === webContents) {
        slot.cdpAttached = false;
        slot.cdpReady = null;
        rejectNavigationWaiter(slot, new Error("cdp detached during browser navigation"));
        if(!slot.runtime.error && !slot.disposed && !slot.closing && !slot.detaching) {
          slot.runtime.fail('browser_debugger_detached');slot.runtime.recover();
        }
      }
    });
    lifetime.add(() => {
      if (this.slots.get(slot.key) === slot && slot.webContents === webContents) {
        slot.runtime.close();slot.recoveryPrompt?.abort();
        cancelNavigationSettlement(slot);
        slot.webContents = null;
        slot.cdpAttached = false;
        slot.cdpReady = null;
        rejectWebviewWaiters(slot, new Error("browser tab destroyed"));
        rejectNavigationWaiter(slot, new Error("browser tab destroyed"));
        if (!slot.disposed && !slot.closing) {
          slot.webviewRequestID = "";
          this.requestWebview(slot);
          this.noteUpdated(slot);
        }
      }
    });
  }

  handleWindowOpen(slot, details = {}, openerContents = slot.webContents) {
    if(this.authReset.resetting) return {action:'deny'};
    const managedTargetURL = normalizeURL(details.url, slot.fileRoots);
    const targetURL = managedTargetURL || normalizeWindowURL(details.url, slot.fileRoots, openerContents?.getURL?.());
    if (!targetURL) {
      return { action: "deny" };
    }
    if (managedTargetURL && !browserURLIsBlank(managedTargetURL) && windowOpenUsesManagedTab(details)) {
      const next = this.ensureSlot({
        sessionID: slot.sessionID,
        tabID: newTabID(),
        url: managedTargetURL,
        _fileAuthorized: true,
        fileRoots: slot.fileRoots,
      });
      next.openerTabID = slot.tabID;
      next.openerWindowID = slot.windowID || '';
      next.activateOnCreate = !slot.automatedInputDepth && details.disposition !== "background-tab";
      next.pendingOpenNavigation = windowOpenNavigation(details, managedTargetURL, slot.fileRoots);
      markSlotNavigationIntent(next, managedTargetURL);
      next.userNavigationGeneration = next.navigationGeneration;
      this.noteUpdated(next);
      return { action: "deny" };
    }
    if (this.popupWindows.size >= maxPopupWindowsTotal) {
      return { action: "deny" };
    }
    const applicationOptions = this.popupWindowOptions({
      sessionID: slot.sessionID,
      tabID: slot.tabID,
      details,
    }) || {};
    return {
      action: "allow",
      outlivesOpener: windowOpenHasFeature(details, "noopener") || windowOpenHasFeature(details, "noreferrer"),
      overrideBrowserWindowOptions: {
        show: !slot.automatedInputDepth,
        autoHideMenuBar: true,
        ...applicationOptions,
        webPreferences: {
          ...(applicationOptions.webPreferences || {}),
          preload: path.join(__dirname, "browser-preload.cjs"),
          partition: "persist:pudding-default",
          contextIsolation: true,
          nodeIntegration: false,
          nodeIntegrationInWorker: false,
          nodeIntegrationInSubFrames: false,
          sandbox: true,
          webSecurity: true,
          allowRunningInsecureContent: false,
          webviewTag: false,
        },
      },
    };
  }

  bindPopupWindow(slot, window, details = {}, openerContents = slot.webContents) {
    const webContents = window?.webContents;
    if (!webContents || webContents.isDestroyed() || this.boundPopupContents.has(webContents)) {
      return;
    }
    const lifetime=browserContentsLifetime(webContents);
    this.boundPopupContents.add(webContents);
    this.popupWindows.add(window);
    const windowID = `popup_${crypto.randomUUID()}`;
    const popup = {
      ...slot, windowID, popupWindow:window, parentSlot:slot.parentSlot || slot,
      parentWindowID:slot.windowID || '', webContents, disposed:false, closing:null,
      cdpAttached:false, cdpReady:null, commandQueue:Promise.resolve(), inputQueue:Promise.resolve(), automatedInputDepth:0,
      recovering:null,recoveryPrompt:null,webviewWaiters:new Set(),navigationWaiter:null,mainFrameLoadWaiter:null,navigationSettlementTimer:null,
    };
    Object.defineProperty(popup, 'fileRoots', {get:() => popup.parentSlot.fileRoots});
    popup.sendCDP = (method, params, options) => this.sendCDP(popup, method, params, options);
    this.bindPageLifecycle(popup);
    this.siteInfo.bind(popup);
    popup.fileContexts = new BrowserFileContexts(webContents);
    this.downloads.bind(webContents);
    popup.dialogs = bindBrowserDialogs(webContents, this.showPrompt);
    popup.interactions = browserInteractionGate(popup.dialogs, this.webAuthn.bind(webContents), this.permissions.bind(webContents), this.networkAuth.bind(webContents));
    this.popupTargets.set(windowID, popup);
    // Electron 44 emits will-destroy before debugger detach, after any unload veto.
    // A live detach also says "target closed", so the debugger reason is ambiguous.
    const closePopupPage = () => {
      popup.runtime.close();
      popup.recoveryPrompt?.abort();
    };
    lifetime.on(webContents, 'will-destroy', closePopupPage);
    window.once("closed", () => {
      closePopupPage();
      popup.disposed = true;
      this.popupWindows.delete(window);
      this.popupTargets.delete(windowID);
    });
    lifetime.on(webContents.debugger,'detach', () => {
      popup.cdpAttached = false;popup.cdpReady = null;
      if(!popup.runtime.error && !popup.disposed && !popup.closing && !popup.detaching) {popup.runtime.fail('browser_debugger_detached');popup.runtime.recover();}
    });
    lifetime.on(webContents,"select-bluetooth-device", (event, _devices, callback) => {
      event.preventDefault();
      callback("");
    });
    webContents.setWindowOpenHandler((nextDetails) => this.handleWindowOpen(popup, nextDetails, webContents));
    lifetime.on(webContents,"did-create-window", (childWindow, childDetails) => this.bindPopupWindow(popup, childWindow, childDetails, webContents));
    const guardNavigation = (event, url) => {
      if (
        normalizeWindowURL(url, slot.fileRoots, webContents.getURL?.()) ||
        normalizeWindowURL(url, slot.fileRoots, openerContents?.getURL?.())
      ) {
        return;
      }
      event.preventDefault();
      this.onBlockedWindowNavigation({
        sessionID: slot.sessionID,
        tabID: slot.tabID,
        url: String(url || ""),
        window,
      });
    };
    lifetime.on(webContents,"will-navigate", guardNavigation);
    lifetime.on(webContents,"will-redirect", guardNavigation);
    void this.ensureDebugger(popup).catch(error=>{
      // A short-lived window can close between creation and the first CDP reply.
      if(!webContents.isDestroyed() && !popup.disposed && error.code!=='browser_page_closed') {
        console.error('browser popup debugger setup failed',error);
      }
    });
    this.onPopupCreated(window, {
      sessionID: slot.sessionID,
      tabID: slot.tabID,
      details,
    });
    if (details.options?.show === false) {
      // A named window needs its native opener and must remain accessible for
      // manual sign-in. Show it behind the user's current window.
      const foreground = require('electron').BrowserWindow.getFocusedWindow();
      window.showInactive();
      if (foreground) foreground.moveAbove(window.getMediaSourceId());
    }
  }

  noteUpdated(slot, options) {
    if (slot.disposed || this.slots.get(slot.key) !== slot) {
      return;
    }
    slot.version += 1;
    slot.updatedAt = new Date().toISOString();
    this.onUpdate(snapshot(slot, options));
  }

  listWindows(slot) {
    const parent = slot.parentSlot || slot;
    return Array.from(this.popupTargets.values())
      .filter(popup => popup.parentSlot === parent && !popup.disposed && !popup.webContents.isDestroyed())
      .map(popup => ({windowID:popup.windowID, parentWindowID:popup.parentWindowID,
        url:popup.webContents.getURL(), title:popup.webContents.getTitle(), focused:popup.popupWindow.isFocused()}));
  }

  createAutomation(slot, action) {
    // This token belongs to one callback, including its late finally after a
    // renderer failure. Never obtain an end event's identity from mutable tab state.
    return {
      action, operationID:crypto.randomUUID(), started:false,
      runtime:slot.runtime, generation:slot.runtime?.generation, webContents:slot.webContents,
    };
  }

  noteAutomationStart(slot, automation) {
    checkCancellation();
    const {action,operationID}=automation;
    automation.started=true;
    if (automationCanProduceInput(action)) {
      slot.automatedInputDepth += 1;
      slot.credentialUserGestureAt = 0;
    }
    if (slot.popupWindow) return true;
    return this.onAutomationStart({
      sessionID: slot.sessionID,
      tabID: slot.tabID,
      action,
      ...(automation.needsHostFocus ? {needsHostFocus:true} : {}),
      operationID,
      version: slot.version,
      createdAt: new Date().toISOString(),
    }, automation.webContents);
  }

  noteAutomationEnd(slot, automation, ok, details) {
    if(!automation.started) return;
    automation.started=false;
    const {action,operationID}=automation;
    const current=automation.runtime===slot.runtime && automation.generation===slot.runtime?.generation
      && automation.webContents===slot.webContents;
    if (current && automationCanProduceInput(action)) {
      slot.automatedInputDepth = Math.max(0, slot.automatedInputDepth - 1);
    }
    if (slot.popupWindow) return;
    const event = {
      sessionID: slot.sessionID,
      tabID: slot.tabID,
      action,
      operationID,
      version: slot.version,
      createdAt: new Date().toISOString(),
    };
    if (typeof ok === "boolean") {
      event.ok = ok;
    }
    if (details && typeof details === "object") {
      Object.assign(event, details);
    }
    return this.onAutomationEnd(event, automation.webContents);
  }

  noteCursor(slot, action, result) {
    if (slot.popupWindow) return;
    const point = cursorPoint(result);
    if (!point) {
      return;
    }
    // CDP coordinates belong to the guest page; the overlay is drawn in the
    // embedding renderer. Their zoom factors can differ. A PiP transform is
    // shared by the guest and overlay, so it must not be applied a second time.
    const scale = slot.webContents.getZoomFactor() / slot.webContents.hostWebContents.getZoomFactor();
    this.onCursor({
      sessionID: slot.sessionID,
      tabID: slot.tabID,
      action,
      x: point.x * scale,
      y: point.y * scale,
      version: slot.version,
      createdAt: new Date().toISOString(),
    });
  }

}

async function readLiveSelectionText(slot) {
  const frames = liveFrames(slot.webContents);
  if (frames.length > 0) {
    const results = await Promise.allSettled(
      frames.map((frame) => withTimeout(
        frame.executeJavaScript(selectionScript()),
        selectionFrameReadTimeoutMS,
        "browser frame selection timed out",
      )),
    );
    for (const result of results) {
      if (result.status !== "fulfilled") {
        continue;
      }
      const selectionText = selectionTextFromEvaluation(result.value);
      if (selectionText) {
        return selectionText;
      }
    }
    return "";
  }
  const result = await evaluateJSON(slot, selectionScript());
  return normalizeSelectionText(result.selectionText);
}

function liveFrames(webContents) {
  try {
    return (webContents?.mainFrame?.framesInSubtree || []).filter(
      (frame) => frame && !frame.isDestroyed(),
    );
  } catch {
    return [];
  }
}

function selectionTextFromEvaluation(value) {
  try {
    const result = typeof value === "string" ? JSON.parse(value) : value;
    return normalizeSelectionText(result?.selectionText);
  } catch {
    return "";
  }
}

function markSlotNavigationIntent(slot, url) {
  cancelNavigationSettlement(slot);
  slot.displayURL = url;
  slot.displayTitle = "";
  slot.selectionText = "";
  slot.navigationError = null;
  slot.loading = true;
  slot.version += 1;
  slot.updatedAt = new Date().toISOString();
}

function cancelNavigationSettlement(slot) {
  clearTimeout(slot.navigationSettlementTimer);
  slot.navigationSettlementTimer = null;
}

function isUserNavigationPending(slot) {
  return slot.loading && slot.userNavigationGeneration === slot.navigationGeneration;
}

function normalizeSelectionText(value) {
  return String(value || "").trim().slice(0, selectionMaxCharacters);
}

function browserSelectionResult(selectionText) {
  return { selectionText: normalizeSelectionText(selectionText) };
}

function browserCredentialContext(slot) {
  let liveURL = "";
  try {
    liveURL = slot.webContents?.getURL?.() || "";
  } catch {
  }
  return {
    sessionID: slot.sessionID,
    tabID: slot.tabID,
    webContentsID: Number(slot.webContents?.id) || 0,
    url: slot.committedURL || normalizeURL(liveURL, slot.fileRoots) || slot.displayURL || "about:blank",
  };
}

function selectionPayload(payload) {
  try {
    const parsed = JSON.parse(String(payload || ""));
    return browserSelectionResult(parsed?.selectionText);
  } catch {
    return browserSelectionResult("");
  }
}

function selectionTrackerScript() {
  return `(() => {
  if (globalThis.__puddingBrowserSelectionTrackerInstalled) return;
  globalThis.__puddingBrowserSelectionTrackerInstalled = true;
  const editableSelector = ${JSON.stringify(
    'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]',
  )};
  let lastSelectionText = "";
  const selectionElement = (node) => {
    if (!node) return null;
    return node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  };
  const readSelectionText = () => {
    const selection = typeof window.getSelection === "function" ? window.getSelection() : null;
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return "";
    const anchorElement = selectionElement(selection.anchorNode);
    const focusElement = selectionElement(selection.focusNode);
    if (anchorElement?.closest?.(editableSelector) || focusElement?.closest?.(editableSelector)) return "";
    return String(selection.toString() || "").trim().slice(0, ${selectionMaxCharacters});
  };
  const publishSelection = (allowEmpty = false) => {
    const selectionText = readSelectionText();
    if (!selectionText && !allowEmpty) return;
    if (selectionText === lastSelectionText) return;
    lastSelectionText = selectionText;
    const binding = globalThis[${JSON.stringify(selectionBindingName)}];
    if (typeof binding === "function") {
      binding(JSON.stringify({selectionText}));
    }
  };
  document.addEventListener("selectionchange", () => queueMicrotask(() => publishSelection()), true);
  document.addEventListener("pointerup", () => queueMicrotask(() => publishSelection(true)), true);
  document.addEventListener("keyup", () => queueMicrotask(() => publishSelection(true)), true);
})()`;
}

function isNavigationAbortCode(errorCode) {
  return Number(errorCode) === -3;
}

async function viewportMetrics(slot) {
  // The captured surface includes scrollbar gutters; CDP's layout client size
  // excludes them and would shrink the image-to-click coordinate mapping.
  const metrics = await evaluateJSON(slot, `(() => JSON.stringify({width: innerWidth, height: innerHeight, deviceScaleFactor: devicePixelRatio, scrollX, scrollY}))()`);
  const viewport = {
    width: Math.max(0, Math.round(Number(metrics.width) || 0)),
    height: Math.max(0, Math.round(Number(metrics.height) || 0)),
    deviceScaleFactor: Number(metrics.deviceScaleFactor) || 1,
    scrollX: Number(metrics.scrollX) || 0,
    scrollY: Number(metrics.scrollY) || 0,
  };
  if (viewport.width <= 0 || viewport.height <= 0) throw new Error("screenshot viewport dimensions unavailable");
  return viewport;
}

function screenshotRegion(clip, viewport, contents) {
  if (clip === undefined) return {x:0, y:0};
  const {x, y, width, height} = clip || {};
  if (![x,y,width,height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0 ||
      x >= viewport.width || y >= viewport.height) throw new Error('invalid screenshot clip in viewport CSS pixels');
  // capturePage takes integer device-independent pixels. Round the outside
  // edges outwards and report the actual origin for image-to-page clicks.
  const zoom = contents.getZoomFactor();
  const left = Math.floor(x * zoom), top = Math.floor(y * zoom);
  const right = Math.ceil(Math.min(viewport.width, x + width) * zoom);
  const bottom = Math.ceil(Math.min(viewport.height, y + height) * zoom);
  return {x:left / zoom, y:top / zoom, rect:{x:left, y:top, width:right-left, height:bottom-top}};
}

async function captureScreenshot(slot, rect) {
  try {
    const contents = slot.webContents;
    await withTimeout(interruptible(() => waitForBrowserPaint(contents)), cdpCommandTimeoutMS, "browser paint timed out");
    checkCancellation();
    (slot.interactions || slot.dialogs)?.guard();
    // Native capture requests a frame even when the webview is covered or its
    // window is hidden. CDP capture can stall in these presentation states.
    const frame = await withTimeout(
      contents.capturePage(rect, {stayHidden: true, stayAwake: true}),
      cdpCommandTimeoutMS,
      "browser capturePage timed out",
    );
    return assertPNGData(frame.toPNG().toString("base64"), "capturePage");
  } catch (error) {
    // Preserve cancellation, page lifecycle and modal errors from the command
    // context. Only a failure of pixel capture itself gets the capture code.
    if (error.code) throw error;
    throw Object.assign(new Error(`browser_screenshot_capture_failed: ${error.message}`, {cause:error}), {code:'browser_screenshot_capture_failed'});
  }
}

async function withPopupFocus(slot, operation) {
  let focus;
  try {
    const result = await operation(() => {
      // Bind to the first read. Later polls cannot renew a newer input's lease.
      if (focus === undefined) focus = slot.popupFocus ?? null;
      if (focus && focus === slot.popupFocus) deferPopupBlur(slot, focus);
    });
    checkCancellation();
    return result;
  } catch (error) {
    if (focus) releasePopupFocus(slot, focus);
    throw error;
  }
}

function deferPopupBlur(slot, focus) {
  clearTimeout(slot.popupFocusTimer);
  slot.popupFocus = focus;
  slot.popupFocusTimer = setTimeout(() => releasePopupFocus(slot, focus), popupFocusIdleMS);
  slot.popupFocusTimer.unref();
}

function takePopupFocus(slot) {
  const focus = slot.popupFocus;
  clearTimeout(slot.popupFocusTimer);
  slot.popupFocusTimer = null;
  slot.popupFocus = null;
  return focus;
}

async function resetPageFocus(slot) {
  await withTimeout(slot.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', {enabled:false}),
    cdpCommandTimeoutMS, 'browser focus emulation cleanup timed out', slot.interactions || slot.dialogs);
}

function releasePopupFocus(slot, focus = slot.popupFocus) {
  if (!focus || focus !== slot.popupFocus) return;
  takePopupFocus(slot);
  if (slot.webContents.isDestroyed() || !slot.webContents.debugger.isAttached()) return;
  void resetPageFocus(slot).catch(error => console.error('browser popup focus cleanup failed', error));
}

function withTimeout(promise, ms, message, dialogs) {
  let timer = 0;
  let settled = false;
  let unsubscribe;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      const schedule = () => {
        clearTimeout(timer);
        if (settled) return;
        // A subsequent modal can suspend a command already dispatched after
        // closing the first. Waiting for a response is not a renderer timeout.
        if (dialogs?.read()) {
          dialogs.waitForClose().then(schedule);
        } else {
          timer = setTimeout(() => reject(new Error(message)), ms);
        }
      };
      unsubscribe = dialogs?.subscribe(schedule);
      schedule();
    }),
  ]).finally(() => {
    settled = true;
    clearTimeout(timer);
    unsubscribe?.();
  });
}

function waitForMainFrameLoad(slot, webContents, {deadline, generation, loaderID}) {
  const guard = () => {
    checkCancellation();
    if (slot.disposed || webContents.isDestroyed() || slot.webContents !== webContents) {
      throw new Error("browser tab destroyed while loading");
    }
    if (slot.navigationGeneration !== generation || slot.mainFrameLoaderID !== loaderID) {
      throw new Error("browser navigation superseded");
    }
    slot.runtime?.guard();
    if (slot.navigationError) {
      throw new Error(`browser navigation failed: ${slot.navigationError.description || slot.navigationError.code}`);
    }
  };
  guard();
  if (!slot.loading) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    let unsubscribe;
    let unsubscribeInteractions;
    const waiter = {generation, reject: finish};
    const cleanup = () => {
      clearTimeout(timer);
      unsubscribe?.();
      unsubscribeInteractions?.();
      webContents.off("did-finish-load", resolveLoad);
      webContents.off("did-stop-loading", resolveLoad);
      webContents.off("did-fail-load", rejectLoad);
      webContents.off("destroyed", rejectDestroyed);
      if (slot.mainFrameLoadWaiter === waiter) slot.mainFrameLoadWaiter = null;
    };
    function finish(error) {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error); else resolve();
    }
    function resolveLoad() {
      try { guard(); finish(); } catch (error) { finish(error); }
    }
    function rejectLoad(_event, errorCode, errorDescription, validatedURL, isMainFrame) {
      if (isMainFrame === false || isNavigationAbortCode(errorCode)) return;
      if (validatedURL && slot.displayURL && !sameNormalizedURL(validatedURL, slot.displayURL, slot.fileRoots)) return;
      finish(new Error(`browser navigation failed: ${errorDescription || errorCode || "ERR_FAILED"}`));
    }
    function rejectDestroyed() {
      finish(new Error("browser tab destroyed while loading"));
    }
    slot.mainFrameLoadWaiter = waiter;
    webContents.on("did-finish-load", resolveLoad);
    webContents.on("did-stop-loading", resolveLoad);
    webContents.on("did-fail-load", rejectLoad);
    webContents.once("destroyed", rejectDestroyed);
    timer = setTimeout(() => finish(new Error("browser main-frame load timed out")), Math.max(1, deadline - Date.now()));
    unsubscribe = subscribeCancellation(finish);
    unsubscribeInteractions = (slot.interactions || slot.dialogs)?.subscribe(finish);
  });
}

function assertPNGData(dataBase64, source) {
  const data = String(dataBase64 || "");
  if (!data) {
    throw new Error(`${source} returned empty image`);
  }
  if (data.length > Math.ceil(screenshotMaxBytes * 4 / 3) + 4) {
    throw new Error(`${source} returned image bytes above limit`);
  }
  const buffer = Buffer.from(data, "base64");
  if (buffer.length > screenshotMaxBytes) {
    throw new Error(`${source} returned image bytes above limit`);
  }
  const size = imageSize(buffer);
  if (!size.width || !size.height) {
    throw new Error(`${source} returned invalid image`);
  }
  if (size.width > screenshotMaxDimension || size.height > screenshotMaxDimension || size.width * size.height > screenshotMaxPixels) {
    throw new Error(`${source} returned image dimensions above limit: ${size.width}x${size.height}`);
  }
  return data;
}

function waitForWebview(slot) {
  return new Promise((resolve, reject) => {
    const waiter = { resolve, reject };
    slot.webviewWaiters.add(waiter);
    const timer = setTimeout(() => {
      slot.webviewWaiters.delete(waiter);
      reject(new Error("browser_webview_not_ready"));
    }, webviewReadyTimeoutMS);
    waiter.resolve = () => {
      clearTimeout(timer);
      resolve();
    };
    waiter.reject = (error) => {
      clearTimeout(timer);
      reject(error);
    };
  });
}

function resolveWebviewWaiters(slot) {
  for (const waiter of slot.webviewWaiters) waiter.resolve();
  slot.webviewWaiters.clear();
}

function rejectWebviewWaiters(slot, error) {
  for (const waiter of slot.webviewWaiters || []) waiter.reject(error);
  slot.webviewWaiters?.clear();
}

function createNavigationWaiter(slot, generation, targetURL) {
  slot.lastMainFrameNavigation = null;
  return new Promise((resolve, reject) => {
    slot.navigationWaiter = {
      generation,
      targetURL: normalizeURL(targetURL, slot.fileRoots),
      loaderID: "",
      previousLoaderID: slot.mainFrameLoaderID,
      commandComplete: false,
      resolve,
      reject,
    };
  });
}

function resolveNavigationWaiter(slot, url, loaderID = "", sameDocument = false) {
  const waiter = slot.navigationWaiter;
  if (!waiter || waiter.generation !== slot.navigationGeneration || !waiter.commandComplete) return;
  const committedURL = normalizeURL(url, slot.fileRoots);
  if (sameDocument) {
    if (!waiter.targetURL || !sameNormalizedURL(waiter.targetURL, committedURL, slot.fileRoots)) return;
  } else if (waiter.loaderID) {
    if (!loaderID || waiter.loaderID !== loaderID) return;
  } else {
    if (!loaderID || (waiter.previousLoaderID && waiter.previousLoaderID === loaderID)) return;
    if (waiter.targetURL && !sameNormalizedURL(waiter.targetURL, committedURL, slot.fileRoots)) return;
  }
  slot.navigationWaiter = null;
  waiter.resolve();
}

function rejectNavigationWaiter(slot, error, generation) {
  const waiter = slot.navigationWaiter;
  if (waiter && (generation === undefined || waiter.generation === generation)) {
    slot.navigationWaiter = null;
    waiter.reject(error);
  }
  const loadWaiter = slot.mainFrameLoadWaiter;
  if (loadWaiter && (generation === undefined || loadWaiter.generation === generation)) loadWaiter.reject(error);
}

function detachDebugger(slot) {
  slot.detaching=true;
  try {
    if (slot.webContents?.debugger?.isAttached()) slot.webContents.debugger.detach();
  } catch {
    // The target may already be gone.
  } finally {slot.detaching=false;}
  slot.cdpAttached = false;
  slot.cdpReady = null;
}

function cursorPoint(result) {
  if (!result || typeof result !== "object") {
    return null;
  }
  const rawX = result.cursorX ?? result.x;
  const rawY = result.cursorY ?? result.y;
  const x = Number(rawX);
  const y = Number(rawY);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }
  return {
    x: Math.max(0, x),
    y: Math.max(0, y),
  };
}

function automationCanProduceInput(action) {
  return ['click', 'drag', 'hover', 'type', 'scroll', 'select', 'press-key', 'upload'].includes(action);
}

function slotKey(request) {
  const sessionID = normalizeSessionID(request.sessionID);
  const tabID = normalizeTabID(request.tabID);
  return `${sessionID}:${tabID}`;
}

function normalizeSessionID(sessionID) {
  const value = String(sessionID || "").trim();
  if (!value) {
    throw new Error("browser session id missing");
  }
  return value;
}

function slotBelongsToSession(slot, sessionID) {
  return normalizeSessionID(slot.sessionID) === sessionID;
}

function normalizeTabID(tabID) {
  return String(tabID || "default").trim() || "default";
}

function normalizeTimestamp(value) {
  const timestamp = Date.parse(String(value || ""));
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : "";
}

function newTabID() {
  return `tab_${crypto.randomUUID().replaceAll("-", "")}`;
}

function windowOpenUsesManagedTab(details) {
  const disposition = String(details?.disposition || "").toLowerCase();
  if (disposition !== "foreground-tab" && disposition !== "background-tab") {
    return false;
  }
  if (details?.postBody) {
    return false;
  }
  const frameName = String(details?.frameName || "").trim().toLowerCase();
  if (frameName && frameName !== "_blank") {
    return false;
  }
  const features = String(details?.features || "").toLowerCase();
  return !/(^|,)\s*(popup|width|height|left|top)\s*(=|,|$)/.test(features);
}

function windowOpenHasFeature(details, name) {
  const expected = String(name || "").trim().toLowerCase();
  for (const rawFeature of String(details?.features || "").split(",")) {
    const [rawName, rawValue] = rawFeature.split("=", 2);
    if (rawName.trim().toLowerCase() !== expected) {
      continue;
    }
    const value = String(rawValue || "yes").trim().toLowerCase();
    return value !== "no" && value !== "false" && value !== "0";
  }
  return false;
}

function windowOpenNavigation(details, targetURL, fileRoots) {
  const rawReferrer = String(details?.referrer?.url || "").trim();
  const referrer = normalizeURL(rawReferrer, fileRoots);
  const policy = String(details?.referrer?.policy || "").trim().toLowerCase();
  return {
    targetURL,
    httpReferrer: referrer && !browserURLIsBlank(referrer) && !windowOpenHasFeature(details, "noreferrer")
      ? { url: referrer, policy: cdpReferrerPolicy(policy) ? policy : "default" }
      : undefined,
  };
}

function takeNavigationReferrer(slot, targetURL) {
  const pending = slot.pendingOpenNavigation;
  slot.pendingOpenNavigation = null;
  if (pending && sameNormalizedURL(pending.targetURL, targetURL, slot.fileRoots)) {
    return pending.httpReferrer;
  }
}

function takeNavigationParams(slot, targetURL) {
  const params = { url: targetURL };
  const referrer = takeNavigationReferrer(slot, targetURL);
  if (referrer) params.referrer = referrer.url;
  const referrerPolicy = cdpReferrerPolicy(referrer?.policy);
  if (referrerPolicy) params.referrerPolicy = referrerPolicy;
  return params;
}

function cdpReferrerPolicy(policy) {
  const policies = {
    "no-referrer": "noReferrer",
    "no-referrer-when-downgrade": "noReferrerWhenDowngrade",
    origin: "origin",
    "origin-when-cross-origin": "originWhenCrossOrigin",
    "same-origin": "sameOrigin",
    "strict-origin": "strictOrigin",
    "strict-origin-when-cross-origin": "strictOriginWhenCrossOrigin",
    "unsafe-url": "unsafeUrl",
  };
  return policies[String(policy || "").trim().toLowerCase()] || "";
}

function normalizeClickMethod(method) {
  const value = String(method || "auto").trim().toLowerCase() || "auto";
  if (value === "auto" || value === "pointer") {
    return value;
  }
  throw new Error(`unsupported click method ${JSON.stringify(method)}`);
}

function textReadOptions({linkFilter = '', mainOnly = false, maxTextChars}, enabled) {
  if (typeof linkFilter !== 'string' || (linkFilter && (!linkFilter.trim() || !enabled))) {
    throw new Error('linkFilter requires a URL substring or * and text output');
  }
  if (typeof mainOnly !== 'boolean' || (mainOnly && !enabled)) throw new Error('mainOnly requires text output');
  return {linkFilter: linkFilter.trim(), mainOnly, maxTextChars: clampInt(maxTextChars, 6000, 20000)};
}

function clampInt(value, fallback, max) {
  const n = Math.round(Number(value) || 0);
  if (n <= 0) {
    return fallback;
  }
  return Math.min(n, max);
}

// CDP Frame.url excludes the fragment, which arrives separately.
function cdpFrameURL(frame) {
  return String(frame?.url || "") + String(frame?.urlFragment || "");
}

function normalizeURL(rawURL, fileRoots = []) {
  const value = String(rawURL || "").trim();
  if (!value) {
    return "";
  }
  if (value === "about:blank" || errorPageDetails(value)) {
    return value;
  }
  try {
    const url = new URL(value);
    if (url.protocol === "http:" || url.protocol === "https:" || url.toString() === "about:blank") {
      return url.toString();
    }
    if (url.protocol === "file:" && fileURLAllowed(url, fileRoots)) {
      let canonicalPath;
      try {
        canonicalPath = fs.realpathSync(fileURLToPath(url));
      } catch (err) {
        if (err && err.code === "ENOENT") {
          canonicalPath = path.resolve(fileURLToPath(url));
        } else {
          return "";
        }
      }
      const canonical = pathToFileURL(canonicalPath);
      canonical.search = url.search;
      canonical.hash = url.hash;
      return canonical.toString();
    }
  } catch {
    return "";
  }
  return "";
}

function normalizeWindowURL(rawURL, fileRoots = [], openerURL = "") {
  if (!String(rawURL || "").trim()) {
    return "about:blank";
  }
  const normalized = normalizeURL(rawURL, fileRoots);
  if (normalized) {
    return normalized;
  }
  try {
    const target = new URL(String(rawURL || "").trim());
    const opener = new URL(String(openerURL || "").trim());
    if (target.protocol !== "blob:" || target.origin === "null" || target.origin !== opener.origin) {
      return "";
    }
    return target.toString();
  } catch {
    return "";
  }
}

function normalizeResolvedFavicon(rawURL) {
  const value = String(rawURL || "").trim();
  if (
    value.length > 100 * 1024 ||
    !/^data:image\/(?:avif|gif|jpeg|png|vnd\.microsoft\.icon|webp|x-icon);base64,[a-z0-9+/]+={0,2}$/i.test(value)
  ) {
    return "";
  }
  return value;
}

function browserURLIsBlank(rawURL) {
  const url = String(rawURL || "").trim().toLowerCase();
  return !url || url === "about:blank";
}

function errorPageDetails(url) {
  if (!String(url || "").startsWith(errorPagePrefix)) return null;
  try {
    const details = JSON.parse(decodeURIComponent(url.slice(errorPagePrefix.length)));
    if (typeof details.url !== "string" || !/^file:\/\//.test(details.url)
      || typeof details.code !== "string" || typeof details.description !== "string") return null;
    return details;
  } catch { return null; }
}

function isFileURL(rawURL) {
  try {
    return new URL(String(rawURL || "").trim()).protocol === "file:";
  } catch {
    return false;
  }
}

function sameNormalizedURL(left, right, fileRoots = []) {
  const leftURL = normalizeURL(left, fileRoots);
  const rightURL = normalizeURL(right, fileRoots);
  return Boolean(leftURL && rightURL && leftURL === rightURL);
}

function sameNormalizedOrigin(left, right, fileRoots = []) {
  const leftURL = normalizeURL(left, fileRoots);
  const rightURL = normalizeURL(right, fileRoots);
  if (!leftURL || !rightURL) {
    return false;
  }
  try {
    const leftParsed = new URL(leftURL);
    const rightParsed = new URL(rightURL);
    if (leftParsed.protocol === "file:" || rightParsed.protocol === "file:") {
      return leftURL === rightURL;
    }
    return leftParsed.origin === rightParsed.origin;
  } catch {
    return false;
  }
}

function conventionalFaviconURL(rawURL) {
  try {
    const url = new URL(rawURL);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return "";
    }
    return `${url.origin}/favicon.ico`;
  } catch {
    return "";
  }
}

function trustedFileRoots(request) {
  if (!request?._fileAuthorized) {
    return [];
  }
  const roots = Array.isArray(request.fileRoots) ? request.fileRoots : [request.fileRoot];
  const normalized = [];
  for (const root of roots) {
    const value = normalizeFileRoot(root);
    if (value && !normalized.includes(value)) {
      normalized.push(value);
    }
  }
  return normalized;
}

function acceptTrustedFileRoots(slot, request) {
  for (const root of trustedFileRoots(request)) {
    if (!slot.fileRoots.includes(root)) {
      slot.fileRoots.push(root);
    }
  }
}

// Directory strings are project scopes; native confirmations use exact-file
// objects so their type cannot change when the underlying filesystem changes.
function normalizeFileRoot(rawRoot) {
  if (rawRoot && typeof rawRoot === "object" && typeof rawRoot.file === "string") {
    try {
      const file = fs.realpathSync(rawRoot.file);
      return file === rawRoot.file && fs.statSync(file).isFile() ? Object.freeze({ file }) : "";
    } catch { return ""; }
  }
  const value = String(rawRoot || "").trim();
  if (!value) {
    return "";
  }
  try {
    const resolved = fs.realpathSync(value);
    return fs.statSync(resolved).isDirectory() ? resolved : "";
  } catch {
    return "";
  }
}

function fileURLAllowed(url, roots) {
  if (url.username || url.password || (url.hostname && url.hostname !== "localhost")) {
    return false;
  }
  let target;
  try {
    target = fs.realpathSync(fileURLToPath(url));
    if (!fs.statSync(target).isFile()) {
      return false;
    }
  } catch (err) {
    if (err && err.code === "ENOENT") {
      try {
        target = path.resolve(fileURLToPath(url));
      } catch {
        return false;
      }
    } else {
      return false;
    }
  }
  return roots.some((root) => {
    // The scope type is fixed at approval time; replacing a file with a
    // directory must never turn a one-file confirmation into a subtree grant.
    return typeof root === "string" ? pathIsInside(target, root) : target === root.file;
  });
}

function pathIsInside(target, root) {
  const relative = path.relative(root, target);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function navigationNotAllowedError(rawURL) {
  const value = String(rawURL || "").trim();
  if (value.toLowerCase().startsWith("file:")) {
    return new Error("file URL is outside the session project");
  }
  return new Error("invalid browser url");
}

function pageMetadataScript() {
  return `(() => JSON.stringify({
    url: location.href,
    title: document.title,
    faviconURL: document.querySelector('link[rel~="icon"][href]')?.href || ""
  }))()`;
}

function selectionScript() {
  return `(() => {
  const selection = typeof window.getSelection === "function" ? window.getSelection() : null;
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return JSON.stringify({selectionText: ""});
  }
  const selectionElement = (node) => {
    if (!node) return null;
    return node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  };
  const editableSelector = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';
  const anchorElement = selectionElement(selection.anchorNode);
  const focusElement = selectionElement(selection.focusNode);
  if (anchorElement?.closest?.(editableSelector) || focusElement?.closest?.(editableSelector)) {
    return JSON.stringify({selectionText: ""});
  }
  const selectionText = String(selection.toString() || "").trim().slice(0, ${selectionMaxCharacters});
  return JSON.stringify({selectionText});
})()`;
}





function imageSize(buffer) {
  if (
    buffer.length >= 24 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  return { width: 0, height: 0 };
}

function browserZoomResult(factor) {
  const normalized = Number.isFinite(factor) ? factor : 1;
  return {
    factor: normalized,
    percent: Math.round(normalized * 100),
  };
}

function snapshot(slot, options = {}) {
  if (slot.parentSlot) return snapshot(slot.parentSlot, options);
  const webContents = slot.webContents;
  const pending = !webContents;
  const destroyed = Boolean(webContents?.isDestroyed());
  // A failed navigation may not commit. Its display URL must take precedence
  // over the previous entry, including an inert local-file error page.
  const errorPage = errorPageDetails(slot.navigationError ? slot.displayURL : slot.committedURL);
  const userNavigationPending = isUserNavigationPending(slot);
  let url = "about:blank";
  if (!destroyed) {
    if (errorPage) {
      url = errorPage.url;
    } else if (slot.navigationError && !browserURLIsBlank(slot.displayURL || slot.committedURL)) {
      url = String(slot.displayURL || slot.committedURL).trim();
    } else {
      const committed = normalizeURL(slot.committedURL, slot.fileRoots);
      const display = normalizeURL(slot.displayURL, slot.fileRoots);
      if (userNavigationPending && display) {
        url = display;
      } else if (committed && !browserURLIsBlank(committed)) {
        url = committed;
      } else if (display && !browserURLIsBlank(display)) {
        url = display;
      } else {
        url = committed || display || "about:blank";
      }
    }
  }
  const awaitingCommit = userNavigationPending && !sameNormalizedURL(url, slot.committedURL, slot.fileRoots);
  // The start page and website swap toolbars as soon as the address changes.
  // Chromium can still be reporting the previous page's history at that point.
  const historyReady = !pending && !destroyed && (!userNavigationPending
    || browserURLIsBlank(slot.historyEntries[slot.historyIndex]?.url) === browserURLIsBlank(url));
  const defaultTitle = browserURLIsBlank(url) ? "" : url;
  const title = destroyed ? "" : errorPage || slot.navigationError || awaitingCommit ? defaultTitle : slot.committedTitle || slot.displayTitle || defaultTitle;
  return {
    sessionID: slot.sessionID,
    tabID: slot.tabID,
    status: destroyed ? "lost" : pending ? "pending" : "detached",
    url,
    title,
    faviconURL: destroyed || (awaitingCommit && !sameNormalizedOrigin(url, slot.committedURL, slot.fileRoots)) ? "" : slot.faviconURL || "",
    canGoBack: historyReady && slot.historyIndex > 0,
    canGoForward: historyReady && slot.historyIndex + 1 < slot.historyEntries.length,
    profileID: "default",
    runtimeID: pending || destroyed ? "" : `webContents:${webContents.id}`,
    version: slot.version,
    loading: slot.loading === true,
    faviconStale: slot.faviconStale === true,
    navigationSettled: options.navigationSettled === true || undefined,
    activate: slot.activateOnCreate !== false,
    createdAt: slot.createdAt,
    updatedAt: slot.updatedAt,
    loadError: (slot.runtime?.error || slot.navigationError)
      ? {
          code: String((slot.runtime?.error || slot.navigationError).code || "ERR_FAILED"),
          description: String(slot.runtime?.error?.message || slot.navigationError?.description || ""),
        }
      : undefined,
  };
}

function lostSnapshot(slot) {
  return {
    sessionID: slot.sessionID,
    tabID: slot.tabID,
    status: "lost",
    url: "",
    title: "",
    canGoBack: false,
    canGoForward: false,
    profileID: "default",
    runtimeID: "",
    webviewRequestID: slot.webviewRequestID || undefined,
    version: slot.version + 1,
    loading: false,
    faviconStale: false,
    createdAt: slot.createdAt,
    updatedAt: new Date().toISOString(),
  };
}

function lostSnapshotFromRequest(request) {
  return {
    sessionID: String(request.sessionID || "").trim(),
    tabID: normalizeTabID(request.tabID),
    status: "lost",
    url: "",
    title: "",
    canGoBack: false,
    canGoForward: false,
    profileID: "default",
    runtimeID: "",
    webviewRequestID: String(request.webviewRequestID || request.requestID || "") || undefined,
    version: 0,
    loading: false,
    faviconStale: false,
    createdAt: "",
    updatedAt: new Date().toISOString(),
  };
}

module.exports = { BrowserHost };
