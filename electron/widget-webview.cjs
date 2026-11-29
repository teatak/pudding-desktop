const path = require("node:path");
const widgetPartition = "pudding-widget";
const widgetURL = "pudding-widget://runtime/";

function hardenWidgetWebview(event, preferences, params) {
  if (params.partition !== widgetPartition) return false;
  if (params.src !== widgetURL) {
    event.preventDefault();
    return true;
  }
  Object.assign(preferences, {
    preload: path.join(__dirname, "widget-preload.cjs"),
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    nodeIntegrationInWorker: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    webviewTag: false,
    backgroundThrottling: false,
    additionalArguments: [],
    allowRunningInsecureContent: false,
    enableBlinkFeatures: "",
    experimentalFeatures: false,
    javascript: true,
    navigateOnDragDrop: false,
    plugins: false,
    partition: widgetPartition,
  });
  delete params.preload;
  delete params.allowpopups;
  return true;
}

function configureWidgetGuest(guest, widgetSession, openExternal) {
  if (guest.session !== widgetSession) return;
  guest.setWindowOpenHandler(({ url }) => {
    if (typeof openExternal === "function") {
      openExternal(url);
    }
    return { action: "deny" };
  });
  guest.on("will-navigate", (event, url) => {
    event.preventDefault();
    if (typeof openExternal === "function") {
      openExternal(url);
    }
  });
}

function configureWidgetSession(widgetSession, permissions) {
  widgetSession.protocol.handle("pudding-widget", (request) => new Response(
    request.url === widgetURL ? "<!doctype html><html><body></body></html>" : "",
    { status: request.url === widgetURL ? 200 : 404, headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "sandbox allow-scripts",
      "Referrer-Policy": "no-referrer",
    } },
  ));
  widgetSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (!permissions) return callback(false);
    permissions.request(contents, permission, details).then(callback, error => {
      console.warn("[widget] permission request failed", error.message);
      callback(false);
    });
  });
  widgetSession.setPermissionCheckHandler((contents, permission, _origin, details) =>
    permissions ? permissions.allows(contents, permission, details) : false);
  widgetSession.on("will-download", (event) => event.preventDefault());
  widgetSession.webRequest.onBeforeRequest((details, callback) => {
    // Electron loads its DevTools frontend in the inspected guest's session.
    // Subresource requests can lack a WebContents (e.g. CSS icons). Allow the
    // internal scheme, including devtools://theme, without opening HTTP access.
    if (details.url.startsWith("devtools://")) {
      callback({ cancel: false });
      return;
    }
    if (details.url === widgetURL || /^(about:|data:|blob:)/.test(details.url)) {
      callback({ cancel: false });
      return;
    }
    if (details.resourceType === "image" && /^https:\/\//.test(details.url)) {
      callback({ cancel: false });
      return;
    }
    callback({ cancel: true });
  });
}

async function captureWidgetGuest(sender, guest, widgetSession) {
  if (!guest || guest.isDestroyed() || guest.hostWebContents !== sender || guest.session !== widgetSession)
    throw new Error("Invalid widget capture target");
  // CDP capture can wait forever when both the guest host and window are hidden.
  // capturePage requests a compositor frame without showing the desktop window.
  let timer;
  try {
    const screenshot = await Promise.race([
      guest.capturePage(undefined, { stayHidden: true }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Widget screenshot timed out")), 5000); }),
    ]);
    if (screenshot.isEmpty()) throw new Error("Widget capture returned no image");
    return screenshot.resize({ width: Math.min(1600, screenshot.getSize().width) }).toDataURL();
  } finally { clearTimeout(timer); }
}

module.exports = { widgetPartition, hardenWidgetWebview, configureWidgetSession, configureWidgetGuest, captureWidgetGuest };
