const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, click, check, screenshot, window }) => {
  const requests = [];
  const reply = Array.from({ length: 24 }, (_, index) => `Studio assistant fixture reply ${index + 1}. ` + 'Switching surfaces preserves the conversation layout and latest message. '.repeat(5)).join('\n\n');
  const provider = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    requests.push(JSON.parse(raw));
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: reply }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const q = JSON.stringify;
  const shell = '[data-studio-conversation-viewport]:not([hidden]) [data-studio-conversation-shell]';
  const input = `${shell} [data-composer-text-input]`;
  const picker = '[data-ai-session-picker][data-state="open"]';
  const trigger = '[data-ai-request-session]';
  const navigate = search => js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:${q(search)}})})()`);
  const refresh = () => js("import('/src/main.tsx').then(m=>m.router.options.context.queryClient.invalidateQueries())");
  const type = async text => {
    await js(`(()=>{const e=document.querySelector(${q(input)});e.focus();e.select()})()`);
    await window.webContents.insertText(text);
  };
  const key = async keyCode => {
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
  };
  const openPicker = async () => {
    await click(trigger);
    await waitFor(() => js(`!!document.querySelector('${picker}') && getComputedStyle(document.querySelector('${picker}')).opacity==='1'`), 'picker opens from native click');
  };
  const choose = async id => {
    await openPicker();
    await click(`${picker} [data-value="${id}"]`);
    await waitFor(() => js(`document.querySelector('${shell} [data-studio-conversation]')?.dataset.sessionId===${q(id)} && !document.querySelector('${picker}')`), 'selected canonical session');
    await waitFor(() => js(`!!document.querySelector(${q(input)})`), 'selected composer');
  };
  try {
    await api('/providers', 'POST', { id: 'studio-assistant-fixture', displayName: 'Studio fixture', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'fixture', capabilities: { tools: true }, contextWindow: 64000, limits: { maxOutputTokens: 2048 } }] });
    const ordinary = await api('/sessions', 'POST', { title: 'Ordinary Studio chat', provider: 'studio-assistant-fixture', model: 'fixture' });
    const note = await api('/studio/items', 'POST', { kind: 'page', name: 'Studio assistant fixture', body: 'A document for the assistant.\n' });
    await js("import('/src/i18n/index.ts').then(m=>m.setLocale('en'))");
    await navigate({ view: 'studio', item: note.id });
    await click(`${shell} [data-studio-conversation-toggle]`);
    assert.equal((await api('/assistant')).assistant, null, 'opening Studio never creates an assistant');
    const snapshot = await api('/assistant/open', 'POST', { locale: 'en', provider: 'studio-assistant-fixture', model: 'fixture', appearance: await js("import('/src/lib/assistantAppearance.ts').then(m=>m.DEFAULT_ASSISTANT_APPEARANCE)") });
    const assistant = snapshot.assistant;
    await refresh();
    await openPicker();
    await waitFor(() => js(`!!document.querySelector('${picker} [data-ai-session-assistant] .assistant-appearance')`), 'assistant option avatar');
    assert.equal(await js(`document.querySelector('${picker} [data-ai-session-title]').getAttribute('data-value')`), assistant.sessionID, 'assistant is first');
    await key('Escape');
    await waitFor(() => js(`!document.querySelector('${picker}')`), 'picker closed');
    await choose(assistant.sessionID);
    await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({mode:'full',expanded:'full'}))`);
    await type('Hello from Studio');
    await waitFor(() => js(`!!document.querySelector('${shell} ${trigger} .assistant-appearance')`), 'floating title avatar');
    assert.equal(await js(`document.querySelector('${shell} ${trigger}').textContent.trim()`), 'Puddy');
    assert.equal(await js(`!!document.querySelector('${shell} .pudding-composer-mascot-anchor')`), false, 'floating avatar belongs in title');
    await screenshot('studio-assistant-floating');
    await click(`${shell} button[type=submit]`);
    await waitFor(async () => (await api(`/sessions/${assistant.sessionID}/turns?limit=1`)).turns.at(-1)?.status === 'completed', 'assistant turn completed');
    assert.ok(requests.some(body => body.tools?.some(tool => tool.function.name === 'builtin_assistant_rename')), 'fixed assistant retains dedicated tools');
    check('Studio selects the fixed assistant with title avatar and assistant tools; no duplicate session');

    await click('[data-studio] [data-focus-toggle]');
    await waitFor(() => js(`!!document.querySelector('${shell}[data-inline] .pudding-composer-mascot-anchor')`), 'inline composer mascot');
    await type('Keep assistant draft');
    await js(`window.__studioAssistantInput=document.querySelector(${q(input)})`);
    // With messages loaded, native clicks on both the name and arrow must
    // reach the picker above the shell's window-drag layer.
    await openPicker();
    await screenshot('studio-assistant-inline-picker');
    await key('Escape');
    await waitFor(() => js(`!document.querySelector('${picker}')`), 'inline picker closed');
    const arrow = await js(`(()=>{const r=document.querySelector('${trigger} svg.lucide-chevron-down').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    const zoom = window.webContents.getZoomFactor();
    const point = { x: Math.round(arrow.x * zoom), y: Math.round(arrow.y * zoom) };
    window.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
    window.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
    await waitFor(() => js(`!!document.querySelector('${picker}')`), 'inline arrow opens picker');
    await key('Escape');
    await waitFor(() => js(`!document.querySelector('${picker}')`), 'inline arrow picker closed');
    assert.equal(await js(`window.__studioAssistantInput===document.querySelector(${q(input)})`), true, 'opening picker preserves composer instance');
    const geometry = await js(`(()=>{const m=document.querySelector('${shell} .pudding-composer-mascot-anchor').getBoundingClientRect(),c=document.querySelector('${shell} .pudding-composer-shell').getBoundingClientRect();return {mascot:m.toJSON(),composer:c.toJSON()}})()`);
    assert.ok(geometry.mascot.x > geometry.composer.x + geometry.composer.width / 2 && geometry.mascot.y < geometry.composer.y + 10, 'inline mascot sits at composer top right');
    await screenshot('studio-assistant-inline');
    check('inline name and arrow open picker using native clicks; mascot sits at composer top right');

    await choose(ordinary.id);
    assert.equal(await js(`!!document.querySelector('${shell} .pudding-composer-mascot-anchor')`), false, 'ordinary conversation has no mascot');
    await type('Hello ordinary chat');
    const before = requests.length;
    await click(`${shell} button[type=submit]`);
    await waitFor(async () => (await api(`/sessions/${ordinary.id}/turns?limit=1`)).turns.at(-1)?.status === 'completed', 'ordinary turn completed');
    assert.ok(requests.length > before);
    assert.ok(requests.slice(before).every(body => !body.tools?.some(tool => tool.function.name.startsWith('builtin_assistant_'))), 'ordinary Studio conversation cannot call assistant tools');
    await choose(assistant.sessionID);
    assert.equal(await js(`document.querySelector(${q(input)}).value`), 'Keep assistant draft');
    await api('/assistant', 'PUT', { expectedRevision: assistant.revision, name: '小白', userName: assistant.userName, communicationPreference: assistant.communicationPreference, appearance: assistant.appearance });
    await refresh();
    await waitFor(() => js(`document.querySelector('${trigger}')?.textContent.includes('小白')`), 'profile rename reflected');
    await api(`/sessions/${assistant.sessionID}/studio/items/${note.id}/open`, 'POST', {});
    await refresh();
    const main = '[data-assistant-page] .pudding-conversation';
    const measure = `(() => {
      const c=document.querySelector('${main}'), v=c?.querySelector('[data-transcript-viewport]');
      const avatar=c?.querySelector('.mascot-scene-v1-adapter'), art=avatar?.querySelector('.mascot-scene-scale');
      if(!v?.clientHeight || !art || !v.querySelector('[data-transcript-turn-id]')) return null;
      return {rail:c.dataset.activityRail, expectedRail:c.clientWidth>=parseFloat(getComputedStyle(c).getPropertyValue('--pudding-activity-rail-min-width'))?'wide':c.clientWidth>=parseFloat(getComputedStyle(c).getPropertyValue('--pudding-activity-rail-compact-min-width'))?'compact':'toolbar',
        column:c.querySelector('.pudding-chat-column').getBoundingClientRect().width,
        avatar:avatar.getBoundingClientRect().width, art:art.getBoundingClientRect().width,
        gap:v.scrollHeight-v.clientHeight-v.scrollTop, overflow:v.scrollHeight-v.clientHeight};
    })()`;
    await click('[data-studio-chat-toolbar] [data-studio-conversation-action="open"]');
    await waitFor(() => js("import('/src/main.tsx').then(m=>m.router.state.location.search.view==='assistant')"), 'opens canonical assistant route');
    await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceOpen(${q(assistant.sessionID)},false))`);
    await waitFor(() => js(`${measure}?.gap < 2`), 'main assistant pinned before switching');
    for (const [theme, width] of [['light',1680], ['dark',1100]]) {
      window.setContentSize(width, 1000);
      await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('${theme}'))`);
      await navigate({ view: 'studio', item: note.id });
      const frames = await js(`(async()=>{
        const {router}=await import('/src/main.tsx'); const frames=[]; let frame,timer;
        const record=()=>{timer=setTimeout(()=>{const row=${measure};if(row)frames.push(row)},0);frame=requestAnimationFrame(record)};
        record(); await router.navigate({to:'/',search:{view:'assistant'}});
        await new Promise(resolve=>setTimeout(resolve,350));cancelAnimationFrame(frame);clearTimeout(timer);return frames;
      })()`);
      assert.ok(frames.length >= 5, 'recorded painted frames after returning from Studio');
      assert.ok(frames.every(row => row.rail === row.expectedRail), `activity cards use the final width in every frame: ${JSON.stringify(frames)}`);
      assert.ok(frames.every(row => Math.abs(row.avatar-row.art)<1), `avatar is correctly scaled from its first frame: ${JSON.stringify(frames)}`);
      assert.ok(frames.every(row => row.overflow>100 && row.gap<2), `latest message stays pinned from the first frame: ${JSON.stringify(frames)}`);
      assert.ok(Math.max(...frames.map(row=>row.column))-Math.min(...frames.map(row=>row.column))<1, 'conversation column never jumps after entry');
      await screenshot(`studio-assistant-return-${theme}`);
      check(`${theme}: Studio to assistant has stable cards, avatar scale and latest-message position in every painted frame`);
    }
    await navigate({ view: 'studio', item: note.id });
    await waitFor(() => js(`document.querySelector('${shell} [data-studio-conversation]')?.dataset.sessionId===${q(assistant.sessionID)}`), 'assistant binding survives navigation');
    assert.equal((await api('/sessions')).sessions.some(session => session.id === assistant.sessionID), false, 'assistant stays out of ordinary session list');
    await api('/assistant', 'DELETE');
    await refresh();
    await waitFor(() => js(`!document.querySelector(${q(input)})`), 'deleted assistant clears Studio binding');
    assert.equal((await api('/assistant')).assistant, null, 'Studio does not recreate deleted assistant');
    check('ordinary sessions stay isolated; rename, assistant navigation, drafts and permanent deletion reconcile');
  } finally { await new Promise(resolve => provider.close(resolve)); }
};
