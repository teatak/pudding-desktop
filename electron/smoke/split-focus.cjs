const assert = require('node:assert/strict');
const path = require('node:path');

module.exports = async ({ api, js, waitFor, click, input, check, screenshot, window, sessionID, secondaryID, nativeInput, screenPoint }) => {
  assert.equal(process.execPath, path.resolve(__dirname, '../../web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
  const q = JSON.stringify;
  const roles = ['primary', 'split'];
  const ids = [sessionID, secondaryID];
  const drafts = ['上屏草稿 · keep primary', '下屏草稿 · keep split'];
  const pane = role => `[data-chat-pane-role="${role}"]`;
  const divider = '.pudding-agent-console [role="separator"][aria-orientation="horizontal"]';
  const read = () => js(`(() => {
    const roles = ${q(roles)};
    const panes = roles.map(role => document.querySelector('[data-chat-pane-role="' + role + '"]'));
    const heights = panes.map(el => el?.getBoundingClientRect().height || 0);
    const handle = document.querySelector(${q(divider)});
    const consoleWidth = document.querySelector('.pudding-agent-console').getBoundingClientRect().width;
    return {
      ids: panes.map(el => el?.querySelector('[data-session-id]')?.dataset.sessionId || null),
      drafts: panes.map(el => el?.querySelector('textarea')?.value ?? null),
      retained: panes.map((el, i) => el?.querySelector('textarea') === window.__splitFocusInputs?.[i]),
      // The 0.7.0 floating shell uses display:contents on ChatPane. Its own
      // rectangle is zero even while its retained composer is visible.
      visible: panes.map(el => Boolean(el?.querySelector('textarea')?.checkVisibility())),
      heights, ratio: heights[0] / (heights[0] + heights[1]),
      dividerEnabled: Boolean(handle && handle.getAttribute('aria-disabled') !== 'true' && handle.getBoundingClientRect().width > 0),
      consoleWidth,
      workspaceWidth: document.querySelector('.pudding-workspace-stage').getBoundingClientRect().width,
      railWidth: parseFloat(getComputedStyle(document.querySelector('.pudding-session-stage')).getPropertyValue('--shell-sidebar-width')),
    };
  })()`);
  const settled = () => waitFor(() => js(`document.querySelector('.pudding-workspace-stage')?.dataset.transition === 'idle' && !document.querySelector('[data-sidebar-animating]')`), 'workspace settled');
  const resetSplit = async () => {
    const zoom = window.webContents.getZoomFactor();
    // Changing the window from overlay to docked can still move the divider
    // after the workspace reports its new presentation.
    let target;
    await waitFor(async () => {
      const next = await js(`(() => {
        const handle = document.querySelector(${q(divider)});
        if (!handle || handle.getAttribute('aria-disabled') === 'true') return null;
        const r = handle.getBoundingClientRect();
        const x = Math.round((r.x + r.width / 2) * ${zoom});
        const y = Math.floor((r.y + r.height / 2) * ${zoom});
        return handle.contains(document.elementFromPoint(x / ${zoom}, y / ${zoom})) ? {x, y} : null;
      })()`);
      const stable = next && target?.x === next.x && target.y === next.y;
      target = next;
      return stable;
    }, 'split divider stable and clickable');
    await js(`(() => {
      const handle = document.querySelector(${q(divider)});
      window.__splitClickHit = null;
      document.addEventListener('click', event => { window.__splitClickHit = handle.contains(event.target); }, { once: true, capture: true });
    })()`);
    window.webContents.sendInputEvent({type:'mouseMove', ...target});
    for (const clickCount of [1, 2]) {
      window.webContents.sendInputEvent({type:'mouseDown',...target,button:'left',clickCount});
      window.webContents.sendInputEvent({type:'mouseUp',...target,button:'left',clickCount});
    }
    await waitFor(() => js('window.__splitClickHit !== null'), 'divider click delivered');
    assert.equal(await js('window.__splitClickHit'), true, 'first click hits the divider');
    await js('delete window.__splitClickHit');
    await waitFor(async () => Math.abs((await read()).ratio-0.5)<0.002, 'double click restores equal split');
  };

  window.setContentSize(1600, 1000);
  await api('/providers', 'POST', {
    id: 'mock', displayName: 'Split focus mock', protocol: 'openai-compatible',
    baseURL: 'http://127.0.0.1:1/v1', apiKey: 'local-fixture',
    models: [{id:'mock',contextWindow:32000,limits:{maxOutputTokens:2048}}],
  });
  await js(`(async () => {
    const {router} = await import('/src/main.tsx');
    await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});
    const {savePanelLayout} = await import('/src/lib/panelLayout.ts');
    const {layoutStorageKeys} = await import('/src/lib/layoutConstants.ts');
    savePanelLayout(layoutStorageKeys.splitRatio, {primary:60,split:40});
  })()`);
  await settled();
  await waitFor(async () => {
    const [primary, split] = (await read()).ids;
    return primary === sessionID && split === null;
  }, 'primary conversation open alone');
  await click(`[data-sidebar-session-menu="${secondaryID}"]`);
  await click('[data-session-menu-action="open-split"]');
  await waitFor(() => js(`Boolean(document.querySelector(${q(`${pane('split')} textarea`)}))`), 'split composer mounted');
  await waitFor(async () => (await read()).ids.every((id, i) => id === ids[i]), 'both conversation bindings');
  await waitFor(async () => Math.abs((await read()).ratio - 0.6) < 0.002, 'custom vertical split ratio');
  check('sidebar menu opens the chosen session below the current one at the saved ratio');
  await resetSplit();
  await js(`(async () => {
    const {router} = await import('/src/main.tsx');
    const {layoutStorageKeys} = await import('/src/lib/layoutConstants.ts');
    const saved = JSON.parse(localStorage.getItem(layoutStorageKeys.splitRatio));
    if (saved.primary !== 50 || saved.split !== 50) throw new Error('Default split ratio was not saved');
    await router.navigate({to:'/',search:{session:${q(sessionID)}}});
  })()`);
  await waitFor(() => js(`!document.querySelector(${q(pane('split'))})`), 'split closed');
  await js(`import('/src/main.tsx').then(({router}) => router.navigate({to:'/',search:{session:${q(sessionID)},split:${q(secondaryID)}}}))`);
  await waitFor(async () => (await read()).ids[1] === secondaryID && Math.abs((await read()).ratio - 0.5) < 0.002, 'reopened split keeps default ratio');
  check('normal double click restores and saves the default 1:1 ratio');
  // Set up an asymmetric layout again to detect accidental focus resets.
  await js(`import('/src/main.tsx').then(({router}) => router.navigate({to:'/',search:{session:${q(sessionID)}}}))`);
  await waitFor(() => js(`!document.querySelector(${q(pane('split'))})`), 'split closed for fixture');
  await js(`(async () => {
    const {savePanelLayout} = await import('/src/lib/panelLayout.ts');
    const {layoutStorageKeys} = await import('/src/lib/layoutConstants.ts');
    savePanelLayout(layoutStorageKeys.splitRatio, {primary:60,split:40});
    const {router} = await import('/src/main.tsx');
    await router.navigate({to:'/',search:{session:${q(sessionID)},split:${q(secondaryID)}}});
  })()`);
  await waitFor(async () => (await read()).ids[1] === secondaryID && Math.abs((await read()).ratio - 0.6) < 0.002, 'asymmetric split restored');
  for (const [index, role] of roles.entries()) {
    await waitFor(() => js(`Boolean(document.querySelector(${q(`${pane(role)} textarea`)}))`), `${role} composer`);
    await input(`${pane(role)} textarea`, drafts[index]);
  }
  await require('./focus-chrome.cjs')({ js, click, waitFor, check, window, sessionID, nativeInput, screenPoint });
  await js(`window.__splitFocusInputs = ${q(roles)}.map(role => document.querySelector('[data-chat-pane-role="' + role + '"] textarea'))`);

  for (const width of [1600, 760]) {
    window.setContentSize(width, 1000);
    for (const owner of ids) {
      await js(`import('/src/state/workspaceStore.ts').then(m => m.openWorkspaceView(${q(owner)}, 'library'))`);
      await settled();
      const before = await read();
      assert.deepEqual(before.ids, ids);
      assert.deepEqual(before.drafts, drafts);
      await click('button[aria-label="专注"]');
      await waitFor(() => js(`Boolean(document.querySelector('button[aria-label="退出专注"]'))`), 'focus enabled');
      await settled();
      if (width === 1600 && owner === sessionID) {
        await require('./floating-conversation-frame.cjs')({ js, click, waitFor, check, screenshot, window, root: '[data-focus-conversation] [data-studio-conversation-shell]', name: 'conversation' });
      }
      const focused = await read();
      assert.deepEqual(focused.ids, ids, 'focus preserves both conversation bindings');
      assert.deepEqual(focused.drafts, drafts, 'focus preserves independent drafts');
      assert.deepEqual(focused.retained, [true, true], 'focus never remounts either composer');
      assert.equal(focused.visible[ids.indexOf(owner)], true, 'workspace owner is visible in the floating conversation');
      assert.equal(focused.visible[1-ids.indexOf(owner)], false, 'other split stays mounted but hidden');
      assert.equal(focused.dividerEnabled, false, 'split divider is hidden in floating mode');
      assert.equal(focused.railWidth, before.railWidth, 'focus keeps the sidebar presentation');
      assert.equal(await js(`!!document.querySelector('[data-focus-inline]')`), false, 'only the top toolbar changes focus');
      assert.ok(await js(`document.querySelector('[data-focus-conversation] [data-studio-conversation-shell]').getBoundingClientRect().width <= 440`), 'focus uses a floating conversation');
      assert.ok(focused.workspaceWidth + focused.railWidth > width - 100, 'workspace fills the available width');
      await screenshot(`split-focus-${width}-${owner === sessionID ? 'primary' : 'secondary'}`);
      await click('button[aria-label="退出专注"]');
      await settled();
      const after = await read();
      assert.deepEqual(after.ids, ids);
      assert.deepEqual(after.drafts, drafts);
      assert.deepEqual(after.retained, [true, true]);
      assert.ok(Math.abs(after.ratio - before.ratio) < 0.002);
      assert.ok(Math.abs(after.consoleWidth - before.consoleWidth) < 2, 'normal horizontal width restored');
      assert.ok(Math.abs(after.workspaceWidth - before.workspaceWidth) < 2, 'normal workspace width restored');
      assert.equal(after.railWidth, before.railWidth, 'normal sidebar presentation restored');
      check(`${width}px / ${owner === sessionID ? 'primary' : 'secondary'} workspace focus preserves both sessions, composers, drafts and split ratio`);
    }
  }

  // Reset outside focus, then submit through each retained floating composer.
  window.setContentSize(1600, 1000);
  await waitFor(() => js(`document.querySelector(".pudding-workspace-stage").dataset.presentation!=="overlay"`), 'wide workspace restored');
  await resetSplit();
  await click('button[aria-label="专注"]');
  await settled();
  const reset = await read();
  assert.deepEqual(reset.ids, ids);
  assert.deepEqual(reset.drafts, drafts);
  assert.deepEqual(reset.retained, [true, true]);
  const waitForFrame = async mode => {
    const frame = '[data-focus-conversation] [data-studio-conversation-shell]';
    await waitFor(() => js(`document.querySelector(${q(frame)})?.dataset.mode === ${q(mode)}`), `floating composer ${mode}`);
    await js(`Promise.all(document.querySelector(${q(frame)}).getAnimations().map(a => a.finished))`);
  };
  for (const [index, role] of roles.entries()) {
    await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspacePresentation(${q(ids[index])},'focused'))`);
    await waitFor(() => js(`document.querySelector(${q(pane(role))}).querySelector('textarea').checkVisibility()`), 'active floating composer');
    await click(`${pane(role)} button[aria-label="发送"]`);
    await waitFor(async () => {
      const messages = (await api(`/sessions/${ids[index]}/messages`)).messages;
      return messages.some(message => message.role === 'user' && message.text === drafts[index]);
    }, `${role} submit targets its own session`);
    const otherMessages = (await api(`/sessions/${ids[1 - index]}/messages`)).messages;
    assert.ok(!otherMessages.some(message => message.text === drafts[index]), 'no cross-session submit');
    await waitFor(() => js(`document.querySelector(${q(`${pane(role)} textarea`)})?.value === ''`), `${role} draft clears`);
    // Compact 0.7.0 chrome hides on blur. Establish focus before clicking its
    // header, including when this source-Electron fixture is in the background.
    await click(`${pane(role)} textarea`);
    await js(`(()=>{const el=document.querySelector(${q(`${pane(role)} textarea`)});el.focus({preventScroll:true});el.dispatchEvent(new FocusEvent('focusin',{bubbles:true}))})()`);
    await waitForFrame('compact');
    await click('[data-focus-conversation] [data-studio-history-toggle]');
    await waitForFrame('full');
    await waitFor(() => js(`document.querySelector(${q(pane(role))})?.textContent.includes(${q(drafts[index])})`), `${role} expanded transcript updates`);
    await click('[data-focus-conversation] [data-studio-history-toggle]');
    await waitForFrame('compact');
  }
  await click('button[aria-label="退出专注"]');
  await settled();
  assert.ok(Math.abs((await read()).ratio-0.5)<0.002, 'reset ratio survives leaving focus');
  await screenshot('split-focus-submitted');
  check('normal double click restores 1:1; both floating composers submit to their own session');
  await js('delete window.__splitFocusInputs');
};
