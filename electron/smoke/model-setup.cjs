const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({api, js, waitFor, click, clickElement, clickText, input, check, screenshot, window, home}) => {
  const q = JSON.stringify;
  const stage = '.pudding-draft-stage';
  const heading = stage + ' h1';
  const grid = '.pudding-draft-preset-grid';
  const addLocal = '[data-draft-action="add-local-agent"]';
  const connect = '[data-draft-action="create-agent-session"]';
  const modal = '[role="dialog"]';
  const textarea = stage + ' textarea';
  const capture = async name => {
    await js('new Promise(resolve => setTimeout(resolve, 300))');
    await screenshot(name);
  };
  const profiles = async () => (await api('/providers')).providers;
  const sessions = async () => (await api('/sessions')).sessions;
  const label = key => js("import('/src/i18n/index.ts').then(m=>m.translate(" + q(key) + "))");
  const invalidate = () => js("import('/src/main.tsx').then(({router}) => router.options.context.queryClient.invalidateQueries({queryKey:['providers']}))");
  const store = "import('/src/state/draftStore.ts')";
  const setupReady = () => waitFor(() => js('Boolean(document.querySelector(' + q(grid) + '))'), 'model configuration guide');
  assert.equal((await profiles()).length, 0, 'isolated daemon has no model configuration');
  const initialIDs = (await sessions()).map(s => s.id);
  await js("import('/src/main.tsx').then(({router}) => router.navigate({to:'/',search:{draft:'1'}}))");
  await setupReady();
  assert.equal(await js('document.querySelectorAll(' + q(stage + ' .pudding-drop-overlay, ' + stage + ' [data-user-message-id]') + ').length'), 0);
  assert.equal(await js('document.querySelector(' + q(stage) + ').hasAttribute("data-file-drop-target")'), false);

  for (const theme of ['light', 'dark']) {
    await js('window.puddingElectronTheme.setTheme(' + q(theme) + ')');
    await waitFor(() => js('document.documentElement.classList.contains("dark") === ' + (theme === 'dark')), theme);
    for (const [width, height, sideBySide] of [[1440, 900, true], [640, 800, false], [900, 640, true]]) {
      window.setContentSize(width, height);
      await waitFor(() => js('innerWidth === ' + width), 'window resized');
      const geometry = await js(`(() => {
        const title = document.querySelector(${q(heading)}).getBoundingClientRect();
        const presets = document.querySelector(${q(grid)});
        return {top:title.top, bottom:presets.getBoundingClientRect().bottom, height:innerHeight,
          overflow:document.documentElement.scrollWidth>innerWidth, count:presets.children.length};
      })()`);
      assert.ok(geometry.top >= 46 && geometry.bottom <= geometry.height);
      assert.equal(geometry.overflow, false);
      assert.ok(geometry.count > 1);
      assert.ok(await js(`(() => {
        const title = document.querySelector(${q(heading)}).getBoundingClientRect();
        const local = document.querySelector(${q(addLocal)}).getBoundingClientRect();
        const external = document.querySelector(${q(connect)}).getBoundingClientRect();
        const presets = document.querySelector(${q(grid)}).getBoundingClientRect();
        const box = document.querySelector(${q(textarea)}).closest('.pudding-chat-column').getBoundingClientRect();
        const bottomInset = parseFloat(getComputedStyle(document.documentElement).fontSize);
        const aligned = (a, b) => Math.abs(a - b) < 1;
        return presets.bottom <= box.top && box.bottom <= innerHeight &&
          aligned(innerHeight - box.bottom, bottomInset) &&
          [local, external].every(card => card.width > 0 && card.height > 0 && card.top >= title.bottom && card.bottom < presets.top) &&
          aligned(local.left, presets.left) && aligned(external.right, presets.right) && aligned(local.width, external.width) &&
          (${sideBySide}
            ? local.right < external.left && aligned(local.top, external.top) && aligned(local.bottom, external.bottom)
            : local.bottom < external.top && aligned(local.left, external.left));
      })()`), `agent cards align above the provider grid and the composer stays at the bottom (${theme}, ${width}px)`);
      await capture('model-setup-' + theme + '-' + width);
    }
  }
  check('configuration guide with editable draft and agent entry: light/dark, narrow/wide and short windows');
  for (const locale of ['en', 'zh-TW', 'zh-CN']) {
    await js("import('/src/i18n/index.ts').then(m=>m.setLocale(" + q(locale) + '))');
    const title = await label('session.create');
    await waitFor(() => js('document.querySelector(' + q(heading) + ')?.textContent === ' + q(title)), locale + ' setup title');
    const action = await label('agent.connectExternal');
    const hint = await label('agent.connectExternalHint');
    const text = await js('document.querySelector(' + q(connect) + ').innerText');
    assert.ok(text.includes(action) && text.includes(hint));
    assert.equal(await js('document.querySelector(' + q(connect) + ').getAttribute("aria-label")'), action);
  }
  window.setContentSize(1200, 820);
  await js("window.puddingElectronTheme.setTheme('light')");
  await waitFor(() => js("!document.documentElement.classList.contains('dark') && innerWidth === 1200"), 'review window');
  const enter = async (selector = textarea) => {
    await js('document.querySelector(' + q(selector) + ').focus()');
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
  };
  const closeWizard = async () => {
    await click(modal + ' [data-slot="dialog-close"]');
    await waitFor(() => js('!document.querySelector(' + q(modal) + ')'), 'wizard closed');
  };
  const draftText = '帮我整理本周的工作计划';
  const editor = '[data-chat-pane-role="primary"] [data-composer-text-input]';
  const openWizard = async () => {
    const previous = new Set((await sessions()).map(s => s.id));
    await click(connect);
    await waitFor(() => js(`!!document.querySelector(${q(modal)}) && !!document.querySelector(${q(textarea)})`), 'wizard over the new chat draft');
    assert.equal(await js('new URL(location.href).searchParams.get("session")'), null);
    assert.deepEqual(new Set((await sessions()).map(s => s.id)), previous);
    return previous;
  };
  const createdSession = async previous => {
    const created = (await sessions()).filter(s => !previous.has(s.id));
    assert.equal(created.length, 1);
    return created[0];
  };
  const enterCreatedSession = async id => {
    await closeWizard();
    await waitFor(() => js(`new URL(location.href).searchParams.get("session") === ${q(id)} && !!document.querySelector('[data-session-id="${id}"] [data-composer-text-input]')`), 'invited conversation opens with its composer');
  };
  const reopenWizard = async id => {
    await click('[data-toolbar-session-menu=' + q(id) + ']');
    await click('[data-session-menu-action="external-agents"]');
    await waitFor(() => js(`!!document.querySelector(${q(modal)})`), 'wizard in the same session');
  };
  let noModelSession;
  if (home) {
    await capture('agent-entry-without-model');
    await input(textarea, draftText);
    assert.ok(await js('document.querySelector(' + q(stage + ' button[type="submit"]') + ').disabled'));
    await enter();
    assert.deepEqual((await sessions()).map(s => s.id), initialIDs);
    await openWizard();
    await waitFor(() => js(`!!document.querySelector('${modal} [role="tablist"]')`), 'client setup ready');
    await capture('agent-wizard-without-model');
    const config = modal + ' [role="tabpanel"][data-state="active"]';
    await js('void (navigator.clipboard.writeText = async text => { window.copiedAgentConfig = text; })');
    await click(config + ' button');
    await waitFor(() => js('Boolean(window.copiedAgentConfig)'), 'client configuration copied');
    assert.equal(await js('delete navigator.clipboard.writeText; window.copiedAgentConfig'), await js('document.querySelector(' + q(config + ' code') + ').textContent'));
    await closeWizard();
    assert.deepEqual((await sessions()).map(s => s.id), initialIDs);
    assert.equal(await js('document.querySelector(' + q(textarea) + ').value'), draftText);
    check('copying MCP configuration and closing setup leaves the new draft intact without creating a session');
    const previous = await openWizard();
    await clickText(await label('agent.nextStep'), modal + ' button');
    const invite = modal + ' button[aria-label=' + q(await label('agent.invite')) + ']';
    await waitFor(() => js('document.querySelector(' + q(invite) + ')?.disabled === false'), 'one-time invite available');
    // Read the invitation as the user would paste it, keeping the system clipboard untouched.
    await js('void (navigator.clipboard.writeText = async text => { window.copiedAgentInvite = text; })');
    assert.equal((await sessions()).length, initialIDs.length);
    await click(invite);
    await waitFor(() => js('Boolean(window.copiedAgentInvite)'), 'invitation copied');
    const message = await js('delete navigator.clipboard.writeText; window.copiedAgentInvite');
    const [before, after] = (await label('agent.invitation')).split('{code}');
    assert.ok(message.startsWith(before) && message.endsWith(after));
    assert.equal((await sessions()).length, initialIDs.length + 1);
    noModelSession = await createdSession(previous);
    const {id, provider, model} = noModelSession;
    assert.equal(provider, '');
    assert.equal(model, '');
    await enterCreatedSession(id);
    await capture('agent-session-without-model');
    await input(editor, '稍后选择模型');
    assert.equal(await js(`document.querySelector(${q(editor)}).value`), '稍后选择模型');
    await reopenWizard(id);
    assert.equal((await sessions()).length, initialIDs.length + 1);
    await closeWizard();
    const agent = require('./fixtures/session-mcp-client.cjs')(home);
    try {
      await agent.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'setup-smoke', version: '1' } });
      const {bindingID} = await agent.call('pudding_connect', { invite: message.slice(before.length, message.length - after.length) });
      const {turnID} = await agent.call('pudding_turn_begin', { bindingID, task: 'Check time' });
      await agent.call('pudding_session_call', { bindingID, turnID, tool: 'builtin_time_get_current', arguments: {} });
      await agent.call('pudding_turn_end', { bindingID, turnID, summary: 'Time checked' });
      assert.equal((await api('/sessions/' + id + '/mcp-agents')).bindings.length, 1);
    } finally { agent.close(); }
    assert.equal((await profiles()).length, 0);
    await js("import('/src/main.tsx').then(({router}) => router.navigate({to:'/',search:{draft:'1'}}))");
    await setupReady();
    assert.equal(await js('document.querySelector(' + q(textarea) + ').value'), draftText);
    check('a fresh installation can invite, bind and complete an external agent turn without configuring a model');
  }

  await clickElement('Array.from(document.querySelectorAll(' + q(grid + ' button') + ')).find(el=>el.textContent.includes("DeepSeek"))');
  await waitFor(() => js('Boolean(document.querySelector("#provider-preset-api-key"))'), 'preset configuration dialog');
  await clickText('取消', modal + ' button');
  await waitFor(() => js('!document.querySelector(' + q(modal) + ')'), 'cancel preset');
  await setupReady();
  assert.equal((await profiles()).length, 0);
  await clickText('自定义', grid + ' button');
  await waitFor(() => js('Boolean(document.querySelector(' + q(modal) + '))'), 'custom configuration dialog');
  await click(modal + ' button[aria-label="关闭"]');
  await waitFor(() => js('!document.querySelector(' + q(modal) + ')'), 'cancel custom');
  check('preset and custom model setup remain available; cancellation stays on guide');

  const createPreset = async () => {
    await clickElement('Array.from(document.querySelectorAll(' + q(grid + ' button') + ')).find(el=>el.textContent.includes("DeepSeek"))');
    await waitFor(() => js('Boolean(document.querySelector("#provider-preset-api-key"))'), 'preset dialog');
    // Save locally without probing or sending any request to a model provider.
    await input('#provider-preset-api-key', 'smoke-local-only-not-a-real-key');
    await clickText('创建模型配置', modal + ' button');
    await waitFor(() => js('!document.querySelector(\'[data-slot="dialog-overlay"]\')'), 'configuration dialog finished closing');
    await waitFor(() => js('Boolean(document.querySelector(' + q(textarea) + ')) && !document.querySelector(' + q(grid) + ')'), 'composer restored after creation');
    const saved = (await profiles())[0];
    await waitFor(() => js(store + '.then(({useDraftStore})=>{const m=useDraftStore.getState().model;return m.provider===' + q(saved.id) + '&&m.model===' + q(saved.models[0].id) + ';})'), 'newly created model selected');
    return saved;
  };
  const saved = await createPreset();
  if (home) {
    assert.equal(await js('document.querySelector(' + q(textarea) + ').value'), draftText);
    await input(textarea, '');
    await capture('agent-entry-with-model');
    assert.ok(await js(`(() => {
      const title = document.querySelector(${q(heading)}).getBoundingClientRect();
      const action = document.querySelector(${q(connect)}).getBoundingClientRect();
      const box = document.querySelector(${q(textarea)}).getBoundingClientRect();
      return action.top > title.bottom && action.bottom < box.top &&
        Math.abs(action.left + action.right - title.left - title.right) < 1;
    })()`), 'configured draft shows a centered agent entry between the welcome and input');
    const previous = await openWizard();
    const invite = modal + ' button[aria-label=' + q(await label('agent.invite')) + ']';
    await waitFor(() => js('document.querySelector(' + q(invite) + ')?.disabled === false'), 'invite with model configured');
    await capture('agent-wizard-with-model');
    // A retry issues an invitation for the same persisted conversation.
    await js(`(() => {
      const original = window.fetch;
      window.fetch = (url, init) => {
        if (init?.method === 'POST' && String(url).endsWith('/mcp-agents')) {
          window.fetch = original;
          return Promise.resolve(Response.json({error:'unavailable'},{status:503}));
        }
        return original(url, init);
      };
      navigator.clipboard.writeText = async text => { window.copiedAgentInvite = text; };
      window.copiedAgentInvite = '';
    })()`);
    await click(invite);
    const retry = modal + ' button[aria-label=' + q(await label('common.retry')) + ']';
    await waitFor(() => js('!!document.querySelector(' + q(retry) + ')'), 'retry failed invitation');
    const created = await createdSession(previous);
    assert.equal(created.provider, saved.id);
    assert.equal(created.model, saved.models[0].id);
    await click(retry);
    await waitFor(() => js('Boolean(window.copiedAgentInvite)'), 'retried invitation copied');
    await js('delete navigator.clipboard.writeText');
    assert.equal((await sessions()).length, previous.size + 1);
    await enterCreatedSession(created.id);
    await capture('agent-session-with-model');
    await input(editor, '可以在这里继续对话');
    assert.equal(await js(`document.querySelector(${q(editor)}).value`), '可以在这里继续对话');
    await js("import('/src/main.tsx').then(({router}) => router.navigate({to:'/',search:{draft:'1'}}))");
    await waitFor(() => js('!!document.querySelector(' + q(textarea) + ')'), 'return to the configured composer');
    check('configured users keep the selected model, can type locally and retry an invitation in the same conversation');
  }
  const text = 'Keep this draft while configuring models.';
  await input(textarea, text);
  await waitFor(() => js(store + '.then(({useDraftStore,defaultDraftKey})=>useDraftStore.getState().drafts[defaultDraftKey]?.text===' + q(text) + ')'), 'draft stored');
  await js(store + '.then(({useDraftStore})=>useDraftStore.getState().setModel({}))');
  assert.equal(await js('Boolean(document.querySelector(' + q(grid) + '))'), false);
  assert.equal(await js('document.querySelector(' + q(textarea) + ').value'), text);
  await waitFor(() => js('document.querySelector(' + q(stage + ' button[aria-label="发送"]') + ')?.disabled'), 'unselected model disables send');
  check('configured but unselected model retains the composer and draft');

  await api('/providers/' + encodeURIComponent(saved.id), 'DELETE');
  await invalidate();
  await setupReady();
  assert.equal(await js('document.querySelector(' + q(textarea) + ').value'), text);
  assert.equal(await js(store + '.then(({useDraftStore,defaultDraftKey})=>useDraftStore.getState().drafts[defaultDraftKey].text)'), text);
  const restored = await createPreset();
  assert.equal(await js('document.querySelector(' + q(textarea) + ').value'), text);
  await waitFor(() => js('document.querySelector(' + q(stage + ' button[aria-label="发送"]') + ')?.disabled === false'), 'configured model enables sending draft');
  await capture('model-setup-composer-restored');
  check('removing the last model returns to setup; reconfiguration restores draft and selects the new model');
  if (home) {
    const provider = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: restored.models.map(({id}) => ({id, object: 'model'})) }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end('data: {"choices":[{"index":0,"delta":{"content":"收到了"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    });
    await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
    try {
      await api('/providers/' + encodeURIComponent(restored.id), 'PATCH', {baseURL: 'http://127.0.0.1:' + provider.address().port + '/v1'});
      const existing = new Set((await sessions()).map(session => session.id));
      const composerPosition = () => js(`(() => {
        const { left, right, bottom } = document.querySelector(${q(editor)}).getBoundingClientRect();
        return { left, right, bottom };
      })()`);
      const draftPosition = await composerPosition();
      await enter();
      await waitFor(async () => (await sessions()).some(session => !existing.has(session.id)), 'Enter creates chat');
      const added = (await sessions()).filter(session => !existing.has(session.id));
      assert.equal(added.length, 1);
      assert.equal(added[0].provider, restored.id);
      await waitFor(async () => (await api('/sessions/' + added[0].id + '/turns')).turns.some(turn => turn.status === 'completed' && turn.messages.some(m => m.role === 'user' && m.text === text)), 'ordinary first turn');
      await waitFor(() => js(`!!document.querySelector('[data-session-id="${added[0].id}"] [data-composer-text-input]')`), 'first conversation composer');
      assert.deepEqual(await composerPosition(), draftPosition, 'sending the first message keeps the input in place');
      check('Enter sends the retained draft in an ordinary conversation using the selected model');

      const scope = '/sessions/' + noModelSession.id;
      await js(`import('/src/main.tsx').then(({router}) => router.navigate({to:'/',search:{session:${q(noModelSession.id)}}}))`);
      const sessionSelector = '[data-session-id=' + q(noModelSession.id) + ']';
      await click(sessionSelector + ' [data-external-agent-unlock]');
      const picker = sessionSelector + ' button[aria-label=' +
        q(await label('session.model') + ': ' + await label('picker.selectModel')) + ']';
      await waitFor(() => js(`!!document.querySelector(${q(picker)})`), 'model picker in the originally model-free conversation');
      await click(picker);
      const selected = restored.models[0].id;
      await click('[data-model-option=' + q(restored.id + ':' + selected) + ']');
      await waitFor(async () => (await api(scope)).model === selected, 'model selection saved on the same conversation');
      const reply = '现在继续这段对话';
      await input(editor, reply);
      await enter(editor);
      await waitFor(async () => (await api(scope + '/turns')).turns.some(turn =>
        turn.status === 'completed' && turn.messages.some(m => m.role === 'user' && m.text === reply)), 'local turn completed after the external turn');
      assert.equal((await api(scope + '/mcp-agents')).bindings.length, 1);
      check('the previously model-free conversation keeps its binding and can send from the same composer after choosing a model');
    } finally {
      provider.closeAllConnections();
      await new Promise(resolve => provider.close(resolve));
    }
  }
};
