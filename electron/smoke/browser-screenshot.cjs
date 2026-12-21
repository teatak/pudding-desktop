const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {webContents, nativeImage, BrowserWindow} = require('electron');
const {BrowserHost} = require('../browser-host.cjs');

// Use the real renderer/provider, IPC acknowledgement and native capture. The
// simpler browser harness intentionally disables background throttling.
module.exports = async ({api, js, waitFor, click, check, window, sessionID, reportDir}) => {
  const route = `/sessions/${sessionID}/browser/tabs`;
  const measurements = [];
  window.setContentSize(1400, 960);
  await js(`import('/src/state/workspaceStore.ts').then(m => m.setWorkspacePresentation(${JSON.stringify(sessionID)}, 'standard'))`);
  await waitFor(() => js(`document.querySelector('.pudding-workspace-stage')?.dataset.transition === 'idle'`), 'workspace settled');
  const tab = await api(route, 'POST');
  const url = `${process.env.PUDDING_DEV_URL}/__browser_sizing?screenshot=1`;
  await api(`${route}/${tab.id}/open`, 'POST', {url});
  let guest;
  await waitFor(() => {
    guest = webContents.getAllWebContents().find(contents => contents.getType() === 'webview' && contents.getURL() === url);
    return Boolean(guest);
  }, 'capture guest attached');
  await click(`[data-workspace-tab-key="browser:${tab.id}"] .pudding-workspace-tab-select`);
  await waitFor(() => js(`Array.from(document.querySelectorAll('webview')).some(view => view.getWebContentsId() === ${guest.id} && view.closest('.pudding-browser-runtime-host').dataset.presentation === 'visible')`), 'capture guest presented');
  window.webContents.setBackgroundThrottling(true);
  guest.setBackgroundThrottling(true);
  const visibility = state => waitFor(() => js(`document.visibilityState === ${JSON.stringify(state)}`), `shell ${state}`);
  const restored = () => {
    assert.equal(window.webContents.getBackgroundThrottling(), true, 'restore shell throttling');
    assert.equal(guest.getBackgroundThrottling(), true, 'restore guest throttling');
  };
  const capture = async (label, cornerBGR = [255, 255, 0]) => {
    const state = {visible:window.isVisible(), minimized:window.isMinimized(), focused:BrowserWindow.getFocusedWindow()?.id};
    const started = Date.now();
    const shot = await api(`${route}/${tab.id}/screenshot`, 'POST', {});
    const image = nativeImage.createFromBuffer(Buffer.from(shot.dataBase64, 'base64'));
    assert.equal(image.isEmpty(), false);
    assert.deepEqual(image.getSize(), {width:shot.width, height:shot.height});
    assert.equal(shot.tab.id, tab.id);
    // Compare the painted viewport corner with the fixture's current state.
    const pixel = image.toBitmap().subarray(((shot.height - 10) * shot.width + shot.width - 10) * 4);
    assert.ok(cornerBGR.every((channel, index) => Math.abs(pixel[index] - channel) < 10), `${label}: painted corner`);
    assert.deepEqual({visible:window.isVisible(), minimized:window.isMinimized(), focused:BrowserWindow.getFocusedWindow()?.id}, state, 'capture must not reveal, restore or focus its window');
    restored();
    measurements.push({label, durationMS:Date.now()-started, width:shot.width, height:shot.height});
    return shot;
  };

  await capture('visible');
  const page = await api(`${route}/${tab.id}/observe`, 'POST', {include:'table', tableIndex:0, query:'indexed'});
  assert.deepEqual(page.table.rows, [['/example', 'Indexed', '5']]);
  assert.equal(page.table.totalRows, 1);
  check('structured table reaches the browser API with the filtered row intact');
  window.hide(); await visibility('hidden');
  await capture('hidden-first'); await visibility('hidden');
  await capture('hidden-repeat'); await visibility('hidden');
  window.showInactive(); await visibility('visible');
  await capture('shown-again');
  window.minimize();
  await waitFor(() => window.isMinimized(), 'window minimized'); await visibility('hidden');
  await capture('minimized'); await visibility('hidden');
  window.restore(); await visibility('visible');
  await capture('restored');
  check('screenshots paint visible, hidden and minimized pages without changing native window state; throttling is restored');

  await guest.executeJavaScript(`document.body.insertAdjacentHTML('beforeend','<div style="position:fixed;left:16px;top:16px;z-index:10"><input id="focus-type" value="original"><select id="focus-select"><option value="a">A</option><option value="b">B</option></select></div>');
    window.formFocusEvents=[];window.formInputStates=[];for(const id of ['focus-type','focus-select']){
      const field=document.getElementById(id);field.onfocus=()=>formFocusEvents.push(id);
      field.oninput=()=>formInputStates.push([id,document.hasFocus(),document.activeElement===field,formFocusEvents.at(-1)]);
    }void 0;`);
  await js(`(() => {const field=document.createElement('textarea');field.id='browser-host-focus-fixture';field.value='host draft';document.body.append(field);field.focus();field.setSelectionRange(1,4)})()`);
  let failure, browserHost;
  const screenshot = BrowserHost.prototype.screenshot;
  BrowserHost.prototype.screenshot = async function (...args) {
    browserHost = this;
    try { return await screenshot.apply(this,args); }
    catch (error) {failure=error; throw error;}
  };
  try {
    // RAF itself never runs, while the renderer remains responsive to IPC and
    // timers: the preparation timeout must still expire and clean up its lease.
    await js(`window.screenshotSavedRAF = window.requestAnimationFrame; window.requestAnimationFrame = () => 0; void 0`);
    await assert.rejects(api(`${route}/${tab.id}/screenshot`, 'POST', {}));
    assert.equal(failure?.code, 'browser_screenshot_prepare_timeout');
    assert.match(failure.message, /"reason":"renderer_timeout"/);
    assert.match(failure.message, /"webviewReady":true/);
    const request={sessionID,tabID:tab.id};
    await assert.rejects(browserHost.type({...request,selector:'#focus-type',text:'changed',clear:true}),/focus preparation failed/);
    await assert.rejects(browserHost.select({...request,selector:'#focus-select',value:'b'}),/focus preparation failed/);
    assert.deepEqual(await guest.executeJavaScript('[document.querySelector("#focus-type").value,document.querySelector("#focus-select").value,formFocusEvents]'),['original','a',[]]);
    restored();
  } finally {
    await js(`window.requestAnimationFrame = window.screenshotSavedRAF; delete window.screenshotSavedRAF`);
    BrowserHost.prototype.screenshot = screenshot;
  }
  await capture('after-preparation-timeout');
  check('a stopped animation-frame queue times out independently, reports the preparation stage and permits the next capture');
  await browserHost.type({sessionID,tabID:tab.id,selector:'#focus-type',text:'changed',clear:true});
  await browserHost.select({sessionID,tabID:tab.id,selector:'#focus-select',value:'b'});
  assert.deepEqual(await guest.executeJavaScript('[document.querySelector("#focus-type").value,document.querySelector("#focus-select").value,formInputStates]'),['changed','b',[
    ['focus-type',true,true,'focus-type'],['focus-select',true,true,'focus-select'],
  ]]);
  assert.deepEqual(await js(`(() => {const field=document.getElementById('browser-host-focus-fixture');return [document.activeElement===field,field.value,field.selectionStart,field.selectionEnd]})()`),[true,'host draft',1,4]);
  await js(`document.getElementById('browser-host-focus-fixture').remove()`);
  check('form input waits for the real renderer focus acknowledgement and restores host focus and selection after success or failure');
  window.hide();await visibility('hidden');
  try {
    await browserHost.type({sessionID,tabID:tab.id,selector:'#focus-type',text:'background',clear:true});
    await browserHost.select({sessionID,tabID:tab.id,selector:'#focus-select',value:'a'});
    assert.deepEqual(await guest.executeJavaScript('[document.querySelector("#focus-type").value,document.querySelector("#focus-select").value]'),['background','a']);
    assert.equal(window.isVisible(),false);
    restored();
  } finally {window.showInactive();await visibility('visible');}
  check('form focus preparation also completes while the host window is hidden without revealing it');

  await guest.executeJavaScript(`
    document.body.insertAdjacentHTML('beforeend', '<form><button id="capture-submit">Confirm</button></form>');
    document.querySelector('form').onsubmit = event => {
      event.preventDefault();
      document.querySelector('#edge').style.backgroundColor = 'magenta';
    };
    void 0;
  `);
  await browserHost.click({sessionID, tabID:tab.id, selector:'#capture-submit'});
  await capture('immediately-after-submit', [255, 0, 255]);
  check('the first screenshot after submitting a form contains the updated pixels');

  // Let the fixture's ResizeObserver and animation frames finish while visible.
  // A standby guest may pause both. Only the retained size applies in the background.
  await window.webContents.insertCSS(`
    .pudding-browser-runtime-host { --browser-runtime-width: 1920px !important; --browser-runtime-height: 1080px !important; }
    .pudding-browser-runtime-host[data-anchored="true"] {
      --pudding-browser-surface-width: var(--browser-runtime-width) !important;
      --pudding-browser-surface-height: var(--browser-runtime-height) !important;
    }
  `);
  const wideContentReady = async () => {
    const {width, height, expected, chart, table} = await guest.executeJavaScript('contentGeometry()');
    return width === 1920 && height === 1080 && Math.abs(chart-expected) < 1 && Math.abs(table-expected) < 1;
  };
  await waitFor(wideContentReady, 'visible 1920×1080 viewport and resized content');
  await js(`import('/src/main.tsx').then(({router}) => router.navigate({to:'/',search:{view:'projects'}}))`);
  window.setContentSize(900, 700);
  const hostElement = `Array.from(document.querySelectorAll('webview')).find(view => view.getWebContentsId() === ${guest.id})?.closest('.pudding-browser-runtime-host')`;
  await waitFor(() => js(`(${hostElement})?.dataset.anchored === 'false'`), 'browser tab in background');
  await waitFor(wideContentReady, 'retained 1920×1080 viewport and resized content');
  await guest.executeJavaScript(`document.getElementById('edge').onclick = e => { window.edgeClick = {x:e.clientX, y:e.clientY, trusted:e.isTrusted}; }; void 0`);
  const wide = await capture('oversized-background', [255, 0, 255]);
  assert.deepEqual([wide.viewportWidth, wide.viewportHeight], [1920,1080]);
  assert.deepEqual(wide.captureBounds, {x:0,y:0,width:1920,height:1080});
  const x = (wide.width - 10) * wide.captureBounds.width / wide.width;
  const y = (wide.height - 10) * wide.captureBounds.height / wide.height;
  await api(`${route}/${tab.id}/click`, 'POST', {x, y, observationID:wide.observationID});
  const hit = await guest.executeJavaScript('window.edgeClick');
  assert.ok(hit?.trusted && Math.abs(hit.x - x) <= 1 && Math.abs(hit.y - y) <= 1, 'trusted click on captured bottom-right marker');
  check('a 1920×1080 background tab in a 900×700 window captures and clicks its bottom-right corner');
  const detail = await api(`${route}/${tab.id}/screenshot`, 'POST', {clip:{x:1888, y:1048, width:48, height:48}});
  assert.deepEqual(detail.captureBounds, {x:1888, y:1048, width:32, height:32});
  assert.equal(detail.width, 32 * wide.deviceScaleFactor);
  assert.equal(detail.height, 32 * wide.deviceScaleFactor);
  const pixels = nativeImage.createFromBuffer(Buffer.from(detail.dataBase64, 'base64')).toBitmap();
  assert.deepEqual([...pixels.subarray(0, 3)], [255,0,255]);
  restored();
  check('the API clips to the viewport and retains the original pixel density and correct origin');
  fs.writeFileSync(path.join(reportDir, 'browser-screenshot.metrics.json'), JSON.stringify(measurements,null,2)+'\n');
};
