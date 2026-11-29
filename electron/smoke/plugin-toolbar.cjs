const assert = require('node:assert/strict');

// Exercise the real shell with disposable conversations and loaded-plugin snapshots.
module.exports = async ({api, js, waitFor, click, check, screenshot, window, focusSmokeWindow}) => {
  const primary = '[data-chat-pane-role="primary"]';
  const workspaceToggle = '[data-workspace-toggle]';
  const divider = '[data-workspace-control-divider]';
  const plugins = ['widget', 'browser', 'mail', 'page', 'gmail', 'notion', 'github'];
  const q = JSON.stringify;

  await api('/providers', 'POST', {
    id: 'toolbar-smoke', displayName: 'Toolbar smoke', protocol: 'openai-compatible',
    baseURL: 'http://127.0.0.1:1', models: [{id: 'mock'}],
  });
  const project = await api('/projects', 'POST', {name: 'Toolbar project', rootDirs: []});
  const sessionInput = {provider: 'toolbar-smoke', model: 'mock'};
  const plain = await api('/sessions', 'POST', {...sessionInput, title: 'Ordinary conversation'});
  const grouped = await api('/sessions', 'POST', {...sessionInput, title: 'Project conversation', projectID: project.id});
  const {assistant} = await api('/assistant/open', 'POST', {
    ...sessionInput, locale: 'zh-CN',
    appearance: await js("import('/src/lib/assistantAppearance.ts').then(m => m.DEFAULT_ASSISTANT_APPEARANCE)"),
  });
  await js("import('/src/main.tsx').then(({router}) => router.options.context.queryClient.invalidateQueries())");

  async function openConversation(session) {
    await js(`import('/src/main.tsx').then(({router}) => router.navigate({to:'/', search:{session:${q(session.id)}}}))`);
    await waitFor(() => js(`Boolean(document.querySelector(${q(primary + ' [data-toolbar-session-menu="' + session.id + '"]')}))`), 'conversation toolbar ready');
  }

  async function seedTranscript(sessionID) {
    const turns = Array.from({length: 8}, (_, index) => {
      const id = 'toolbar-turn-' + index;
      const createdAt = new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString();
      const messages = [
        ['user', 'Project summary ' + (index + 1)],
        ['assistant', 'The project is ready for review.\n\n' + 'Here is what changed and what still needs attention. '.repeat(22)],
      ].map(([role, text], turnIndex) => ({
        id: id + '-' + role, sessionID, turnID: id, kind: 'text', role, createdAt, turnIndex, text, parts: [{type: 'text', text}],
      }));
      return {id, sessionID, createdAt, updatedAt: createdAt, status: 'completed', messages};
    });
    await js(`(async () => {
      const {router} = await import('/src/main.tsx');
      const {queryKeys} = await import('/src/api/queryKeys.ts');
      const client = router.options.context.queryClient;
      const queryKey = queryKeys.turns(${q(sessionID)});
      await client.cancelQueries({queryKey, exact:true});
      client.setQueryData(queryKey, {pages:[{turns:${q(turns)},hasMore:false}],pageParams:[undefined]});
    })()`);
    await waitFor(() => js("Boolean(document.querySelector('[data-transcript-turn-id]'))"), 'seeded transcript rendered');
  }

  async function checkTranslucentHeader(label) {
    const geometry = `(() => {
      const pane = document.querySelector(${q(primary)});
      const header = pane.querySelector('header');
      const viewport = pane.querySelector('[data-transcript-viewport]');
      const head = header.getBoundingClientRect();
      const title = header.querySelector('[data-session-title]').getBoundingClientRect();
      const style = getComputedStyle(header);
      const tint = getComputedStyle(header, '::before');
      const first = viewport.querySelector('[data-transcript-turn-id="toolbar-turn-0"]');
      const row = first?.getBoundingClientRect();
      const paragraph = first?.querySelector('[data-transcript-message-role="assistant"] p:last-of-type')?.getBoundingClientRect();
      return {scrollTop:viewport.scrollTop, viewportTop:viewport.getBoundingClientRect().top, headerTop:head.top, headerBottom:head.bottom,
        titleCenter:(title.top + title.height/2 - head.top) / head.height,
        messageTop:row?.top, paragraphTop:paragraph?.top, paragraphBottom:paragraph?.bottom, mask:tint.maskImage, maskHeight:parseFloat(tint.height),
        bodyFadeVisible:pane.querySelector('.pudding-transcript-top-fade').checkVisibility(),
        filters:[style.backdropFilter, tint.backdropFilter]};
    })()`;
    await js(`(() => {
      const viewport = document.querySelector(${q(primary + ' [data-transcript-viewport]')});
      viewport.dispatchEvent(new Event('transcript:detach-follow'));
      viewport.scrollTop = 0;
    })()`);
    await waitFor(() => js(`(() => { const state = ${geometry}; return state.scrollTop === 0 && state.paragraphTop !== undefined; })()`), label + ': top of transcript');
    const top = await js(geometry);
    assert.ok(Math.abs(top.viewportTop - top.headerTop) < 0.5, label + ': scroll viewport reaches behind the toolbar');
    assert.ok(top.messageTop >= top.headerBottom, label + ': first message starts below the toolbar');
    const stops = Array.from(top.mask.matchAll(/rgba\(0, 0, 0, ([\d.]+)\) ([\d.]+)%/g),
      ([, opacity, offset]) => ({opacity: Number(opacity), offset: Number(offset) / 100}));
    assert.ok(stops[0]?.opacity >= 0.95 && stops[0].opacity < 1 && stops.at(-1)?.opacity === 0 &&
      stops.every((stop, index) => index === 0 || stop.opacity <= stops[index - 1].opacity),
      label + ': the mask fades from near opaque to fully transparent');
    assert.ok(stops.find(stop => stop.offset >= top.titleCenter)?.opacity >= 0.9, label + ': the title line is legible over the mask');
    assert.ok(Math.abs(top.maskHeight - (top.headerBottom - top.headerTop)) < 0.5, label + ': the mask matches the toolbar height');
    assert.equal(top.bodyFadeVisible, false, label + ': the transcript below the toolbar has full contrast');
    assert.deepEqual(top.filters, ['none', 'none'], label + ': no backdrop blur');
    await js(`document.querySelector(${q(primary + ' [data-transcript-viewport]')}).scrollTop = ${Math.round(top.paragraphTop - top.headerTop - 10)}`);
    await waitFor(() => js(`(() => { const state = ${geometry}; return state.paragraphTop < state.headerBottom && state.paragraphBottom > state.headerBottom; })()`), label + ': scroll moves text behind the toolbar');
  }

  async function setLayout(session, width, collapsed, docked, showPlugins = true) {
    window.setContentSize(width, 900);
    await js(`(async () => {
      const {setRailCollapsed}=await import('/src/state/railStore.ts');
      const {setWorkspaceOpen}=await import('/src/state/workspaceStore.ts');
      const {router}=await import('/src/main.tsx');
      const client=router.options.context.queryClient;
      setRailCollapsed(${collapsed});
      setWorkspaceOpen(${q(session.id)},${docked});
      if (${showPlugins}) {
        await client.cancelQueries({queryKey:['sessions']});
        client.setQueryData(['sessions'], previous => ({
          ...previous, sessions:previous.sessions.map(item => item.id === ${q(session.id)} ? {...item, loadedPluginIDs:${q(plugins)}} : item),
        }));
      }
    })()`);
    await waitFor(() => js(`innerWidth === ${width}
      && Boolean(document.querySelector('[data-session-rail]')) === ${!collapsed}
      && document.querySelector('.pudding-session-stage')?.dataset.workspacePresentation === ${q(docked ? 'docked' : 'hidden')}
      && document.querySelector('[data-workspace-toggle]')?.getAttribute('aria-expanded') === ${q(String(docked))}
      && !document.querySelector('.pudding-agent-console:is([data-workspace-transition=opening],[data-workspace-transition=closing])')
      && Boolean(document.querySelector(${q(primary + ' .pudding-session-plugins-compact')})) === ${showPlugins}`), 'toolbar layout settled');
  }

  async function measure(trigger, docked) {
    return js(`(() => {
      const header = document.querySelector(${q(primary + ' header')});
      const rect = selector => document.querySelector(selector)?.getBoundingClientRect();
      const leadingIcons = [
        document.querySelector('[data-sidebar-toggle] svg'),
        document.querySelector('[data-app-history="back"] svg'),
        document.querySelector('[data-app-history="forward"] svg'),
        header.querySelector('.pudding-chrome-icon svg'),
      ];
      const icon = leadingIcons.at(-1);
      const workspace = rect(${q(workspaceToggle)});
      const separator = rect(${q(divider)});
      const plugin = [...header.querySelectorAll(${q(trigger)})].find(element => element.getBoundingClientRect().width)?.getBoundingClientRect();
      const dock = rect('.pudding-shell-divider');
      const tabs = rect('.pudding-workspace-topbar [data-workspace-overview-tab]');
      const center = rect => rect.left + rect.width / 2;
      const centers = leadingIcons.map(element => center(element.getBoundingClientRect()));
      return {
        icon: Boolean(icon),
        headerShadow: getComputedStyle(header).boxShadow,
        folder: Boolean(header.querySelector('.pudding-chrome-icon svg.lucide-folder-closed')),
        sidebarClear: header.getBoundingClientRect().left >= (rect('[data-session-rail]')?.right ?? 0),
        leadingGaps: centers.slice(1).map((value, index) => value - centers[index]),
        iconLeft: icon.getBoundingClientRect().left,
        iconStrokes: leadingIcons.flatMap(element => [...element.children].map(shape => getComputedStyle(shape).strokeWidth)),
        compact: Boolean(rect('.pudding-session-plugins-compact')?.width),
        pluginVisible: Boolean(plugin),
        pluginGap: plugin && dock ? dock.left - plugin.right : null,
        tabsGap: tabs && dock ? tabs.left - dock.right : null,
        separatorFits: Boolean(separator && plugin && plugin.right <= separator.left && separator.right <= workspace.left),
        separatorCentered: Boolean(separator && Math.abs(separator.top + separator.height/2 - workspace.top - workspace.height/2) < 1),
        docked: ${docked} && Boolean(dock),
      };
    })()`);
  }

  const labelFor = (key, values) => js(`import('/src/i18n/index.ts').then(m => m.translate(${q(key)}, ${q(values) ?? 'undefined'}))`);
  const pluginLabel = await labelFor('plugins.sessionLoadedCount', {count: plugins.length});
  const pluginTrigger = `button[aria-haspopup="dialog"][aria-label=${q(pluginLabel)}]`;
  const popup = `[role="dialog"][aria-label=${q(pluginLabel)}]:not([hidden])`;

  async function hoverWorkspace() {
    await focusSmokeWindow();
    const zoom = window.webContents.getZoomFactor();
    const awayPoint = {x: Math.round(360 * zoom), y: Math.round(140 * zoom)};
    window.webContents.sendInputEvent({type: 'mouseMove', ...awayPoint});
    await waitFor(() => js(`!document.querySelector(${q(workspaceToggle)}).matches(':hover')`), 'pointer clears the workspace toggle');
    const point = await js(`(() => {
      const r = document.querySelector(${q(workspaceToggle)}).getBoundingClientRect();
      return {x: Math.round((r.left + r.width/2) * ${zoom}), y: Math.round((r.top + r.height/2) * ${zoom})};
    })()`);
    window.webContents.sendInputEvent({type: 'mouseMove', ...point});
    await waitFor(() => js(`[...document.querySelectorAll('[role="tooltip"]')].some(t => t.textContent === document.querySelector(${q(workspaceToggle)}).getAttribute('aria-label'))`), 'workspace tooltip without a preview');
    window.webContents.sendInputEvent({type: 'mouseMove', ...awayPoint});
    await waitFor(() => js(`!document.querySelector('[role="tooltip"]')`), 'tooltip dismissed');
  }

  for (const theme of ['light', 'dark']) {
    await js(`window.puddingElectronTheme.setTheme(${q(theme)})`);
    await waitFor(() => js(`document.documentElement.classList.contains('dark') === ${theme === 'dark'}`), theme);
    const iconLeft = new Map();
    for (const session of [plain, grouped]) {
      await openConversation(session);
      if (session === grouped) await seedTranscript(session.id);
      for (const width of [760, 1440]) {
        for (const collapsed of [false, true]) {
          await setLayout(session, width, collapsed, false);
          const label = `${theme}/${width}/${collapsed ? 'closed' : 'open'}/${session === grouped ? 'project' : 'plain'}`;
          const state = await measure(pluginTrigger, false);
          iconLeft.set(collapsed, state.iconLeft);
          assert.equal(state.icon, true, label + ': conversation icon is visible');
          assert.equal(state.headerShadow, 'none', label + ': the conversation joins the header without a bottom rule');
          assert.equal(state.folder, session === grouped, label + ': project icon matches conversation');
          assert.equal(state.sidebarClear, true, label + ': title clears the sidebar');
          assert.equal(new Set(state.iconStrokes).size, 1, label + ': all four icons use the same stroke weight');
          assert.equal(state.compact, width === 760 && !collapsed, label + ': plugin group responds to available pane width');
          if (collapsed) {
            const gaps = state.leadingGaps;
            assert.ok(Math.max(...gaps) - Math.min(...gaps) < 0.5,
              label + ': the four icons have equal center spacing ' + JSON.stringify(gaps));
          }
          assert.equal(state.separatorFits, true, label + ': separator sits between plugins and workspace');
          assert.equal(state.separatorCentered, true, label + ': separator is vertically centered');
          await hoverWorkspace();
          await click(primary + ' ' + pluginTrigger);
          const expectedCount = state.compact ? plugins.length : 3;
          await waitFor(() => js(`document.querySelector(${q(popup + '[data-state="open"]')})?.querySelectorAll('button').length === ${expectedCount}`), label + ': correct plugin list length');
          window.webContents.sendInputEvent({type: 'keyDown', keyCode: 'Escape'});
          window.webContents.sendInputEvent({type: 'keyUp', keyCode: 'Escape'});
          await waitFor(() => js(`!document.querySelector(${q(popup)})`), label + ': popup dismissed');
          window.webContents.sendInputEvent({type: 'mouseMove', x: 360, y: 140});
          if (session === grouped) await checkTranslucentHeader(label);
          check(label + ': title, separator, tooltip and responsive plugin list');
          if (session === grouped) await screenshot('plugin-toolbar-' + label.replaceAll('/', '-'));
        }
      }
    }

    await js(`import('/src/state/transcriptRevealStore.ts').then(m => m.requestTranscriptTurnReveal(${q(grouped.id)}, 'toolbar-turn-2', 'assistant'))`);
    await waitFor(() => js(`(() => {
      const pane = document.querySelector(${q(primary)});
      const target = pane.querySelector('[data-transcript-turn-id="toolbar-turn-2"] [data-transcript-turn-reveal]');
      return target && target.getBoundingClientRect().top >= pane.querySelector('header').getBoundingClientRect().bottom;
    })()`), 'jumped-to content is visible below the toolbar');
    check(theme + ': transcript jump clears the translucent toolbar');

    // The docked workspace already has a pane divider beside the plugin controls.
    for (const [width, collapsed, compact] of [[1440, false, true], [1800, false, false], [1100, true, true], [1800, true, false]]) {
      await setLayout(grouped, width, collapsed, true);
      const state = await measure(pluginTrigger, true);
      assert.equal(state.docked, true, 'docked workspace divider is present');
      assert.equal(await js(`Boolean(document.querySelector(${q(divider)}))`), false, 'docked workspace has no duplicate divider');
      assert.equal(state.compact, compact, 'docked plugin group responds to conversation width');
      assert.ok(state.pluginVisible && Math.abs(state.pluginGap - 6) < 0.1 && Math.abs(state.tabsGap - 6) < 0.1,
        'docked plugins and workspace tabs leave equal gaps around the divider: ' + JSON.stringify(state));
      check(`${theme}/${width}/${collapsed ? 'closed' : 'open'}: docked toolbar`);
    }
    await setLayout(grouped, 1440, false, false);

    await js("import('/src/main.tsx').then(({router}) => router.navigate({to:'/', search:{view:'assistant'}}))");
    await waitFor(() => js("Boolean(document.querySelector('[data-assistant-title]'))"), 'assistant toolbar ready');
    for (const width of [760, 1440]) {
      for (const collapsed of [false, true]) {
        await setLayout({id: assistant.sessionID}, width, collapsed, false, false);
        const label = `${theme}/${width}/${collapsed ? 'closed' : 'open'}/assistant`;
        const state = await js(`(() => {
          const title = document.querySelector('[data-assistant-title]');
          const header = title.closest('header');
          return {left:title.getBoundingClientRect().left, shadow:getComputedStyle(header).boxShadow,
            separator:Boolean(header.querySelector(${q(divider)}))};
        })()`);
        assert.ok(Math.abs(state.left - iconLeft.get(collapsed)) < 0.5, label + ': title aligns with the other conversation headers');
        assert.equal(state.shadow, 'none', label + ': no bottom rule');
        assert.equal(state.separator, false, label + ': no separator beside an empty plugin group');
        await hoverWorkspace();
        check(label + ': title alignment, no bottom rule, workspace tooltip');
      }
    }
  }
};
