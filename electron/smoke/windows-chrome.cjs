const assert = require('node:assert/strict');
const { Menu } = require('electron');

module.exports = async ({ js, waitFor, click, check, screenshot, window, sessionID }) => {
  await waitFor(() => js("document.querySelectorAll('[data-windows-titlebar] [data-application-menu]').length === 5"), 'Windows application menus');
  window.setContentSize(1280, 800);
  await js(`(async () => {
    const {router} = await import('/src/main.tsx');
    const workspace = await import('/src/state/workspaceStore.ts');
    workspace.setWorkspaceOpen(${JSON.stringify(sessionID)}, false);
    await router.navigate({to:'/', search:{session:${JSON.stringify(sessionID)}}});
  })()`);
  await waitFor(() => js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${sessionID}"] textarea'))`), 'titlebar session route');
  const geometry = await js(`(() => {
    const bar = document.querySelector('[data-windows-titlebar]'), rect = bar.getBoundingClientRect();
    const controls = [...document.querySelectorAll('[data-app-history], [data-sidebar-toggle], [data-primary-space], [data-application-menu]')];
    const safe = navigator.windowControlsOverlay.getTitlebarAreaRect();
    return {height:rect.height, visible:navigator.windowControlsOverlay.visible, safeRight:safe.x+safe.width,
      buttons:controls.map(button=>({top:button.getBoundingClientRect().top,right:button.getBoundingClientRect().right,inside:bar.contains(button)}))};
  })()`);
  assert.equal(geometry.height, 40);
  assert.equal(geometry.visible, true, 'native Windows caption controls enabled');
  assert.equal(geometry.buttons.length, 10, 'only one back/forward/sidebar/space control group');
  const assertNavigationAlignment = async () => {
    const layout=await js(`(() => {
      const centreY=node=>{const r=node.getBoundingClientRect();return r.top+r.height/2};
      const controls=[...document.querySelectorAll('[data-windows-titlebar] :is([data-sidebar-toggle], [data-app-history], [data-primary-space])')];
      return {order:controls.map(node=>node.dataset.appHistory||node.dataset.primarySpace||'sidebar'),
        centres:controls.map(centreY)};
    })()`);
    assert.deepEqual(layout.order,['sidebar','back','forward','sessions','studio']);
    assert.ok(layout.centres.every(centre=>Math.abs(centre-layout.centres[0])<0.5),JSON.stringify(layout));
  };
  await assertNavigationAlignment();
  assert.ok(geometry.buttons.every(button => button.inside && button.top < 40 && button.right <= geometry.safeRight), JSON.stringify(geometry));
  assert.equal(window.isMenuBarVisible(), false, 'no duplicate native menu row');
  assert.equal(await js("getComputedStyle(document.querySelector('[data-shell-content-drag]')).display"), 'none', 'only Windows titlebar is draggable');
  assert.ok(await js("document.querySelector('[data-rail-title]').getBoundingClientRect().top < 60"), 'no old empty sidebar toolbar');
  assert.equal(await js("getComputedStyle(document.querySelector('.pudding-chat-pane-header')).display"), 'flex', 'content title remains visible');
  const assertNoLeadingDivider = async () => {
    assert.equal(await js("document.querySelectorAll('.pudding-toolbar-leading-divider').length"), 0,
      'Windows content toolbar has no obsolete navigation separator');
  };
  const assertHeaderAlignment = async (label, selector = '.pudding-chat-pane-header, .pudding-page-header') => {
    const layout = await js(`(() => {
      const visible = selector => [...document.querySelectorAll(selector)].find(node => node.checkVisibility());
      const header = visible(${JSON.stringify(selector)});
      const center = node => { const rect = node.getBoundingClientRect(); return rect.top + rect.height / 2; };
      const search = visible('[data-rail-filter-toggle], [data-rail-search]');
      return {height:header.getBoundingClientRect().height, center:center(header),
        rail:center(visible('[data-rail-title]')),
        search:search ? center(search) : null};
    })()`);
    assert.equal(layout.height, 48, `${label}: Windows content toolbar is 48px`);
    for (const key of ['rail', 'search']) {
      if (layout[key] !== null) assert.ok(Math.abs(layout.center - layout[key]) < 0.5, `${label}: ${key} aligns with header ${JSON.stringify(layout)}`);
    }
  };
  const assertEmptyHeaderRemoved = async label => {
    const layout = await js(`(() => {
      const pane = [...document.querySelectorAll('.pudding-session-stage > main, .pudding-session-stage > section')]
        .find(node => node.checkVisibility());
      return {headers:pane.querySelectorAll(':scope > .pudding-page-header').length,
        top:pane.getBoundingClientRect().top, contentTop:pane.firstElementChild.getBoundingClientRect().top,
        titlebarBottom:document.querySelector('[data-windows-titlebar]').getBoundingClientRect().bottom,
        body:getComputedStyle(pane).backgroundColor,
        menu:getComputedStyle(document.querySelector('[data-windows-titlebar]')).backgroundColor};
    })()`);
    assert.equal(layout.headers, 0, `${label}: empty toolbar is not mounted`);
    assert.equal(layout.top, layout.titlebarBottom, `${label}: pane starts below the Windows titlebar`);
    assert.equal(layout.contentTop, layout.top, `${label}: no reserved toolbar gap`);
    assert.notEqual(layout.body, layout.menu, `${label}: menu retains outer-frame color`);
  };
  await assertNoLeadingDivider();
  const label = () => js("document.querySelector('[data-sidebar-toggle]').getAttribute('aria-label')");
  const initial = await label();
  await click('[data-sidebar-toggle]');
  await waitFor(async () => (await label()) !== initial, 'sidebar toggled from titlebar');
  await assertNoLeadingDivider();
  await assertNavigationAlignment();
  await screenshot('windows-sidebar-toggled');
  await click('[data-sidebar-toggle]');
  await waitFor(async () => (await label()) === initial, 'sidebar restored from titlebar');
  await assertNoLeadingDivider();
  await js("import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'settings'}}))");
  await waitFor(() => js("new URL(location.href).searchParams.get('view') === 'settings'"), 'settings route');
  await click('[data-app-history="back"]');
  await waitFor(() => js(`new URL(location.href).searchParams.get('session') === ${JSON.stringify(sessionID)}`), 'topbar back');
  await click('[data-app-history="forward"]');
  await waitFor(() => js("new URL(location.href).searchParams.get('view') === 'settings'"), 'topbar forward');
  await click('[data-app-history="back"]');
  await waitFor(() => js(`new URL(location.href).searchParams.get('session') === ${JSON.stringify(sessionID)}`), 'history restores session');
  for (const id of ['file', 'edit', 'view', 'window', 'help']) {
    const submenu = Menu.getApplicationMenu().getMenuItemById(id).submenu;
    const shown = new Promise(resolve => submenu.once('menu-will-show', resolve));
    await click(`[data-application-menu="${id}"]`);
    await shown;
    submenu.closePopup(window);
    await waitFor(() => js(`document.querySelector('[data-application-menu="${id}"]').getAttribute('aria-expanded') === 'false'`), `${id} native menu closes`);
  }
  await require('./windows-about.cjs')({js, waitFor, click, check, screenshot, window});
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${JSON.stringify(sessionID)}}}))`);
  const key = keyCode => {
    window.webContents.sendInputEvent({type:'keyDown', keyCode});
    window.webContents.sendInputEvent({type:'keyUp', keyCode});
  };
  key('F10');
  await waitFor(() => js("document.activeElement?.dataset.applicationMenu === 'file'"), 'F10 focuses application menu');
  key('Right');
  await waitFor(() => js("document.activeElement?.dataset.applicationMenu === 'edit'"), 'menu keyboard navigation');
  key('Escape');
  assert.equal(window.isMenuBarVisible(), false, 'keyboard access does not expose duplicate menu row');
  check('Windows unified titlebar: native caption safe area, unique controls, sidebar, back/forward and five real native menus');
  for (const theme of ['light', 'dark']) {
    await js(`window.puddingElectronTheme.setTheme('${theme}')`);
    await waitFor(() => js(`document.documentElement.classList.contains('dark') === ${theme === 'dark'}`), `${theme} titlebar theme`);
    for (const view of ['chat', 'tasks', 'studio', 'plugins', 'projects', 'settings']) {
      const search = view === 'chat' ? {session:sessionID} : {view};
      const pageSelector = {chat:'.pudding-chat-pane-header', tasks:'[data-scheduled-task-landing]',
        studio:'[data-studio]', plugins:'[data-plugins-landing]', projects:'[data-project-landing]', settings:'[data-settings-page]'}[view];
      await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${JSON.stringify(search)}}))`);
      await waitFor(() => js(`(() => {
        const page = [...document.querySelectorAll(${JSON.stringify(pageSelector)})]
          .find(node => node.checkVisibility());
        return (new URL(location.href).searchParams.get('view') || 'chat') === ${JSON.stringify(view)} && Boolean(page);
      })()`), `${view} page content`);
      await assertNoLeadingDivider();
      await assertNavigationAlignment();
      if (view === 'chat' || view === 'settings') {
        await assertHeaderAlignment(`${theme} ${view}`);
        const colors = await js(`(() => {
          const root = document.documentElement;
          const header = [...document.querySelectorAll('.pudding-chat-pane-header, .pudding-page-header')]
            .find(node => node.checkVisibility());
          const body = ${view === 'chat' ? "document.querySelector('.pudding-conversation')" : 'header.parentElement'};
          const background = node => getComputedStyle(node).backgroundColor;
          const result = {header:background(header), body:background(body),
            menu:background(document.querySelector('[data-windows-titlebar]'))};
          // Verify the same shared CSS retains Mac's existing outer-frame header color.
          try {
            root.dataset.shell = 'electron-mac';
            result.macHeader = background(header);
            result.macToolbarHeight = getComputedStyle(root).getPropertyValue('--toolbar-h').trim();
          } finally { root.dataset.shell = 'electron-windows'; }
          return result;
        })()`);
        assert.equal(colors.header, colors.body, `${theme} ${view}: header matches content`);
        assert.notEqual(colors.header, colors.menu, `${theme} ${view}: menu retains outer-frame color`);
        assert.equal(colors.macHeader, colors.menu, `${theme} ${view}: Mac header color unchanged`);
        assert.equal(colors.macToolbarHeight, '46px', `${theme} ${view}: Mac toolbar height unchanged`);
      } else {
        await assertEmptyHeaderRemoved(`${theme} ${view}`);
      }
      await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
      await screenshot(view === 'chat' ? `windows-titlebar-${theme}` : `windows-${view}-${theme}`);
    }
    check(`${theme} Windows chat/settings retain aligned 48px headers; tasks/Studio/plugins/projects remove empty toolbars; Mac CSS and menu color unchanged`);
    await js("import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'plugins'}}))");
    await waitFor(() => js("Boolean(document.querySelector('[data-plugins-item]')?.checkVisibility())"), `${theme} loaded plugin entry`);
    const pluginID = await js("document.querySelector('[data-plugins-item]').dataset.pluginsItem");
    await click(`[data-plugins-item=${JSON.stringify(pluginID)}]`);
    await waitFor(() => js(`new URL(location.href).searchParams.get('plugin') === ${JSON.stringify(pluginID)}
      && Boolean(document.querySelector('.pudding-session-stage > main h2')?.checkVisibility())
      && !document.querySelector('.pudding-session-stage [data-plugins-landing]')`), `${theme} plugin detail`);
    await assertNoLeadingDivider();
    await assertEmptyHeaderRemoved(`${theme} plugin detail`);
    await screenshot(`windows-plugin-detail-${theme}`);
    await click('[data-section-back]');
    await waitFor(() => js("Boolean(document.querySelector('[data-plugins-landing]')?.checkVisibility())"), `${theme} back button returns to plugins landing`);
    check(`${theme} plugin detail has no empty toolbar; back button returns to plugins landing`);
    await js(`(async () => {
      const {router} = await import('/src/main.tsx');
      await router.navigate({to:'/',search:{session:${JSON.stringify(sessionID)}}});
      const workspace = await import('/src/state/workspaceStore.ts');
      workspace.setWorkspaceOpen(${JSON.stringify(sessionID)}, true);
    })()`);
    await waitFor(() => js(`(() => {
      const stage = document.querySelector('.pudding-workspace-stage');
      const header = stage?.querySelector('.pudding-workspace-topbar');
      return stage?.dataset.transition === 'idle' && stage.getBoundingClientRect().width >= 380
        && header?.checkVisibility();
    })()`), `${theme} workspace fully expanded`);
    const workspaceColors = await js(`(() => {
      const header = document.querySelector('.pudding-workspace-stage .pudding-workspace-topbar');
      return {header:getComputedStyle(header).backgroundColor,
        body:getComputedStyle(header.closest('.pudding-workspace-stage')).backgroundColor,
        divider:getComputedStyle(document.querySelector('.pudding-session-stage .pudding-shell-divider')).backgroundImage};
    })()`);
    assert.equal(workspaceColors.header, workspaceColors.body, `${theme} workspace toolbar matches content`);
    assert.ok(workspaceColors.divider.includes(workspaceColors.header), `${theme} divider top matches toolbar: ${JSON.stringify(workspaceColors)}`);
    const lines = await js(`(() => {
      const root = document.documentElement;
      const header = document.querySelector('.pudding-workspace-stage .pudding-workspace-topbar');
      const divider = document.querySelector('.pudding-session-stage .pudding-shell-divider');
      const read = () => ({top:getComputedStyle(divider,'::before').top,
        bottom:getComputedStyle(divider,'::before').bottom,
        shortLine:getComputedStyle(divider,'::after').display,
        tabLine:getComputedStyle(header).boxShadow,
        toolbarHeight:getComputedStyle(root).getPropertyValue('--toolbar-h').trim()});
      const result = {windows:read(), dividerTop:divider.getBoundingClientRect().top,
        headerTop:header.getBoundingClientRect().top};
      try { root.dataset.shell = 'electron-mac'; result.mac = read(); }
      finally { root.dataset.shell = 'electron-windows'; }
      return result;
    })()`);
    assert.equal(lines.dividerTop, lines.headerTop, `${theme} divider starts at content toolbar top`);
    assert.equal(lines.windows.top, '0px', `${theme} vertical line reaches content top`);
    assert.equal(lines.windows.bottom, '0px', `${theme} vertical line reaches content bottom`);
    assert.equal(lines.windows.shortLine, 'none', `${theme} no duplicate short toolbar line`);
    assert.match(lines.windows.tabLine, /inset/, `${theme} workspace tabs have bottom divider`);
    assert.match(lines.windows.tabLine, /-1px/, `${theme} workspace tabs have one-pixel bottom divider`);
    assert.equal(lines.mac.top, lines.mac.toolbarHeight, `${theme} Mac vertical line keeps toolbar inset`);
    assert.notEqual(lines.mac.shortLine, 'none', `${theme} Mac short toolbar line retained`);
    assert.equal(lines.mac.tabLine, 'none', `${theme} Mac workspace tabs unchanged`);
    await screenshot(`windows-workspace-${theme}`);
    await assertHeaderAlignment(`${theme} workspace tabs`, '.pudding-workspace-stage .pudding-workspace-topbar');
    await js(`import('/src/state/workspaceStore.ts').then(workspace=>workspace.setWorkspaceOpen(${JSON.stringify(sessionID)}, false))`);
    check(`${theme} Windows workspace toolbar matches content, full-height vertical line and one-pixel tab divider; Mac CSS unchanged`);
  }
  await js("window.puddingElectronTheme.setTheme('light')");
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${JSON.stringify(sessionID)}}}))`);
};
