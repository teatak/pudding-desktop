const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow, ipcMain, nativeImage, session, webContents } = require("electron");

const { resolveBrowserFavicon } = require("../browser-favicon.cjs");
const { BrowserHost } = require("../browser-host.cjs");
const {browserContentsLifetime}=require('../browser-contents-lifetime.cjs');
const { prepareBrowserPresentation } = require("../browser-presentation.cjs");
const { managedBrowserPartition } = require("../browser-permissions.cjs");
const { hardenManagedBrowserWebview } = require("../browser-webview-security.cjs");

const smokeHome = fs.mkdtempSync(path.join(process.env.PUDDING_BROWSER_SMOKE_TEMP_ROOT || os.tmpdir(), "pudding-electron-browser-smoke-"));
app.setPath("userData", path.join(smokeHome, "user-data"));
if (['browser-frames','browser-dialogs','browser-webauthn','browser-files','browser-permissions','browser-site-data','browser-lifecycle'].includes(process.env.PUDDING_SMOKE_SCENARIO)) app.commandLine.appendSwitch('site-per-process');

if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-permissions') app.commandLine.appendSwitch('use-fake-device-for-media-stream');
if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-client-certificate') app.commandLine.appendSwitch('use-mock-keychain');

let window;
let server;
let host;
let failed = false;
let leaveForm = false;
let leaveConfirmations = 0;
let currentCheck = "startup";
let simulateWorkspaceOpenOnAutomationEnd = false;
const popupWindows = new Set();
const pendingPopupWaiters = [];
const registeredGuests=new WeakSet();
let lastCursor;

const timeout = setTimeout(() => finish(new Error(`Electron browser dev smoke timed out during ${currentCheck}`)), Number(process.env.PUDDING_SMOKE_TIMEOUT_MS || 60_000));
// Surface event-handler failures in CI instead of Electron's blocking error box.
process.on('uncaughtException',error=>{console.error(error);finish(error);});
process.on('unhandledRejection',error=>{console.error(error);finish(error);});
process.on('warning',warning=>{if(warning.name==='MaxListenersExceededWarning') finish(warning);});
// finish owns the exit status and waits for server cleanup. Electron's default
// last-window shutdown can otherwise exit 0 before app.exit(1) is reached.
app.on('window-all-closed',()=>{});

void app.whenReady().then(run).catch(finish);

