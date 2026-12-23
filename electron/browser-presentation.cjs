const captureAwakeLeases = new WeakMap();
const viewOwners = new WeakMap();
function browserOwner(guest) {
  return viewOwners.get(guest) || guest.hostWebContents;
}

// Both the shell's preparation RAFs and the guest's compositor must run while
// capturing or preparing input in a hidden window. Do not show/focus it or permanently disable saving
// resources in the background. Different tabs can share the same shell lease.
function acquireBrowserCaptureAwake(guest) {
  const releases = [];
  const release = () => { while (releases.length) releases.pop()(); };
  try {
    for (const contents of new Set([browserOwner(guest), guest].filter(Boolean))) {
      let lease = captureAwakeLeases.get(contents);
      if (!lease) {
        lease = { count: 0, throttled: contents.getBackgroundThrottling() };
        contents.setBackgroundThrottling(false);
        captureAwakeLeases.set(contents, lease);
      }
      lease.count++;
      releases.push(() => {
        if (--lease.count) return;
        captureAwakeLeases.delete(contents);
        if (!contents.isDestroyed()) contents.setBackgroundThrottling(lease.throttled);
      });
    }
    return release;
  } catch (error) {
    release();
    throw error;
  }
}

function waitForBrowserPaint(guest) {
  // RAF runs before paint. Wait for the following frame before reading pixels.
  return guest.executeJavaScript("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))");
}

async function captureBrowserFrame(guest) {
  try {
    return await guest.capturePage(undefined, {stayHidden: true, stayAwake: true});
  } catch (error) {
    // Reparenting a view can invalidate a capture already in progress.
    // Wait for the next frame instead of displaying an invalid surface.
    if (error.message === "UnknownVizError" || guest.isDestroyed()) return;
    throw error;
  }
}

// A hidden guest can still have its old compositor frame after the embedding
// element has resized. Request a real paint, then verify both layout and pixels
// before the renderer makes it visible. No page focus or viewport is changed.
async function prepareBrowserPresentation(sender, guest, {width, height}) {
  if (!guest || guest.isDestroyed() || browserOwner(guest) !== sender ||
      (!viewOwners.has(guest) && guest.getType() !== "webview")) {
    throw new Error("browser webview target not found");
  }
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("invalid browser viewport dimensions");
  }
  const releaseAwake = acquireBrowserCaptureAwake(guest);
  let timer, ended = false;
  try {
    return await Promise.race([
      (async () => {
        // Host RAFs do not flush a guest's ResizeObserver/RAF work. Let the
        // guest process the resize and its next layout frame before capture.
        await waitForBrowserPaint(guest);
        if (ended) return false;
        const frame = await captureBrowserFrame(guest);
        if (ended || !frame) return false;
        const viewport = await guest.executeJavaScript("({width:innerWidth,height:innerHeight,devicePixelRatio})");
        const ratio = sender.getZoomFactor() / guest.getZoomFactor();
        const expectedWidth = width * ratio;
        const expectedHeight = height * ratio;
        const size = frame.getSize();
        return !frame.isEmpty()
          && Math.abs(viewport.width - expectedWidth) <= 1
          && Math.abs(viewport.height - expectedHeight) <= 1
          && Math.abs(size.width - Math.round(expectedWidth * viewport.devicePixelRatio)) <= 1
          && Math.abs(size.height - Math.round(expectedHeight * viewport.devicePixelRatio)) <= 1;
      })(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("browser presentation timed out")), 5000); }),
    ]);
  } finally { ended = true; clearTimeout(timer); releaseAwake(); }
}

module.exports = {captureBrowserFrame, prepareBrowserPresentation, acquireBrowserCaptureAwake, waitForBrowserPaint, browserOwner, viewOwners};
