const { BaseWindow, WebContentsView } = require("electron");
const { browserContentsLifetime } = require("./browser-contents-lifetime.cjs");
const { captureBrowserFrame, viewOwners } = require("./browser-presentation.cjs");
const { managedBrowserPartition } = require("./browser-permissions.cjs");
const { hardenManagedBrowserWebview } = require("./browser-webview-security.cjs");

// A mouse down in a <webview> focuses its frame tree before the page sees it.
// Keep browser tabs in their own WebContents and move the same view between
// the workspace and a non-activating host. Hiding the view itself freezes its
// viewport on macOS, so the host is hidden and the view stays laid out.
function createBrowserViews(window, host, preload, configure) {
  const views = new Map();
  let background;
  function backgroundHost() {
    background ??= new BaseWindow({show:false, focusable:false, skipTaskbar:true});
    return background;
  }

  function present(entry, geometry) {
    const {left, top, width, height, visible} = geometry;
    if (![left,top,width,height].every(Number.isFinite) || width <= 0 || height <= 0) {
      throw new Error("invalid browser view bounds");
    }
    const zoom = window.webContents.getZoomFactor();
    const bounds = {
      x: visible ? Math.round(left * zoom) : 0,
      y: visible ? Math.round(top * zoom) : 0,
      width: Math.ceil(width * zoom), height: Math.ceil(height * zoom),
    };
    const parent = visible ? window : backgroundHost();
    if (visible) entry.view.setBounds(bounds);
    if (entry.parent !== parent) {
      parent.contentView.addChildView(entry.view);
      entry.parent = parent;
    }
    if (!visible) entry.view.setBounds(bounds);
  }

  async function mount({sessionID, tabID, requestID, geometry}) {
    const slot = host.getSlot({sessionID, tabID});
    if (!slot || slot.disposed || !requestID || requestID !== slot.webviewRequestID) {
      throw new Error("stale browser tab registration");
    }
    const existing = views.get(requestID);
    if (existing) return existing.ready;
    const webPreferences = { partition: managedBrowserPartition };
    hardenManagedBrowserWebview(null, webPreferences, {src:"about:blank"}, managedBrowserPartition, preload);
    const view = new WebContentsView({webPreferences});
    const contents = view.webContents;
    const entry = {view};
    views.set(requestID, entry);
    viewOwners.set(contents, window.webContents);
    browserContentsLifetime(contents).add(() => {
      views.delete(requestID);
      if (entry.parent && !entry.parent.isDestroyed()) entry.parent.contentView.removeChildView(view);
      if (!views.size && background) {
        background.destroy();
        background = undefined;
      }
    });
    entry.ready = (async () => {
      try {
        configure(contents);
        present(entry, {...geometry, visible:false});
        await contents.loadURL("about:blank");
        if (slot.disposed || contents.isDestroyed()) {
          if (!contents.isDestroyed()) contents.close();
          return;
        }
        await host.registerWebContents({sessionID, tabID, requestID}, contents);
        return contents.id;
      } catch (error) {
        const cancelled = slot.disposed || contents.isDestroyed();
        if (!contents.isDestroyed()) contents.close();
        if (!cancelled) throw error;
      }
    })();
    return entry.ready;
  }

  function dispose() {
    for (const {view} of views.values()) {
      if (!view.webContents.isDestroyed()) view.webContents.close();
    }
  }
  window.webContents.on("did-start-navigation", details => {
    if (details.isMainFrame && !details.isSameDocument) dispose();
  });
  window.webContents.on("render-process-gone", dispose);
  window.once("closed", dispose);
  return {
    mount,
    layout({requestID, geometry}) {
      const entry = views.get(requestID);
      if (entry) present(entry, geometry);
    },
    async preview(requestID) {
      const contents = views.get(requestID)?.view.webContents;
      if (!contents) return;
      const image = await captureBrowserFrame(contents);
      if (image && !image.isEmpty()) return image.resize({width:Math.min(640, image.getSize().width)}).toJPEG(80);
    },
    inspect(requestID) {
      views.get(requestID)?.view.webContents.openDevTools({mode:"detach"});
    },
  };
}

module.exports = { createBrowserViews };