async function run() {
  const pageBaseURL = await startPageServer();
  const projectRoot = path.join(smokeHome, "project");
  fs.mkdirSync(projectRoot, { recursive: true });
  const projectFile = path.join(projectRoot, "index.html");
  fs.writeFileSync(projectFile, "<!doctype html><title>Project File</title><main>Project file ready</main>");

  window = new BrowserWindow({
    show: false,
    width: 900,
    height: 700,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
      backgroundThrottling: false,
      preload: path.join(__dirname, "browser-dev-smoke-preload.cjs"),
    },
  });
  host = new BrowserHost(
    undefined,
    (cursor) => { lastCursor = cursor; },
    (event) => (event.action === "click" || event.action === "press-key" || event.action === "hover" || event.action === "drag" || event.action === "type" || event.action === "select")
      ? prepareSmokeAutomationClick(event)
      : event.action === "screenshot"
        ? prepareSmokeScreenshot(event)
        : undefined,
    (request) => {
      window.webContents.send("pudding-browser-smoke:webview-required", request);
    },
    (event) => (event.action === "click" || event.action === "press-key" || event.action === "hover" || event.action === "drag" || event.action === "type" || event.action === "select")
      ? finishSmokeAutomationClick()
      : event.action === "screenshot"
        ? finishSmokeScreenshot(event)
        : undefined,
    {
      downloadDirectory: () => path.join(smokeHome,'downloads'),
      downloadHistoryFile: path.join(smokeHome,'download-history.json'),
      showRecovery: (contents,data,signal)=>require('../browser-recovery-prompt.cjs').showBrowserRecovery(contents,data,signal,'zh-CN'),
      confirmLeave: () => { leaveConfirmations++; return leaveForm; },
      resolveFavicon: ({ url, pageURL }) => resolveBrowserFavicon({
        url,
        pageURL,
        allowCrossOrigin: true,
        fetch: (resource, init) => session.fromPartition(managedBrowserPartition).fetch(resource, init),
        nativeImage,
      }),
      created: (popupWindow) => {
        popupWindows.add(popupWindow);
        popupWindow.once("closed", () => popupWindows.delete(popupWindow));
        pendingPopupWaiters.shift()?.(popupWindow);
      },
    },
  );
  window.webContents.on("will-attach-webview", (event, webPreferences, params) => {
    if (!hardenManagedBrowserWebview(
      event,
      webPreferences,
      params,
      managedBrowserPartition,
      path.join(__dirname, "..", "browser-preload.cjs"),
      (url) => host.allowsAttachmentURL(url),
    )) {
      finish(new Error("smoke webview rejected by managed attachment policy"));
    }
  });
  ipcMain.on("pudding:browser:selection-changed", (event, payload) => {
    host.noteSelection(event.sender, payload);
  });
  ipcMain.on("pudding-browser-smoke:webview-register", (_event, payload) => {
    const target = webContents.fromId(Number(payload?.webContentsID));
    if(target && !target.isDestroyed() && !registeredGuests.has(target)) {
      registeredGuests.add(target);
      const key=`${payload.request.sessionID}:${payload.request.tabID}`,webContentsID=target.id;
      browserContentsLifetime(target).add(()=>{
        if(!window.isDestroyed()) window.webContents.send('pudding-browser-smoke:webview-closed',{key,webContentsID});
      });
    }
    void host.registerWebContents(payload?.request || {}, target).catch(finish);
  });
  await window.loadFile(path.join(__dirname, "browser-dev-smoke.html"));
  // Exercise the production snapshot and interaction policy in Chromium, not
  // a smoke-only copy that can keep restoring focus after the product changes.
  const focusHelper = require("../../web/node_modules/esbuild").buildSync({
    entryPoints: [path.join(__dirname, "../../web/src/browser/browserAutomationFocus.ts")],
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    globalName: "__puddingSmokeFocus",
  }).outputFiles[0].text;
  await window.webContents.executeJavaScript(focusHelper);
  window.webContents.focus();
  await new Promise((resolve) => setTimeout(resolve, 100));

  const fileTab = await host.ensure({
    sessionID: "smoke-session-a",
    tabID: "smoke-file",
    url: pathToFileURL(projectFile).toString(),
    fileRoot: projectRoot,
    _fileAuthorized: true,
  });
  await waitUntil(async () => (
    await host.observe({ sessionID: fileTab.sessionID, tabID: fileTab.tabID })
  ).text.includes("Project file ready"));

  const webTab = await host.ensure({ sessionID: "smoke-session-a", tabID: "smoke-web", url: `${pageBaseURL}/one` });
  currentCheck = "favicon localization";
  let localizedFaviconURL = "";
  await waitUntil(() => {
    localizedFaviconURL = host.listTabs({ sessionID: webTab.sessionID }).tabs.find((tab) => tab.tabID === webTab.tabID)?.faviconURL || "";
    return localizedFaviconURL.startsWith("data:image/png;base64,");
  });
  if (process.env.PUDDING_SMOKE_SCENARIO === "browser-favicon") {
    await require('./browser-favicon.cjs')({host,tab:webTab,pageBaseURL,nativeImage,waitUntil});
    finish();
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-permissions') {
    currentCheck = 'website permissions';
    await require('./browser-permissions.cjs')({host,tab:webTab,waitUntil,smokeHome});
    return finish();
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-site-data') {
    currentCheck = 'website data management';
    await require('./browser-site-data.cjs')({host,tab:webTab,waitUntil,smokeHome});
    finish();return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-site-info') {
    currentCheck = 'current website information';
    await require('./browser-site-info.cjs')({host,tab:webTab,waitUntil,smokeHome});
    finish();return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-network-auth') {
    currentCheck = 'network authentication';
    await require('./browser-network-auth.cjs')({host,tab:webTab,waitUntil,smokeHome});
    finish();return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-auth-reset') {
    currentCheck = 'authentication reset';
    await require('./browser-auth-reset.cjs')({host,tab:webTab,waitUntil,smokeHome});
    finish();return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-lifecycle') {
    currentCheck='browser lifecycle stability';
    await require('./browser-lifecycle.cjs')({host,window,waitUntil,smokeHome});
    finish();return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-client-certificate') {
    currentCheck = 'client certificate mutual TLS';
    await require('./browser-client-certificate.cjs')({host,tab:webTab,waitUntil});
    finish();return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-files') {
    currentCheck = 'file uploads and downloads';
    await require('./browser-files.cjs')({host,tab:webTab,waitUntil,smokeHome});
    finish();return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-recovery') {
    currentCheck='renderer recovery';
    await require('./browser-recovery.cjs')({host,tab:webTab,waitUntil,smokeHome});
    finish();return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === "browser-targeting") {
    await checkBrowserTargeting(webTab, pageBaseURL);
    await checkBrowserRowsAndScrolling(webTab, pageBaseURL);
    await checkBrowserBackgroundClicks(webTab, pageBaseURL);
    await checkBrowserObservation(webTab, pageBaseURL);
    await checkBrowserActionSafety(webTab, pageBaseURL);
    await checkBrowserFormValues(webTab, pageBaseURL);
    await checkBrowserHover(webTab, pageBaseURL);
    await checkBrowserKeysAndWait(webTab, pageBaseURL);
    currentCheck='complex pointer and selection interactions';
    await require('./browser-complex-interactions.cjs')({host,target:{sessionID:webTab.sessionID,tabID:webTab.tabID},contents:host.getSlot(webTab).webContents,waitUntil,cancellation:true});
    finish();
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-background') {
    await checkBrowserBackgroundClicks(webTab,pageBaseURL);
    finish();return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-rows') {
    await checkBrowserTargeting(webTab, pageBaseURL);
    for (let attempt = 0; attempt < Number(process.env.PUDDING_SMOKE_ROWS_REPEAT || 3); attempt++) {
      if (attempt) await host.reload({sessionID:webTab.sessionID, tabID:webTab.tabID});
      await checkBrowserRowsAndScrolling(webTab, pageBaseURL);
      console.log(`browser rows repeat ${attempt + 1} passed`);
    }
    finish();
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-dialogs') {
    currentCheck = 'browser dialogs';
    await require('./browser-dialogs.cjs')({host, tab:webTab, pageBaseURL, waitUntil});
    finish();
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-webauthn') {
    currentCheck = 'browser WebAuthn';
    await require('./browser-webauthn.cjs')({host, tab:webTab, pageBaseURL, waitUntil});
    finish();
    return;
  }
  if (process.env.PUDDING_SMOKE_SCENARIO === 'browser-frames') {
    currentCheck = 'cross-origin frames and popup operations';
    await require('./browser-frames.cjs')({host, tab:webTab, pageBaseURL, waitUntil, window});
    finish();
    return;
  }
  currentCheck = "beforeunload preserves the original form";
  const first = await host.ensure({ sessionID: "smoke-form", tabID: "first", url: `${pageBaseURL}/one` });
  const form = await host.ensure({ sessionID: "smoke-form", tabID: "form", url: `${pageBaseURL}/one` });
  const formRequest = { sessionID: form.sessionID, tabID: form.tabID };
  const formContents = host.getSlot(formRequest).webContents;
  await formContents.executeJavaScript(`document.body.innerHTML = '<input id="draft">'; document.querySelector('#draft').value = 'unsaved draft'; window.onbeforeunload = (event) => { event.preventDefault(); event.returnValue = ''; }; void 0;`, true);
  await assert.rejects(host.closeTab(formRequest), { code: "browser_close_cancelled" });
  assert.equal(leaveConfirmations, 1);
  assert.equal(host.getSlot(formRequest).webContents, formContents);
  assert.equal(await formContents.executeJavaScript("document.querySelector('#draft').value"), "unsaved draft");
  const last = await host.ensure({ sessionID: form.sessionID, tabID: "last", url: `${pageBaseURL}/two` });
  const lastContents = host.getSlot(last).webContents;
  await assert.rejects(host.closeSession({sessionID: form.sessionID}), {code:"browser_close_cancelled", closedTabIDs:[first.tabID]});
  assert.equal(leaveConfirmations, 2);
  assert.equal(host.getSlot(first), null);
  assert.equal(host.getSlot(formRequest).webContents, formContents);
  assert.equal(await formContents.executeJavaScript("document.querySelector('#draft').value"), "unsaved draft");
  assert.equal(host.getSlot(last).webContents, lastContents);
  leaveForm = true;
  await host.closeSession({sessionID: form.sessionID});
  assert.equal(leaveConfirmations, 3);
  assert.equal(lastContents.isDestroyed(), true);
  assert.equal(formContents.isDestroyed(), true);
  assert.equal(host.getSlot(formRequest), null);
  console.log("beforeunload: single and batch cancellation preserved the draft; confirmed close released the remaining tabs");
  if (process.env.PUDDING_SMOKE_SCENARIO === "browser-close") { finish(); return; }
  const runtimeID = webTab.runtimeID;
  await host.loadURL({ sessionID: webTab.sessionID, tabID: webTab.tabID, url: `${pageBaseURL}/two` });
  assert.equal((await host.back({ sessionID: webTab.sessionID, tabID: webTab.tabID })).url, `${pageBaseURL}/one`);
  assert.equal((await host.forward({ sessionID: webTab.sessionID, tabID: webTab.tabID })).url, `${pageBaseURL}/two`);

  const blankHistoryTab = await host.ensure({ sessionID: "smoke-session-a", tabID: "smoke-blank-history", url: "about:blank" });
  const hashHistoryURL = `${pageBaseURL}/two#dashboard`;
  await host.loadURL({ sessionID: blankHistoryTab.sessionID, tabID: blankHistoryTab.tabID, url: hashHistoryURL });
  const blankHistoryBack = await host.back({ sessionID: blankHistoryTab.sessionID, tabID: blankHistoryTab.tabID });
  assert.equal(blankHistoryBack.url, "about:blank");
  assert.equal(blankHistoryBack.canGoBack, false);
  assert.equal(blankHistoryBack.canGoForward, true);
  assert.equal((await host.forward({ sessionID: blankHistoryTab.sessionID, tabID: blankHistoryTab.tabID })).url, hashHistoryURL);
  await host.closeTab({ sessionID: blankHistoryTab.sessionID, tabID: blankHistoryTab.tabID });

  await host.loadURL({ sessionID: webTab.sessionID, tabID: webTab.tabID, url: `${pageBaseURL}/form` });
  currentCheck = "browser selection cache";
  // Model a user selecting inside the page before returning to the composer.
  // Automation restores prior focus, so start with this guest focused and wait
  // for the selection tracker instead of racing blur against selectionchange.
  await window.webContents.executeJavaScript(`document.querySelector('webview[data-browser-key="${webTab.sessionID}:${webTab.tabID}"]').focus()`);
  await host.click({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#select-text" });
  await waitUntil(() => host.getSlot({ sessionID: webTab.sessionID, tabID: webTab.tabID }).selectionText === "Selected browser context");
  await window.webContents.executeJavaScript("document.getElementById('host-composer').focus()");
  let selectedBrowserContext;
  await waitUntil(async () => {
    selectedBrowserContext = await host.readSelection({
      sessionID: webTab.sessionID,
      tabID: webTab.tabID,
    });
    return selectedBrowserContext.selectionText === "Selected browser context";
  });
  assert.equal(selectedBrowserContext.selectionText, "Selected browser context");
  assert.deepEqual(
    await host.readSelection({ sessionID: fileTab.sessionID, tabID: fileTab.tabID }),
    { selectionText: "" },
  );
  currentCheck = "browser child frame selection";
  const browserSlot = host.getSlot({ sessionID: webTab.sessionID, tabID: webTab.tabID });
  let selectionFrame;
  await waitUntil(() => {
    selectionFrame = browserSlot.webContents.mainFrame.framesInSubtree.find(
      (frame) => frame.url === `${pageBaseURL}/selection-frame`,
    );
    return Boolean(selectionFrame);
  });
  await selectionFrame.executeJavaScript(`(() => {
    const range = document.createRange();
    range.selectNodeContents(document.getElementById("child-selection"));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  })()`);
  host.noteSelection(browserSlot.webContents, { selectionText: "" });
  const childFrameContext = await host.readSelection({
    sessionID: webTab.sessionID,
    tabID: webTab.tabID,
  });
  assert.equal(childFrameContext.selectionText, "Selected child frame context");
  currentCheck = "focus isolation";
  await window.webContents.executeJavaScript(`(() => {
    const composer = document.getElementById("host-composer");
    const tabs = document.getElementById("tabs");
    const target = document.querySelector('webview[data-browser-key="smoke-session-a:smoke-web"]');
    tabs.inert = true;
    tabs.setAttribute("aria-hidden", "true");
    tabs.style.position = "absolute";
    tabs.style.right = "-832px";
    tabs.style.width = "800px";
    document.body.style.overflow = "hidden";
    composer.value = "host-draft";
    composer.focus();
    composer.setSelectionRange(2, 7, "backward");
    return document.activeElement === composer;
  })()`);
  await host.click({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#target-button" });
  await assert.rejects(
    host.type({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#target-button", text: "must-not-apply", clear: true }),
    /target is not editable/,
  );
  await host.scroll({ sessionID: webTab.sessionID, tabID: webTab.tabID, deltaY: 200 });
  assert.deepEqual(
    await window.webContents.executeJavaScript(`(() => {
      const composer = document.getElementById("host-composer");
      return {
        activeElementID: document.activeElement?.id || "",
        composerValue: composer.value,
        selectionStart: composer.selectionStart,
        selectionEnd: composer.selectionEnd,
        selectionDirection: composer.selectionDirection,
      };
    })()`),
    {
      activeElementID: "host-composer",
      composerValue: "host-draft",
      selectionStart: 2,
      selectionEnd: 7,
      selectionDirection: "backward",
    },
  );
  await window.webContents.executeJavaScript(`(() => {
    const address = document.getElementById("host-address");
    address.focus();
    address.setSelectionRange(8, 20, "forward");
  })()`);
  await host.click({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#target-button" });
  assert.deepEqual(
    await window.webContents.executeJavaScript(`(() => {
      const address = document.getElementById("host-address");
      return {
        activeElementID: document.activeElement?.id || "",
        selectionStart: address.selectionStart,
        selectionEnd: address.selectionEnd,
        selectionDirection: address.selectionDirection,
      };
    })()`),
    { activeElementID: "host-address", selectionStart: 8, selectionEnd: 20, selectionDirection: "forward" },
  );
  currentCheck = "host focus user interaction";
  await require("./browser-host-focus.cjs")({ host, window, tab: webTab, waitUntil });
  simulateWorkspaceOpenOnAutomationEnd = true;
  await host.click({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#target-button" });
  simulateWorkspaceOpenOnAutomationEnd = false;
  assert.deepEqual(
    await window.webContents.executeJavaScript(`(() => {
      const tabs = document.getElementById("tabs");
      return {ariaHidden: tabs.getAttribute("aria-hidden"), inert: tabs.inert, right: tabs.style.right};
    })()`),
    { ariaHidden: "false", inert: false, right: "0px" },
  );
  await window.webContents.executeJavaScript(`(() => {
    const composer = document.getElementById("host-composer");
    const tabs = document.getElementById("tabs");
    tabs.inert = true;
    tabs.setAttribute("aria-hidden", "true");
    tabs.style.right = "-832px";
    composer.focus();
    composer.setSelectionRange(2, 7, "backward");
  })()`);
  currentCheck = "plain input click handoff";
  await host.click({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#plain-target" });
  const plainTyped = await host.type({ sessionID: webTab.sessionID, tabID: webTab.tabID, text: "plain-value", clear: true });
  assert.equal(plainTyped.result.valueLength, "plain-value".length);
  currentCheck = "controlled input click handoff";
  await host.click({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#target" });
  let typed;
  try {
    typed = await host.type({ sessionID: webTab.sessionID, tabID: webTab.tabID, text: "webview-only", clear: true });
  } catch (error) {
    const observation = await host.observe({ sessionID: webTab.sessionID, tabID: webTab.tabID });
    const hostDraft = await window.webContents.executeJavaScript(`document.getElementById("host-composer").value`);
    console.error(JSON.stringify({ hostDraft, target: observation.elements.find((element) => element.selector === "#target") }));
    throw error;
  }
  assert.equal(typed.result.valueLength, "webview-only".length);
  currentCheck = "textarea input isolation";
  await host.click({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#target-textarea" });
  const textareaTyped = await host.type({ sessionID: webTab.sessionID, tabID: webTab.tabID, text: "textarea-value", clear: true });
  currentCheck = "contenteditable input isolation";
  let editorTyped;
  try {
    await window.webContents.executeJavaScript(`(() => {
      const tabs = document.getElementById("tabs");
      tabs.style.opacity = "0";
      tabs.style.visibility = "hidden";
    })()`);
    await host.click({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#target-editor" });
    editorTyped = await host.type({ sessionID: webTab.sessionID, tabID: webTab.tabID, text: "editor-value" });
  } catch (error) {
    console.error(JSON.stringify(await host.observe({ sessionID: webTab.sessionID, tabID: webTab.tabID })));
    throw error;
  }
  assert.equal(textareaTyped.result.valueLength, "textarea-value".length);
  assert.equal(editorTyped.result.valueLength, "editor-value".length);
  const formText = (await host.observe({ sessionID: webTab.sessionID, tabID: webTab.tabID })).text;
  assert.match(formText, /Plain:plain-value[\s\S]*plain-beforeinput:1 plain-input:1/);
  assert.match(formText, /Controlled:webview-only[\s\S]*beforeinput:1 input:1[\s\S]*Clicked:3[\s\S]*Trusted:true/);
  assert.match(formText, /Editor:editor-value/);
  assert.deepEqual(
    await window.webContents.executeJavaScript(`(() => ({
      activeElementID: document.activeElement?.id || "",
      composerValue: document.getElementById("host-composer").value,
      tabsInert: document.getElementById("tabs").inert,
      tabsOpacity: document.getElementById("tabs").style.opacity,
      tabsRight: document.getElementById("tabs").style.right,
      tabsVisibility: document.getElementById("tabs").style.visibility,
    }))()`),
    {
      activeElementID: "host-composer",
      composerValue: "host-draft",
      tabsInert: true,
      tabsOpacity: "0",
      tabsRight: "-832px",
      tabsVisibility: "hidden",
    },
  );
  await window.webContents.executeJavaScript(`(() => {
    const target = document.querySelector('webview[data-browser-key="smoke-session-a:smoke-web"]');
    const tabs = document.getElementById("tabs");
    tabs.inert = false;
    tabs.removeAttribute("aria-hidden");
    tabs.style.opacity = "";
    tabs.style.position = "";
    tabs.style.right = "";
    tabs.style.visibility = "";
    tabs.style.width = "";
    target.style.opacity = "";
    target.style.visibility = "";
  })()`);

  currentCheck = "other session page";
  const otherTab = await host.ensure({ sessionID: "smoke-session-b", tabID: "smoke-other", url: `${pageBaseURL}/other` });
  assert.equal(host.listTabs({ sessionID: "smoke-session-a" }).tabs.length, 2);
  assert.equal(host.listTabs({ sessionID: "smoke-session-b" }).tabs.length, 1);
  assert.equal((await host.ensure({ sessionID: webTab.sessionID, tabID: webTab.tabID, url: `${pageBaseURL}/form` })).runtimeID, runtimeID);
  // ensure waits for the navigation commit, which can precede the document body.
  let otherPage;
  await waitUntil(async () => {
    otherPage = await host.observe({ sessionID: otherTab.sessionID, tabID: otherTab.tabID });
    return otherPage.url === `${pageBaseURL}/other` && otherPage.readyState === "complete";
  });
  assert.match(otherPage.text, /Other session/);
  currentCheck = "background session input";
  await host.loadURL({ sessionID: otherTab.sessionID, tabID: otherTab.tabID, url: `${pageBaseURL}/form` });
  await window.webContents.executeJavaScript(`(() => {
    const composer = document.getElementById("host-composer");
    const tabs = document.getElementById("tabs");
    tabs.inert = true;
    tabs.setAttribute("aria-hidden", "true");
    tabs.style.position = "absolute";
    tabs.style.right = "-832px";
    tabs.style.width = "800px";
    composer.focus();
    composer.setSelectionRange(1, 4, "forward");
  })()`);
  await host.click({ sessionID: otherTab.sessionID, tabID: otherTab.tabID, selector: "#target" });
  const backgroundTyped = await host.type({ sessionID: otherTab.sessionID, tabID: otherTab.tabID, text: "background-value", clear: true });
  assert.equal(backgroundTyped.result.valueLength, "background-value".length);
  assert.match((await host.observe({ sessionID: otherTab.sessionID, tabID: otherTab.tabID })).text, /Controlled:background-value[\s\S]*beforeinput:1 input:1/);
  assert.match((await host.observe({ sessionID: webTab.sessionID, tabID: webTab.tabID })).text, /Controlled:webview-only/);
  assert.deepEqual(
    await window.webContents.executeJavaScript(`(() => {
      const composer = document.getElementById("host-composer");
      return {
        activeElementID: document.activeElement?.id || "",
        composerValue: composer.value,
        selectionStart: composer.selectionStart,
        selectionEnd: composer.selectionEnd,
        selectionDirection: composer.selectionDirection,
      };
    })()`),
    {
      activeElementID: "host-composer",
      composerValue: "host-draft",
      selectionStart: 1,
      selectionEnd: 4,
      selectionDirection: "forward",
    },
  );
  await window.webContents.executeJavaScript(`(() => {
    const tabs = document.getElementById("tabs");
    tabs.inert = false;
    tabs.removeAttribute("aria-hidden");
    tabs.style.position = "";
    tabs.style.right = "";
    tabs.style.width = "";
  })()`);

  await host.loadURL({ sessionID: webTab.sessionID, tabID: webTab.tabID, url: `${pageBaseURL}/popup-parent` });
  currentCheck = "target blank referrer";
  const existingTabIDs = new Set(host.listTabs({ sessionID: webTab.sessionID }).tabs.map((tab) => tab.tabID));
  await host.click({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#open-managed-tab" });
  let linkedTab;
  await waitUntil(() => {
    linkedTab = host.listTabs({ sessionID: webTab.sessionID }).tabs.find((tab) => !existingTabIDs.has(tab.tabID));
    // The child is registered before Chromium commits its destination.
    return linkedTab?.status === "detached" && !linkedTab.loading
      && linkedTab.url === pageBaseURL + "/referrer-child" && linkedTab.title === "Referrer child";
  });
  currentCheck = "committed target blank referrer";
  assert.equal(linkedTab.activate, false, 'a link opened by automation stays in the background');
  let linkedTabText = "";
  await waitUntil(async () => {
    linkedTabText = (await host.observe({ sessionID: linkedTab.sessionID, tabID: linkedTab.tabID })).text;
    return /Referrer: .*\/popup-parent/.test(linkedTabText);
  });
  assert.match(linkedTabText, /Referrer: .*\/popup-parent/);

  currentCheck = "background keyboard link activation";
  const linkSource = { sessionID: webTab.sessionID, tabID: webTab.tabID };
  await host.pressKey({ ...linkSource, selector: "#open-managed-tab", key: "Enter" });
  const openedByKey = await host.wait({
    ...linkSource, condition: "newTab", knownIDs: [...existingTabIDs, linkedTab.tabID],
    url: pageBaseURL + "/referrer-child", timeoutMs: 5000,
  });
  const keyboardTabID = openedByKey.result.targets[0].tabID;
  const keyboardTab = host.listTabs(linkSource).tabs.find(tab => tab.tabID === keyboardTabID);
  assert.equal(keyboardTab.activate, false, "Enter must open the link in the background just like a click");
  await host.closeTab({ sessionID: webTab.sessionID, tabID: keyboardTabID });

  currentCheck = "window.open about blank creation";
  const blankPopupPromise = nextPopupWindow();
  await host.click({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#open-blank" });
  const blankPopup = await blankPopupPromise;
  currentCheck = "window.open about blank document.write";
  await waitUntil(async () => /about blank ready/.test(await blankPopup.webContents.executeJavaScript("document.body?.innerText || ''")));
  assert.equal(blankPopup.webContents.getURL(), "about:blank");
  assert.equal(blankPopup.isVisible(), true, 'a native popup remains available to the user');
  assert.equal(blankPopup.isFocused(), false, 'an automated popup must not take native focus');
  assert.equal(await blankPopup.webContents.executeJavaScript("window.opener !== null"), true);
  currentCheck = "window.open parent to child postMessage";
  await host.click({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#message-blank" });
  await waitUntil(async () => /parent ready/.test(await blankPopup.webContents.executeJavaScript("document.body?.innerText || ''")));
  currentCheck = "window.open named reuse";
  await host.click({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#reuse-blank" });
  assert.match((await host.observe({ sessionID: webTab.sessionID, tabID: webTab.tabID })).text, /named window reused/);
  await host.click({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#focus-blank" });
  currentCheck = "window.open parent proxy close";
  const blankClosed = new Promise((resolve) => blankPopup.once("closed", resolve));
  await host.click({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#close-blank" });
  await blankClosed;

  currentCheck = "blob window.open creation";
  const blobPopupPromise = nextPopupWindow();
  await host.click({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#open-blob" });
  const blobPopup = await blobPopupPromise;
  currentCheck = "blob window.open load";
  await waitUntil(async () => /blob popup ready/.test(await blobPopup.webContents.executeJavaScript("document.body?.innerText || ''")));
  assert.match(blobPopup.webContents.getURL(), /^blob:http:\/\/127\.0\.0\.1:/);
  const blobClosed = new Promise((resolve) => blobPopup.once("closed", resolve));
  const blobTarget = host.listWindows(host.getSlot(webTab)).find(item => item.url === blobPopup.webContents.getURL());
  const waitClosed = assert.rejects(host.wait({
    sessionID: webTab.sessionID, tabID: webTab.tabID, windowID: blobTarget.windowID,
    condition: "visible", selector: "#never-created",
  }), {code: "browser_page_closed"});
  blobPopup.close();
  await Promise.all([blobClosed, waitClosed]);

  currentCheck = "window.open popup creation";
  const popupPromise = nextPopupWindow();
  await host.click({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#open-popup" });
  const popup = await popupPromise;
  currentCheck = "window.open popup load";
  await waitForLoad(popup.webContents);
  assert.equal(await popup.webContents.executeJavaScript("window.opener !== null"), true);
  assert.equal(await popup.webContents.executeJavaScript("typeof window.opener.postMessage"), "function");
  currentCheck = "opener postMessage";
  await waitUntil(async () => /popup ready/.test((await host.observe({ sessionID: webTab.sessionID, tabID: webTab.tabID })).text));
  await popup.webContents.executeJavaScript("window.focus(); true");
  const popupClosed = new Promise((resolve) => popup.once("closed", resolve));
  await popup.webContents.executeJavaScript("setTimeout(() => window.close(), 0); true");
  currentCheck = "window.close";
  await popupClosed;

  currentCheck = "noopener popup creation";
  const detachedPopupPromise = nextPopupWindow();
  await host.click({ sessionID: webTab.sessionID, tabID: webTab.tabID, selector: "#open-detached" });
  const detachedPopup = await detachedPopupPromise;
  currentCheck = "noopener popup load";
  await waitForLoad(detachedPopup.webContents);
  assert.deepEqual(
    await detachedPopup.webContents.executeJavaScript("({ openerMissing: window.opener === null, referrer: document.referrer })"),
    { openerMissing: true, referrer: "" },
  );
  const detachedClosed = new Promise((resolve) => detachedPopup.once("closed", resolve));
  detachedPopup.close();
  await detachedClosed;

  currentCheck = "screenshot";
  await window.webContents.executeJavaScript(`(() => {
    const tabs = document.getElementById("tabs");
    tabs.style.opacity = "0";
    tabs.style.visibility = "hidden";
  })()`);
  const screenshot = await host.screenshot({ sessionID: webTab.sessionID, tabID: webTab.tabID });
  assert.equal(screenshot.mime, "image/png");
  assert.ok(screenshot.size > 0);
  assert.equal(screenshot.viewportWidth, 800);
  assert.equal(screenshot.viewportHeight, 600);
  assert.deepEqual(
    await window.webContents.executeJavaScript(`(() => {
      const tabs = document.getElementById("tabs");
      return {opacity: tabs.style.opacity, visibility: tabs.style.visibility};
    })()`),
    { opacity: "0", visibility: "hidden" },
  );
  currentCheck = "file grant revocation";
  assert.deepEqual(await host.revokeFileAccess({ sessionID: "smoke-session-a" }), { closedTabIDs: ["smoke-file"] });
  assert.equal(host.listTabs({ sessionID: "smoke-session-a" }).tabs.length, 2);

  process.stdout.write(JSON.stringify({ ok: true, checks: ["file", "favicon", "multi-tab", "multi-session", "history", "blank-hash-history", "browser-selection-cache", "focus-isolation", "input-components", "background-input", "target-blank-referrer", "window-open-about-blank", "parent-child-window-proxy", "named-window-reuse", "blob-window", "window-open", "opener-post-message", "window-close-focus", "noopener-noreferrer", "screenshot", "revoke"] }) + "\n");
  finish();
}

async function checkBrowserFormValues(tab, baseURL) {
  currentCheck = "native form selection, commit and stale coordinate protection";
  const request={sessionID:tab.sessionID,tabID:tab.tabID};
  await host.ensure({...request,url:`${baseURL}/form`});
  const guest=host.getSlot(request).webContents;
  await guest.executeJavaScript(`(() => {
    document.body.innerHTML='<select id="dns"><option value="TLSA">TLS</option><option value="MX">Mail</option></select><input type="datetime-local" id="when"><input id="controlled"><input id="blocked" value="original"><div role="combobox" id="combo" tabindex="0">Choose</div><div role="listbox"><div role="option" id="option" aria-selected="false">Option A</div></div><div style="height:1500px"></div>';
    window.selected='';window.committed='';window.blockedCommits=[];
    document.querySelector('#dns').insertAdjacentHTML('afterend','<select id="group"><option>Choose</option><option value="grp">A</option><option value="grp">B</option></select><input id="short" maxlength="4" value="ab">');
    window.formEvents=[];
    for (const type of ['beforeinput','input','change']) {
      document.querySelector('#short').addEventListener(type,e=>window.formEvents.push([type,e.target.value]));
      document.querySelector('#group').addEventListener(type,e=>window.formEvents.push([type,e.target.selectedOptions[0].label]));
    }
    document.querySelector('#dns').addEventListener('change',event=>window.selected=event.target.value);
    document.querySelector('#when').addEventListener('change',event=>window.committed=event.target.value);
    document.querySelector('#controlled').addEventListener('change',event=>event.target.value='rejected');
    document.querySelector('#blocked').addEventListener('beforeinput',event=>event.preventDefault());
    document.querySelector('#blocked').addEventListener('change',event=>window.blockedCommits.push(event.target.value));
    document.querySelector('#option').addEventListener('click',event=>event.target.setAttribute('aria-selected','true'));
  })()`);
  const observed=await host.observe(request);
  assert.equal(observed.coordinateSpace,'viewport_css_pixels');
  const ref=id=>observed.elements.find(e=>e.selector===id).ref;
  const selected=await host.select({...request,selector:ref('#dns'),label:'Mail'});
  assert.equal(selected.result.value,'MX');
  assert.equal(selected.result.effect,'unverified');
  assert.equal(await guest.executeJavaScript('window.selected'),'MX');
  await assert.rejects(host.type({...request,selector:ref('#short'),text:'123456',clear:true,commit:true}),/maxlength/);
  await assert.rejects(host.type({...request,selector:ref('#short'),text:'123',commit:true}),/maxlength/);
  await assert.rejects(host.select({...request,selector:ref('#group'),value:'grp'}),/ambiguous/);
  assert.deepEqual(await guest.executeJavaScript('[document.querySelector("#short").value,document.querySelector("#group").selectedIndex,window.formEvents]'),['ab',0,[]]);
  const group=await host.select({...request,selector:ref('#group'),label:'B'});
  assert.equal(group.result.label,'B');
  assert.deepEqual(await guest.executeJavaScript('window.formEvents'),[['input','B'],['change','B']]);
  await host.type({...request,selector:ref('#short'),text:'12',commit:true});
  assert.equal(await guest.executeJavaScript('document.querySelector("#short").value'),'ab12');
  const typed=await host.type({...request,selector:ref('#when'),text:'2026-11-06T10:30',clear:true,commit:true});
  assert.equal(typed.result.committed,true);
  assert.equal(await guest.executeJavaScript('window.committed'),'2026-11-06T10:30');
  await host.type({...request,selector:ref('#when'),text:'',clear:true,commit:true});
  assert.equal(await guest.executeJavaScript('window.committed'),'');
  await assert.rejects(host.type({...request,selector:ref('#controlled'),text:'desired',clear:true,commit:true}),/expected value/);
  await assert.rejects(host.type({...request,selector:ref('#blocked'),text:'desired',clear:true,commit:true}),/expected value/);
  await assert.rejects(host.type({...request,selector:ref('#blocked'),text:'original',clear:true,commit:true}),/expected value/);
  assert.deepEqual(await guest.executeJavaScript('[document.querySelector("#blocked").value,window.blockedCommits]'),['original',[]]);
  await assert.rejects(host.select({...request,selector:ref('#combo'),label:'Option A'}),/native select/);
  assert.ok(observed.elements.some(e=>e.role==='listbox'));
  await host.click({...request,selector:ref('#option')});
  assert.equal((await host.observe(request)).elements.find(e=>e.selector==='#option').selected,true);
  const shot=await host.screenshot(request);
  await host.scroll({...request,deltaY:200});
  await assert.rejects(host.click({...request,x:50,y:20,observationID:shot.observationID}),/observation expired/);
  assert.equal(await guest.executeJavaScript('window.selected'),'MX','stale coordinates must not change the form');
  await host.select({...request,selector:'#dns',value:'TLSA'});
  assert.equal(await guest.executeJavaScript('window.selected'),'TLSA');

  currentCheck = "preserve form values when Chromium would discard or rewrite input";
  await guest.executeJavaScript(`(() => {
    document.body.innerHTML='<input id="amount" type="number" value="42"><input id="day" type="date" value="2026-12-12"><input id="subject" value="draft">';
    window.formEvents=[];
    for (const field of document.querySelectorAll('input')) {
      for (const type of ['beforeinput','input','change']) field.addEventListener(type,()=>window.formEvents.push(type));
    }
  })()`);
  for (const [selector,text] of [['#amount','12,5'],['#day','2026-02-31'],['#subject','first\nsecond']]) {
    await assert.rejects(host.type({...request,selector,text,clear:true,commit:true}),/invalid input/);
  }
  assert.deepEqual(await guest.executeJavaScript('[...Array.from(document.querySelectorAll("input"),el=>el.value),window.formEvents]'),
    ['42','2026-12-12','draft',[]]);
  await host.type({...request,selector:'#amount',text:'12.5',clear:true,commit:true});
  assert.equal(await guest.executeJavaScript('document.querySelector("#amount").value'),'12.5');

  currentCheck = "draft restored asynchronously on focus";
  await guest.executeJavaScript(`(() => {
    window.formEvents=[];
    const input=document.querySelector('#subject');
    input.onfocus=()=>queueMicrotask(()=>{input.value='restored draft';});
  })()`);
  await assert.rejects(host.type({...request,selector:'#subject',text:'replacement',clear:true,commit:true}),/reference expired/);
  assert.deepEqual(await guest.executeJavaScript('[document.querySelector("#subject").value,window.formEvents]'),['restored draft',[]]);

  currentCheck = "multi-select becomes single during focus";
  await guest.executeJavaScript(`(() => {
    document.body.innerHTML='<select id="choices" multiple><option selected>A</option><option>B</option><option>C</option></select>';
    const choices=document.querySelector('#choices');
    choices.onfocus=()=>queueMicrotask(()=>{choices.multiple=false;});
    window.formEvents=[];
    for (const type of ['input','change']) choices.addEventListener(type,()=>window.formEvents.push(type));
  })()`);
  const choices=(await host.observe(request)).elements.find(el=>el.selector==='#choices');
  await assert.rejects(host.select({...request,selector:choices.ref,values:['B','C']}),/reference expired/);
  assert.deepEqual(await guest.executeJavaScript('[document.querySelector("#choices").value,window.formEvents]'),['A',[]]);

  currentCheck = "form controls named after DOM methods and parent properties";
  await guest.executeJavaScript(`(() => {
    document.body.innerHTML='<form id="draft" aria-label="Draft"><input id="secret" type="password" name="getAttribute" value="private-test-value"><input id="note" name="matches"><button id="save">Save</button></form>';
    const form = document.querySelector('form');
    for (const name of ['getRootNode','getBoundingClientRect','parentElement','assignedSlot','ownerDocument','tagName','nodeType','shadowRoot','childNodes','action','method','target']) {
      const field=document.createElement('input');
      field.type='hidden'; field.name=name; form.append(field);
    }
    window.saved=0;
    form.onsubmit=e=>{e.preventDefault();window.saved++;};
  })()`);
  const draft = await host.observe({...request,textMode:'viewport'});
  assert.ok(draft.text.includes('Save'));
  assert.ok(draft.controlTree.some(n=>n.role==='form' && n.name==='Draft'));
  assert.ok(!JSON.stringify(draft).includes('private-test-value'));
  const save = draft.elements.find(e=>e.selector==='#save').ref;
  await host.type({...request,selector:draft.elements.find(e=>e.selector==='#note').ref,text:'note'});
  await host.click({...request,selector:save});
  assert.equal(await guest.executeJavaScript('window.saved'),1);

  currentCheck = "editable hosts and ARIA actions without tab stops";
  await guest.executeJavaScript(`(() => {
    document.body.innerHTML='<div id="empty" contenteditable><b id="nested">Draft</b></div><div id="plain" contenteditable="plaintext-only">Text</div><div id="toggle" role="switch" aria-checked="false" tabindex="-1">Switch</div><div role="menuitemcheckbox" aria-checked="mixed" tabindex="-1">Mark</div><div role="menuitemradio" aria-checked="true" tabindex="-1">Pick</div>';
    document.querySelector('#toggle').addEventListener('click',e=>e.currentTarget.setAttribute('aria-checked','true'));
  })()`);
  const controls = (await host.observe(request)).elements;
  assert.ok(controls.some(e=>e.selector==='#empty'));
  assert.ok(!controls.some(e=>e.selector==='#nested'));
  assert.equal(controls.find(e=>e.role==='menuitemcheckbox').indeterminate,true);
  assert.equal(controls.find(e=>e.role==='menuitemradio').checked,true);
  const toggle = controls.find(e=>e.role==='switch');
  assert.equal(toggle.checked,false);
  await host.click({...request,selector:toggle.ref});
  assert.equal((await host.observe(request)).elements.find(e=>e.role==='switch').checked,true);
  await host.type({...request,selector:controls.find(e=>e.selector==='#plain').ref,text:'Edited',clear:true});
  assert.equal(await guest.executeJavaScript('document.querySelector("#plain").innerText'),'Edited');

  currentCheck = "selections beyond the option preview";
  await guest.executeJavaScript(`(() => {
    document.body.innerHTML='<label>Region<select id="cities" multiple></select></label><p>Delivery available Friday</p>';
    const cities=document.querySelector('#cities');
    for(let i=0;i<90;i++) cities.add(new Option('City '+i,'c'+i));
  })()`);
  const values=['c4','c67','c88'];
  await host.select({...request,selector:'#cities',values});
  const regionPage=await host.observe({...request,maxTextChars:50});
  const cities=regionPage.elements.find(el=>el.selector==='#cities');
  assert.ok(regionPage.text.includes('Delivery available Friday'));
  assert.equal(regionPage.truncated,false);
  assert.equal(cities.accessibleName,'Region');
  assert.equal(cities.multiple,true);
  assert.equal(cities.optionCount,90);
  assert.deepEqual(cities.options.filter(o=>o.selected).map(o=>o.value),values);
  assert.equal(cities.options.length,values.length);
  const readOptions=optionOffset=>host.observe({...request,offset:cities.index,maxElements:1,optionOffset});
  const [first]=(await readOptions(cities.nextOptionOffset)).elements;
  const [last]=(await readOptions(first.nextOptionOffset)).elements;
  assert.equal(last.ref,cities.ref);
  assert.deepEqual([...first.options,...last.options].map(o=>o.value),Array.from({length:90},(_,i)=>'c'+i));
  assert.equal(last.nextOptionOffset,undefined);

  currentCheck = "multiline editor replacement, submission and focus isolation";
  await guest.executeJavaScript(`(() => {
    document.body.innerHTML='<div id="editor" contenteditable="true"><b>draft</b></div><textarea id="other"></textarea>';
    const editor=document.querySelector('#editor'), other=document.querySelector('#other');
    window.sent=[];window.edits=[];
    editor.onkeydown=e=>{ if(e.key==='Enter'){e.preventDefault();window.sent.push(editor.innerText);editor.textContent='';} };
    editor.onbeforeinput=e=>window.edits.push([e.isTrusted,e.inputType,e.data]);
    editor.addEventListener('input',()=>other.focus(),{once:true});
  })()`);
  const replace=text=>host.type({...request,selector:'#editor',text,clear:true});
  const editorState=()=>guest.executeJavaScript('[document.querySelector("#editor").innerText,document.querySelector("#other").value,window.sent]');
  await replace('first\r\nsecond');
  assert.deepEqual(await editorState(),['first\nsecond','',[]]);
  assert.deepEqual(await guest.executeJavaScript('window.edits'),[[true,'insertText','first\nsecond']]);
  await guest.executeJavaScript('document.querySelector("#editor").onbeforeinput=e=>e.preventDefault();void 0');
  await assert.rejects(replace('blocked'),/expected value/);
  await assert.rejects(host.type({...request,selector:'#editor',text:'first\nsecond',clear:true,commit:true}),/expected value/);
  assert.deepEqual(await editorState(),['first\nsecond','',[]]);
  await guest.executeJavaScript('document.querySelector("#editor").onbeforeinput=()=>document.querySelector("#other").focus();void 0');
  await assert.rejects(replace('redirected'),/focus changed during beforeinput/);
  assert.deepEqual(await editorState(),['first\nsecond','',[]]);
  await guest.executeJavaScript('document.querySelector("#editor").onbeforeinput=null');
  await host.type({...request,selector:'#editor',text:'!'});
  assert.deepEqual(await editorState(),['first\nsecond!','',[]]);
  await replace('');
  assert.deepEqual(await guest.executeJavaScript('[document.querySelector("#editor").textContent,document.querySelector("#other").value,window.sent]'),['','',[]]);
  console.log('browser form values: selection, commit, rejected inputs, original values, stale coordinates and multiline editor focus isolation verified');
}

async function checkBrowserTargeting(tab, baseURL) {
  const request = {sessionID: tab.sessionID, tabID: tab.tabID};
  await host.loadURL({...request, url: `${baseURL}/targeting`});
  const guest = host.getSlot(request).webContents;
  for (const hostZoom of [1, 1.25]) {
    window.webContents.setZoomFactor(hostZoom);
    for (const zoom of [1, 1.25]) {
      guest.setZoomFactor(zoom);
      await guest.executeJavaScript("window.scrollTo(0, 0); document.getElementById('marker').style.top = '100px'");
      for (const scrolled of [false, true]) {
        currentCheck = `screenshot and cursor coordinates host=${hostZoom} guest=${zoom} scrolled=${scrolled}`;
        if (scrolled) {
          await guest.executeJavaScript("document.getElementById('marker').style.top = '900px'");
          const scroll = await host.scroll({...request, deltaY: 700});
          assert.equal(scroll.result.moved, true);
          assert.equal(await guest.executeJavaScript("scrollY"), 700);
        }
        await guest.executeJavaScript("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
        const observed = await host.observe({...request, maxElements: 100});
        const element = observed.elements.find(element => element.selector === "#marker");
        assert.ok(element?.bounds);
        assert.equal(observed.viewport.devicePixelRatio, await guest.executeJavaScript("devicePixelRatio"));
        assert.equal(observed.viewport.scrollY, await guest.executeJavaScript("scrollY"));
        const shot = await host.screenshot(request);
        assert.deepEqual(shot.captureBounds, {x: 0, y: 0, width: shot.viewportWidth, height: shot.viewportHeight});
        const dimensions = `${currentCheck}: pixels=${shot.width}x${shot.height}, viewport=${shot.viewportWidth}x${shot.viewportHeight}, scale=${shot.deviceScaleFactor}`;
        assert.ok(Math.abs(shot.width - shot.viewportWidth * shot.deviceScaleFactor) <= 1, dimensions);
        assert.ok(Math.abs(shot.height - shot.viewportHeight * shot.deviceScaleFactor) <= 1, dimensions);
        assert.equal(await guest.executeJavaScript("scrollY"), observed.viewport.scrollY, "screenshot must preserve scroll position");
        const {x, y} = screenshotMarkerPoint(shot);
        assert.ok(Math.abs(x - (element.bounds.x + element.bounds.width / 2)) < 2);
        assert.ok(Math.abs(y - (element.bounds.y + element.bounds.height / 2)) < 2);
        const clip = {x:element.bounds.x - 24, y:element.bounds.y - 12, width:180, height:80};
        const detail = await host.screenshot({...request, clip});
        assert.ok(Math.abs(detail.width - clip.width * shot.deviceScaleFactor) <= 1 &&
          Math.abs(detail.height - clip.height * shot.deviceScaleFactor) <= 1,
          `${currentCheck}: region ${detail.width}x${detail.height} at ${shot.deviceScaleFactor}`);
        const point = screenshotMarkerPoint(detail);
        assert.ok(Math.abs(point.x-x) < 2 && Math.abs(point.y-y) < 2, 'cropped marker maps to the same CSS coordinates');
        const previousClicks = await guest.executeJavaScript("window.markerClicks");
        await host.click({...request, ...point, observationID:detail.observationID});
        await waitUntil(async () => await guest.executeJavaScript("window.markerClicks") === previousClicks + 1);
        const before = await guest.executeJavaScript("window.markerClicks");
        const click = await host.click({...request, x, y, observationID:shot.observationID});
        assert.equal(click.result.text, "Screenshot target");
        await waitUntil(async () => await guest.executeJavaScript("window.markerClicks") === before + 1);
        assert.equal(await guest.executeJavaScript("window.markerTrusted"), true);
        // The overlay uses event coordinates in host CSS pixels; compare them
        // with the actual page target's position in the embedding renderer.
        for (const pipScale of [1, 0.65]) {
          const geometry = await window.webContents.executeJavaScript(`(() => {
            const tabs = document.getElementById('tabs');
            tabs.style.transform = 'scale(${pipScale})';
            tabs.style.transformOrigin = 'top left';
            const view = document.querySelector('webview[data-browser-key="${tab.sessionID}:${tab.tabID}"]');
            const bounds = view.getBoundingClientRect();
            return {width: bounds.width, height: bounds.height, clientWidth: view.clientWidth, clientHeight: view.clientHeight};
          })()`);
          const overlayX = lastCursor.x * geometry.width / geometry.clientWidth;
          const overlayY = lastCursor.y * geometry.height / geometry.clientHeight;
          const targetX = (element.bounds.x + element.bounds.width / 2) * geometry.width / observed.viewport.width;
          const targetY = (element.bounds.y + element.bounds.height / 2) * geometry.height / observed.viewport.height;
          assert.ok(Math.abs(overlayX - targetX) < 2, `cursor X offset (${currentCheck}, PiP ${pipScale})`);
          assert.ok(Math.abs(overlayY - targetY) < 2, `cursor Y offset (${currentCheck}, PiP ${pipScale})`);
        }
        await window.webContents.executeJavaScript("document.getElementById('tabs').style.transform=''");
      }
    }
  }
  guest.setZoomFactor(1);
  window.webContents.setZoomFactor(1);
  console.log("browser targeting: screenshot clicks and virtual cursor align at host/page 100%/125% zoom, before/after scroll and 65% PiP scale");
}

function screenshotMarkerPoint(shot) {
  const bitmap = nativeImage.createFromBuffer(Buffer.from(shot.dataBase64, "base64")).toBitmap();
  let minX = shot.width, minY = shot.height, maxX = 0, maxY = 0;
  // Find the target from screenshot pixels, then use only returned metadata
  // to click it. This exercises real Chromium hit testing at both zooms.
  for (let y = 0; y < shot.height; y++) {
    for (let x = 0; x < shot.width; x++) {
      const i = (y * shot.width + x) * 4;
      if (bitmap[i] === 255 && bitmap[i + 1] === 0 && bitmap[i + 2] === 255) {
        minX = Math.min(minX, x); minY = Math.min(minY, y);
        maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      }
    }
  }
  assert.ok(maxX > minX && maxY > minY, `screenshot marker missing (${currentCheck})`);
  const x = shot.captureBounds.x + (minX + maxX) / 2 * shot.captureBounds.width / shot.width;
  const y = shot.captureBounds.y + (minY + maxY) / 2 * shot.captureBounds.height / shot.height;
  return {x, y};
}

async function checkBrowserObservation(tab, baseURL) {
  currentCheck = "viewport-first observation and pagination";
  const request = {sessionID: tab.sessionID, tabID: tab.tabID};
  await host.loadURL({...request, url: `${baseURL}/observation`});
  const guest = host.getSlot(request).webContents;
  const first = await host.observe(request);
  assert.equal(first.elements.length, 30);
  assert.equal(first.totalElements, 246);
  assert.equal(first.elements[0].selector, "#create");
  const elements = [...first.elements];
  let nextOffset = first.nextOffset;
  while (nextOffset !== null) {
    const page = await host.observe({...request, offset: nextOffset, maxElements: 100});
    assert.ok(page.elements.length > 0 && page.elements.length <= 100);
    assert.equal(page.elements[0].index, nextOffset);
    assert.equal(page.totalElements, first.totalElements);
    elements.push(...page.elements);
    nextOffset = page.nextOffset;
  }
  assert.equal(elements.length, 246);
  assert.equal(new Set(elements.map(element => element.selector)).size, 246);
  assert.equal(elements[125].selector, "#control124");
  assert.equal(elements[126].selector, "#menu0");
  const filtered = await host.observe({...request, include:'controls', query:'control 124'});
  assert.equal(filtered.text, '');
  assert.equal(filtered.totalElements, 1);
  assert.equal(filtered.elements[0].ref, elements[125].ref);
  await host.click({...request, selector: first.elements[0].selector});
  await waitUntil(async () => await guest.executeJavaScript("document.querySelector('dialog').open"));
  assert.equal(await guest.executeJavaScript("window.createTrusted"), true);
  console.log("browser observation: offscreen menus deprioritized, all 246 controls paginated, observed selector opens dialog with trusted click");

  currentCheck = "long document and visible text";
  const body = 'START ' + '正文 '.repeat(6664) + '甲🚲' + '下文 '.repeat(3000) + 'END';
  const expected = await guest.executeJavaScript(`
    document.body.innerHTML='<main></main><button id="one">One</button><button id="two">Two</button>';
    document.querySelector('main').textContent=${JSON.stringify(body)};
    scrollTo(0, 0); document.body.innerText.trim()`);
  const head = await host.observe({...request, maxTextChars: 25000, maxElements: 1});
  assert.equal(head.textMode, 'document');
  assert.equal(head.textOffset, 0);
  assert.equal(head.textChars, Array.from(expected).length);
  assert.ok(head.text.endsWith('甲🚲'));
  assert.equal(head.nextTextOffset, 20000);
  assert.equal(head.truncated, true);
  assert.equal(head.nextOffset, 1);
  const tail = await host.observe({...request, textOffset: head.nextTextOffset, maxTextChars: 20000, maxElements: 1});
  assert.equal(tail.textOffset, head.nextTextOffset);
  assert.equal(head.text + tail.text, expected);
  assert.equal(tail.truncated, false);
  assert.equal(tail.nextTextOffset, null);
  assert.equal(tail.elements[0].ref, head.elements[0].ref);
  const match = await host.observe({...request, include:'text', query:'甲🚲'});
  assert.deepEqual(match.elements, []);
  assert.equal(match.coordinateSpace, 'viewport_css_pixels');
  assert.equal(match.observationID, '');
  assert.match(match.text, /^\[\d+\] .*甲🚲/);
  const [, source, excerpt] = match.text.match(/^\[(\d+)\] (.*)$/);
  const expanded = await host.observe({...request, include:'text', textOffset:Number(source)});
  assert.ok(expanded.text.startsWith(excerpt));
  assert.equal(expanded.viewport.scrollY, 0);
  const top = await host.observe({...request, textMode: 'viewport'});
  assert.ok(top.text.startsWith('START') && !top.text.includes('END'));
  await host.scroll({...request, deltaY: 50000});
  const bottom = await host.observe({...request, textMode: 'viewport'});
  assert.ok(bottom.text.includes('END') && !bottom.text.includes('START'));
  assert.equal(bottom.textMode, 'viewport');
  assert.equal(bottom.nextTextOffset, null);
  assert.equal(await guest.executeJavaScript('scrollY'), bottom.viewport.scrollY);

  await guest.executeJavaScript(`
    document.body.innerHTML='<div id="panel" style="height:90px;overflow:auto"></div>';
    const panel = document.querySelector('#panel');
    panel.attachShadow({mode:'open'}).innerHTML='<p>Panel start</p><div style="height:500px"></div><p>Panel end</p>';
    panel.scrollTop = panel.scrollHeight; void 0`);
  assert.equal((await host.observe({...request, textMode: 'viewport'})).text, 'Panel end');
  assert.match((await host.observe(request)).text, /Panel start\s+Panel end/);
  currentCheck = "visible controls and captions in a scrolling shadow tree";
  await guest.executeJavaScript(`(() => {
    const list=document.querySelector('#panel');
    list.style.cssText='position:absolute;top:50vh;height:70px;overflow:auto';
    list.shadowRoot.replaceChildren();
    for(let i=0;i<85;i++) {
      const row=document.createElement('button');
      row.id='row'+i;
      row.style.cssText='display:block;height:24px;width:150px';
      row.appendChild(document.createElement('span')).attachShadow({mode:'open'}).textContent='Row '+i;
      list.shadowRoot.appendChild(row);
    }
    list.scrollTop=60*24;
  })()`);
  const visibleRows=await host.observe({...request,textMode:'viewport',maxElements:3});
  assert.deepEqual(visibleRows.text.split('\n'),['Row 60','Row 61','Row 62']);
  assert.deepEqual(visibleRows.elements.map(el=>el.accessibleName),['Row 60','Row 61','Row 62']);
  const rest=await host.observe({...request,offset:visibleRows.nextOffset,maxElements:100});
  assert.equal(rest.nextOffset,null);
  assert.equal(new Set([...visibleRows.elements,...rest.elements].map(el=>el.ref)).size,85);
  const shadowMatch = await host.observe({...request, include:'controls', query:'Row 60'});
  assert.deepEqual(shadowMatch.elements.map(el => el.ref), [visibleRows.elements[0].ref]);
  await guest.executeJavaScript(`document.querySelector('#panel').shadowRoot.querySelector('#row60 span').shadowRoot.textContent='Different action';void 0`);
  await assert.rejects(host.click({...request,selector:visibleRows.elements[0].ref}),/reference expired/);
  console.log("browser reading: full Unicode text across pages, wrapped viewport and scrolled shadow container");

  currentCheck = "read post URLs alongside visible feed text";
  await guest.executeJavaScript(`
    document.body.innerHTML = ['one','two'].map(id =>
      '<article style="height:110vh"><a href="https://feed.example/' + id + '">@' + id + '</a> ' +
      '<a href="https://feed.example/' + id + '/status/123"><time>1h</time></a> Post ' + id + '</article>').join('');
    scrollTo(0,0)`);
  const feed = {...request, include:'text', textMode:'viewport'};
  assert.equal((await host.observe(feed)).text, '@one 1h Post one');
  for (const id of ['one', 'two']) {
    if (id === 'two') await guest.executeJavaScript("document.querySelectorAll('article')[1].scrollIntoView()");
    const post = await host.observe({...feed, linkFilter:'/status/'});
    assert.equal(post.text, '@' + id + ' 1h <https://feed.example/' + id + '/status/123> Post ' + id);
    assert.deepEqual(post.elements, []);
    assert.equal(post.linkFilter, '/status/');
  }
  console.log("browser feed: only the visible post permalink accompanies its timestamp after scrolling");

  currentCheck = "scroll and read the updated main viewport in one action";
  await guest.executeJavaScript(`
    document.body.innerHTML = '<nav style="position:fixed">Timeline</nav><main>' +
      '<article style="height:110vh">Previous</article><article style="height:110vh">Loading</article></main>';
    scrollTo(0,0);
    document.addEventListener('scroll', function update() {
      if (!scrollY) return;
      document.removeEventListener('scroll',update);
      document.querySelector('article:last-child').innerHTML = '<a href="/status/33">3h</a><p>New post</p>';
    });`);
  const deltaY = await guest.executeJavaScript("document.querySelector('article:last-child').getBoundingClientRect().top");
  const options = {mainOnly:true, linkFilter:'/status/'};
  const scrolled = await host.scroll({...request, ...options, deltaY, readText:true, maxTextChars:12});
  assert.equal(scrolled.result.moved, true);
  assert.equal(scrolled.result.textMode, 'viewport');
  assert.equal(scrolled.result.nextTextOffset, 12);
  const more = await host.observe({...feed, ...options, textOffset:scrolled.result.nextTextOffset});
  const hit = await host.observe({...request, ...options, include:'text', query:'New post', wholeBlock:true});
  assert.equal(hit.text, '3h <' + new URL('/status/33',baseURL).href + '>\nNew post');
  assert.equal(scrolled.result.text + more.text, hit.text);
  assert.equal((await host.scroll({...request,deltaY:-deltaY})).result.text, undefined);
  console.log("browser feed: scroll and read respects the updated viewport, main content, links and text cursor");

  currentCheck = "skip previously read viewport blocks and resume at the original Unicode offset";
  await guest.executeJavaScript(`
    document.body.innerHTML = '<main style="height:300px;overflow:auto;line-height:20px">' +
      [1,2,3,3,5,6].map(id => '<article style="height:100px;box-sizing:border-box;padding-top:8px">' +
        '<a style="display:block;height:40px" href="/status/' + id + '">1h</a>' +
        '<div>帖子🚲' + id + '</div></article>').join('') + '</main>';
    scrollTo(0,0);`);
  const label = id => '1h <' + new URL('/status/' + id, baseURL).href + '>';
  const post = id => label(id) + '\n帖子🚲' + id;
  const down = {...request, ...options, selector:'main', readText:true, skipOverlap:true};
  assert.equal((await host.observe({...feed, ...options})).text, [1,2,3].map(post).join('\n'));
  // The tail of post 2 and post 3 overlap. A different node with the
  // exact same content as post 3 is new and must still be delivered.
  const partial = (await host.scroll({...down, deltaY:135, maxTextChars:12})).result;
  assert.equal(partial.textOffset, [...('帖子🚲2\n' + post(3) + '\n')].length);
  assert.equal(partial.nextTextOffset, partial.textOffset + 12);
  const restOfScreen = await host.observe({...feed, ...options, textOffset:partial.nextTextOffset});
  assert.equal(partial.text + restOfScreen.text, post(3) + '\n' + label(5));
  assert.equal((await host.scroll({...down, deltaY:65})).result.text, post(5));
  await guest.executeJavaScript("document.querySelector('article:nth-child(4) a').href = '/status/44'");
  const changed = label(44) + '\n帖子🚲3';
  assert.equal((await host.scroll({...down, deltaY:100})).result.text, [changed, post(5), post(6)].join('\n'));
  assert.equal((await host.scroll({...down, deltaY:-100})).result.text, [post(3), changed, post(5)].join('\n'));
  assert.equal((await host.scroll({...down, deltaY:100, skipOverlap:false})).result.text, [changed, post(5), post(6)].join('\n'));
  console.log("browser feed: overlapping rows, distinct identical posts, new link and viewport pagination");

  currentCheck = "search by order number and act on the matching row";
  await guest.executeJavaScript(`
    document.body.innerHTML='<table><caption>Orders</caption><tr><th>Order</th><th>Action</th></tr>' +
      '<tr><td>ORD-41</td><td><button>Details</button></td></tr>' +
      '<tr><td>ORD-42</td><td><button>Details</button></td></tr></table>';
    document.querySelector('table').onclick = e => {window.openedOrder = e.target.closest('tr').cells[0].textContent};
    void 0`);
  const orders = await host.observe({...request, include:'table', maxElements:1});
  assert.deepEqual(orders.table, {index:0, count:1, name:'Orders', headers:['Order','Action'], rows:[['ORD-41','Details']], offset:0, totalRows:2});
  assert.equal(orders.nextOffset, 1);
  assert.deepEqual(orders.elements, []);
  assert.equal(orders.text, '');
  const last = await host.observe({...request, include:'table', offset:orders.nextOffset});
  assert.deepEqual(last.table.rows, [['ORD-42','Details']]);
  assert.equal(last.nextOffset, null);
  const order = await host.observe({...request, query:last.table.rows[0][0].toLowerCase(), include:'controls'});
  assert.equal(order.elements.length, 1);
  await host.click({...request, selector:order.elements[0].ref});
  assert.equal(await guest.executeJavaScript('window.openedOrder'), 'ORD-42');
  console.log("browser search: controls by name or order, shadow text, document excerpts and table rows");
}

async function checkBrowserActionSafety(tab, baseURL) {
  currentCheck = "stable references and click actionability";
  const request = {sessionID:tab.sessionID,tabID:tab.tabID};
  await host.loadURL({...request,url:`${baseURL}/targeting`});
  const guest = host.getSlot(request).webContents;
  const seed = (html, setup = "") => guest.executeJavaScript(`document.body.innerHTML=${JSON.stringify(html)};window.actionHits=[];document.body.onclick=event=>window.actionHits.push(event.target.textContent);${setup};void 0`);
  const observe = () => host.observe({...request,maxElements:100});
  const click = selector => host.click({...request,selector});
  await seed('<table><caption>Employees</caption><tbody>' +
    ['E-2047','E-2173'].map(id => '<tr><td>'+id+'</td><td>Lin</td><td>Pending<span hidden>hidden note</span></td><td><button>Edit</button></td></tr>').join('') +
    '</tbody></table>', `document.querySelector('table').onclick = event => {
      if (event.target.tagName === 'BUTTON') event.target.closest('tr').cells[2].textContent = 'Reviewed';
    }`);
  const rowActions = observation => {
    const actions = new Map();
    let row;
    for (const node of observation.controlTree) {
      if (node.role === 'row') row = node;
      else if (row && node.depth <= row.depth) row = undefined;
      const control = observation.elements.find(element => element.index === node.elementIndex);
      if (row && control?.accessibleName === 'Edit') actions.set(row.name, control);
    }
    return actions;
  };
  const employees = await observe();
  assert.ok(employees.controlTree.some(node => node.role === 'table' && node.name === 'Employees'));
  const edits = rowActions(employees);
  assert.deepEqual([...edits.keys()], ['E-2047 Lin Pending Edit', 'E-2173 Lin Pending Edit']);
  const selected = edits.get('E-2173 Lin Pending Edit');
  const laterPage = await host.observe({...request, offset:selected.index, maxElements:1});
  assert.equal(laterPage.elements.length, 1);
  const pagedEdit = rowActions(laterPage).get('E-2173 Lin Pending Edit');
  assert.equal(pagedEdit.ref, selected.ref);
  await click(pagedEdit.ref);
  assert.deepEqual(await guest.executeJavaScript('Array.from(document.querySelectorAll("tr"), row => row.cells[2].innerText)'), ['Pending','Reviewed']);

  await seed('<div id="actions"><button>Details</button><button>Create certificate</button></div>');
  const target = (await observe()).elements.find(el=>el.text==='Create certificate');
  assert.ok(target.ref);
  await guest.executeJavaScript('document.querySelector("#actions").insertAdjacentHTML("afterbegin","<button>New item</button>");void 0');
  await assert.rejects(click('button'),/ambiguous/);
  const result = await click(target.ref);
  assert.equal(result.result.delivered,true);
  assert.equal(result.result.effect,'unverified');
  assert.deepEqual(await guest.executeJavaScript('window.actionHits'),['Create certificate']);
  await guest.executeJavaScript('document.querySelector("#actions").lastElementChild.textContent="Delete certificate";void 0');
  await assert.rejects(click(target.ref),/expired or changed/);
  assert.deepEqual(await guest.executeJavaScript('window.actionHits'),['Create certificate']);

  currentCheck = "a dashboard redraws the same action between observation and click";
  await seed('<div id="cache"></div>', `
    window.refreshActions = () => {
      const html = '<input type="button" value="清理 DNS 缓存"/>';
      const box = document.getElementById('cache');
      if (box.innerHTML !== html) box.innerHTML = html;
    };
    refreshActions();
    document.body.onclick = event => actionHits.push([event.target.parentElement.id, event.isTrusted]);
  `);
  const cacheButton = (await observe()).elements.find(el=>el.inputType==='button');
  await guest.executeJavaScript('refreshActions()');
  const refreshed = await click(cacheButton.ref);
  assert.notEqual(refreshed.result.ref,cacheButton.ref);
  await guest.executeJavaScript('refreshActions()');
  await click(cacheButton.selector);
  assert.deepEqual(await guest.executeJavaScript('actionHits'),[['cache',true],['cache',true]]);

  currentCheck = "changed action captions and external names";
  await seed('<input id="action" type="button" value="Save draft"><span id="verb">Save draft</span><button id="external" aria-labelledby="verb">✓</button><label for="address">Shipping address</label><input id="address" value="original">');
  const beforeRename = await observe();
  const previous = id => beforeRename.elements.find(el=>el.selector===id).ref;
  await guest.executeJavaScript(`
    document.querySelector('#action').value='Publish';
    document.querySelector('#verb').textContent='Publish';
    document.querySelector('label').textContent='Billing address';void 0`);
  await assert.rejects(click(previous('#action')),/expired or changed/);
  await assert.rejects(click(previous('#external')),/expired or changed/);
  await assert.rejects(host.type({...request,selector:previous('#address'),text:'new',clear:true}),/expired or changed/);
  assert.deepEqual(await guest.executeJavaScript('[window.actionHits,document.querySelector("#address").value]'),[[],'original']);
  const renamed = (await observe()).elements.find(el=>el.selector==='#external');
  assert.equal(renamed.accessibleName,'Publish');
  await click(renamed.ref);
  assert.deepEqual(await guest.executeJavaScript('window.actionHits'),['✓']);
  await seed('<base href="/one/"><a id="details" href="detail">View</a><label id="pick" for="a" style="cursor:pointer">Pick</label><input id="a" type="checkbox"><input id="b" type="checkbox">',
    'document.querySelector("#details").onclick=e=>e.preventDefault()');
  const links = await observe();
  const oldRef = id => links.elements.find(el=>el.selector===id).ref;
  await guest.executeJavaScript(`document.querySelector("base").href='/two/'; document.querySelector('#pick').htmlFor='b'; void 0`);
  await assert.rejects(click(oldRef('#details')),/reference expired/);
  await assert.rejects(click(oldRef('#pick')),/reference expired/);
  assert.deepEqual(await guest.executeJavaScript('[window.actionHits,document.querySelectorAll(":checked").length]'),[[],0]);
  await click((await observe()).elements.find(el=>el.selector==='#pick').ref);
  assert.deepEqual(await guest.executeJavaScript('Array.from(document.querySelectorAll(":checked"),el=>el.id)'),['b']);
  await seed('<ul><li><span>First certificate</span><button>Delete</button></li></ul>');
  const reusedRow = (await observe()).elements.find(el=>el.tag==='button');
  await guest.executeJavaScript('document.querySelector("li span").textContent="Another certificate";void 0');
  await assert.rejects(click(reusedRow.ref),/expired or changed/);
  assert.deepEqual(await guest.executeJavaScript('window.actionHits'),[]);
  await seed('<div data-id="record-a"><div data-key="actions"><button data-key="delete">Delete</button></div></div>');
  const reusedRecord = (await observe()).elements.find(el=>el.tag==='button');
  await guest.executeJavaScript('document.querySelector("[data-id]").dataset.id="record-b";void 0');
  await assert.rejects(click(reusedRecord.ref),/expired or changed/);
  assert.deepEqual(await guest.executeJavaScript('window.actionHits'),[]);
  await seed('<button>Replacement</button>');
  await assert.rejects(click(target.ref),/expired or changed/);

  await seed('<fieldset disabled><legend><input type="checkbox" id="enable"><label id="caption" for="enable" style="cursor:pointer"><span>Enable</span></label></legend><button id="disabled">Disabled</button></fieldset><div inert><button id="inert">Inert</button></div>');
  const group = await observe();
  assert.equal(group.elements.find(el=>el.selector==='#disabled').disabled,true);
  await assert.rejects(click('#disabled'),/not interactable/);
  await assert.rejects(click('#inert'),/not interactable/);
  assert.deepEqual(await guest.executeJavaScript('window.actionHits'),[]);

  currentCheck = "changed checkbox in the first legend must not be toggled back";
  const enable = group.elements.find(el=>el.selector==='#enable');
  const caption = group.elements.find(el=>el.selector==='#caption');
  assert.equal(enable.checked,false);
  assert.ok(!enable.disabled);
  await guest.executeJavaScript('document.querySelector("#enable").checked=true');
  await host.wait({...request,selector:enable.ref,condition:'checked'});
  const {x,y,width,height}=caption.bounds;
  await assert.rejects(host.click({...request,observationID:group.observationID,x:x+width/2,y:y+height/2}),/observation expired/);
  await assert.rejects(click(enable.ref),/reference expired/);
  await assert.rejects(click(caption.ref),/reference expired/);
  assert.deepEqual(await guest.executeJavaScript('[document.querySelector("#enable").checked,window.actionHits]'),[true,[]]);
  await click((await observe()).elements.find(el=>el.selector==='#enable').ref);
  assert.equal(await guest.executeJavaScript('document.querySelector("#enable").checked'),false);

  currentCheck = "keep visible controls in place and reveal covered or offscreen targets";
  await seed('<div style="height:300vh"></div>' +
    '<div style="position:absolute;top:165vh;left:20px;height:36px;display:flex">' +
    '<button id="probe">Probe</button><input id="field">' +
    '<select id="choice"><option value="a">A</option><option value="b">B</option></select></div>' +
    '<header style="position:fixed;inset:0 0 auto;height:64px"></header>', `
    scrollTo(0, innerHeight);
    document.body.onclick = event => actionHits.push([event.target.id, event.isTrusted]);
  `);
  const {viewport, elements} = await observe();
  const probe = elements.find(el => el.selector === '#probe');
  const field = elements.find(el => el.selector === '#field');
  const choice = elements.find(el => el.selector === '#choice');
  const assertInPlace = async action => assert.equal(await guest.executeJavaScript('scrollY'), viewport.scrollY, action);
  assert.ok(probe.bounds.y > viewport.height / 2 && probe.bounds.y + probe.bounds.height < viewport.height);
  await host.hover({...request, selector:probe.ref});
  await assertInPlace('hover');
  await click(probe.ref);
  await assertInPlace('click');
  await host.type({...request, selector:field.ref, text:'one'});
  await assertInPlace('type by ref');
  await host.type({...request, text:' two'});
  await assertInPlace('type in focused field');
  await host.select({...request, selector:choice.ref, value:'b'});
  await assertInPlace('select');
  await host.pressKey({...request, selector:probe.ref, key:'Enter'});
  await assertInPlace('targeted key');
  assert.deepEqual(await guest.executeJavaScript('[document.querySelector("#field").value, document.querySelector("#choice").value, actionHits]'),
    ['one two', 'b', [['probe', true], ['probe', true]]]);
  await guest.executeJavaScript('window.actionHits = []; scrollTo(0, 0)');
  await host.type({...request, selector:'#field', text:' three'});
  assert.ok(await guest.executeJavaScript('scrollY > 0 && document.querySelector("#field").value === "one two three"'));
  assert.ok(await guest.executeJavaScript(`(() => {
    const el = document.querySelector('#probe');
    scrollBy(0, el.getBoundingClientRect().top - 10);
    const {left, top, width, height} = el.getBoundingClientRect();
    return document.elementFromPoint(left + width / 2, top + height / 2) === document.querySelector('header');
  })()`));
  await click(probe.selector);
  await guest.executeJavaScript('scrollTo(0, 0)');
  await click(probe.ref);
  assert.deepEqual(await guest.executeJavaScript('window.actionHits'), [['probe', true], ['probe', true]]);
  await guest.executeJavaScript('scrollTo(0, 0)');

  currentCheck = "safe points and occluded buttons";
  await seed('<button id="save" style="position:absolute;left:20px;top:20px;width:200px;height:80px">Save</button><span style="position:absolute;left:110px;top:50px;width:20px;height:20px;background:red;z-index:2">i</span>');
  await click('#save');
  assert.deepEqual(await guest.executeJavaScript('window.actionHits'),['Save']);

  currentCheck = "card clicks must not activate nested actions";
  await seed('<div role="button" id="details" style="position:relative;width:300px;height:90px"><span>Details</span>' +
    '<button id="remove" style="position:absolute;left:100px;top:25px;width:100px;height:40px"><span>Remove</span></button></div>', `
    document.body.onclick = event => actionHits.push(event.target.closest('button,[role=button]').id);
  `);
  const card = (await observe()).elements.find(el=>el.selector==='#details');
  await click(card.ref);
  assert.deepEqual(await guest.executeJavaScript('actionHits'),['details']);
  await guest.executeJavaScript("document.querySelector('#remove').style.cssText='position:absolute;inset:0;width:100%;height:100%'");
  await assert.rejects(click(card.ref),/not hittable/);
  await click('#remove');
  assert.deepEqual(await guest.executeJavaScript('actionHits'),['details','remove']);

  currentCheck = "screenshot coordinates after a transform without DOM mutation";
  await seed('<button id="draft" style="position:absolute;top:30px;left:20px;width:120px;height:50px">Draft</button>' +
    '<button id="publish" style="position:absolute;top:30px;left:200px;width:120px;height:50px">Publish</button>',
    'document.body.onclick=event=>actionHits.push(event.target.id)');
  const draft = (await observe()).elements.find(el=>el.selector==='#draft');
  const shot = await host.screenshot(request);
  const point = {x:80,y:55};
  assert.equal(await guest.executeJavaScript('document.elementFromPoint(80,55).id'),'draft');
  await guest.executeJavaScript(`
    document.querySelectorAll('button').forEach((button,i) => {
      button.animate({transform:'translateX('+(i ? -180 : 180)+'px)'},{duration:300,fill:'forwards'}).finish();
    });
  `);
  assert.equal(await guest.executeJavaScript('document.elementFromPoint(80,55).id'),'publish');
  await assert.rejects(host.click({...request,...point,observationID:shot.observationID}),/observation expired/);
  assert.deepEqual(await guest.executeJavaScript('actionHits'),[]);
  await click(draft.ref);
  const fresh = await observe();
  await host.click({...request,...point,observationID:fresh.observationID});
  assert.deepEqual(await guest.executeJavaScript('actionHits'),['draft','publish']);

  currentCheck = "an external submit button changing forms";
  await seed('<form id="draft"></form><form id="publish"></form><button id="confirm" form="draft">Confirm</button>', `
    document.body.onclick = null;
    for (const form of document.forms) form.onsubmit = event => { event.preventDefault(); actionHits.push(form.id); };
  `);
  const confirm = (await observe()).elements.find(el=>el.selector==='#confirm');
  await guest.executeJavaScript("document.querySelector('#confirm').setAttribute('form','publish')");
  await assert.rejects(click(confirm.ref),/reference expired/);
  assert.deepEqual(await guest.executeJavaScript('actionHits'),[]);
  await click((await observe()).elements.find(el=>el.selector==='#confirm').ref);
  assert.deepEqual(await guest.executeJavaScript('actionHits'),['publish']);

  currentCheck = "target moves during hover";
  await seed('<button id="moving" style="position:absolute;left:20px;top:150px;width:120px;height:50px">Moving</button>', 'document.querySelector("#moving").onmouseenter=event=>event.target.style.left="400px"');
  await assert.rejects(click('#moving'),/moved before click/);
  assert.deepEqual(await guest.executeJavaScript('window.actionHits'),[]);

  await seed('<span id="delegated" style="cursor:pointer;display:inline-block;padding:20px">Delegated action</span>');
  const delegated = (await observe()).elements.find(el=>el.selector==='#delegated');
  assert.ok(delegated);
  await click(delegated.ref);
  assert.deepEqual(await guest.executeJavaScript('window.actionHits'),['Delegated action']);

  currentCheck = "shadow host padding and slotted action scope";
  await seed('<div id="shadow-action" role="button" style="width:200px;height:100px"><button id="slotted" slot="action" data-key="delete">Delete</button></div>', 'document.querySelector("#shadow-action").attachShadow({mode:"open"}).innerHTML="<div data-id=record-a aria-disabled=true><slot name=action></slot></div>";document.body.onclick=event=>window.actionHits.push({id:event.target.id,trusted:event.isTrusted})');
  const slotted = (await observe()).elements.find(el=>el.selector==='#slotted');
  assert.equal(slotted.disabled,true);
  await assert.rejects(click(slotted.ref),/not interactable/);
  assert.deepEqual(await guest.executeJavaScript('window.actionHits'),[]);
  await guest.executeJavaScript('document.querySelector("#shadow-action").shadowRoot.firstElementChild.removeAttribute("aria-disabled");void 0');
  await click('#shadow-action');
  await click(slotted.ref);
  assert.deepEqual(await guest.executeJavaScript('window.actionHits'),[{id:'shadow-action',trusted:true},{id:'slotted',trusted:true}]);
  await guest.executeJavaScript('document.querySelector("#shadow-action").shadowRoot.firstElementChild.dataset.id="record-b";void 0');
  await assert.rejects(click(slotted.ref),/expired or changed/);
  assert.equal(await guest.executeJavaScript('window.actionHits.length'),2);

  await seed('<input id="password" type="password" value="never-expose-this" aria-label="Password">');
  const passwordObservation = await observe();
  assert.equal(JSON.stringify(passwordObservation).includes('never-expose-this'),false);
  const passwordClick = await click(passwordObservation.elements[0].ref);
  assert.equal(JSON.stringify(passwordClick).includes('never-expose-this'),false);

  currentCheck = "same-origin frame and shadow references";
  await seed('<iframe id="frame" title="embedded" srcdoc="<button>Frame button</button><input aria-label=FrameInput>"></iframe><div id="shadow-host"></div><iframe sandbox="allow-scripts" title="isolated frame" srcdoc="<button>Isolated</button>"></iframe>', 'document.querySelector("#shadow-host").attachShadow({mode:"open"}).innerHTML="<button>Shadow button</button><input aria-label=ShadowInput>"');
  await waitUntil(async()=>await guest.executeJavaScript('!!document.querySelector("#frame").contentDocument?.querySelector("button")'));
  const embedded = await observe();
  assert.ok(embedded.unavailableFrames.includes('isolated frame'));
  const frameButton = embedded.elements.find(el=>el.text==='Frame button');
  const shadowButton = embedded.elements.find(el=>el.text==='Shadow button');
  assert.ok(frameButton?.ref && shadowButton?.ref);
  await guest.executeJavaScript('document.querySelector("#frame").contentDocument.querySelector("button").onclick=event=>parent.frameTrusted=event.isTrusted;document.querySelector("#shadow-host").shadowRoot.querySelector("button").onclick=event=>window.shadowTrusted=event.isTrusted;void 0');
  await click(frameButton.ref);
  await click(shadowButton.ref);
  assert.equal(await guest.executeJavaScript('window.frameTrusted && window.shadowTrusted'),true);
  const frameInput = embedded.elements.find(el=>el.ariaLabel==='FrameInput' || el.text==='FrameInput');
  const shadowInput = embedded.elements.find(el=>el.ariaLabel==='ShadowInput' || el.text==='ShadowInput');
  await host.type({...request,selector:frameInput.ref,text:'frame text',clear:true});
  await host.type({...request,selector:shadowInput.ref,text:'shadow text',clear:true});
  assert.deepEqual(await guest.executeJavaScript('[document.querySelector("#frame").contentDocument.querySelector("input").value,document.querySelector("#shadow-host").shadowRoot.querySelector("input").value]'),['frame text','shadow text']);
  await host.reload(request);
  await assert.rejects(click(frameButton.ref),/expired or changed/);
  console.log('browser action safety: stable/stale refs, ambiguous CSS, disabled/inert, occlusion, hover movement, delegated spans, frame/shadow click and type, navigation invalidation');
}

async function checkBrowserHover(tab, baseURL) {
  currentCheck = 'hover menus, disabled tooltips, coordinates and cancellation';
  const request = {sessionID:tab.sessionID, tabID:tab.tabID};
  await host.loadURL({...request, url:baseURL+'/one'});
  const guest = host.getSlot(request).webContents;
  await guest.executeJavaScript(`document.body.innerHTML = '<style>#menu{position:absolute;left:100px;top:100px;width:180px;height:40px;background:#ddd} #menu .panel{display:none;position:absolute;top:100%} #menu:hover .panel{display:block} #disabled{position:absolute;left:400px;top:100px} #tip{display:none;position:absolute;left:400px;top:150px} #disabled:hover + #tip{display:block}</style><input id="draft"><div id="menu">Menu<div class="panel"><button id="item">Menu item</button></div></div><button id="disabled" disabled>Disabled control</button><div id="tip">Explanation</div>';
    window.pointerEvents=[]; for(const type of ['mousedown','mouseup','click','mouseover']) document.addEventListener(type,e=>pointerEvents.push({type,trusted:e.isTrusted})); void 0;`);
  await host.click({...request, selector:'#draft'});
  await guest.executeJavaScript('window.pointerEvents=[]');
  await window.webContents.executeJavaScript('document.querySelector("#host-composer").focus(); void 0');
  await host.hover({...request,selector:'#menu'});
  await host.wait({...request,condition:'visible',selector:'#item'});
  assert.equal(await window.webContents.executeJavaScript('document.activeElement.id'),'host-composer');
  await host.type({...request,text:'after hover'});
  assert.equal(await guest.executeJavaScript('document.querySelector("#draft").value'),'after hover','hover must preserve the focused input');
  const events = await guest.executeJavaScript('window.pointerEvents');
  assert.ok(events.length>0 && events.every(event=>event.type==='mouseover' && event.trusted));
  const observed = await host.observe(request);
  const disabled = observed.elements.find(el=>el.selector==='#disabled');
  assert.equal(disabled.disabled,true);
  const x = disabled.bounds.x + disabled.bounds.width/2, y = disabled.bounds.y + disabled.bounds.height/2;
  await assert.rejects(host.hover({...request,x,y}), /observationID required/);
  await host.hover({...request,x,y,observationID:observed.observationID});
  await host.wait({...request,condition:'visible',selector:'#tip'});
  let release;
  host.inputQueue = new Promise(resolve=>{release=resolve});
  const abort = new AbortController();
  const {runBrowserOperation} = require('../browser-operation.cjs');
  const pending = runBrowserOperation(abort.signal,()=>host.hover({...request,selector:'#menu'}));
  const rejected = assert.rejects(pending,{code:'browser_operation_cancelled'});
  abort.abort();release();await rejected;
  assert.equal(await guest.executeJavaScript('getComputedStyle(document.querySelector("#item").parentElement).display'),'none');
  console.log('hover: trusted move without buttons, menu reveal, disabled tooltip, focus restoration, coordinate validation and queued cancellation verified');

  currentCheck = 'popup stays open across browser actions that restore host focus';
  await guest.executeJavaScript(`(() => {
    document.body.innerHTML = '<button id="open-menu" aria-haspopup="menu">Open menu</button><div role="menu" hidden><button id="choose">Choose</button></div>';
    const menu = document.querySelector('[role="menu"]');
    document.querySelector('#open-menu').onclick = () => { menu.hidden = false; };
    document.querySelector('#choose').onclick = event => {
      if (event.isTrusted) { menu.textContent = 'Chosen'; menu.hidden = true; }
    };
    window.addEventListener('blur', () => { menu.hidden = true; }, {once:true});
  })()`);
  await host.click({...request, selector:'#open-menu'});
  await host.wait({...request, condition:'visible', selector:'#choose'});
  await host.hover({...request, selector:'#choose'});
  assert.equal(await window.webContents.executeJavaScript('document.activeElement.id'), 'host-composer');
  const choice = (await host.observe(request)).elements.find(el => el.selector === '#choose');
  assert.ok(choice);
  await host.click({...request, selector:choice.ref});
  assert.equal(await guest.executeJavaScript('document.querySelector("[role=menu]").textContent'), 'Chosen');
  await waitUntil(() => guest.executeJavaScript('document.querySelector("[role=menu]").hidden && !document.hasFocus()'));
  assert.equal(await window.webContents.executeJavaScript('document.activeElement.id'), 'host-composer');
}

async function checkBrowserKeysAndWait(tab, baseURL) {
  currentCheck = 'focus redirected before Enter must not submit a different form';
  const request = {sessionID: tab.sessionID, tabID: tab.tabID};
  await host.loadURL({...request, url: `${baseURL}/form`});
  const guest = host.getSlot(request).webContents;
  await guest.executeJavaScript(`(() => {
    document.body.innerHTML='<form id="find"><input id="search"></form><form id="send"><input id="message"></form>';
    window.submittedForms=[];
    for(const form of document.forms) form.onsubmit=e=>{e.preventDefault();window.submittedForms.push(form.id);};
    document.querySelector('#search').onfocus=()=>queueMicrotask(()=>queueMicrotask(()=>document.querySelector('#message').focus()));
  })()`);
  const search = (await host.observe(request)).elements.find(el=>el.selector==='#search');
  await assert.rejects(host.pressKey({...request, selector:search.ref, key:'Enter'}),/could not be focused/);
  assert.deepEqual(await guest.executeJavaScript('[document.activeElement.id,window.submittedForms]'),['message',[]]);
  // A subsequent, intentionally untargeted Enter still goes to the active field.
  await host.pressKey({...request,key:'Enter'});
  assert.deepEqual(await guest.executeJavaScript('window.submittedForms'),['send']);
  currentCheck = 'trusted keyboard input, result waits and cancellation';
  await guest.executeJavaScript(`(() => {
    document.body.onclick = null;
    document.body.innerHTML = '<form id="submit"><input id="first"><input id="second"><button>Submit</button></form><div id="result" hidden></div>';
    window.keyEvents = []; window.submissions = 0;
    document.addEventListener('keydown', e => window.keyEvents.push({key:e.key,trusted:e.isTrusted,shift:e.shiftKey,meta:e.metaKey,ctrl:e.ctrlKey}));
    document.querySelector('form').onsubmit = e => {
      e.preventDefault(); window.submissions++;
      setTimeout(() => { const el=document.querySelector('#result'); el.hidden=false; el.textContent='Saved successfully'; }, 120);
    };
  })()`);
  await host.type({...request, selector:'#first', text:'draft', clear:true});
  await host.click({...request, selector:'#first'});
  await host.pressKey({...request, selector:'#first', key:'Tab'});
  assert.equal(await guest.executeJavaScript('document.activeElement.id'),'second');
  await host.type({...request, text:'second entry'});
  assert.deepEqual(await guest.executeJavaScript('Array.from(document.querySelectorAll("input"),el=>el.value)'),['draft','second entry']);
  await host.pressKey({...request, key:'Tab', modifiers:['Shift']});
  assert.equal(await guest.executeJavaScript('document.activeElement.id'),'first');
  await host.pressKey({...request, key:'a', modifiers:['ControlOrMeta']});
  await host.pressKey({...request, key:'Backspace'});
  assert.equal(await guest.executeJavaScript('document.querySelector("#first").value'),'');
  await host.pressKey({...request,key:'x'});
  await host.pressKey({...request,key:'1',modifiers:['Shift']});
  assert.equal(await guest.executeJavaScript('document.querySelector("#first").value'),'x!');
  await host.type({...request, selector:'#first', text:'ready', clear:true});
  await window.webContents.executeJavaScript('document.querySelector("#host-composer").value="host stays";document.querySelector("#host-composer").focus();document.querySelector("#host-composer").setSelectionRange(1,5);void 0');
  await host.pressKey({...request, selector:'#first', key:'Enter'});
  assert.deepEqual(await window.webContents.executeJavaScript('(()=>{const el=document.querySelector("#host-composer");return [el.value,document.activeElement===el,el.selectionStart,el.selectionEnd]})()'),['host stays',true,1,5]);
  assert.equal((await host.wait({...request,condition:'text',selector:'#result',text:'Saved successfully',timeoutMs:2000})).result.matched,true);
  assert.equal((await host.wait({...request,condition:'visible',selector:'#result'})).result.matched,true);
  assert.equal(await guest.executeJavaScript('window.submissions'),1);
  const events=await guest.executeJavaScript('window.keyEvents');
  assert.ok(events.length>=5 && events.every(event=>event.trusted));
  assert.ok(events.some(event=>event.key==='Tab' && event.shift));
  assert.ok(events.some(event=>event.key==='a' && (event.meta || event.ctrl)));
  await assert.rejects(host.pressKey({...request, selector:'#second', sequence:[{key:'Backspace',repeat:2},{key:'bad'}]}),/invalid key/);
  assert.deepEqual(await guest.executeJavaScript('[document.activeElement.id,window.keyEvents.length]'),['first',events.length]);
  const batch = await host.pressKey({...request, selector:'#first', sequence:[
    {key:'Tab'}, {key:'a',modifiers:['ControlOrMeta']}, {text:'A 2'},
  ]});
  assert.deepEqual(batch.result, {count:5,delivered:true,effect:'unverified'});
  assert.deepEqual(await guest.executeJavaScript('Array.from(document.querySelectorAll("input"),el=>el.value)'),['ready','A 2']);
  await host.pressKey({...request,key:'Backspace',repeat:2});
  assert.equal(await guest.executeJavaScript('document.querySelector("#second").value'),'A');
  await guest.executeJavaScript(`(() => {
    const canvas = document.body.appendChild(document.createElement('canvas'));
    canvas.tabIndex = 0;
    window.term = 'sword';
    canvas.onkeydown = e => {
      if (e.isTrusted) window.term = e.key === 'Backspace' ? window.term.slice(0,-1) : window.term + e.key;
    };
  })()`);
  await host.pressKey({...request, selector:'canvas', sequence:[{key:'Backspace',repeat:5},{text:'dual'}]});
  assert.equal(await guest.executeJavaScript('window.term'),'dual');
  assert.deepEqual(await window.webContents.executeJavaScript('[document.activeElement.id,document.activeElement.selectionStart,document.activeElement.selectionEnd]'),['host-composer',1,5]);
  await guest.executeJavaScript('setTimeout(()=>{document.querySelector("#result").hidden=true;document.querySelector("#result").textContent="";},100);void 0');
  await host.wait({...request,condition:'hidden',selector:'#result',timeoutMs:2000});
  await host.wait({...request,condition:'textAbsent',text:'Saved successfully'});
  const previousURL=guest.getURL();
  await guest.executeJavaScript('setTimeout(()=>{location.hash="saved";},100);void 0');
  await host.wait({...request,condition:'urlChanged',url:previousURL,timeoutMs:2000});
  await host.wait({...request,condition:'url',url:previousURL+'#saved'});
  await assert.rejects(host.wait({...request,condition:'visible',selector:'#missing',timeoutMs:100}),{code:'browser_wait_timeout'});
  await assert.rejects(host.pressKey({...request,key:'bad'}),/invalid key/);

  // Real rendered text: shadow boundaries, slots, hidden descendants and frames
  // cannot be represented by jsdom's textContent-based innerText shim.
  await guest.executeJavaScript(`(() => {
    const scope=document.createElement('section'); scope.id='wait-scope'; document.body.append(scope);
    scope.innerHTML='<div id="status-host"><span slot="result">complete</span></div><div id="hidden-status" hidden>hidden-result</div><iframe id="text-frame"></iframe><input id="check-state" type="checkbox" checked><button id="expand-state" aria-expanded="false">Toggle</button><label for="value-state">Form value</label><fieldset disabled><input id="value-state" readonly></fieldset>';
    const shadow=scope.querySelector('#status-host').attachShadow({mode:'open'});
    shadow.innerHTML='<span id="shadow-status">Job <slot name="result">unused-slot</slot></span><div hidden>shadow-hidden</div><div id="nested"></div><slot name="missing">slot-fallback</slot><input type="password" value="secret-field">';
    scope.querySelector('#status-host').append('unslotted-text');
    shadow.querySelector('#nested').attachShadow({mode:'open'}).innerHTML='<span>nested-result</span>';
    const frame=scope.querySelector('iframe').contentDocument;
    frame.body.innerHTML='<span>frame-result</span><pre>first line\\n\\n  indented line</pre>';
    window.statusChanges=0;
  })()`);
  for (const text of ['Job complete','nested-result','frame-result']) {
    assert.equal((await host.wait({...request,condition:'text',text})).result.matched,true);
    assert.equal((await host.wait({...request,condition:'text',selector:'#wait-scope',text})).result.matched,true);
  }
  await host.wait({...request,condition:'text',selector:'#shadow-status',text:'Job   complete'});
  for (const text of ['hidden-result','shadow-hidden']) await host.wait({...request,condition:'textAbsent',text});
  await assert.rejects(host.wait({...request,condition:'textAbsent',text:'Job complete',timeoutMs:100}),{code:'browser_wait_timeout'});
  const reading = await host.observe({...request,maxElements:100});
  assert.match(reading.text, /Job complete\s+nested-result\s+slot-fallback\s+frame-result/);
  assert.ok(reading.text.includes('first line\n\n  indented line'));
  assert.equal(reading.text.match(/complete/g)?.length, 1);
  assert.doesNotMatch(reading.text, /hidden-result|shadow-hidden|unused-slot|unslotted-text|secret-field/);
  const fields=reading.elements;
  const field=id=>fields.find(item=>item.selector===id);
  assert.equal(field('#check-state').checked,true);
  assert.equal(field('#expand-state').expanded,false);
  assert.equal(field('#value-state').readOnly,true);
  assert.equal(field('#value-state').value,'');
  assert.equal(field('#value-state').accessibleName,await guest.executeJavaScript('document.querySelector("#value-state").labels[0].textContent'));
  await host.wait({...request,condition:'checked',selector:'#check-state'});
  await host.wait({...request,condition:'collapsed',selector:'#expand-state'});
  await host.wait({...request,condition:'disabled',selector:'#value-state'});
  await guest.executeJavaScript(`setTimeout(()=>{
    document.querySelector('#check-state').checked=false;
    document.querySelector('#expand-state').setAttribute('aria-expanded','true');
    document.querySelector('#value-state').parentElement.disabled=false;
    document.querySelector('#value-state').value='updated';
    document.querySelector('#status-host').hidden=true;window.statusChanges++;
  },120);void 0`);
  await host.wait({...request,condition:'unchecked',selector:'#check-state'});
  await host.wait({...request,condition:'expanded',selector:'#expand-state'});
  await host.wait({...request,condition:'enabled',selector:'#value-state'});
  await host.wait({...request,condition:'valueChanged',selector:'#value-state',value:''});
  await host.wait({...request,condition:'value',selector:'#value-state',value:'updated'});
  await host.wait({...request,condition:'textAbsent',text:'Job complete'});
  assert.equal(await guest.executeJavaScript('window.statusChanges'),1);

  const {runBrowserOperation}=require('../browser-operation.cjs');
  let release;
  host.inputQueue=new Promise(resolve=>{release=resolve;});
  const controller=new AbortController();
  const pending=runBrowserOperation(controller.signal,()=>host.pressKey({...request,selector:'#first',key:'Enter'}));
  const rejected=assert.rejects(pending,{code:'browser_operation_cancelled'});
  controller.abort(); release(); await rejected;
  assert.equal(await guest.executeJavaScript('window.submissions'),1,'cancelled queued Enter must not resubmit');
  await host.pressKey({...request,key:'Escape'});
  console.log('browser keyboard/wait: trusted Enter/Tab/Shift+Tab/select-all/Backspace/Escape, key sequences, canvas input, async text/visibility/URL results, timeout and cancelled queued submit verified');
}

async function checkBrowserBackgroundClicks(tab, baseURL) {
  const request={sessionID:tab.sessionID,tabID:tab.tabID};
  const guest=host.getSlot(request).webContents;
  // Warm the page, then navigate while the native window stays inactive. DOM
  // focus alone previously delivered mousemove but silently dropped down/up.
  if(guest.getURL()===baseURL+'/rows') await host.reload(request);
  else await host.loadURL({...request,url:baseURL+'/rows'});
  await checkBrowserRowsAndScrolling(tab,baseURL,true);
  window.blur();
  await waitUntil(()=>!window.isFocused());
  const repeat=Number(process.env.PUDDING_SMOKE_ROWS_REPEAT || 5);
  try {
    for(let attempt=0;attempt<repeat;attempt++) {
      await host.reload(request);
      assert.equal(window.isFocused(),false,'navigation must not activate the window');
      await checkBrowserRowsAndScrolling(tab,baseURL,true);
      assert.equal(window.isFocused(),false,'background input must not activate the window');
      const events=await guest.executeJavaScript("window.rowInputs.filter(e=>['mousedown','mouseup','click'].includes(e.type)).map(e=>({type:e.type,trusted:e.trusted}))");
      assert.deepEqual(events,[{type:'mousedown',trusted:true},{type:'mouseup',trusted:true},{type:'click',trusted:true}]);
    }
  } finally { window.webContents.focus(); }
  console.log(`browser background: ${repeat} reload/scroll/click cycles delivered exactly one trusted click without activating the window`);
}

async function checkBrowserRowsAndScrolling(tab, baseURL, clickOnly = false) {
  currentCheck = "clickable rows and inner scroll containers";
  const request = {sessionID: tab.sessionID, tabID: tab.tabID};
  await host.loadURL({...request, url: `${baseURL}/rows`});
  const guest = host.getSlot(request).webContents;
  let observed = await host.observe({...request, maxElements: 100});
  const row = observed.elements.find(element => element.text === "Page with redirect 5");
  assert.ok(row, "delegated clickable row was not observed");
  assert.equal(observed.elements.some(element => element.text === "Static row"), false);
  assert.ok(observed.elements.some(element => element.text === "Click action"));
  assert.ok(observed.elements.some(element => element.text === "Keyboard action"));
  assert.ok(observed.scrollContainers.find(container => container.selector === "#main")?.maxScrollY > 600);
  assert.ok(observed.scrollContainers.find(container => container.selector === "#nav")?.maxScrollY > 600);
  const scroll = await host.scroll({...request, deltaY: 600});
  assert.equal(scroll.result.moved, true);
  assert.equal(scroll.result.targetY, 600);
  assert.deepEqual(await guest.executeJavaScript("[scrollY, document.getElementById('main').scrollTop, document.getElementById('nav').scrollTop]"), [0, 600, 0]);
  const rowClick = await host.click({...request, selector: row.selector});
  try {
    await waitUntil(async () => await guest.executeJavaScript("window.reasonOpened") === "Page with redirect 5");
  } catch (error) {
    const state = await guest.executeJavaScript(`({opened:window.reasonOpened,inputs:window.rowInputs,zoom:devicePixelRatio,scroll:document.querySelector('#main').scrollTop,focus:document.hasFocus(),active:document.activeElement?.tagName,rect:document.querySelector('tr[data-reason]').getBoundingClientRect().toJSON(),viewport:[innerWidth,innerHeight]})`);
    const hostState = await window.webContents.executeJavaScript(`({zoom:devicePixelRatio,focus:document.hasFocus(),active:document.activeElement?.tagName,rect:document.querySelector('webview')?.getBoundingClientRect().toJSON(),scroll:[scrollX,scrollY]})`);
    state.host = hostState;
    state.windowFocused = window.isFocused();
    throw new Error(`${error.message}: ${JSON.stringify({click:rowClick.result,state})}`);
  }
  assert.equal(await guest.executeJavaScript("window.reasonTrusted"), true);
  assert.equal(await guest.executeJavaScript("window.reasonClicks"), 1, "an input must never replay a business action");
  if(clickOnly) return;
  await guest.executeJavaScript("window.reasonOpened = ''; void 0");
  // A row may need revealing. Capturing it must preserve the resulting scroll position.
  const beforeScreenshot = await guest.executeJavaScript("[scrollY, document.getElementById('main').scrollTop, document.getElementById('nav').scrollTop]");
  assert.ok(beforeScreenshot[1] > 0);
  const shot = await host.screenshot(request);
  assert.deepEqual(shot.captureBounds, {x: 0, y: 0, width: shot.viewportWidth, height: shot.viewportHeight});
  assert.deepEqual(await guest.executeJavaScript("[scrollY, document.getElementById('main').scrollTop, document.getElementById('nav').scrollTop]"), beforeScreenshot);
  await host.click({...request, ...screenshotMarkerPoint(shot), observationID:shot.observationID});
  await waitUntil(async () => await guest.executeJavaScript("window.reasonOpened") === "Page with redirect 5");
  assert.equal(await guest.executeJavaScript("window.reasonTrusted"), true);
  await host.scroll({...request, selector: "#nav", deltaY: 250});
  assert.equal(await guest.executeJavaScript("document.getElementById('nav').scrollTop"), 250);
  const horizontal = await host.scroll({...request, selector: "#main", deltaX: 200});
  assert.equal(horizontal.result.targetX, 200);
  assert.equal(horizontal.result.moved, true);
  await guest.executeJavaScript("document.getElementById('nested').style.display='block';document.getElementById('main').scrollTop=400");
  observed = await host.observe({...request, maxElements: 100});
  assert.ok(observed.scrollContainers.some(container => container.selector === "#nested"));
  const nested = await host.scroll({...request, deltaY: 150});
  assert.equal(nested.result.targetY, 150);
  assert.equal(await guest.executeJavaScript("document.getElementById('main').scrollTop"), 400);
  await host.scroll({...request, selector: "#nested", deltaY: 9999});
  const chained = await host.scroll({...request, deltaY: 150});
  assert.equal(chained.result.targetY, 550);
  assert.equal(await guest.executeJavaScript("document.getElementById('main').scrollTop"), 550);
  await host.scroll({...request, selector: "#main", deltaY: 9999});
  const boundary = await host.scroll({...request, selector: "#main", deltaY: 100});
  assert.equal(boundary.result.moved, false);
  console.log("browser targeting: delegated and screenshot-based row clicks after inner scrolling, inner/explicit/horizontal/nested scroll, boundary chaining and moved=false verified");
}

function prepareSmokeAutomationClick(event) {
  const browserKey = JSON.stringify(`${event.sessionID}:${event.tabID}`);
  return window.webContents.executeJavaScript(`(() => {
    const target = document.querySelector('webview[data-browser-key=' + JSON.stringify(${browserKey}) + ']');
    const needsHostFocus = ${Boolean(event.needsHostFocus)};
    globalThis.__puddingSmokeHostFocus = __puddingSmokeFocus.captureHostFocusSnapshot(target);
    const inertAncestors = [];
    for (let ancestor = target?.parentElement; ancestor; ancestor = ancestor.parentElement) {
      if (ancestor.inert) {
        inertAncestors.push({ariaHidden: ancestor.getAttribute("aria-hidden"), element: ancestor});
        ancestor.inert = false;
      }
    }
    const hidden = target && getComputedStyle(target).visibility === "hidden";
    const previousStyle = hidden
      ? {opacity: target.style.opacity, pointerEvents: target.style.pointerEvents, visibility: target.style.visibility}
      : null;
    if (previousStyle) {
      target.style.opacity = "0";
      target.style.pointerEvents = "none";
      target.style.visibility = "visible";
    }
    if (target) {
      globalThis.__puddingSmokeStopHostFocusInteraction = __puddingSmokeFocus.watchHostFocusInteraction(target, snapshot => {
        globalThis.__puddingSmokeHostFocus = snapshot;
      }, !needsHostFocus);
    }
    if (needsHostFocus) target?.focus({preventScroll: true});
    globalThis.__puddingSmokeWebviewFocusLease = {inertAncestors, previousStyle, target};
    return Boolean(target?.isConnected && (!needsHostFocus || document.activeElement === target));
  })()`);
}

async function prepareSmokeScreenshot(event) {
  const browserKey = JSON.stringify(`${event.sessionID}:${event.tabID}`);
  const prepared = await window.webContents.executeJavaScript(`(async () => {
    const tabs = document.getElementById("tabs");
    const target = document.querySelector('webview[data-browser-key=' + JSON.stringify(${browserKey}) + ']');
    const cover = document.createElement("div");
    cover.dataset.screenshotCover = "true";
    Object.assign(cover.style, {
      position: "fixed",
      zIndex: "1",
      inset: "0",
      background: "white",
    });
    globalThis.__puddingSmokeScreenshotLease = {
      height: tabs.style.height,
      opacity: tabs.style.opacity,
      overflow: tabs.style.overflow,
      visibility: tabs.style.visibility,
      width: tabs.style.width,
      cover,
    };
    tabs.style.width = "256px";
    tabs.style.height = "183px";
    tabs.style.opacity = "1";
    tabs.style.overflow = "hidden";
    tabs.style.visibility = "visible";
    document.body.appendChild(cover);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    return Boolean(target?.isConnected);
  })()`);
  if (!prepared) return false;
  // Host RAFs alone do not flush a guest compositor. Reuse the product's
  // layout-and-paint check before exercising the final viewport capture.
  const guest = host.getSlot(event).webContents;
  await waitUntil(() => prepareBrowserPresentation(window.webContents, guest, {width:800,height:600}));
  return true;
}

function finishSmokeScreenshot() {
  // Cleanup must preserve the original capture failure rather than replacing it
  // with an assertion from BrowserHost's finally block.
  return window.webContents.executeJavaScript(`(() => {
    const tabs = document.getElementById("tabs");
    const lease = globalThis.__puddingSmokeScreenshotLease;
    globalThis.__puddingSmokeScreenshotLease = null;
    if (!lease) return false;
    tabs.style.height = lease.height;
    tabs.style.opacity = lease.opacity;
    tabs.style.overflow = lease.overflow;
    tabs.style.visibility = lease.visibility;
    tabs.style.width = lease.width;
    lease.cover.remove();
    return true;
  })()`);
}

async function finishSmokeAutomationClick() {
  if (simulateWorkspaceOpenOnAutomationEnd) {
    await window.webContents.executeJavaScript(`(() => {
      const tabs = document.getElementById("tabs");
      tabs.inert = false;
      tabs.setAttribute("aria-hidden", "false");
      tabs.style.right = "0px";
    })()`);
  }
  return window.webContents.executeJavaScript(`(() => {
    globalThis.__puddingSmokeStopHostFocusInteraction?.();
    globalThis.__puddingSmokeStopHostFocusInteraction = null;
    const lease = globalThis.__puddingSmokeWebviewFocusLease;
    globalThis.__puddingSmokeWebviewFocusLease = null;
    if (lease?.target?.isConnected && lease.previousStyle) {
      if (lease.target.style.opacity === "0") lease.target.style.opacity = lease.previousStyle.opacity;
      if (lease.target.style.pointerEvents === "none") lease.target.style.pointerEvents = lease.previousStyle.pointerEvents;
      if (lease.target.style.visibility === "visible") lease.target.style.visibility = lease.previousStyle.visibility;
    }
    for (const {ariaHidden, element} of lease?.inertAncestors || []) {
      if (element.isConnected && !element.inert && element.getAttribute("aria-hidden") === ariaHidden) element.inert = true;
    }
    const snapshot = globalThis.__puddingSmokeHostFocus;
    globalThis.__puddingSmokeHostFocus = null;
    if (!snapshot) return false;
    __puddingSmokeFocus.restoreHostFocusSnapshot(snapshot);
    return document.activeElement === snapshot.element;
  })()`);
}

function startPageServer() {
  server = http.createServer((request, response) => {
    if (request.url === "/favicon.png") {
      response.writeHead(200, { "content-type": "image/png" });
      response.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"));
      return;
    }
    const pages = {
      "/dialogs": `<!doctype html><title>Dialogs</title><button id="dialog">Open dialog</button><script>
        document.querySelector('#dialog').onclick=()=>{const value=window[window.mode]('fixture message','initial');window.result=window.mode==='alert'?'done':value;};
      </script>`,
      "/one": "<!doctype html><title>One</title><link rel=icon href=/favicon.png><main>Page one</main>",
      "/two": "<!doctype html><title>Two</title><main>Page two</main>",
      "/other": "<!doctype html><title>Other</title><main>Other session</main>",
      "/targeting": `<!doctype html><title>Browser targeting</title>
        <style>html{scrollbar-gutter:stable}::-webkit-scrollbar{width:16px;height:16px}body{margin:0;height:1800px}#marker{position:absolute;top:100px;left:400px;width:140px;height:50px;background:rgb(255,0,255);border:0}</style>
        <button id="marker">Screenshot target</button>
        <script>window.markerClicks=0;document.getElementById('marker').addEventListener('click',event=>{window.markerClicks++;window.markerTrusted=event.isTrusted});</script>`,
      "/observation": `<!doctype html><title>Observation fixture</title>
        <style>#menus{position:fixed;left:-2000px;top:0;width:100px}#controls{display:grid;grid-template-columns:repeat(5,90px)}button{height:18px}#controls button{font-size:10px}</style>
        <nav id="menus">${Array.from({length:120},(_,i)=>`<button id="menu${i}">Menu ${i}</button>`).join("")}</nav>
        <button id="create">Create certificate</button>
        <div id="controls">${Array.from({length:125},(_,i)=>`<button id="control${i}">Control ${i}</button>`).join("")}</div>
        <dialog><form>Certificate form</form></dialog>
        <script>document.getElementById('create').onclick=event=>{window.createTrusted=event.isTrusted;document.querySelector('dialog').showModal();};</script>`,
      "/rows": `<!doctype html><title>Page indexing fixture</title>
        <style>
          html,body{height:100%;margin:0;overflow:hidden}
          #nav{position:absolute;inset:0 auto 0 0;width:160px;overflow:auto}
          #nav>div{height:2000px}
          #main{position:absolute;inset:0 0 0 160px;overflow:auto}
          #chart{height:750px;width:1400px}
          #tail{height:1200px}
          tr[data-reason]{cursor:pointer;height:55px;background:rgb(255,0,255)}
          #nested{display:none;position:fixed;top:150px;left:300px;width:250px;height:300px;overflow:auto;background:white}
          #nested>div{height:1200px}
        </style>
        <aside id="nav"><div>Navigation</div></aside>
        <main id="main"><div id="chart">Chart</div>
          <table><tbody><tr><td>Static row</td></tr><tr role="row" data-reason="redirect"><td>Page with redirect</td><td>5</td></tr></tbody></table>
          <div jsaction="click:open">Click action</div><div tabindex="0">Keyboard action</div>
          <div id="tail">More content</div><div id="nested"><div>Nested content</div></div>
        </main>
        <script>
          window.rowInputs=[];window.reasonClicks=0;
          for(const type of ['pointerover','pointermove','mousedown','mouseup','click','focus','blur']) document.addEventListener(type,e=>{
            rowInputs.push({type,tag:e.target.tagName,id:e.target.id,text:e.target.innerText?.slice(0,120),x:e.clientX,y:e.clientY,sx:e.screenX,sy:e.screenY,t:e.timeStamp,scroll:document.getElementById('main').scrollTop,focus:document.hasFocus(),trusted:e.isTrusted});
            if(rowInputs.length>100)rowInputs.shift();
          },true);
          document.getElementById('main').addEventListener('click',event=>{const row=event.target.closest('tr[data-reason]');if(row){window.reasonClicks++;window.reasonOpened=row.innerText.trim().replace(/\\s+/g,' ');window.reasonTrusted=event.isTrusted;}});
        </script>`,
      "/form": `<!doctype html><title>Form</title>
        <label>Plain <input id="plain-target"></label>
        <output id="plain-state">Plain:Waiting</output>
        <output id="plain-events">plain-beforeinput:0 plain-input:0</output>
        <label>Target <input id="target"></label>
        <output id="target-state">Controlled:Waiting</output>
        <output id="target-events">beforeinput:0 input:0</output>
        <textarea id="target-textarea">old textarea</textarea>
        <div id="target-editor" contenteditable="true"><span data-slate-zero-width="z">&#xfeff;<br></span></div>
        <output id="target-editor-state">Editor:Waiting</output>
        <p id="selectable-text">Selected browser context</p>
        <button id="select-text">Select browser text</button>
        <iframe src="/selection-frame" title="Selection frame"></iframe>
        <button id="target-button" value="button-value">Click target</button>
        <output id="click-state">Clicked:0</output>
        <output id="click-trust">Trusted:false</output>
        <div style="height:1200px"></div>
        <script>
          const plainTarget = document.getElementById('plain-target');
          let plainBeforeInputCount = 0;
          let plainInputCount = 0;
          const updatePlainEvents = () => document.getElementById('plain-events').textContent = 'plain-beforeinput:' + plainBeforeInputCount + ' plain-input:' + plainInputCount;
          plainTarget.addEventListener('beforeinput', () => { plainBeforeInputCount += 1; updatePlainEvents(); });
          plainTarget.addEventListener('input', () => {
            plainInputCount += 1;
            updatePlainEvents();
            document.getElementById('plain-state').textContent = 'Plain:' + plainTarget.value;
          });
          const target = document.getElementById('target');
          const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
          let trackedValue = nativeValue.get.call(target);
          let beforeInputCount = 0;
          let inputCount = 0;
          const updateEvents = () => document.getElementById('target-events').textContent = 'beforeinput:' + beforeInputCount + ' input:' + inputCount;
          Object.defineProperty(target, 'value', {
            configurable: true,
            get() { return nativeValue.get.call(this); },
            set(value) {
              trackedValue = String(value);
              nativeValue.set.call(this, value);
            },
          });
          target.addEventListener('beforeinput', () => { beforeInputCount += 1; updateEvents(); });
          target.addEventListener('input', () => {
            inputCount += 1;
            updateEvents();
            const current = target.value;
            if (current === trackedValue) return;
            trackedValue = current;
            document.getElementById('target-state').textContent = 'Controlled:' + current;
          });
          const editor = document.getElementById('target-editor');
          const nativeExecCommand = document.execCommand.bind(document);
          document.execCommand = (command, showUI, value) => {
            if (command !== 'insertText' || document.activeElement !== editor) return nativeExecCommand(command, showUI, value);
            const selection = window.getSelection();
            if (!selection?.rangeCount) return false;
            const range = selection.getRangeAt(0);
            range.deleteContents();
            const node = document.createTextNode(String(value));
            range.insertNode(node);
            range.setStartAfter(node);
            range.collapse(true);
            selection.removeAllRanges();
            selection.addRange(range);
            return true;
          };
          editor.addEventListener('input', () => {
            document.getElementById('target-editor-state').textContent = 'Editor:' + editor.textContent.replace(/\uFEFF/g, '');
          });
          document.getElementById('select-text').addEventListener('click', () => {
            const range = document.createRange();
            range.selectNodeContents(document.getElementById('selectable-text'));
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            window.addEventListener('blur', () => selection.removeAllRanges(), {once: true});
          });
          let clickCount = 0;
          document.getElementById('target-button').addEventListener('click', (event) => {
            clickCount += 1;
            document.getElementById('click-state').textContent = 'Clicked:' + clickCount;
            document.getElementById('click-trust').textContent = 'Trusted:' + event.isTrusted;
          });
        </script>`,
      "/selection-frame": "<!doctype html><title>Selection frame</title><p id=child-selection>Selected child frame context</p>",
      "/popup-parent": `<!doctype html><title>Popup parent</title>
        <a id="open-managed-tab" href="/referrer-child" target="_blank">Open managed tab</a>
        <button id="open-blank" onclick="openBlankPopup()">Open blank</button>
        <button id="message-blank" onclick="blankPopup.postMessage('parent-ready', location.origin)">Message blank</button>
        <button id="reuse-blank" onclick="reuseBlankPopup()">Reuse blank</button>
        <button id="focus-blank" onclick="blankPopup.focus()">Focus blank</button>
        <button id="close-blank" onclick="blankPopup.close()">Close blank</button>
        <button id="open-blob" onclick="openBlobPopup()">Open blob</button>
        <button id="open-popup" onclick="window.popupRef=window.open('/popup-child','oauth-popup','width=480,height=480')">Open popup</button>
        <button id="open-detached" onclick="window.open('/popup-child','_blank','noopener,noreferrer,width=480,height=480')">Open detached</button>
        <output id="popup-status">waiting</output>
        <output id="reuse-status"></output>
        <script>
          let blankPopup;
          let blobURL;
          function openBlankPopup() {
            blankPopup = window.open();
            blankPopup.name = 'reuse-popup';
            blankPopup.document.write('<!doctype html><title>Blank child</title><main>about blank ready</main><output id="from-parent">waiting</output><scr' + 'ipt>addEventListener("message",event=>{if(event.origin===location.origin&&event.data==="parent-ready")document.getElementById("from-parent").textContent="parent ready"})</scr' + 'ipt>');
            blankPopup.document.close();
          }
          function reuseBlankPopup() {
            const reused = window.open('', 'reuse-popup');
            document.getElementById('reuse-status').textContent = reused === blankPopup ? 'named window reused' : 'named window replaced';
          }
          function openBlobPopup() {
            blobURL = URL.createObjectURL(new Blob(['<!doctype html><title>Blob child</title><main>blob popup ready</main>'], { type: 'text/html' }));
            window.open(blobURL, 'blob-popup', 'width=480,height=480');
          }
          addEventListener('message', (event) => { if (event.origin === location.origin && event.data === 'popup-ready') document.getElementById('popup-status').textContent = 'popup ready'; });
        </script>`,
      "/popup-child": "<!doctype html><title>Popup child</title><main>Popup child</main><script>window.opener?.postMessage('popup-ready', location.origin)</script>",
      "/referrer-child": "<!doctype html><title>Referrer child</title><main>Referrer: <script>document.write(document.referrer)</script></main>",
    };
    const body = pages[request.url];
    if (!body) {
      response.writeHead(404).end("not found");
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`));
  });
}

function nextPopupWindow() {
  return new Promise((resolve) => pendingPopupWaiters.push(resolve));
}

function waitForLoad(contents) {
  if (!contents.isLoadingMainFrame()) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      contents.off("did-finish-load", loaded);
      contents.off("did-fail-load", failedLoad);
    };
    const loaded = () => {
      cleanup();
      resolve();
    };
    const failedLoad = (_event, code, description, _url, isMainFrame) => {
      if (isMainFrame === false || code === -3) return;
      cleanup();
      reject(new Error(`popup load failed: ${description || code}`));
    };
    contents.once("did-finish-load", loaded);
    contents.on("did-fail-load", failedLoad);
  });
}

async function waitUntil(predicate) {
  // Native prompts and renderer updates can take several seconds on hosted runners.
  const deadline = Date.now() + 10_000;
  do {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  } while (Date.now() < deadline);
  throw new Error(`browser condition timed out during ${currentCheck}`);
}

function finish(error) {
  if (failed) return;
  failed = true;
  clearTimeout(timeout);
  const exitCode = error ? 1 : 0;
  if (error) {
    console.error(`Browser smoke failed during ${currentCheck}:`, error);
  }
  host?.closeAll();
  for (const popup of popupWindows) {
    if (!popup.isDestroyed()) popup.destroy();
  }
  ipcMain.removeAllListeners("pudding-browser-smoke:webview-register");
  if (window && !window.isDestroyed()) window.destroy();
  const quit = () => {
    let finalExitCode = exitCode;
    try {
      // The suite owns this directory and removes it after Electron exits.
      // Chromium can still write profile files while this process is alive.
      if (!process.env.PUDDING_BROWSER_SMOKE_TEMP_ROOT) {
        fs.rmSync(smokeHome, { recursive: true, force: true, maxRetries: 3 });
      }
    } catch (error) {
      console.error('Browser smoke profile cleanup failed:', error);
      finalExitCode = 1;
    }
    app.exit(finalExitCode);
  };
  if (server) {
    server.close(quit);
    // Chromium can leave preconnected sockets after the guests are destroyed.
    // Close this fixture's connections so failures report their exit code now.
    server.closeAllConnections();
  }
  else quit();
}
