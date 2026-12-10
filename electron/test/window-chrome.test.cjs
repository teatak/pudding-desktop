const assert = require('node:assert/strict');
const test = require('node:test');
const { mainWindowChrome, windowsTitleBarOverlay, hidesMainWindowOnClose, windowsTrayImage, applicationMenuEntries, popupApplicationMenu } = require('../window-chrome.cjs');

test('closing the main window keeps Pudding running on Mac and Windows only', () => {
  assert.equal(hidesMainWindowOnClose('darwin'), true);
  assert.equal(hidesMainWindowOnClose('win32'), true);
  assert.equal(hidesMainWindowOnClose('linux'), false);
});

test('Windows tray icon provides each common display scale from the full-color app icon', () => {
  const resized = [];
  const source = { resize: options => { resized.push(options); return { toPNG: () => Buffer.from(`png-${options.width}`) }; } };
  const representations = [];
  const nativeImage = { createEmpty: () => ({ addRepresentation: item => representations.push(item) }) };
  windowsTrayImage(nativeImage, source);
  assert.deepEqual(resized, [16, 20, 24, 32].map(size => ({ width: size, height: size, quality: 'best' })));
  assert.deepEqual(representations.map(item => [item.scaleFactor, item.buffer.toString()]),
    [[1, 'png-16'], [1.25, 'png-20'], [1.5, 'png-24'], [2, 'png-32']]);
});

test('Windows uses a native caption overlay; Mac traffic lights remain unchanged', () => {
  const position = { x: 16, y: 16 };
  assert.deepEqual(mainWindowChrome('darwin', false, position), { titleBarStyle: 'hidden', trafficLightPosition: position });
  assert.deepEqual(mainWindowChrome('win32', false, position), {
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#424242', height: 40 },
  });
  assert.deepEqual(mainWindowChrome('linux', false, position), {});
  assert.equal(windowsTitleBarOverlay(true).symbolColor, '#dedede');
});

test('titlebar entries are a projection of the authoritative native menu', async () => {
  let shown;
  const submenu = { popup: options => { shown = options; options.callback(); } };
  const menu = { items: [
    { id: 'file', label: '文件', visible: true, submenu },
    { id: 'hidden', label: '隐藏', visible: false, submenu },
    { id: 'action', label: 'Action', visible: true },
  ] };
  let zoom = 1;
  const window = { getContentBounds: () => ({ width: 1000, height: 700 }), webContents: { getZoomFactor: () => zoom } };
  assert.deepEqual(applicationMenuEntries(menu), [{ id: 'file', label: '文件' }]);
  assert.equal(await popupApplicationMenu(menu, window, { id: 'file', x: 100, y: 34 }), true);
  assert.equal(shown.window, window);
  assert.equal(shown.x, 100);
  assert.equal(shown.y, 34);
  menu.items[0].label = 'File';
  assert.equal(applicationMenuEntries(menu)[0].label, 'File');
  for (const request of [null, {}, { id: 'hidden', x: 0, y: 0 }, { id: 'action', x: 0, y: 0 },
    { id: 'file', x: -1, y: 0 }, { id: 'file', x: 1000, y: 0 }, { id: 'file', x: 0, y: 700 },
    { id: 'file', x: 1.5, y: 0 }, { id: 'file', x: 0, y: NaN }]) {
    assert.equal(await popupApplicationMenu(menu, window, request), false);
  }
  zoom = 1.25;
  assert.equal(await popupApplicationMenu(menu, window, { id: 'file', x: 100, y: 40 }), true);
  assert.equal(shown.x, 125);
  assert.equal(shown.y, 50);
});

test('hovering another top-level menu switches the open native popup and syncs active highlight', async () => {
  const opened = [];
  const activeHistory = [];
  const makeSubmenu = id => {
    let closeCallback = null;
    return {
      popup: options => {
        opened.push({ id, x: options.x, y: options.y });
        closeCallback = options.callback;
        if (id === 'edit') setTimeout(() => closeCallback?.(), 20);
      },
      closePopup: () => {
        const cb = closeCallback;
        closeCallback = null;
        cb?.();
      },
    };
  };
  const menu = { items: [
    { id: 'file', label: '文件', visible: true, submenu: makeSubmenu('file') },
    { id: 'edit', label: '编辑', visible: true, submenu: makeSubmenu('edit') },
  ] };
  const window = {
    getContentBounds: () => ({ x: 200, y: 100, width: 1000, height: 700 }),
    webContents: { getZoomFactor: () => 1 },
    isDestroyed: () => false,
  };
  let cursor = { x: 260, y: 118 };
  setTimeout(() => { cursor = { x: 315, y: 118 }; }, 15);
  const ok = await popupApplicationMenu(menu, window, {
    id: 'file', x: 50, y: 34,
    items: [
      { id: 'file', x: 50, y: 6, width: 48, height: 28 },
      { id: 'edit', x: 100, y: 6, width: 48, height: 28 },
    ],
  }, {
    getCursorScreenPoint: () => cursor,
    onActiveMenuChanged: id => activeHistory.push(id),
    pollIntervalMs: 5,
  });
  assert.equal(ok, true);
  assert.deepEqual(opened, [{ id: 'file', x: 50, y: 34 }, { id: 'edit', x: 100, y: 34 }]);
  assert.deepEqual(activeHistory, ['file', 'edit', null]);
});
