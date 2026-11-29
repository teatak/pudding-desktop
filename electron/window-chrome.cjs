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

function popupApplicationMenu(menu, window, request) {
  const item = menu?.items.find(item => item.id === request?.id && item.visible && item.submenu);
  const { width, height } = window.getContentBounds();
  const zoom = window.webContents.getZoomFactor();
  const x = Math.round(request?.x * zoom), y = Math.round(request?.y * zoom);
  if (!item || !Number.isInteger(request.x) || !Number.isInteger(request.y) ||
      x < 0 || y < 0 || x >= width || y >= height) {
    return Promise.resolve(false);
  }
  return new Promise(resolve => item.submenu.popup({ window, x, y, callback: () => resolve(true) }));
}

module.exports = { mainWindowChrome, windowsTitleBarOverlay, hidesMainWindowOnClose, windowsTrayImage, applicationMenuEntries, popupApplicationMenu };
