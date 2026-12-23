const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {Menu, webContents} = require('electron');

module.exports = async ({api, js, waitFor, click, check, screenshot, window, sessionID, reportDir}) => {
  const q = JSON.stringify;
  const route = `/sessions/${sessionID}/browser/tabs`;
  const tabs = [];
  const guests = [];
  const frames = [];
  const select = async tab => {
    await click(`[data-workspace-tab-key="browser:${tab.id}"] .pudding-workspace-tab-select`);
    await shown(tab);
  };
  const shown = tab => waitFor(() => js(`(() => {
    const selected = document.querySelector('[data-workspace-tab-key="browser:${tab.id}"][data-selected="true"]');
    const view = document.querySelector('[data-browser-view="${tab.guestID}"]');
    return !!selected && view?.closest('.pudding-browser-runtime-host')?.dataset.presentation === 'visible';
  })()`), `browser ${tab.id} painted and visible`);
  const settled = () => waitFor(() => js(`document.querySelector('.pudding-workspace-stage')?.dataset.transition === 'idle'`), 'workspace transition settled');
  const state = presentation => js(`import('/src/state/workspaceStore.ts').then(m => m.setWorkspacePresentation(${q(sessionID)},${q(presentation)}))`);
  const geometry = guest => guest.executeJavaScript('({width:innerWidth,height:innerHeight})');
  const reset = async () => { for (const guest of guests) await guest.executeJavaScript('viewportSizes=[]'); };
  const unchanged = async label => {
    for (const guest of guests) assert.deepEqual(await guest.executeJavaScript('viewportSizes'), [], `${label}: hidden/visible guest must not resize`);
  };
  const contentReady = guest => waitFor(async () => {
    const content = await guest.executeJavaScript('contentGeometry()');
    return Math.abs(content.chart-content.expected) < 1 && Math.abs(content.table-content.expected) < 1;
  }, 'background chart and table adapt before selecting the tab');

  window.setContentSize(1800, 1060);
  await state('standard');
  await settled();
  for (const name of ['a','b']) {
    const tab = await api(route,'POST');
    const url = `${process.env.PUDDING_DEV_URL}/__browser_sizing?tab=${name}`;
    await api(`${route}/${tab.id}/open`,'POST',{url});
    let guest;
    await waitFor(() => {
      guest = webContents.getAllWebContents().find(contents => contents.getURL() === url);
      return !!guest;
    }, 'sizing guest attached');
    tab.guestID = guest.id;
    tabs.push(tab); guests.push(guest);
    const capture = guest.capturePage.bind(guest);
    guest.capturePage = async (...args) => {
      const image = await capture(...args);
      const size = image.getSize();
      const viewport = await guest.executeJavaScript('({width:innerWidth,height:innerHeight,devicePixelRatio})');
      if (Math.abs(size.width-viewport.width*viewport.devicePixelRatio) <= 2 && Math.abs(size.height-viewport.height*viewport.devicePixelRatio) <= 2) {
        const bitmap = image.toBitmap();
        const offset = ((size.height-10)*size.width+size.width-10)*4;
        assert.ok(bitmap[offset] > 240 && bitmap[offset+1] > 240 && bitmap[offset+2] < 10, 'prepared frame must paint the page at the bottom-right corner');
        frames.push({id:guest.id,width:viewport.width,height:viewport.height});
      }
      return image;
    };
    await select(tab);
    const initial = await guest.executeJavaScript('viewportSizes');
    assert.ok(initial.every(size => size.width !== 1280 || size.height !== 720), 'new workspace tabs must start with workspace geometry');
  }

  await js(`(() => {
    window.browserGeometryFrames=[];
    window.browserGeometrySampling=true;
    const sample=()=>{
      if(!window.browserGeometrySampling)return;
      const placeholder=document.querySelector('.pudding-browser-workspace-surface:not(.invisible) .pudding-browser-viewport-placeholder')?.getBoundingClientRect();
      for(const host of window.browserGeometryRecording ? document.querySelectorAll('.pudding-browser-runtime-host[data-presentation="visible"][data-interactive="true"]') : []){
        const view=host.querySelector('[data-browser-view]'),rect=view.getBoundingClientRect();
        const id=Number(view.dataset.browserView);
        if(window.browserGeometryTarget && window.browserGeometryTarget!==id)continue;
        window.browserGeometryFrames.push({id,width:rect.width,height:rect.height,expectedWidth:placeholder?.width,expectedHeight:placeholder?.height});
        console.debug("sample-browser-tab:"+id);
      }
      requestAnimationFrame(sample);
    };requestAnimationFrame(sample);
  })()`);

  // Sample the real page for each visible shell frame. Native views can only
  // be addressed by the main process, not directly from the renderer.
  const pending = [];
  function sampleContent({message}) {
    if (!message.startsWith('sample-browser-tab:')) return;
    const id = Number(message.slice('sample-browser-tab:'.length));
    const guest = guests.find(page => page.id === id);
    pending.push(guest.executeJavaScript('contentGeometry()'));
  }
  window.webContents.on('console-message', sampleContent);
  for (const hostZoom of [1,1.25]) {
    window.webContents.setZoomFactor(hostZoom);
    await waitFor(() => js(`Math.abs(innerWidth * ${hostZoom} - 1800) <= 1`), 'renderer applied native zoom before locating tabs');
    for (const mode of ['standard','focused']) {
      await state(mode);
      await settled();
      await select(tabs[0]); await select(tabs[1]);
      const expected = await geometry(guests[1]);
      assert.notDeepEqual(expected,{width:1280,height:720});
      assert.deepEqual(await geometry(guests[0]), expected);
      await reset();
      await js('window.browserGeometryRecording=true');
      const capturesBeforeSwitches = frames.length;
      for (let i=0;i<6;i++) await select(tabs[i%2]);
      await js('window.browserGeometryRecording=false');
      await unchanged(`${mode}/${hostZoom} tab switches`);
      assert.equal(frames.length,capturesBeforeSwitches,'prepared tabs switch without another native capture');
      assert.equal(await js(`import('/src/state/workspaceStore.ts').then(m=>m.getWorkspaceSessionUI(${q(sessionID)}).presentation)`), mode);
      await screenshot(`browser-tabs-${mode}-${hostZoom}`);

      await reset();
      await state('hidden'); await settled();
      await state(mode); await settled(); await shown(tabs[1]);
      await unchanged(`${mode}/${hostZoom} workspace collapse/expand`);
      check(`${mode}, ${hostZoom*100}%: repeated tab switches and workspace collapse/expand preserve native guest dimensions`);

      for (const [width,height] of [[1520,920],[1800,1060]]) {
        await select(tabs[0]);
        const previous = await geometry(guests[0]);
        window.setContentSize(width,height);
        await waitFor(async () => JSON.stringify(await geometry(guests[0])) !== JSON.stringify(previous), 'active guest resized');
        await waitFor(async () => JSON.stringify(await geometry(guests[1])) === JSON.stringify(await geometry(guests[0])), 'background viewport follows the workspace before tab selection');
        await contentReady(guests[1]);
        await reset();
        await js('window.browserGeometryRecording=true');
        for (let i=0;i<4;i++) await select(tabs[(i+1)%2]);
        await js('window.browserGeometryRecording=false');
        await unchanged(`${mode}/${hostZoom} switches after window resize`);
      }
      check(`${mode}, ${hostZoom*100}%: background viewport and asynchronous chart/table adapt before tab selection; switching causes no resize`);

      // Do not wait for the background page or its chart to settle before the
      // first click. Keep sampling after reveal to catch delayed content jumps.
      for (const [width,height] of [[1600,960],[1800,1060]]) {
        await select(tabs[0]);
        await js(`window.browserGeometryTarget=${tabs[1].guestID};window.browserGeometryRecording=true`);
        window.setContentSize(width,height);
        await click(`[data-workspace-tab-key="browser:${tabs[1].id}"] .pudding-workspace-tab-select`);
        await shown(tabs[1]);
        await js('new Promise(resolve=>setTimeout(resolve,200))');
        await js('window.browserGeometryTarget=null');
        for (let i=0;i<4;i++) await select(tabs[i%2]);
        await js('window.browserGeometryRecording=false');
      }
      check(`${mode}, ${hostZoom*100}%: immediate resize/switch and repeated switches show stable chart and table geometry`);

      await js(`window.browserGeometryTarget=${tabs[1].guestID};window.browserGeometryRecording=true`);
      window.setContentSize(1680,1000);
      await js(`(async()=>{
        for(const id of ${q([tabs[0].id,tabs[1].id,tabs[0].id,tabs[1].id])}){
          document.querySelector('[data-workspace-tab-key="browser:'+id+'"] .pudding-workspace-tab-select').click();
          await new Promise(requestAnimationFrame);
        }
      })()`);
      await shown(tabs[1]);
      await js('new Promise(resolve=>setTimeout(resolve,200))');
      await js('window.browserGeometryRecording=false;window.browserGeometryTarget=null');
      window.setContentSize(1800,1060);
      await waitFor(async () => JSON.stringify(await geometry(guests[1])) === JSON.stringify(await geometry(guests[0])), 'all viewports caught up after rapid switching');
    }
  }

  await js('window.browserGeometrySampling=false');
  window.webContents.off('console-message', sampleContent);
  const samples = await js('window.browserGeometryFrames');
  assert.ok(samples.length>10 && frames.length>10, 'sample real visible frames and native paints');
  for (const sample of samples) {
    assert.ok(Math.abs(sample.width-sample.expectedWidth)<=1 && Math.abs(sample.height-sample.expectedHeight)<=1, `visible frame size jump: ${JSON.stringify(sample)}`);
  }
  const contentSamples = await Promise.all(pending);
  fs.writeFileSync(path.join(reportDir,'resize-frames.json'), JSON.stringify({nativeFrames:frames, viewportFrames:samples, contentFrames:contentSamples},null,2));
  assert.ok(contentSamples.length > 10);
  for (const sample of contentSamples) {
    assert.ok(Math.abs(sample.chart-sample.expected)<1 && Math.abs(sample.table-sample.expected)<1, `visible content jump: ${JSON.stringify(sample)}`);
  }
  // A transient compositor/IPC failure must recover without the user having
  // to switch tabs again. Exercise the real provider, not a replacement lease.
  await select(tabs[1]);
  const capture = guests[0].capturePage;
  let failPreparation = true, failures = 0;
  guests[0].capturePage = async function (...args) {
    if (failPreparation) { failures++; throw new Error('fixture: transient presentation capture failure'); }
    return capture.apply(this,args);
  };
  try {
    window.setContentSize(1650,980);
    await waitFor(() => failures > 0, 'background preparation failure');
    const previous = failures;
    await click(`[data-workspace-tab-key="browser:${tabs[0].id}"] .pudding-workspace-tab-select`);
    await waitFor(() => failures > previous, 'selected preparation failure');
    failPreparation = false;
    await shown(tabs[0]);
    await contentReady(guests[0]);
    check('transient presentation failure retries and reveals the selected page without another navigation');
  } finally { guests[0].capturePage = capture; }
  check('all sampled visible frames match the workspace');

  const sharedURL = guests[0].getURL();
  await api(`${route}/${tabs[1].id}/open`, 'POST', {url: sharedURL});
  await waitFor(() => guests[1].getURL() === sharedURL && !guests[1].isLoading(), 'both tabs have the same URL');
  for (const [i, guest] of guests.entries()) {
    await select(tabs[i]);
    if (i === 0) {
      Menu.getApplicationMenu().getMenuItemById('browser-open-devtools').click();
    } else {
      guest.focus();
      const modifiers = [process.platform === 'darwin' ? 'meta' : 'control', 'alt', 'shift'];
      guest.sendInputEvent({type: 'keyDown', keyCode: 'B', modifiers});
      guest.sendInputEvent({type: 'keyUp', keyCode: 'B', modifiers});
    }
    await waitFor(() => guest.isDevToolsOpened(), 'selected browser tab opens its own DevTools');
    assert.equal(guests[1-i].isDevToolsOpened(), false);
    guest.closeDevTools();
    await waitFor(() => !guest.isDevToolsOpened(), 'selected tab DevTools closed');
  }
  check('menu and page shortcut inspect the selected tab with two identical URLs');
};
