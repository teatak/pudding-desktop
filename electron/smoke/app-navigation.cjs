const assert = require('node:assert/strict');

module.exports = async ({ api, js, waitFor, click, clickText, input, check, screenshot, window, sessionID, secondaryID, projectID }) => {
  const ui = await require('./ui-text.cjs')(js, {"settings": "settings.title", "sessions": "rail.sessions", "studio": "studio.title", "keep": "common.unsavedChanges.keepEditing", "discard": "common.unsavedChanges.discard"});
  assert.equal(process.execPath, require('node:path').resolve(__dirname, '../../web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
  const q = JSON.stringify;
  const studioItem = (await api('/studio/items')).items.find(item => item.sourceSessionID === sessionID && item.kind === 'widget');
  assert.ok(studioItem, 'navigation fixture has a real Studio item, not only a session mount');
  const back = '[data-app-history="back"]', forward = '[data-app-history="forward"]';
  const settings = `[data-sidebar-footer] button${ui.aria.settings}`;
  const navButton = (view) => view === 'sessions' || view === 'studio'
    ? `[data-activity-entries] button${ui.aria[view]}`
    : `[data-rail-${view}]`;
  const editor = '[data-settings-page="dialogue"] textarea';
  const composer = '[data-chat-pane-role="primary"] textarea';
  const route = () => js(`import('/src/main.tsx').then(({router}) => router.state.location.search)`);
  const open = (search, replace = false) => js(`import('/src/main.tsx').then(({router}) => router.navigate({to:'/',search:${q(search)},replace:${replace}}))`);
  const states = () => js(`({back:!document.querySelector('${back}').disabled,forward:!document.querySelector('${forward}').disabled})`);
  const settledRoute = async (search) => {
    await waitFor(async () => {
      const current = await route();
      const native = await js(`Object.fromEntries(new URL(location.href).searchParams)`);
      return Object.entries(search).every(([key,value]) => current[key] === value && native[key] === value)
        && Object.keys(current).length === Object.keys(search).length && Object.keys(native).length === Object.keys(search).length;
    }, `native and React route ${q(search)}`);
  };

  // The harness opens this real conversation from the launch entry.
  await settledRoute({ session: sessionID });
  await waitFor(() => js(`Boolean(document.querySelector('${composer}'))`), 'conversation composer');
  await input(composer, 'navigation draft stays with the original conversation');
  await click(settings);
  await settledRoute({ view: 'settings' });
  assert.deepEqual(await states(), {back:true,forward:false});
  await click(back);
  await settledRoute({ session: sessionID });
  await waitFor(() => js(`document.querySelector('${composer}')?.value === 'navigation draft stays with the original conversation'`), 'original conversation draft restored');
  assert.deepEqual(await states(), {back:true,forward:true});
  await click(forward);
  await settledRoute({ view: 'settings' });
  check('conversation → settings → back restores the exact session and draft; forward reopens settings');

  // Leave an entry on each side of dirty settings, then cancel both traversals.
  await click('[data-settings-section="model"]');
  await settledRoute({ view:'settings', section:'model' });
  await click(back);
  await settledRoute({ view:'settings' });
  await waitFor(() => js(`Boolean(document.querySelector('${editor}'))`), 'settings editor');
  const original = await js(`document.querySelector('${editor}').value`);
  await input(editor, original + '\nunsaved navigation draft');
  const index = await js('window.navigation.currentEntry.index');
  for (const selector of [back, forward]) {
    await click(selector);
    await waitFor(() => js(`Boolean(document.querySelector('[role="alertdialog"]'))`), 'unsaved settings guard');
    await clickText(ui.text.keep, '[role="alertdialog"] button');
    await waitFor(() => js(`!document.querySelector('[data-slot="alert-dialog-overlay"]')`), 'confirmation overlay closes');
    await settledRoute({view:'settings'});
    await waitFor(() => js(`window.navigation.currentEntry.index === ${index}`), 'cancel restores native history cursor');
    assert.match(await js(`document.querySelector('${editor}').value`), /unsaved navigation draft$/);
    assert.deepEqual(await states(), {back:true,forward:true});
  }
  await click(forward);
  await waitFor(() => js(`Boolean(document.querySelector('[role="alertdialog"]'))`), 'forward discard prompt');
  await clickText(ui.text.discard, '[role="alertdialog"] button');
  await waitFor(() => js(`!document.querySelector('[data-slot="alert-dialog-overlay"]')`), 'discard overlay closes');
  await settledRoute({view:'settings',section:'model'});
  await click(back);
  await settledRoute({view:'settings'});
  await waitFor(() => js(`document.querySelector('${editor}')?.value === ${q(original)}`), 'discarded settings draft cleared');
  check('cancelled back and forward preserve settings, URL, cursor and draft; discard proceeds');

  // Returning through the activity rail restores the entire last destination,
  // including Studio entry pages even when a content tab remains open.
  for (const { search, ready, sidebarActive } of [
    { search: { view: 'studio', item: studioItem.id }, ready: `document.querySelector(${q(`[data-studio-list-item="${studioItem.id}"]`)})?.dataset.active === 'true'`, sidebarActive: true },
    { search: { view: 'studio', studioLibrary: 'all' }, ready: `document.querySelector('[data-studio-library-open]')?.dataset.active === 'true'`, sidebarActive: true },
    { search: { view: 'studio' }, ready: `document.querySelector('[data-studio-create]')?.dataset.active === 'true'`, sidebarActive: true },
    { search: { view: 'plugins', plugin: 'browser' }, ready: `Boolean(document.querySelector('[data-section-back]')) && Boolean(document.querySelector('main h2')?.textContent) && !document.querySelector('[data-plugins-landing]')` },
    { search: { view: 'projects', project: projectID }, ready: `Boolean(document.querySelector(${q(`[data-project-detail="${projectID}"]`)}))` },
  ]) {
    await open(search);
    await settledRoute(search);
    await waitFor(() => js(ready), `destination rendered: ${q(search)}`);
    if (!sidebarActive) {
      assert.equal(await js(`document.querySelector(${q(navButton(search.view))})?.getAttribute('aria-current')`), 'page', 'sidebar highlights remembered section');
    }
    await click(navButton('sessions'));
    await settledRoute({ session: sessionID });
    await click(navButton(search.view));
    await settledRoute(search);
    await waitFor(() => js(ready), `returning restores remembered destination: ${q(search)}`);
  }
  check('activity rail restores Studio content and entry pages, plugin details and project details');

  // Each route is a complete destination, including split sessions and details.
  const destinations = [
    {session:sessionID,split:secondaryID},
    {view:'plugins',plugin:'browser'},
    {view:'tasks'},
    {view:'projects',project:projectID},
    {view:'studio',item:studioItem.id},
  ];
  for (const destination of destinations) { await open(destination); await settledRoute(destination); }
  for (let i=destinations.length-2;i>=0;i--) { await click(back); await settledRoute(destinations[i]); }
  for (const destination of destinations.slice(1)) { await click(forward); await settledRoute(destination); }
  await click(back);
  await settledRoute(destinations[3]);
  await open({view:'settings',section:'about'});
  await settledRoute({view:'settings',section:'about'});
  assert.deepEqual(await states(), {back:true,forward:false}, 'new navigation drops the forward branch');
  const beforeReplace = await js('window.navigation.entries().length');
  await open({view:'settings'}, true);
  await settledRoute({view:'settings'});
  assert.equal(await js('window.navigation.entries().length'), beforeReplace, 'replacement does not add a visit');
  await click(back);
  await settledRoute(destinations[3]);
  check('cross-module history preserves detail IDs and split sessions; push branches and replace keep native semantics');

  window.webContents.reload();
  await waitFor(() => js(`Boolean(document.querySelector('${forward}'))`), 'controls after reload');
  await settledRoute(destinations[3]);
  await waitFor(async () => (await states()).forward, 'forward remains enabled after reload');
  await click(forward);
  await settledRoute({view:'settings'});
  check('renderer reload retains the native back/forward chain');

  // Keep both controls visible at the first and last entry, disabling endpoints.
  while ((await states()).back) {
    const previous = await js('window.navigation.currentEntry.index');
    await click(back);
    await waitFor(() => js(`window.navigation.currentEntry.index < ${previous}`), 'back reaches preceding visit');
  }
  assert.deepEqual(await states(), {back:false,forward:true});
  await open({view:'settings',section:'about'});
  await settledRoute({view:'settings',section:'about'});
  assert.deepEqual(await states(), {back:true,forward:false});
  check('history endpoints disable the correct arrow');

  // A historical resource may no longer exist; the normal error surface must
  // leave global navigation available so the user can still return.
  await open({view:'studio',item:'removed-history-item'});
  await waitFor(() => js(`Boolean(document.querySelector('[data-studio] [role="alert"]'))`), 'missing historical item');
  await click(back);
  await settledRoute({view:'settings',section:'about'});
  check('a missing historical resource does not trap navigation');
  await waitFor(() => js(`document.querySelector('[data-settings-page="about"]')?.textContent.includes('pudding')`), 'about page loaded');

  for (const theme of ['light','dark']) {
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme(${q(theme)}))`);
    await waitFor(() => js(`document.documentElement.style.colorScheme === ${q(theme)}`), 'native theme applied');
    for (const width of [1440,760]) {
      window.setContentSize(width, 920);
      for (const collapsed of [false,true]) {
        await js(`import('/src/state/railStore.ts').then(m=>m.setRailCollapsed(${collapsed}))`);
        await waitFor(() => js(`!document.querySelector('[data-sidebar-animating]')`), 'sidebar animation finishes');
        const geometry = await js(`(() => {
          const buttons=[...document.querySelectorAll('.pudding-rail-toggle button')];
          const rects=buttons.map(b=>b.getBoundingClientRect());
          const header=document.querySelector('[data-settings-page] header h1').getBoundingClientRect();
          const divider=document.querySelector('.pudding-toolbar-leading-divider').getBoundingClientRect();
          return {count:buttons.length,ordered:rects.every((r,i)=>i===0||r.left>=rects[i-1].right),
            headerClear:header.left>=rects.at(-1).right,dividerClear:divider.left>=rects.at(-1).right,
            aligned:rects.every(r=>r.top===rects[0].top&&r.height===rects[0].height)};
        })()`);
        assert.equal(await js('document.documentElement.style.colorScheme'), theme);
        assert.deepEqual(geometry,{count:5,ordered:true,headerClear:true,dividerClear:true,aligned:true}, `${theme}/${width}/${collapsed}`);
        if (width===1440) await screenshot(`navigation-${theme}-${collapsed?'collapsed':'expanded'}`);
      }
    }
  }
  check('light/dark and expanded/collapsed narrow sidebars keep arrows aligned and clear of page headings');
};
