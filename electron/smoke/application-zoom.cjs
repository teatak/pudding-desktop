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
    guest = webContents.getAllWebContents().find(contents => contents.getType()==='webview' && contents.getURL()===url);
    return !!guest;
  }, 'browser guest attached');
  const selectGuest = async () => {
    await click(`[data-workspace-tab-key="browser:${tab.id}"] .pudding-workspace-tab-select`);
    await waitFor(() => js(`(() => {const view=[...document.querySelectorAll('webview')].find(view=>view.getWebContentsId()===${guest.id});return view?.closest('.pudding-browser-runtime-host')?.dataset.presentation==='visible';})()`), 'browser visible');
    if (!window.isFocused()) {
      if (process.platform === 'darwin') app.focus({steal:true});
      window.focus();
      await waitFor(() => window.isFocused(), 'zoom test window active before focusing the page');
    }
    await js(`[...document.querySelectorAll('webview')].find(view=>view.getWebContentsId()===${guest.id}).focus()`);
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
  await click('textarea');
  // An embedded guest and its host can both report isFocused(). Check the
  // actual input target and delivery in the renderer.
  const composerFocused = () => js("document.hasFocus() && document.activeElement.tagName === 'TEXTAREA'");
  await waitFor(composerFocused, 'composer receives keyboard focus');
  await js(`(() => {
    const composer = document.activeElement;
    window.composerFocus = [];
    for (const type of ['blur','focus']) composer.addEventListener(type, () => composerFocus.push(type));
  })()`);
  await guest.executeJavaScript("document.querySelector('input').onclick = event => window.trustedClick = event.isTrusted; void 0");
  await api(`/sessions/${sessionID}/browser/tabs/${tab.id}/click`, 'POST', {selector:'input'});
  assert.equal(await guest.executeJavaScript('window.trustedClick'), true);
  await waitFor(composerFocused, 'composer regains keyboard focus');
  assert.deepEqual(await js('window.composerFocus'), ['blur','focus']);
  window.webContents.sendInputEvent({type:'char',keyCode:'k'});
  await waitFor(() => js("document.activeElement.value === 'k'"), 'key arrives in the composer');
  check('a native click in the zoomed page restores real keyboard focus in the active application window');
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
