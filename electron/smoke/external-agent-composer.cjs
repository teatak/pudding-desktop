// A scripted external client exercises the desktop's native MCP endpoint in the smoke home.
const assert = require('node:assert/strict');
const createSmokeMCPClient = require('./fixtures/session-mcp-client.cjs');

module.exports = async ({ api, js, click, clickElement, input, waitFor, check, screenshot, window, home, sessionID, projectID }) => {
  const { request, call, close } = createSmokeMCPClient(home);
  const q = JSON.stringify;
  const pane = '[data-chat-pane-role="primary"]';
  const editor = pane + ' [data-composer-text-input]';
  const status = pane + ' [data-composer-editor] [role="status"]';
  const scope = '/sessions/' + sessionID;
  const navigate = async () => js(`(async () => { const {router} = await import('/src/main.tsx');
    await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});
    await router.navigate({to:'/',search:{session:${q(sessionID)}}}); })()`);
  try {
    await api(scope, 'PATCH', { approvalMode: 'ask', activeMode: 'code', modeLease: 'session' });
    await navigate();
    await waitFor(() => js(`!!document.querySelector(${q(editor)})`), 'composer ready');
    const labels = await js(`import('/src/i18n/index.ts').then(({translate:t})=>({stop:t('composer.stop'),connect:t('agent.connect'),manage:t('agent.manage'),enter:t('agent.inputInPudding')}))`);
    const stop = pane + ' button[aria-label=' + q(labels.stop) + ']';
    const mask = pane + ' button[aria-label=' + q(labels.enter) + ']';
    const agentRow = pane + ' [data-composer-agent-status]';
    const iconGeometry = () => js(`(() => {
      const icon = document.querySelector(${q(agentRow)}).querySelector('img, [data-slot="identity-icon"]');
      const {x,y,width,height} = icon.getBoundingClientRect();
      return {x,y,width,height,radius:getComputedStyle(icon).borderRadius};
    })()`);
    const formBounds = () => js(`(() => {
      const {y,height} = document.querySelector(${q(editor)}).form.getBoundingClientRect();
      return {y,height};
    })()`);
    const idle = () => waitFor(() => js(`!!document.querySelector(${q(mask)}) &&
      document.querySelector(${q(editor)})?.disabled && !document.querySelector(${q(status)})`), 'idle composer offers local input');
    async function enterLocalInput() {
      await click(mask);
      await waitFor(() => js(`!document.querySelector(${q(mask)}) && document.activeElement === document.querySelector(${q(editor)})
        && document.activeElement.disabled === false`), 'entering local input focuses the editable draft');
    }
    async function verifyAgentMenu(label) {
      await click('[data-toolbar-session-menu=' + q(sessionID) + ']');
      const item = '[data-session-menu-action="external-agents"]';
      await waitFor(() => js(`document.querySelector(${q(item)})?.textContent === ${q(label)}`), 'agent menu matches binding state');
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      await waitFor(() => js(`!document.querySelector(${q(item)})`), 'session menu closed');
    }
    await verifyAgentMenu(labels.connect);
    const draft = 'Preserve this local draft\nand this second line';
    await input(editor, draft);
    const draftBounds = await formBounds();
    await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke-client', version: '1' } });
    const { invite } = await api(scope + '/mcp-agents', 'POST', {});
    const { bindingID } = await call('pudding_connect', { invite });
    const { bindings: [agent] } = await api(scope + '/mcp-agents');
    const name = await js(`import('/src/mcp/externalAgent.ts').then(m=>m.formatExternalAgentDisplayName(${q(agent.name)},${q(agent.title)}))`);
    const linked = await js(`import('/src/i18n/index.ts').then(m=>m.translate('agent.linkedNames',{names:${q(name)}}))`);
    const icons = pane + ' button[aria-label=' + q(linked) + ']';
    await waitFor(() => js(`!!document.querySelector(${q(icons)})`), 'bound agent appears in the open header');
    await idle();
    assert.deepEqual(await formBounds(), draftBounds, 'binding preserves the multiline composer bounds');
    assert.ok(await js(`document.querySelector(${q(agentRow)}).textContent.includes(${q(name)})
      && document.querySelector(${q(mask)}).getAttribute('aria-description').includes(${q(name)})`));
    assert.ok(await js(`(() => {
      const button = document.querySelector(${q(mask)});
      const {width,height} = button.getBoundingClientRect();
      return Math.abs(width - button.offsetParent.clientWidth) < 1 && Math.abs(height - button.offsetParent.clientHeight) < 1;
    })()`), 'the entire composer can be clicked to enter local input');
    const idleIcon = await iconGeometry();
    assert.deepEqual([idleIcon.width, idleIcon.height], [28, 28]);
    await screenshot('external-agent-composer-idle');
    await verifyAgentMenu(labels.manage);
    await click(icons);
    await waitFor(() => js(`document.querySelector('[role="dialog"]')?.textContent.includes(${q(name)})`), 'header opens bound agent management');
    const rect = () => js(`(() => { const {y,height}=document.querySelector('[role="dialog"]').getBoundingClientRect(); return {y,height}; })()`);
    const folded = await rect();
    await click('[role="dialog"] button[aria-expanded="false"]');
    await waitFor(() => js(`!!document.querySelector('[role="tabpanel"][data-state="active"] code')`), 'client configuration visible');
    const expanded = await rect();
    assert.ok(expanded.height > folded.height);
    const tabs = '[role="dialog"] [role="tab"]';
    assert.equal(await js(`document.querySelectorAll(${q(tabs)}).length`), 3);
    for (const i of [1, 2, 0]) {
      const tab = `document.querySelectorAll(${q(tabs)})[${i}]`;
      await clickElement(tab);
      assert.equal(await js(`${tab}.getAttribute('aria-selected')`), 'true');
      assert.ok(await js(`[...${tab}.querySelectorAll('img,svg')].some(icon=>icon instanceof SVGElement || icon.naturalWidth > 0)`));
      const current = await rect();
      assert.deepEqual(current, expanded, 'switching clients keeps the expanded dialog in place');
    }
    check('all three client tabs display icons and keep the expanded dialog visible');
    await screenshot('external-agent-setup');
    await click('[role="dialog"] [data-slot="dialog-close"]');
    await enterLocalInput();
    assert.equal(await js(`document.querySelector(${q(editor)}).value`), draft);
    assert.deepEqual(await formBounds(), draftBounds, 'entering local input keeps the composer in place');
    const replacement = await api(scope + '/mcp-agents', 'POST', {});
    const { turnID } = await call('pudding_turn_begin', { bindingID, task: 'Check the external task controls' });
    const expected = await js(`import('/src/i18n/index.ts').then(m=>m.translate('agent.executing',{name:${q(name)}}))`);
    async function masked() {
      await waitFor(() => js(`document.querySelector(${q(status)})?.textContent===${q(expected)}
        && !!document.querySelector(${q(status)})?.querySelector('img,svg')
        && !document.querySelector(${q(mask)}) && document.querySelector(${q(editor)})?.disabled
        && document.querySelector(${q(stop)})?.disabled === false`), 'correct active agent, locked draft and original stop control');
    }
    await masked();
    assert.deepEqual(await formBounds(), draftBounds, 'external execution keeps the multiline composer in place');
    assert.deepEqual(await iconGeometry(), idleIcon, 'idle and executing show the same icon size, position and corners');
    check('idle and executing share the same 28px agent icon and position');
    const connectReplacement = { name: 'pudding_connect', arguments: { invite: replacement.invite } };
    const busy = await request('tools/call', connectReplacement);
    assert.equal(busy.isError, true);
    assert.match(busy.content[0].text, /current task/i);
    await screenshot('external-agent-composer');
    // Reopen the running conversation from its stored transcript without a fresh turn.started event.
    const reloaded = new Promise(resolve => window.webContents.once('did-finish-load', resolve));
    window.webContents.reload();
    await reloaded;
    await masked();
    const command = request('tools/call', { name: 'pudding_session_call', arguments: {
      bindingID, turnID, tool: 'builtin_command_run', arguments: { scope: 'project', command: 'echo smoke' },
    } });
    await waitFor(() => js(`!!document.querySelector('[data-main-approval] [data-approval-panel]')`), 'approval remains visible');
    await click('[data-main-approval] [role="option"]:first-of-type');
    const result = await command;
    assert.ok(!result.isError, 'approval permits the command during an external turn');
    await click(stop);
    await waitFor(async () => (await api(scope + '/turns/' + turnID)).status === 'cancelled', 'original stop cancels the MCP turn');
    await idle();
    check('live and restored external tasks show the executing agent, keep approval accessible and stop from the existing control');
    // Local drafts live in memory. Verify preservation without a page reload.
    await enterLocalInput();
    await input(editor, draft);
    const next = await call('pudding_turn_begin', { bindingID, task: 'Complete while a draft is present' });
    await masked();
    await call('pudding_turn_end', { bindingID, turnID: next.turnID, status: 'completed' });
    await idle();
    await enterLocalInput();
    assert.equal(await js(`document.querySelector(${q(editor)}).value`), draft);
    assert.deepEqual(await formBounds(), draftBounds);
    check('binding and external execution preserve composer height, and entering local input restores the draft');
    const handoff = await call('pudding_connect', connectReplacement.arguments);
    assert.notEqual(handoff.bindingID, bindingID);
    const current = await api(scope + '/mcp-agents');
    assert.equal(current.bindings.length, 1);
    assert.notEqual(current.bindings[0].id, agent.id);
    await idle();
    const stale = await request('tools/call', {name:'pudding_turn_begin', arguments:{bindingID, task:'Old chat'}});
    assert.equal(stale.isError, true);
    const fresh = await call('pudding_turn_begin', {bindingID:handoff.bindingID, task:'New chat'});
    await call('pudding_turn_end', {bindingID:handoff.bindingID, turnID:fresh.turnID, status:'completed'});
    check('handoff waits for the active task, replaces the old chat and lets the new chat run');
    await idle();
    await click(icons);
    const disconnect = await js(`import('/src/i18n/index.ts').then(m=>m.translate('agent.disconnectAgent',{name:${q(name)}}))`);
    await click('[role="dialog"] button[aria-label=' + q(disconnect) + ']');
    await click('[role="dialog"] [data-slot="dialog-close"]');
    await waitFor(() => js(`!document.querySelector(${q(mask)}) && document.querySelector(${q(editor)})?.disabled === false`), 'disconnect restores ordinary local input');
  } finally {
    close();
  }
};
