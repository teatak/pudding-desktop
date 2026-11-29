const assert = require('node:assert/strict');

module.exports = async ({api, js, waitFor, click, clickText, check, screenshot, window, token, sessionID, seedWidget}) => {
  const item = await seedWidget(sessionID, 'appearance-view', 'Weather widget', 'Weather widget');
  const id = item.itemID;
  await js(`(async()=>{const {router}=await import('/src/main.tsx');const client=await import('/src/studio/client.ts');await client.invalidateStudioItems(router.options.context.queryClient);await router.navigate({to:'/',search:{view:'studio',item:${JSON.stringify(id)}}})})()`);
  await waitFor(() => js(`Boolean(document.querySelector('webview[data-session-id="library"][data-widget-guest^="${id}:"][data-widget-ready="true"]'))`), 'source widget WebView ready', 30000);
  await js(`window.__appearanceGuest=document.querySelector('webview[data-session-id="library"][data-widget-guest^="${id}:"]');window.__appearanceLoads=0;window.__appearanceGuest.addEventListener('did-start-loading',()=>window.__appearanceLoads++)`);

  const openedItem = `[data-studio-list-item=${JSON.stringify(id)}]`;
  await click(openedItem);
  assert.equal(await js(`document.querySelector(${JSON.stringify(openedItem)}).getAttribute('aria-current')`), 'true', 'opened widget remains selected');
  assert.equal(await js(`document.querySelector(${JSON.stringify(openedItem)}).closest('[data-slot="sidebar-menu-item"]').querySelector('button[aria-label="关闭标签页 Weather widget"]').disabled`), false, 'selected widget keeps an enabled close action');
  check('selected widget keeps its close action in the shared sidebar');

  await click('button[aria-label="更多操作"]');
  await clickText('更换图标与颜色', '[role="menuitem"]');
  await waitFor(() => js(`Boolean(document.querySelector('[data-item-appearance-dialog] button[aria-label="天气"]'))`), 'appearance picker opened');
  await js(`document.querySelector('[data-item-appearance-dialog] button[aria-label="天气"]').scrollIntoView({block:'nearest',behavior:'instant'})`);
  await click('[data-item-appearance-dialog] button[aria-label="天气"]');
  await click('[data-item-appearance-dialog] button[aria-label="蓝色"]');
  await screenshot('widget-appearance-picker');
  await click('[data-item-appearance-save]');
  await waitFor(async () => (await api(`/studio/items/${id}`)).icon === 'cloud-sun', 'saved icon');
  await waitFor(() => js(`Boolean(document.querySelector('[data-studio-list-item=${JSON.stringify(id)}] .bg-blue-500'))`), 'widget list icon updates');
  const resource = await api(`/studio/items/${id}`);
  assert.equal(resource.iconColor, 'blue');
  assert.equal(await js(`Boolean(document.querySelector('[data-studio-recent-item=${JSON.stringify(id)}] .bg-blue-500'))`), true, 'recent item icon updates');
  assert.equal(await js(`window.__appearanceGuest===document.querySelector('webview[data-session-id="library"][data-widget-guest^="${id}:"]')`), true, 'native guest is preserved');
  assert.equal(await js(`window.__appearanceLoads`), 0, 'appearance metadata does not reload WebView');
  check('widget icon and color save and update opened and recent entries without reloading WebView');
  await screenshot('studio-appearance');

  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect x="6" y="8" width="20" height="16" rx="3" fill="currentColor"/></svg>';
  const embedded = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
  const themedIcon = { svg: embedded, color: { dark: '#FFFFFF' }, background: { light: '#0E7490', dark: '#164E63' } };
  for (const icon of [embedded, { svg: embedded }, themedIcon]) {
    const current = await api(`/studio/items/${id}`);
    const changed = await api(`/studio/items/${id}/appearance`, 'PATCH', { expectedRevision: current.revision, icon, iconColor: 'blue' });
    assert.deepEqual(changed.icon, icon, 'old strings and new objects preserve their wire shape');
    await js(`(async()=>{const {router}=await import('/src/main.tsx');const client=await import('/src/studio/client.ts');await client.invalidateStudioItems(router.options.context.queryClient)})()`);
    await waitFor(() => js(`Boolean(document.querySelector('${openedItem} img')?.complete && document.querySelector('${openedItem} img')?.naturalWidth)`), 'icon image loaded');
    if (icon === themedIcon) {
      const selector = `${openedItem} [data-slot="identity-icon"]`;
      for (const [theme, color] of [['light', 'rgb(14, 116, 144)'], ['dark', 'rgb(22, 78, 99)']]) {
        await js(`import('/src/theme/theme.ts').then(m=>m.applyTheme(${JSON.stringify(theme)}))`);
        await waitFor(() => js(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).backgroundColor===${JSON.stringify(color)}`), `${theme} background`);
        assert.equal(await js(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).color`), 'rgb(255, 255, 255)', 'one-sided foreground color is shared across themes');
        assert.equal(await js(`document.querySelector(${JSON.stringify(selector)}).querySelectorAll('svg').length`), 0, 'SVG stays in an image context');
        await screenshot(`studio-themed-icon-${theme}`);
      }
      await js(`import('/src/theme/theme.ts').then(m=>m.applyTheme('light'))`);
    }
  }
  const themed = await api(`/studio/items/${id}`);
  await api(`/studio/items/${id}/appearance`, 'PATCH', { expectedRevision: themed.revision, icon: 'cloud-sun', iconColor: 'blue' });
  await js(`(async()=>{const {router}=await import('/src/main.tsx');const client=await import('/src/studio/client.ts');await client.invalidateStudioItems(router.options.context.queryClient)})()`);
  await waitFor(() => js(`Boolean(document.querySelector('${openedItem} .bg-blue-500'))`), 'manual icon replaces structured artwork');
  assert.equal(await js(`window.__appearanceLoads`), 0, 'changing icon formats does not reload the guest');
  check('legacy, image-only and themed icons preserve their shape, themes and guest state');

  await js(`(async()=>{const {router}=await import('/src/main.tsx');const client=await import('/src/studio/client.ts');await client.invalidateStudioItems(router.options.context.queryClient);await router.navigate({to:'/',search:{session:${JSON.stringify(sessionID)}}});const workspace=await import('/src/state/workspaceStore.ts');workspace.setWorkspaceOpen(${JSON.stringify(sessionID)},true);workspace.setWorkspaceActiveTab(${JSON.stringify(sessionID)},'studio:appearance-view')})()`);
  await waitFor(() => js(`Boolean(document.querySelector('[data-workspace-tab-key="studio:appearance-view"] .bg-blue-500'))`), 'workspace widget icon');
  check('widget appearance remains visible in the workspace tab after navigating to its session');

  const tools = await js(`(async()=>{const {router}=await import('/src/main.tsx');const m=await import('/src/mcp/widgetSourceTools.ts');return m.createWidgetSourceTools(${JSON.stringify(token)},router.options.context.queryClient).find(t=>t.name==='widget_draft_open').inputSchema.properties})()`);
  assert.ok(tools.icon.enum.includes('cloud-sun'));
  assert.ok(tools.iconColor.enum.includes('blue'));
  const seeded = await js(`(async()=>{const {router}=await import('/src/main.tsx');const m=await import('/src/mcp/widgetSourceTools.ts');const tool=m.createWidgetSourceTools(${JSON.stringify(token)},router.options.context.queryClient).find(t=>t.name==='widget_draft_open');const result=await tool.handler({name:'Default report',template:'report',clientRequestID:crypto.randomUUID(),_pudding_session_id:${JSON.stringify(sessionID)}});return JSON.parse(result.content.find(part=>part.type==='text').text).widget})()`);
  assert.equal(seeded.icon, 'chart-column');
  assert.equal(seeded.iconColor, 'teal');
  check('Widget Authoring tool offers fixed choices and applies the report template appearance');
};
