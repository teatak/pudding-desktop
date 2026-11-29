const assert = require('node:assert/strict');

module.exports = async ({ api, js, waitFor, check, screenshot, window, token, home, runFile }) => {
  const ui = await require('./ui-text.cjs')(js, {"usage": "usage.contextWindow"});
  const { app, webContents } = require('electron');
  const q = JSON.stringify;
  window.show(); app.focus({ steal: true }); window.focus();
  window.webContents.focus();
  const path = require('node:path');
  const helper = path.join(home, 'macos-input');
  await runFile('xcrun', ['clang', '-fobjc-arc', '-framework', 'AppKit', '-framework', 'ApplicationServices', '-framework', 'Carbon', path.join(__dirname, 'macos-input.m'), '-o', helper]);
  await runFile(helper, ['activate', String(process.pid)]);
  await waitFor(() => window.isFocused(), 'source Electron activated');
  // Local catalog only: no model request or provider discovery is needed.
  for (const id of ['floating-one', 'floating-two']) await api('/providers', 'POST', {
    id, displayName: id, protocol: 'openai-compatible', baseURL: 'http://127.0.0.1:9/v1',
    apiKey: 'fixture-key', models: [{ id: 'deepseek-flash', displayName: 'Floating model', contextWindow: 1000000 }],
  });
  const session = await api('/sessions', 'POST', { title: 'Floating layer fixture', provider: 'floating-one', model: 'deepseek-flash' });
  let widget = await api('/studio/items', 'POST', { kind: 'widget', name: 'Floating layer widget', sourceSessionID: session.id });
  let draft = await api(`/studio/items/${widget.id}/draft`, 'POST', {});
  for (const [path, content] of Object.entries({
    'widget.json': JSON.stringify({ schemaVersion: 1, sdkVersion: '1', entry: 'src/App.tsx', sources: {}, operations: {} }),
    'src/App.tsx': 'export default function App(){return <main style={{padding:32}}><button id="guest-button" style={{width:220,height:100}}>Widget click target</button></main>}',
  })) draft = await api(`/studio/items/${widget.id}/draft/file`, 'PUT', { path, content, expectedDraftHash: draft.draftHash });
  widget = await api(`/studio/items/${widget.id}/draft/commit`, 'POST', { expectedDraftHash: draft.draftHash, clientRequestID: require('node:crypto').randomUUID() });
  assert.equal((await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(widget.id)},${q(widget.headRevision)}))`)).ok, true);
  widget = await api(`/studio/items/${widget.id}/activate`, 'POST', { expectedRevision: widget.revision, revisionHash: widget.headRevision });
  const note = await api('/studio/items', 'POST', { kind: 'page', name: 'Other canvas', body: 'Other canvas.\n' });
  const navigate = item => js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{view:'studio',item:${q(item)}}})})()`);
  // Studio now retains one explicitly selected conversation across content tabs.
  await js(`(async()=>{(await import('/src/state/aiRequestTargetStore.ts')).useAIRequestTargetStore.getState().select('studio:workspace',${q(session.id)});(await import('/src/state/studioConversationStore.ts')).useStudioConversationStore.getState().update({presentation:'floating',mode:'compact',expanded:'compact'})})()`);
  await navigate(widget.id);
  const shell = '[data-conversation-layer]:not([hidden]) [data-studio-conversation-shell]';
  const input = `${shell} [data-composer-text-input]`;
  const shield = '[data-widget-runtime][data-presentation="workspace"] [data-widget-floating-shield]';
  const popover = '[data-slot="popover-content"][data-state="open"]';
  await waitFor(() => js(`!!document.querySelector('webview[data-widget-ready="true"]')&&!!document.querySelector('${input}')`), 'widget and composer ready');
  const guestID = await js('document.querySelector(\'webview[data-widget-ready="true"]\').getWebContentsId()');
  const guest = webContents.fromId(guestID);
  await guest.executeJavaScript(`window.__fixtureEvents={pointerdown:0,pointerup:0,click:0};for(const type of Object.keys(window.__fixtureEvents))document.addEventListener(type,()=>window.__fixtureEvents[type]++,true);void 0;`);
  const events = () => guest.executeJavaScript('({...window.__fixtureEvents})');
  const frames = () => js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  const key = async keyCode => { for (const type of ['keyDown', 'keyUp']) window.webContents.sendInputEvent({ type, keyCode }); await frames(); };
  const point = selector => js(`(()=>{const r=document.querySelector(${q(selector)}).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  const native = (type, pos, extra = {}) => {
    const zoom = window.webContents.getZoomFactor();
    window.webContents.sendInputEvent({ type, x: Math.round(pos.x * zoom), y: Math.round(pos.y * zoom), ...extra });
  };
  const mouse = async pos => {
    const bounds = window.getContentBounds(), zoom = window.webContents.getZoomFactor();
    await runFile(helper, ['click', String(process.pid), String(bounds.x + pos.x * zoom), String(bounds.y + pos.y * zoom)]);
    await frames();
  };
  const click = async selector => mouse(await point(selector));
  const guestPoint = async () => {
    const r = await guest.executeJavaScript(`(()=>{const r=document.querySelector('#guest-button').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    const host = await js(`(()=>{const r=document.querySelector('webview[data-widget-ready="true"]').getBoundingClientRect();return{x:r.x,y:r.y}})()`);
    return { x: host.x + r.x, y: host.y + r.y };
  };
  const clean = () => waitFor(() => js(`!document.querySelector('${shield}')&&!document.querySelector('${popover}')&&!document.querySelector('[data-slot="dropdown-menu-content"][data-state="open"]')&&!document.querySelector('[data-slot="select-content"]')`), 'layers and shield released');
  const show = async mode => {
    await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({mode:${q(mode)},expanded:${q(mode)}}))`);
    await js(`document.querySelector('${input}').focus();document.querySelector('${input}').select()`);
    await waitFor(() => js(`document.querySelector('${shell} [data-studio-conversation-drag]').dataset.visible==='true'&&document.querySelector('${shell}').getAnimations({subtree:true}).every(a=>a.playState==='finished')`), 'header ready');
  };
  const open = async (selector, content = popover) => {
    await click(selector);
    await waitFor(() => js(`!!document.querySelector('${content}')&&!!document.querySelector('${shield}')&&getComputedStyle(document.querySelector('${content}')).opacity==='1'`), 'layer and shield visible');
    assert.equal(await js(`document.querySelectorAll('${shield}').length`), 1, 'one shield per visible widget');
    assert.equal(await js(`!!document.querySelector('[data-ai-session-picker-backdrop]')`), false, 'no legacy session mask');
  };
  const dismissOverGuest = async () => {
    const before = await events();
    await mouse(await guestPoint()); await clean();
    assert.deepEqual(await events(), before, 'dismissal sends no pointerdown, pointerup or click to the guest');
    assert.equal(await js(`document.activeElement===document.querySelector('${input}')`), false, 'outside dismissal does not steal composer focus');
    await mouse(await guestPoint());
    await waitFor(async () => (await events()).click === before.click + 1, 'next click reaches widget normally');
  };
  // OS input must cross the host/guest boundary. sendInputEvent on the host alone
  // can bypass the guest hit test and would make a no-click-through test vacuous.
  await mouse(await guestPoint());
  await waitFor(async () => (await events()).click === 1, 'native widget click baseline');
  for (const mode of ['compact', 'full']) {
    await show(mode);
    await open(`${shell} button${ui.aria.usage}`);
    await dismissOverGuest();
    check(`${mode}: context usage closes over WebView without click-through; next click works`);
    await show(mode);
    await open(`${shell} .pudding-composer-model-picker`);
    await waitFor(() => js(`!!document.querySelector('.pudding-effort-track')`), 'reasoning slider ready');
    const track = await js(`(()=>{const r=document.querySelector('.pudding-effort-track').getBoundingClientRect();return{x:r.x+16,y:r.y+r.height/2,end:r.right-16}})()`);
    native('mouseMove', track); native('mouseDown', track, { button: 'left', clickCount: 1 });
    for (let i = 1; i <= 5; i++) { native('mouseMove', { x: track.x + (track.end - track.x) * i / 5, y: track.y }); await frames(); }
    native('mouseUp', { x: track.end, y: track.y }, { button: 'left', clickCount: 1 });
    await waitFor(async () => (await api(`/sessions/${session.id}`)).reasoningEffort === 'max', 'slider drag committed');
    assert.equal(await js(`!!document.querySelector('${popover}')&&!!document.querySelector('${shield}')`), true, 'slider stays open while dragging');
    await dismissOverGuest();
    check(`${mode}: reasoning slider remains interactive and closes without click-through`);
    await show(mode);
    await open(`${shell} [data-ai-request-session]`, '[data-ai-session-picker][data-state="open"]');
    await dismissOverGuest();
    check(`${mode}: session picker uses the shared widget shield`);
    await show(mode);
    await js(`document.querySelector('${input}').focus();document.querySelector('${input}').select()`);
    await window.webContents.insertText('@');
    await waitFor(() => js(`!!document.querySelector('[data-composer-suggestions][data-state="open"]')&&!!document.querySelector('${shield}')`), 'mention menu shield');
    await dismissOverGuest();
    assert.equal(await js(`document.querySelector('${input}').value`), '@', 'dismissal preserves draft');
    await js(`document.querySelector('${input}').focus();document.querySelector('${input}').select()`);
    await window.webContents.insertText('/ren');
    await waitFor(() => js(`!!document.querySelector('[data-composer-suggestions][data-state="open"]')&&!!document.querySelector('${shield}')`), 'slash menu shield');
    await dismissOverGuest();
    assert.equal(await js(`document.querySelector('${input}').value`), '/ren');
    await js(`document.querySelector('${input}').focus();document.querySelector('${input}').select()`);
    await window.webContents.insertText('Saved floating draft');
    check(`${mode}: @ and / dismiss over the widget and preserve drafts`);
  }
  await js(`import('/test/fixtures/floating-layers.tsx').then(m=>{window.__floatingFixture=m.mountFloatingLayersFixture()})`);
  await waitFor(() => js(`!!document.querySelector('[data-fixture-select]')`), 'extra floating primitives mounted');
  await open('[data-fixture-select]', '[data-slot="select-content"]');
  await dismissOverGuest();
  await open('[data-fixture-dropdown]', '[data-slot="dropdown-menu-content"][data-state="open"]');
  await dismissOverGuest();
  await open('[data-fixture-select]', '[data-slot="select-content"]');
  await js(`window.__floatingFixture.active(false)`); await clean();
  await js(`window.__floatingFixture.active(true)`);
  assert.equal(await js(`!!document.querySelector('[data-slot="select-content"]')`), false);
  await open('[data-fixture-select]', '[data-slot="select-content"]');
  await js(`window.__floatingFixture.unmount()`); await clean();
  check('Select and modal dropdown share the shield; inactive scopes and unmounts release it');
  await js(`import('/src/state/sessionDraftStore.ts').then(m=>{const s=m.useSessionDraftStore.getState();s.setAttachments(${q(session.id)},[{id:'fixture-attachment',name:'fixture.txt',size:10,status:'uploaded',attachment:{id:'fixture-attachment',type:'attachment',name:'fixture.txt',size:10,mime:'text/plain',url:''}}]);s.setStudioReferences(${q(session.id)},[{id:'fixture-quote',kind:'widget',itemID:${q(widget.id)},name:'Fixture',revision:${q(widget.headRevision)},selectedText:'Quoted widget content'}])})`);
  const draftSnapshot = () => js(`import('/src/state/sessionDraftStore.ts').then(m=>{const d=m.useSessionDraftStore.getState().drafts[${q(session.id)}];return {text:d.text,attachments:d.attachments,studioReferences:d.studioReferences}})`);
  const savedDraft = await draftSnapshot();
  await show('full');
  await open(`${shell} .pudding-composer-model-picker`);
  await click('[data-model-catalog-open]');
  await waitFor(() => js(`!!document.querySelector('[data-model-profile-trigger]')`), 'model catalog');
  await click('[data-model-profile-trigger]');
  await waitFor(() => js(`!!document.querySelector('.pudding-model-profile-menu[data-state="open"]')`), 'nested provider menu');
  await key('Escape');
  await waitFor(() => js(`!document.querySelector('.pudding-model-profile-menu')`), 'nested provider menu closed');
  assert.equal(await js(`!!document.querySelector('${popover}')&&!!document.querySelector('${shield}')`), true, 'closing nested menu retains parent shield');
  await click('[data-model-profile-trigger]');
  await waitFor(() => js(`!!document.querySelector('.pudding-model-profile-menu[data-state="open"]')`), 'nested provider menu reopened');
  await dismissOverGuest();
  check('nested provider menu shares one shield, retains it for the parent and dismisses without click-through');
  await show('compact');
  await open(`${shell} button${ui.aria.usage}`);
  const before = await events(), pos = await guestPoint();
  native('mouseMove', pos); native('mouseDown', pos, { button: 'left', clickCount: 1 }); await frames();
  await key('Escape');
  assert.equal(await js(`!!document.querySelector('${shield}')`), true, 'shield survives menu closure while pointer is held');
  native('mouseUp', pos, { button: 'left', clickCount: 1 }); await clean();
  assert.deepEqual(await events(), before, 'pointerup cannot leak after menu closure');
  check('shield survives the entire pointer gesture and releases after mouseup');
  await show('compact'); await open(`${shell} .pudding-composer-model-picker`);
  await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({mode:'docked'}))`);
  await clean(); await show('compact');
  assert.equal(await js(`!!document.querySelector('${popover}')`), false, 'reopening the panel does not resurrect hidden menus');
  assert.equal(await js(`document.querySelector('${input}').value`), 'Saved floating draft');
  check('docking closes layers, releases shields and preserves the composer draft');
  await open(`${shell} button${ui.aria.usage}`);
  await navigate(note.id); await clean();
  await navigate(widget.id); await show('compact');
  assert.equal(await js(`!!document.querySelector('${popover}')`), false, 'switching away and back does not resurrect layers');
  await open(`${shell} .pudding-composer-model-picker`);
  window.blur(); await clean();
  window.focus(); await waitFor(() => window.isFocused(), 'test window refocused');
  await mouse(await guestPoint());
  assert.deepEqual(await draftSnapshot(), savedDraft, 'draft, attachments and references survive the entire lifecycle');
  await screenshot('floating-layers-released');
  check('canvas switching and native window deactivation release all shields');

  const otherSession = await api('/sessions', 'POST', { title: 'Other floating owner', provider: 'floating-one', model: 'deepseek-flash' });
  const route = search => js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${q(search)}}))`);
  const openVisibleModel = async () => {
    await js(`document.querySelectorAll('[data-lifecycle-trigger]').forEach(e=>e.removeAttribute('data-lifecycle-trigger'));[...document.querySelectorAll('.pudding-composer-model-picker')].find(e=>e.checkVisibility({checkVisibilityCSS:true}))?.setAttribute('data-lifecycle-trigger','')`);
    await click('[data-lifecycle-trigger]');
    await waitFor(() => js(`!!document.querySelector('${popover}')`), 'visible owner model menu');
  };
  const transition = async (selector, action, label) => {
    await waitFor(() => js(`document.querySelector(${q(selector)})?.getAnimations().every(a=>a.playState==='finished')`), 'menu settled');
    await js(`(()=>{const node=document.querySelector(${q(selector)}),before=node.getBoundingClientRect().toJSON(),samples=[];window.__layerTrace={node,before,samples};window.__layerTraceDone=new Promise(resolve=>{const start=performance.now();function sample(){if(node.checkVisibility({checkVisibilityCSS:true,checkOpacity:true}))samples.push(node.getBoundingClientRect().toJSON());if(performance.now()-start>400)resolve();else requestAnimationFrame(sample)}requestAnimationFrame(sample)});})()`);
    await action();
    const trace = await js(`window.__layerTraceDone.then(()=>{const {node,before,samples}=window.__layerTrace;return{before,samples,visible:node.checkVisibility({checkVisibilityCSS:true,checkOpacity:true})}})`);
    assert.equal(trace.visible, false, label + ': old layer is gone');
    assert.ok(trace.samples.every(r=>Math.abs(r.x-trace.before.x)<24&&Math.abs(r.y-trace.before.y)<24), label + ': no jump during closure');
    await js('delete window.__layerTrace;delete window.__layerTraceDone');
  };
  await route({session: session.id});
  await waitFor(() => js(`!!document.querySelector('[data-session-id="${session.id}"] [data-composer-text-input]')`), 'ordinary conversation');
  await openVisibleModel();
  await transition(popover, () => route({session: otherSession.id}), 'conversation switch');
  await route({session: session.id}); await frames();
  assert.equal(await js(`!!document.querySelector('${popover}')`), false, 'returning to the conversation does not reopen its menu');
  await openVisibleModel();
  await transition(popover, () => navigate(widget.id), 'enter Studio');
  await show('compact'); await openVisibleModel();
  await transition(popover, () => route({session: session.id}), 'leave Studio');
  check('conversation and Studio route changes dismiss old menus without flashes or resurrection');

  await js(`import('/src/state/filePreviewStore.ts').then(m=>m.openFilePreview({sessionID:${q(session.id)},path:'floating-fixture.txt',content:'Workspace floating fixture',source:'read',lineStart:1,lineStep:1,truncated:false}))`);
  // File snapshots live in the project's editor tab strip, below workspace tabs.
  const tab = '[data-floating-fixture-tab]';
  await waitFor(() => js(`(()=>{const tab=[...document.querySelectorAll('.pudding-workspace-tab-select')].find(e=>e.textContent==='floating-fixture.txt'&&e.checkVisibility({checkVisibilityCSS:true}));tab?.setAttribute('data-floating-fixture-tab','');return !!tab})()`), 'workspace fixture tab');
  const contextMenu = '[data-slot="context-menu-content"][data-state="open"]';
  const openTabMenu = async () => {
    await waitFor(() => js(`new Promise(resolve=>{const tab=document.querySelector(${q(tab)});if(!tab)return resolve(false);const before=tab.getBoundingClientRect();requestAnimationFrame(()=>requestAnimationFrame(()=>{const r=tab.getBoundingClientRect();resolve(r.width>20&&Math.abs(r.x-before.x)<0.1&&Math.abs(r.width-before.width)<0.1&&tab.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))) }))})`), 'workspace tab expansion settled');
    const pos = await point(tab);
    native('mouseMove', pos); native('mouseDown', pos, { button: 'right', clickCount: 1 }); native('mouseUp', pos, { button: 'right', clickCount: 1 });
    await waitFor(() => js(`!!document.querySelector('${contextMenu}')`), 'workspace native context menu');
  };
  await openTabMenu();
  await transition(contextMenu, () => js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceOpen(${q(session.id)},false))`), 'collapse workspace');
  await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceOpen(${q(session.id)},true))`); await frames();
  assert.equal(await js(`!!document.querySelector('${contextMenu}')`), false, 'expanding the workspace does not restore its context menu');
  await openTabMenu();
  await transition(contextMenu, () => navigate(widget.id), 'move retained workspace to Studio');
  await route({session: session.id}); await frames();
  assert.equal(await js(`!!document.querySelector('${contextMenu}')`), false);
  assert.deepEqual(await draftSnapshot(), savedDraft, 'navigation and workspace collapse retain the draft, attachments and references');
  check('workspace collapse and retained workspace moves dismiss context menus without losing drafts');
  assert.equal((await api(`/sessions/${session.id}/messages`)).messages.length, 0, 'no model submissions');
};
