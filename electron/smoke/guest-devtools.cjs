// Standalone real-Electron regression; no daemon or user data required.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { app, BrowserWindow, session, webContents } = require('electron');
require('../widget-protocol.cjs');
const { configureWidgetSession, hardenWidgetWebview, widgetPartition } = require('../widget-webview.cjs');
const { configureManagedBrowserPermissions, managedBrowserPartition } = require('../browser-permissions.cjs');
const { hardenManagedBrowserWebview } = require('../browser-webview-security.cjs');
const { guestsForHost, openGuestDevTools } = require('../guest-devtools.cjs');
const { buildEditContextMenuTemplate } = require('../context-menu.cjs');

const output = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-guest-devtools-'));
app.setPath('userData', path.join(output, 'user-data'));
app.commandLine.appendSwitch('remote-debugging-port', '0');
const timeout = setTimeout(() => { console.error('FAIL: timed out', output); app.exit(1); }, 30000);

app.whenReady().then(async () => {
  const widgetSession = session.fromPartition(widgetPartition);
  const browserSession = session.fromPartition(managedBrowserPartition);
  const requests = [];
  const onBeforeRequest = widgetSession.webRequest.onBeforeRequest.bind(widgetSession.webRequest);
  widgetSession.webRequest.onBeforeRequest = handler => onBeforeRequest((details, callback) => handler(details, result => {
    requests.push({ url: details.url, cancel: result.cancel });
    callback(result);
  }));
  configureWidgetSession(widgetSession);
  configureManagedBrowserPermissions(browserSession);
  const window = new BrowserWindow({ show: false, webPreferences: {
    webviewTag: true, sandbox: true, contextIsolation: true, nodeIntegration: false,
  } });
  window.webContents.on('will-attach-webview', (event, preferences, params) => {
    if (!hardenWidgetWebview(event, preferences, params)) {
      hardenManagedBrowserWebview(event, preferences, params, managedBrowserPartition, '', () => true);
    }
  });
  const readyGuests = [];
  window.webContents.on('did-attach-webview', (_event, guest) => readyGuests.push(once(guest, 'dom-ready').then(() => guest)));
  await window.loadURL('data:text/html,<body></body>');
  // Wait in the host for both guest DOMs, not just the host's did-finish-load.
  await window.webContents.executeJavaScript(`Promise.all(${JSON.stringify([widgetPartition, managedBrowserPartition])}.map(partition => new Promise(resolve => {
    const view = document.createElement('webview');
    view.partition = partition;
    view.src = partition === 'pudding-widget' ? 'pudding-widget://runtime/' : 'about:blank';
    view.addEventListener('dom-ready', () => resolve(), { once: true });
    document.body.append(view);
  })))`);
  await Promise.all(readyGuests);
  for (const targetSession of [widgetSession, browserSession]) {
    const guests = guestsForHost(webContents.getAllWebContents(), window.webContents, targetSession);
    assert.equal(guests.length, 1);
    const [guest] = guests;
    let opened = once(guest, 'devtools-opened');
    openGuestDevTools(guest);
    await opened;
    assert.equal(guest.isDevToolsOpened(), true);
    assert.match(guest.devToolsWebContents.getURL(), /^devtools:\/\//);
    assert.equal(window.webContents.isDevToolsOpened(), false);
    const closed = once(guest, 'devtools-closed');
    guest.closeDevTools();
    await closed;
    opened = once(guest, 'devtools-opened');
    const menu = buildEditContextMenuTemplate(guest, { x: 5, y: 5 }, key => key, { dev: true });
    menu.find(item => item.label === 'inspectElement').click();
    await opened;
    assert.equal(guest.isDevToolsOpened(), true);
    const inspectClosed = once(guest, 'devtools-closed');
    guest.closeDevTools();
    await inspectClosed;
    console.log('PASS main open, close/reopen and Inspect Element:', targetSession === widgetSession ? 'widget' : 'browser');
  }
  const [widget] = guestsForHost(webContents.getAllWebContents(), window.webContents, widgetSession);
  const opened = once(widget, 'devtools-opened');
  await window.webContents.executeJavaScript(`document.querySelector('webview').openDevTools()`);
  await opened;
  assert.equal(widget.isDevToolsOpened(), true);
  assert.ok(requests.some(request => request.url.startsWith('devtools://') && !request.cancel));
  assert.deepEqual(requests.filter(request => request.url.startsWith('devtools://') && request.cancel), []);
  console.log('PASS renderer openDevTools and DevTools resource policy');
  const [port] = fs.readFileSync(path.join(output, 'user-data', 'DevToolsActivePort'), 'utf8').split('\n');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  assert.ok(targets.some(target => target.url === 'pudding-widget://runtime/' && target.webSocketDebuggerUrl));
  console.log('PASS Chrome remote debugging exposes widget target');
  window.destroy();
  clearTimeout(timeout);
  console.log('PASS Electron', process.versions.electron, 'output:', output);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
