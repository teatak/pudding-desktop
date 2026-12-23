const assert = require('node:assert/strict');
const {webContents} = require('electron');
const {acquireBrowserCaptureAwake, waitForBrowserPaint} = require('../browser-presentation.cjs');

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
  const abovePage = selector => waitFor(() => js(`(() => {
    const panel = document.querySelector(${q(selector)});
    if (!panel) return false;
    const view = [...document.querySelectorAll('webview')].find(v => v.getWebContentsId() === ${guest.id});
    const page = view.getBoundingClientRect(), rect = panel.getBoundingClientRect();
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    return page.left < x && x < page.right && page.top < y && y < page.bottom &&
      panel.contains(document.elementFromPoint(x,y));
  })()`), `${selector} above the live page`);
  // Hover can replace the collapsed toggle with the one inside the drawer.
  // Let the hover commit before resolving the target of the actual press.
  const openDrawer = async () => {
    const {x,y} = await js(`(() => {
      const r = document.querySelector('[data-sidebar-toggle]').getBoundingClientRect();
      return {x:r.x+r.width/2, y:r.y+r.height/2};
    })()`);
    const zoom = window.webContents.getZoomFactor();
    window.webContents.sendInputEvent({type:'mouseMove',x:Math.round(x*zoom),y:Math.round(y*zoom)});
    await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    await click(await js("!!document.querySelector('[data-session-rail-drawer]')") ?
      '[data-session-rail-drawer] [data-sidebar-toggle]' : '[data-sidebar-toggle]');
  };
  for (const zoom of [1,1.25]) {
    window.webContents.setZoomFactor(zoom);
    for (const mode of ['standard','focused']) {
      const width = mode === 'focused' ? 700 : 1100;
      window.setContentSize(Math.round(width * zoom),860);
      await waitFor(() => js(`Math.abs(innerWidth - ${width}) < 2`), 'window resized');
      await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspacePresentation(${q(session.id)},${q(mode)}))`);
      await waitFor(() => js(`document.querySelector('.pudding-workspace-stage')?.dataset.transition==='idle'`), 'workspace settled before locating tabs');
      await click(`[data-workspace-tab-key="browser:${tab.id}"] .pudding-workspace-tab-select`);
      await shown();
      await waitFor(() => js(`document.querySelector('.pudding-workspace-stage')?.dataset.transition==='idle'`), 'workspace settled');
      if (mode === 'focused') {
        await abovePage('[data-focus-conversation] [data-studio-conversation-shell]');
        const options = await js(`import('/src/i18n/index.ts').then(m => m.translate('browser.options'))`);
        for (const [trigger, panel] of [
          [`button[aria-label=${q(options)}]`, '[role="menu"]'],
          ['[data-browser-site-info-trigger]', '[data-browser-site-info]'],
        ]) {
          await click(trigger);
          await abovePage(panel);
          await shown();
          await escape();
          await waitFor(() => js(`!document.querySelector(${q(panel)})`), 'browser overlay closed');
        }
        check(`focus conversation, menu and site info overlap the live webview at ${zoom*100}%`);
      }
      for (const theme of ['light','dark']) {
        await js(`document.documentElement.classList.toggle('dark',${theme==='dark'})`);
        await shown();
        // The smoke shell is hidden. Wake the independent compositor just for
        // the two layout frames, as a normal screenshot would.
        const release = acquireBrowserCaptureAwake(guest);
        try { await waitForBrowserPaint(guest); } finally { release(); }
        const before = await guest.executeJavaScript('({width:innerWidth,height:innerHeight,clicks:drawerClicks})');
        await guest.executeJavaScript('drawerResizes=[]');
        await openDrawer();
        await waitFor(() => js(`!!document.querySelector('[data-session-rail-drawer]')`), 'responsive drawer opens');
        await shown();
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
        await openDrawer();
        await waitFor(() => js(`!!document.querySelector('[data-session-rail-drawer]')`), 'drawer reopened');
        await click('.pudding-sidebar-backdrop');
        await waitFor(() => js(`!document.querySelector('[data-session-rail-drawer]')`), 'backdrop dismisses drawer');
        await shown();
        assert.deepEqual(await guest.executeJavaScript('({width:innerWidth,height:innerHeight,clicks:drawerClicks})'), before, 'drawer must not resize the page or leak clicks');
        assert.deepEqual(await guest.executeJavaScript('drawerResizes'), [], 'drawer must not dispatch guest resize');
      }
    }
  }
  check('sidebar drawer covers browser in standard/focus modes, light/dark, 100%/125% zoom; search/Escape/backdrop work without guest resize or click-through');
};
