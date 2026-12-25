const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {webContents, nativeImage, BrowserWindow} = require('electron');
const {BrowserHost} = require('../browser-host.cjs');

// Use the real renderer/provider, IPC acknowledgement and native capture. The
// simpler browser harness intentionally disables background throttling.
module.exports = async ({api, js, waitFor, click, clickText, check, window, sessionID, backgroundTabID, reportDir}) => {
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
  const viewFor = contents => `[...document.querySelectorAll('webview')].find(view => view.getWebContentsId() === ${contents.id})`;
  const presented = contents => js(`${viewFor(contents)}?.closest('.pudding-browser-runtime-host')?.dataset.presentation === 'visible'`);
  await waitFor(() => presented(guest), 'capture guest presented');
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
  await js(`(() => {
    const field=document.createElement('textarea');
    field.id='browser-host-focus-fixture';field.value='host draft';document.body.append(field);
    field.focus();field.setSelectionRange(1,4);
    field.blurs=0;field.onblur=()=>field.blurs++;
  })()`);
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
  const draft = () => js(`(() => {const field=document.getElementById('browser-host-focus-fixture');return [document.activeElement===field,field.value,field.selectionStart,field.selectionEnd,field.blurs]})()`);
  assert.deepEqual(await draft(),[true,'host draft',1,4,0]);
  check('form input waits for the real renderer acknowledgement and leaves the host draft focused after success or failure');

  await guest.executeJavaScript(`document.getElementById('focus-type').onmousedown = event => window.nativePress = event.isTrusted;void 0`);
  await browserHost.click({sessionID,tabID:tab.id,selector:'#focus-type'});
  assert.equal(await guest.executeJavaScript("window.nativePress"), true);
  // A webview shares the shell's focus tree. The trusted mouse press
  // focuses its frame and the lease restores the original selection.
  assert.deepEqual(await draft(), [true,'host draft',1,4,1]);
  check('a native click in a manually opened, visible tab restores the composer and its selection');

  const background = {sessionID,tabID:backgroundTabID};
  const taskURL = url + '&background=1';
  const activeTab = () => js(`import('/src/state/workspaceStore.ts').then(m => m.getWorkspaceSessionUI(${JSON.stringify(sessionID)}).activeTab)`);
  await browserHost.loadURL({...background,url:taskURL});
  const worker = browserHost.getSlot(background).webContents;
  await waitFor(() => worker.getURL() === taskURL && !worker.isLoading(), 'background tab attached');
  await worker.executeJavaScript(`document.body.innerHTML='<input id="worker"><div id="rich" contenteditable="true">original</div><button id="action">Run</button>';
    window.pointerEvents=[];
    for (const name of ['mousedown','mouseup','click']) document.getElementById('action').addEventListener(name,e=>pointerEvents.push([name,e.isTrusted]));
    document.getElementById('action').onclick=e=>window.clicked=e.isTrusted; void 0`);
  assert.equal(await activeTab(), `browser:${tab.id}`);
  const {frames} = await browserHost.observe({...background,include:'text'});
  const mainFrameID = frames.find(frame => frame.main).frameID;
  await browserHost.type({...background,selector:'#worker',text:'hello',clear:true});
  await browserHost.pressKey({...background,selector:'#worker',key:'Backspace'});
  const selectAll = (selector, frameID) => browserHost.pressKey({...background,selector,frameID,key:'a',modifiers:['ControlOrMeta']});
  await worker.executeJavaScript(`window.keys=[]; const field=document.querySelector('#worker');
    field.onkeydown=e=>{e.stopPropagation();keys.push([e.type,e.isTrusted])};
    field.onkeyup=e=>keys.push([e.type,e.isTrusted]); void 0`);
  await selectAll('#worker', mainFrameID);
  await waitFor(() => worker.executeJavaScript('keys.length===2'), 'background select-all delivered');
  assert.deepEqual(await worker.executeJavaScript('[keys,field.selectionStart,field.selectionEnd]'),[[['keydown',true],['keyup',true]],0,4]);
  await worker.executeJavaScript('field.setSelectionRange(1,2); field.onkeydown=e=>e.preventDefault(); void 0');
  await selectAll('#worker');
  await waitFor(() => worker.executeJavaScript('keys.length===3'), 'page intercepts select-all');
  assert.deepEqual(await worker.executeJavaScript('[field.selectionStart,field.selectionEnd]'),[1,2]);
  assert.deepEqual(await draft(),[true,'host draft',1,4,1]);
  await worker.executeJavaScript(`const embedded=document.createElement('iframe');document.body.append(embedded);
    embedded.contentDocument.body.innerHTML='<input id="embeddedField" value="inside">';void 0`);
  await selectAll('#embeddedField');
  assert.deepEqual(await worker.executeJavaScript(`(() => {
    const input=embedded.contentDocument.activeElement;return [input.id,input.selectionStart,input.selectionEnd];
  })()`), ['embeddedField',0,6]);
  check('background select-all works in the focused document and respects cancellation without requiring bubbling');
  await browserHost.type({...background,frameID:mainFrameID,selector:'#rich',text:'task',clear:true});
  assert.deepEqual(await worker.executeJavaScript('[document.querySelector("#worker").value,document.querySelector("#rich").innerText]'),['hell','task']);
  assert.deepEqual(await draft(),[true,'host draft',1,4,1]);
  await js(`document.activeElement.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))`);
  try {
    await assert.rejects(browserHost.click({...background,selector:'#action'}), /user is typing/);
    assert.equal(await worker.executeJavaScript('window.clicked'), undefined);
    assert.deepEqual(await draft(),[true,'host draft',1,4,1]);
  } finally {
    await js(`document.getElementById('browser-host-focus-fixture').dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))`);
  }
  await browserHost.click({...background,selector:'#action'});
  assert.deepEqual(await worker.executeJavaScript('pointerEvents.splice(0)'),[['mousedown',true],['mouseup',true],['click',true]]);
  assert.deepEqual(await draft(),[true,'host draft',1,4,2], 'restore focus and the selection after the native press');
  await js('document.activeElement.setSelectionRange(10,10)');
  let typed = 0;
  const typeChar = () => { window.webContents.sendInputEvent({type:'char',keyCode:'x'}); typed++; };
  typeChar();
  await waitFor(async () => (await draft())[1] === 'host draftx', 'shell receives native typing');
  const timer = setInterval(typeChar, 35);
  try {
    await browserHost.click({...background,selector:'#worker'});
  } finally {
    clearInterval(timer);
  }
  const expected = 'host draft' + 'x'.repeat(typed);
  assert.deepEqual(await draft(), [true,expected,expected.length,expected.length,3]);
  assert.equal(await worker.executeJavaScript('document.activeElement.id'), 'worker');
  assert.equal(await worker.executeJavaScript('field.value'), 'hell');
  await worker.executeJavaScript('window.clicked=undefined');
  check('a native background click reaches the page exactly once and typing continues in the original draft');
  await js(`document.getElementById('browser-host-focus-fixture').remove()`);
  await js(`${viewFor(guest)}.focus()`);
  await waitFor(() => guest.executeJavaScript('document.hasFocus()'), 'user webpage focused');
  await guest.executeJavaScript(`document.querySelector('#focus-type').focus();document.querySelector('#focus-type').setSelectionRange(1,3);
    window.inputFocus=[];
    for (const type of ['blur','focus']) document.querySelector('#focus-type').addEventListener(type,()=>inputFocus.push(type));void 0`);
  await browserHost.click({...background,selector:'#action'});
  assert.equal(await worker.executeJavaScript('window.clicked'),true);
  assert.equal(await activeTab(), `browser:${tab.id}`);
  assert.equal(await guest.executeJavaScript('document.hasFocus()'), true, 'user webpage still focused');
  assert.deepEqual(await guest.executeJavaScript('[document.activeElement.id,document.activeElement.value,document.activeElement.selectionStart,document.activeElement.selectionEnd]'),['focus-type','changed',1,3]);
  assert.deepEqual(await guest.executeJavaScript('inputFocus'), ['blur','focus'], 'restore the original page input after the click');
  check('background navigation, reading, editing and clicking preserve the active tab, chat draft and selected page text');
  const openFromChat = async label => {
    await clickText(label, 'a[role="link"]');
    await waitFor(() => presented(worker), 'chat link reveals background tab');
    // The tab is visible before the opening divider has moved past the tab strip.
    await waitFor(() => js(`document.querySelector('.pudding-workspace-stage')?.dataset.transition === 'idle'`), 'workspace settled after following chat link');
    assert.equal(await activeTab(), `browser:${background.tabID}`);
    assert.equal(await worker.executeJavaScript('document.querySelector("#worker").value'), 'hell');
    assert.equal((await api(route)).tabs.length, 2);
  };
  const returnToOriginal = async () => {
    await click(`[data-workspace-tab-key="browser:${tab.id}"] [aria-pressed]`);
    await waitFor(() => presented(guest), 'return to original tab');
  };
  await openFromChat('Task page');
  await returnToOriginal();
  // After a same-document navigation both tabs have the same URL. An ID
  // still identifies the draft without reloading it or choosing the first tab.
  await guest.executeJavaScript(`history.replaceState(null, '', ${JSON.stringify(taskURL)})`);
  await waitFor(async () => (await api(route)).tabs.every(entry => entry.url === taskURL), 'both tabs at same address');
  await openFromChat('Review draft');
  // Hide the panel so we know the ordinary link has finished resolving when
  // it reopens. It should keep the second draft even if the first matches.
  await js(`import('/src/state/workspaceStore.ts').then(m => m.setWorkspaceOpen(${JSON.stringify(sessionID)}, false))`);
  await waitFor(async () => !await presented(worker), 'hide active draft');
  await waitFor(() => js(`document.querySelector('.pudding-workspace-stage')?.dataset.transition === 'idle'`), 'chat links settled after closing the panel');
  // Rapid switches used to leave a correctly titled preview with only its gray
  // background. Check the composited window, not just the guest or the title.
  const linkPosition = () => js(`[...document.querySelectorAll('a[role="link"]')].find(el=>el.textContent==='Task page')?.getBoundingClientRect().x`);
  const beforePreview = await linkPosition();
  assert.equal(typeof beforePreview, 'number');
  window.setContentSize(1550, 960);
  await worker.executeJavaScript(`document.body.style.background = 'lime'; void 0`);
  const previewPainted = async () => {
    const point = await js(`(() => {
      const box = document.querySelector('[data-browser-preview="${background.tabID}"]')?.getBoundingClientRect();
      if (box?.height > 100) return {x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)};
    })()`);
    if (!point) return false;
    const image = await window.webContents.capturePage({...point, width:2, height:2});
    const [b,g,r] = image.toBitmap();
    return g > 220 && b < 35 && r < 35;
  };
  await browserHost.observe({...background,include:'controls'});
  await waitFor(previewPainted, 'background page painted in the preview');
  await browserHost.observe({sessionID,tabID:tab.id,include:'controls'});
  await waitFor(() => js(`!!document.querySelector('[data-browser-preview="${tab.id}"]')`), 'preview switches to the other tab');
  await browserHost.observe({...background,include:'controls'});
  await waitFor(previewPainted, 'latest page painted after consecutive tab switches');
  window.setContentSize(1400, 960);
  await waitFor(async () => await linkPosition() === beforePreview, 'chat link returned to its original position');
  check('browser preview shows the most recently operated page across fast tab switches');
  await openFromChat('Task page');
  await returnToOriginal();
  // End the second tab's independent background paints before measuring the
  // single-tab hidden-window lifecycle below.
  await api(`${route}/${background.tabID}/release`, 'POST');
  await waitFor(() => worker.isDestroyed() && window.webContents.getBackgroundThrottling(), 'background webview released its shared paint lease');
  await clickText('返回草稿', 'a[role="link"]');
  await waitFor(() => js(`import('/src/i18n/index.ts').then(({translate})=>document.body.innerText.includes(translate('browser.tabUnavailable')))`), 'closed tab notice');
  assert.deepEqual((await api(route)).tabs.map(entry => entry.id), [tab.id]);
  assert.equal(await activeTab(), `browser:${tab.id}`);
  check('ordinary chat URLs reuse open pages and tab links target a specific draft until closed');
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
  const hostElement = `${viewFor(guest)}?.closest('.pudding-browser-runtime-host')`;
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
