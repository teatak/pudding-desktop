const assert = require('node:assert/strict');
const {webContents} = require('electron');

module.exports = async ({api, js, waitFor, click, check, screenshot, window}) => {
  const q = JSON.stringify;
  await api('/providers', 'POST', {id:'drawer-fixture',displayName:'Drawer fixture',protocol:'openai-compatible',baseURL:'http://127.0.0.1:9/v1',apiKey:'fixture',models:[{id:'fixture'}]});
  const session = await api('/sessions', 'POST', {title:'Drawer browser fixture',provider:'drawer-fixture',model:'fixture'});
  await js(`import('/src/main.tsx').then(({router}) => router.navigate({to:'/',search:{session:${q(session.id)}}}))`);
  await waitFor(() => js(`!!document.querySelector('textarea')`), 'conversation ready');
  await js(`import('/src/state/railStore.ts').then(m=>m.setRailCollapsed(false))`);
  const tab = await api(`/sessions/${session.id}/browser/tabs`, 'POST');
  const url = `${process.env.PUDDING_DEV_URL}/__workspace_smoke?drawer=1`;
  await api(`/sessions/${session.id}/browser/tabs/${tab.id}/open`, 'POST', {url});
  let guest;
  await waitFor(() => {
    guest = webContents.getAllWebContents().find(w => w.getType()==='webview' && w.getURL()===url);
    return !!guest;
  }, 'guest attached');
  await guest.executeJavaScript(`window.drawerResizes=[];window.drawerClicks=0;addEventListener('resize',()=>drawerResizes.push([innerWidth,innerHeight]));addEventListener('click',()=>drawerClicks++);void 0`);
  const shown = () => waitFor(() => js(`(() => {const view=[...document.querySelectorAll('webview')].find(v=>v.getWebContentsId()===${guest.id});return view?.closest('.pudding-browser-runtime-host')?.dataset.presentation==='visible';})()`), 'guest visible');
  const escape = async () => {
    window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
    window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
    await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
  };
  for (const zoom of [1,1.25]) {
    window.webContents.setZoomFactor(zoom);
    window.setContentSize(Math.round(1100 * zoom),860);
    await waitFor(() => js(`Math.abs(innerWidth - 1100) < 2`), 'window resized');
    for (const mode of ['standard','focused']) {
      await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspacePresentation(${q(session.id)},${q(mode)}))`);
      await click(`[data-workspace-tab-key="browser:${tab.id}"] .pudding-workspace-tab-select`);
      await shown();
      await waitFor(() => js(`document.querySelector('.pudding-workspace-stage')?.dataset.transition==='idle'`), 'workspace settled');
      for (const theme of ['light','dark']) {
        await js(`document.documentElement.classList.toggle('dark',${theme==='dark'})`);
        await guest.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
        const before = await guest.executeJavaScript('({width:innerWidth,height:innerHeight,clicks:drawerClicks})');
        await guest.executeJavaScript('drawerResizes=[]');
        await click('[data-sidebar-toggle]');
        await waitFor(() => js(`!!document.querySelector('[data-session-rail-drawer]')`), 'responsive drawer opens');
        const hit = await js(`(() => {
          const drawer=document.querySelector('[data-session-rail-drawer]'),r=drawer.getBoundingClientRect();
          return {width:r.width,height:r.height,bodyPortal:drawer.parentElement.parentElement===document.body,
            covered:[.2,.5,.8].every(y=>drawer.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height*y)))};
        })()`);
        assert.ok(hit.bodyPortal && hit.covered && hit.height>300 && hit.width>200, JSON.stringify(hit));
        await screenshot(`browser-drawer-${mode}-${zoom}-${theme}`);
        await click('[data-session-rail-drawer] [data-rail-search]');
        await waitFor(() => js(`!!document.querySelector('[role="dialog"]')`), 'search dialog above drawer');
        await escape();
        await waitFor(() => js(`!document.querySelector('[role="dialog"]') && !!document.querySelector('[data-session-rail-drawer]')`), 'first Escape closes search only');
        await escape();
        await waitFor(() => js(`!document.querySelector('[data-session-rail-drawer]')`), 'second Escape closes drawer');
        await click('[data-sidebar-toggle]');
        await waitFor(() => js(`!!document.querySelector('[data-session-rail-drawer]')`), 'drawer reopened');
        await click('.pudding-sidebar-backdrop');
        await waitFor(() => js(`!document.querySelector('[data-session-rail-drawer]')`), 'backdrop dismisses drawer');
        assert.deepEqual(await guest.executeJavaScript('({width:innerWidth,height:innerHeight,clicks:drawerClicks})'), before, 'drawer must not resize the page or leak clicks');
        assert.deepEqual(await guest.executeJavaScript('drawerResizes'), [], 'drawer must not dispatch guest resize');
      }
    }
  }
  check('sidebar drawer covers browser in standard/focus modes, light/dark, 100%/125% zoom; search/Escape/backdrop work without guest resize or click-through');
};
