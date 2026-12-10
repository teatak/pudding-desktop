function windowsTitleBarOverlay(dark) {
  return { color: '#00000000', symbolColor: dark ? '#dedede' : '#424242', height: 40 };
}

function mainWindowChrome(platform, dark, trafficLightPosition) {
  if (platform === 'darwin') return { titleBarStyle: 'hidden', trafficLightPosition };
  if (platform === 'win32') return { titleBarStyle: 'hidden', titleBarOverlay: windowsTitleBarOverlay(dark) };
  return {};
}

// Closing the main window keeps Pudding running in the menu bar or system tray.
function hidesMainWindowOnClose(platform) {
  return platform === 'darwin' || platform === 'win32';
}

// Windows tray icons are full color; 16px is the 100% size, picked per display scale.
function windowsTrayImage(nativeImage, source) {
  const image = nativeImage.createEmpty();
  for (const scaleFactor of [1, 1.25, 1.5, 2]) {
    const size = Math.round(16 * scaleFactor);
    image.addRepresentation({ scaleFactor, buffer: source.resize({ width: size, height: size, quality: 'best' }).toPNG() });
  }
  return image;
}

function applicationMenuEntries(menu) {
  return (menu?.items || []).filter(item => item.id && item.submenu && item.visible)
    .map(item => ({ id: item.id, label: item.label }));
}

function popupApplicationMenu(menu, window, request, options = {}) {
  const findMenuItem = id => menu?.items.find(item => item.id === id && item.visible && item.submenu);
  const item = findMenuItem(request?.id);
  const { width, height } = window.getContentBounds();
  const zoom = window.webContents.getZoomFactor();
  const x = Math.round(request?.x * zoom), y = Math.round(request?.y * zoom);
  if (!item || !Number.isInteger(request.x) || !Number.isInteger(request.y) ||
      x < 0 || y < 0 || x >= width || y >= height) {
    return Promise.resolve(false);
  }
  const targets = Array.isArray(request.items)
    ? request.items.map(entry => {
      const targetItem = findMenuItem(entry?.id);
      if (!targetItem || !Number.isInteger(entry.x) || !Number.isInteger(entry.y) ||
          !Number.isInteger(entry.width) || !Number.isInteger(entry.height) ||
          entry.width <= 0 || entry.height <= 0) {
        return null;
      }
      const popupX = Math.round(entry.x * zoom);
      const popupY = Math.round((entry.y + entry.height) * zoom);
      if (popupX < 0 || popupY < 0 || popupX >= width || popupY >= height) return null;
      return { id: entry.id, item: targetItem, x: entry.x, y: entry.y, width: entry.width, height: entry.height, popupX, popupY };
    }).filter(Boolean)
    : [];
  const { getCursorScreenPoint, onActiveMenuChanged, pollIntervalMs = 40 } = options;
  return (async () => {
    let current = { id: request.id, item, popupX: x, popupY: y };
    let hasMoved = false;
    const initialCursor = typeof getCursorScreenPoint === 'function' ? getCursorScreenPoint() : null;
    while (current) {
      let nextTarget = null;
      let timer = null;
      const stopPolling = () => {
        if (timer !== null) {
          clearInterval(timer);
          timer = null;
        }
      };
      onActiveMenuChanged?.(current.id);
      await new Promise(resolve => {
        if (targets.length > 1 && typeof getCursorScreenPoint === 'function') {
          timer = setInterval(() => {
            if (window.isDestroyed?.()) { stopPolling(); return; }
            const cursor = getCursorScreenPoint();
            if (!cursor) return;
            if (!hasMoved && initialCursor && cursor.x === initialCursor.x && cursor.y === initialCursor.y) return;
            hasMoved = true;
            const bounds = window.getContentBounds();
            const currentZoom = window.webContents.getZoomFactor();
            const hovered = targets.find(target => {
              if (target.id === current.id) return false;
              const left = (bounds.x || 0) + Math.round(target.x * currentZoom);
              const top = (bounds.y || 0) + Math.round(target.y * currentZoom);
              const right = (bounds.x || 0) + Math.round((target.x + target.width) * currentZoom);
              const bottom = (bounds.y || 0) + Math.round((target.y + target.height) * currentZoom);
              return cursor.x >= left && cursor.x < right && cursor.y >= top && cursor.y < bottom;
            });
            if (hovered) {
              nextTarget = hovered;
              stopPolling();
              current.item.submenu.closePopup?.(window);
            }
          }, pollIntervalMs);
        }
        current.item.submenu.popup({
          window,
          x: current.popupX,
          y: current.popupY,
          callback: () => {
            stopPolling();
            resolve();
          },
        });
      });
      current = nextTarget;
    }
    onActiveMenuChanged?.(null);
    return true;
  })();
}

module.exports = { mainWindowChrome, windowsTitleBarOverlay, hidesMainWindowOnClose, windowsTrayImage, applicationMenuEntries, popupApplicationMenu };
