const assert = require('node:assert/strict');

// Run via PUDDING_SMOKE_SCENARIO=studio-workspace PUDDING_SMOKE_STUDIO_PLATFORM_CHROME=1.
// Actual Studio/Vite/Electron/daemon, disposable data; no production app or OS settings.
module.exports = async ({api, js, waitFor, click, check, screenshot, window, sessionID}) => {
  const q = JSON.stringify;
  const navigate = search => js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${q(search)}}))`);
  const originalShell = await js('document.documentElement.dataset.shell');
  const page = await api('/studio/items', 'POST', {kind:'page', name:'Chrome page', body:'# Keep this editor\n\nRetained document text.'});
  const sheet = await api('/studio/items', 'POST', {kind:'sheet', name:'Chrome sheet', body:{columns:[{id:'name',name:'Name',type:'text'}],rows:[]}});
  const widget = await api('/studio/items', 'POST', {kind:'widget', name:'Chrome widget', sourceSessionID:sessionID});
  await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['studio']}))`);
  const entries = [
    [{view:'studio'}, '[data-studio-empty]'],
    [{view:'studio',studioLibrary:'all'}, '[data-studio-library]'],
    [{view:'studio',widgetLibrary:'browse'}, '[data-widget-library]'],
  ];
  window.setContentSize(1280, 850);
  try {
    for (const shell of ['electron-windows', 'electron-mac']) {
      const windows = shell === 'electron-windows';
      await js(`document.documentElement.dataset.shell=${q(shell)}`);
      await js(`import('/src/state/railStore.ts').then(m=>m.setRailCollapsed(false))`);
      await navigate({view:'studio',item:page.id});
      await waitFor(()=>js(`!!document.querySelector('[data-page="${page.id}"] .ProseMirror')`), 'page editor ready');
      await js(`window.__chromeEditor=document.querySelector('[data-page="${page.id}"] .ProseMirror')`);
      for (const collapsed of [false, true]) {
        await js(`import('/src/state/railStore.ts').then(m=>m.setRailCollapsed(${collapsed}))`);
        for (const [index, [route, ready]] of entries.entries()) {
          // Unbuilt widgets also have data-studio-empty and remain mounted in
          // hidden tabs. Select the entry page, not a retained widget placeholder.
          const entry = '[data-studio-content] > ' + ready;
          await navigate(route);
          await waitFor(()=>js(`document.querySelector(${q(entry)})?.checkVisibility()`), `Studio entry ready: ${shell}/${index}`);
          const state = await js(`(()=>{const c=document.querySelector('[data-studio-content-column]'),body=c.querySelector('[data-studio-content]');return {
            headers:c.querySelectorAll(':scope > .pudding-page-header').length,
            top:c.getBoundingClientRect().top,bodyTop:body.getBoundingClientRect().top,
            sameEditor:document.querySelector('[data-page="${page.id}"] .ProseMirror')===window.__chromeEditor,
            text:document.querySelector(${q(entry)}).innerText,
          }})()`);
          assert.equal(state.headers, windows ? 0 : 1, `${shell}: entry header, collapsed=${collapsed}`);
          assert.ok(Math.abs(state.bodyTop-state.top-(windows ? 0 : 46))<1, JSON.stringify(state));
          assert.equal(state.sameEditor, true, `entry navigation retains the existing editor: ${JSON.stringify({shell,collapsed,route,state})}`);
          assert.ok(state.text.trim(), 'business page content remains visible');
          if (!collapsed) await screenshot(`studio-chrome-${shell}-entry-${index}`);
        }
      }
      await js(`import('/src/state/railStore.ts').then(m=>m.setRailCollapsed(false))`);
      for (const [item, ready] of [[page, '.pudding-editor-toolbar'], [sheet, '[data-sheet-save-state]'], [widget, '[data-studio-widget-toolbar]']]) {
        await navigate({view:'studio',item:item.id});
        await waitFor(()=>js(`document.querySelector('[data-studio-toolbar] ${ready}')?.checkVisibility()`), 'content toolbar restored');
        const region = await js(`(()=>{const host=document.querySelector('[data-studio-toolbar]'),h=host.closest('header');return {
          region:getComputedStyle(host).webkitAppRegion,
          buttonRegions:[...host.querySelectorAll('button')].map(b=>getComputedStyle(b).webkitAppRegion),
          height:h.getBoundingClientRect().height,
          titlebar:document.querySelector('[data-windows-titlebar]') ? getComputedStyle(document.querySelector('[data-windows-titlebar]')).webkitAppRegion : null,
        }})()`);
        assert.equal(region.region, windows ? 'no-drag' : 'drag', `${shell}: ${item.kind} toolbar`);
        assert.ok(region.buttonRegions.length && region.buttonRegions.every(value=>value==='no-drag'), 'toolbar controls remain interactive');
        assert.equal(region.height, windows ? 48 : 46);
        if (windows) assert.equal(region.titlebar, 'drag', 'Windows system menu titlebar remains draggable');
      }
      await click('[data-studio-widget-toolbar] button[aria-haspopup="menu"]');
      await waitFor(()=>js(`!!document.querySelector('[role="menu"]')`), 'widget menu still opens');
      window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
      window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
      await waitFor(()=>js(`!document.querySelector('[role="menu"]')`), 'widget menu closes');
      await screenshot(`studio-chrome-${shell}-widget`);
      check(`${shell}: three entry pages have the correct header, document/sheet/widget toolbars retain their platform drag policy and menu actions`);

      // Studio content never inherits conversation tabs or its project viewport.
      await js(`window.__chromeWidget=document.querySelector('[data-studio-detail-tab="${widget.id}"]')`);
      await navigate({session:sessionID});
      await js(`import('/src/state/workspaceStore.ts').then(m=>m.openWorkspaceView(${q(sessionID)},'project'))`);
      await waitFor(()=>js(`document.querySelector('.pudding-workspace-stage [data-project-workspace]')?.checkVisibility()`),'conversation project ready');
      await js(`new Promise(resolve=>setTimeout(resolve,250))`);
      const width=await js(`document.querySelector('[data-project-workspace] [data-panel][id="tree"]').getBoundingClientRect().width`);
      for (let pass=0;pass<3;pass++) {
        await navigate({view:'studio',item:widget.id});
        await waitFor(()=>js(`document.querySelector('[data-studio-detail-tab="${widget.id}"]')?.checkVisibility()`),'Studio content visible');
        assert.equal(await js(`document.querySelector('[data-studio-detail-tab="${widget.id}"]')===window.__chromeWidget`),true);
        assert.equal(await js(`!!document.querySelector('[data-studio] [data-workspace-tab-key], [data-studio-workspace-toggle]')`),false);
        assert.equal(await js(`document.querySelector('[data-project-workspace]').checkVisibility()`),false);
        await navigate({session:sessionID});
        await waitFor(()=>js(`document.querySelector('.pudding-workspace-stage [data-project-workspace]')?.checkVisibility()`),'conversation project restored');
        await js(`new Promise(resolve=>setTimeout(resolve,250))`);
        const restored=await js(`document.querySelector('[data-project-workspace] [data-panel][id="tree"]').getBoundingClientRect().width`);
        assert.ok(Math.abs(restored-width)<=1, `${shell}: project column width retained (${width}, ${restored})`);
      }
      check(`${shell}: Studio has only its selected content; ordinary project selection and column width survive three round trips`);
      // Restore the collapsed workspace expected by the next platform pass.
      await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceOpen(${q(sessionID)},false))`);
      await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({presentation:'floating'}))`);
      window.setContentSize(1280, 850);
    }
  } finally {
    await js(`document.documentElement.dataset.shell=${q(originalShell)}`);
  }
};
