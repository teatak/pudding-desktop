const assert = require('node:assert/strict');
const {app, Menu, webContents} = require('electron');

module.exports = async ({api, js, waitFor, click, check, screenshot, window}) => {
  await api('/providers', 'POST', {id:'zoom-fixture',displayName:'Zoom fixture',protocol:'openai-compatible',baseURL:'http://127.0.0.1:9/v1',apiKey:'fixture',models:[{id:'fixture'}]});
  const conversation = await api('/sessions', 'POST', {title:'Application zoom fixture',provider:'zoom-fixture',model:'fixture'});
  const sessionID = conversation.id;
  await js(`import('/src/main.tsx').then(({router}) => router.navigate({to:'/',search:{session:${JSON.stringify(sessionID)}}}))`);
  await waitFor(() => js(`!!document.querySelector('textarea')`), 'conversation ready');
  await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspacePresentation(${JSON.stringify(sessionID)},'standard'))`);
  const tab = await api(`/sessions/${sessionID}/browser/tabs`, 'POST');
  const url = `${process.env.PUDDING_DEV_URL}/__workspace_smoke?menu-zoom=1`;
  await api(`/sessions/${sessionID}/browser/tabs/${tab.id}/open`, 'POST', {url});
  let guest;
  await waitFor(() => {
    guest = webContents.getAllWebContents().find(contents => contents.getURL()===url);
    return !!guest;
  }, 'browser guest attached');
  const selectGuest = async () => {
    await click(`[data-workspace-tab-key="browser:${tab.id}"] .pudding-workspace-tab-select`);
    await waitFor(() => js(`(() => {const view=document.querySelector('[data-browser-view="${guest.id}"]');return view?.closest('.pudding-browser-runtime-host')?.dataset.presentation==='visible';})()`), 'browser visible');
    await waitFor(() => window.contentView.children.some(view => view.webContents === guest), 'native view attached');
    if (!window.isFocused()) {
      if (process.platform === 'darwin') app.focus({steal:true});
      window.focus();
      await waitFor(() => window.isFocused(), 'zoom test window active before focusing the page');
    }
    guest.focus();
    await waitFor(() => webContents.getFocusedWebContents()?.id===guest.id, 'browser guest focused');
  };
  const run = action => {
    const item = Menu.getApplicationMenu().getMenuItemById(`app-zoom-${action}`);
    assert.ok(item?.enabled, `enabled ${action} menu item`);
    // The native menu dispatcher passes the focused WebContents to this wrapper.
    item.click({}, window, webContents.getFocusedWebContents());
  };
  window.webContents.setZoomFactor(1);
  guest.setZoomFactor(1.25);
  await selectGuest();
  const ratio = await js('devicePixelRatio');
  run('in');
  await waitFor(() => window.webContents.getZoomFactor()>1, 'View zoom changes the application shell');
  await waitFor(() => js(`devicePixelRatio > ${ratio}`), 'renderer applies application zoom');
  await screenshot('application-zoom-in');
  check('View zoom enlarges the application shell with a focused browser guest');
  const shellZoom = window.webContents.getZoomFactor();
  const pageZoom = guest.getZoomFactor();
  await js(`window.puddingElectronBrowser.zoom({sessionID:${JSON.stringify(sessionID)},tabID:${JSON.stringify(tab.id)},action:'in'})`);
  assert.ok(guest.getZoomFactor()>pageZoom, 'browser page zoom still works');
  assert.equal(window.webContents.getZoomFactor(),shellZoom,'browser page zoom does not change the shell');
  check('browser page zoom can be adjusted without changing the application shell');
  run('reset');
  assert.equal(window.webContents.getZoomFactor(),1);
  guest.sendInputEvent({type:'mouseDown',x:12,y:22,button:'left',clickCount:1});
  guest.sendInputEvent({type:'mouseUp',x:12,y:22,button:'left',clickCount:1});
  const find = Menu.getApplicationMenu().items.flatMap(item => item.submenu?.items || [])
    .find(item => item.accelerator === 'CmdOrCtrl+F');
  find.click({}, window, webContents.getFocusedWebContents());
  const findLabel = await js("import('/src/i18n/index.ts').then(({translate}) => translate('browser.findPlaceholder'))");
  await waitFor(() => js(`document.hasFocus() && document.activeElement.getAttribute('aria-label') === ${JSON.stringify(findLabel)}`), 'page find owns real keyboard focus');
  assert.equal(webContents.getFocusedWebContents()?.id, window.webContents.id);
  window.webContents.sendInputEvent({type:'char',keyCode:'a'});
  await waitFor(() => js("document.activeElement.value === 'a'"), 'typing reaches page find');
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await waitFor(() => js(`!Array.from(document.querySelectorAll('input')).some(i => i.getAttribute('aria-label') === ${JSON.stringify(findLabel)})`), 'page find closes');
  check('Find transfers keyboard input from the focused native page to the shell find bar');
  await js(`(() => {
    const composer = document.querySelector('textarea');
    composer.focus();
    window.composerBlurs = 0;
    composer.addEventListener('blur', () => composerBlurs++);
  })()`);
  assert.equal(webContents.getFocusedWebContents()?.id, window.webContents.id);
  await guest.executeJavaScript("document.querySelector('input').onclick = event => window.trustedClick = event.isTrusted; void 0");
  await api(`/sessions/${sessionID}/browser/tabs/${tab.id}/click`, 'POST', {selector:'input'});
  assert.equal(await guest.executeJavaScript('window.trustedClick'), true);
  assert.equal(webContents.getFocusedWebContents()?.id, window.webContents.id);
  assert.equal(await js('window.composerBlurs'), 0);
  check('a native click in the zoomed page preserves real keyboard focus in the active application window');
  run('out');
  assert.ok(window.webContents.getZoomFactor()<1);
  run('reset');
  assert.equal(window.webContents.getZoomFactor(),1);
  check('View zoom out and actual size work while the composer is focused');
  for (const [locale,labels] of [['zh-CN',['实际大小','放大','缩小']],['zh-TW',['實際大小','放大','縮小']],['en',['Actual Size','Zoom In','Zoom Out']]]) {
    await js(`window.puddingElectronDesktop.setLocale(${JSON.stringify(locale)})`);
    assert.deepEqual(['reset','in','out'].map(action=>Menu.getApplicationMenu().getMenuItemById(`app-zoom-${action}`).label),labels);
    run('in');
    assert.ok(window.webContents.getZoomFactor()>1);
    run('reset');
    assert.equal(window.webContents.getZoomFactor(),1);
  }
  check('three locales retain working zoom commands after native menu rebuilds');
};
