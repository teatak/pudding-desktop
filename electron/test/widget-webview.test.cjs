const test = require('node:test');
const assert = require('node:assert/strict');
const { hardenWidgetWebview, configureWidgetGuest, configureWidgetSession, captureWidgetGuest } = require('../widget-webview.cjs');

test('widget guest enforces its sandbox and accepts only the dedicated local page', () => {
  let blocked = false;
  const event = { preventDefault: () => { blocked = true; } };
  const preferences = { nodeIntegration: true, sandbox: false, webSecurity: false, preload: '/unsafe', additionalArguments: ['--unsafe'] };
  const params = { partition: 'pudding-widget', src: 'pudding-widget://runtime/', preload: '/unsafe', allowpopups: true };
  assert.equal(hardenWidgetWebview(event, preferences, params), true);
  assert.equal(blocked, false);
  assert.equal(preferences.nodeIntegration, false);
  assert.equal(preferences.nodeIntegrationInSubFrames, false);
  assert.equal(preferences.sandbox, true);
  assert.equal(preferences.webSecurity, true);
  assert.equal(preferences.contextIsolation, true);
  assert.match(preferences.preload, /widget-preload\.cjs$/);
  assert.deepEqual(preferences.additionalArguments, []);
  assert.equal(params.preload, undefined);
  assert.equal(params.allowpopups, undefined);
  hardenWidgetWebview(event, {}, { partition: 'pudding-widget', src: 'https://example.com' });
  assert.equal(blocked, true);
});

test('widget guest retains an opaque origin and cannot request network, permissions or downloads', () => {
  let request, permission, check, download, page;
  configureWidgetSession({
    protocol: { handle: (_scheme, handler) => { page = handler; } },
    setPermissionRequestHandler: fn => { permission = fn; },
    setPermissionCheckHandler: fn => { check = fn; },
    on: (_event, fn) => { download = fn; },
    webRequest: { onBeforeRequest: fn => { request = fn; } },
  });
  const response = page({ url: 'pudding-widget://runtime/' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Content-Security-Policy'), 'sandbox allow-scripts');
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(page({ url: 'pudding-widget://unexpected/' }).status, 404);
  for (const url of ['https://example.com', 'http://127.0.0.1:9679', 'file:///etc/passwd']) {
    request({ url, resourceType: 'mainFrame' }, result => assert.equal(result.cancel, true));
  }
  request({ url: 'https://example.com/api', resourceType: 'xhr' }, result => assert.equal(result.cancel, true));
  request({ url: 'http://example.com/photo.png', resourceType: 'image' }, result => assert.equal(result.cancel, true));
  request({ url: 'https://example.com/photo.png', resourceType: 'image' }, result => assert.equal(result.cancel, false));
  request({ url: 'data:image/png;base64,AA==' }, result => assert.equal(result.cancel, false));
  for (const url of ['devtools://devtools/bundled/devtools_app.html', 'devtools://theme/colors.css']) {
    request({ url, webContents: { getType: () => 'remote' } }, result => assert.equal(result.cancel, false));
    request({ url }, result => assert.equal(result.cancel, false));
  }
  request({ url: 'https://example.com/source.js', webContents: { getType: () => 'remote' } }, result => assert.equal(result.cancel, true));
  permission(null, 'media', allowed => assert.equal(allowed, false));
  assert.equal(check(), false);
  let prevented = false;
  download({ preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
});

test('widget guest prevents in-widget navigation and forwards window.open and will-navigate to external opener', () => {
  const session = {};
  let openHandler, willNavigateHandler;
  const guest = {
    session,
    setWindowOpenHandler: fn => { openHandler = fn; },
    on: (event, fn) => {
      if (event === 'will-navigate') willNavigateHandler = fn;
    },
  };
  const opened = [];
  const openExternal = url => opened.push(url);

  configureWidgetGuest(guest, session, openExternal);

  assert.equal(typeof openHandler, 'function');
  assert.equal(typeof willNavigateHandler, 'function');

  // Test setWindowOpenHandler
  const openResult = openHandler({ url: 'https://example.com/external' });
  assert.deepEqual(openResult, { action: 'deny' });
  assert.deepEqual(opened, ['https://example.com/external']);

  // Test will-navigate
  let navigatePrevented = false;
  const navEvent = { preventDefault: () => { navigatePrevented = true; } };
  willNavigateHandler(navEvent, 'https://example.com/docs');
  assert.equal(navigatePrevented, true);
  assert.deepEqual(opened, ['https://example.com/external', 'https://example.com/docs']);

  // Test wrong session does nothing
  const otherGuest = { session: {}, setWindowOpenHandler: () => {}, on: () => {} };
  configureWidgetGuest(otherGuest, session, openExternal);
});

test('widget capture rejects another window or browser guest and keeps the page hidden', async () => {
  const owner = {}, session = {};
  const guest = { isDestroyed: () => false, hostWebContents: owner, session,
    capturePage: async (rect, options) => {
      assert.equal(rect, undefined);
      assert.deepEqual(options, { stayHidden: true });
      return { isEmpty: () => false, getSize: () => ({ width: 2560 }),
        resize: ({ width }) => { assert.equal(width, 1600); return { toDataURL: () => 'data:image/png;base64,png' }; } };
    } };
  await assert.rejects(captureWidgetGuest({}, guest, session), /Invalid widget capture target/);
  await assert.rejects(captureWidgetGuest(owner, guest, {}), /Invalid widget capture target/);
  assert.equal(await captureWidgetGuest(owner, guest, session), 'data:image/png;base64,png');
});
