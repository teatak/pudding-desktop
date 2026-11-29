const assert = require('node:assert/strict');

// Source Electron/Core with disposable data and the harness's local mock model.
module.exports = async ({ api, js, waitFor, click, input, check, screenshot, window, seedWidget, nativeInput, screenPoint, sessionID, secondaryID }) => {
  const q = JSON.stringify;
  const root = '[data-studio-conversation-shell]';
  const composer = `${root} [data-composer-text-input]`;
  const navigate = search => js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${q(search)}}))`);
  const context = () => js(`import('/src/state/uiContextStore.ts').then(m=>m.getVisibleUIContext(${q(sessionID)}))`);
  const open = async item => {
    await navigate({view:'studio',item:item?.id});
    await waitFor(() => js(item ? `!!document.querySelector('${root} [data-ui-context="${item.id}"]')` : `!document.querySelector('${root} [data-ui-context]')`), 'current-window context updated');
  };
  const messages = async () => (await api(`/sessions/${sessionID}/turns`)).turns.flatMap(turn => turn.messages.filter(message => message.role === 'user'));
  const begin = async text => {
    await input(composer, text);
    await click(`${root} button[type="submit"]:not(:disabled)`);
  };
  const complete = async text => {
    let message;
    await waitFor(async () => {
      const turns = (await api(`/sessions/${sessionID}/turns`)).turns;
      const turn = turns.find(turn => turn.messages.some(message => message.role === 'user' && message.text.includes(text)));
      message = turn?.messages.find(message => message.role === 'user' && message.text.includes(text));
      return message && turn.status === 'completed';
    }, 'captured user message completed');
    await waitFor(() => js(`document.querySelector(${q(composer)}).value===''`), 'submitted draft acknowledged');
    return message;
  };
  const send = async (text, item) => {
    await begin(text);
    const message = await complete(text);
    assert.equal(message.text, text, 'implicit context never changes user text');
    const parts = message.parts.filter(part => part.type === 'ui_context');
    assert.equal(parts.length, item ? 1 : 0);
    if (item) assert.deepEqual([parts[0].id,parts[0].name,parts[0].kind], [item.id,item.name,item.kind]);
    return message;
  };
  window.setContentSize(1500, 980);
  await api('/providers','POST',{id:'mock',displayName:'Context mock',protocol:'openai-compatible',baseURL:'http://127.0.0.1:1/v1',apiKey:'local-fixture',models:[{id:'mock',contextWindow:32000,limits:{maxOutputTokens:2048}}]});
  const a = await api('/studio/items','POST',{kind:'page',name:'Context A',body:'Alpha selected paragraph.\n\nSecond paragraph.'});
  const b = await api('/studio/items','POST',{kind:'page',name:'Context B',body:'Beta context paragraph.'});
  const sheet = await api('/studio/items','POST',{kind:'sheet',name:'Context sheet',body:{columns:[{id:'name',name:'Name',type:'text'}],rows:[{id:'one',cells:{name:'Selected cell'}}]}});
  const widget = await seedWidget(sessionID,'context-widget','Context widget','Context metadata fixture');
  const widgetItem = await api(`/studio/items/${widget.itemID}`);
  await js(`(async()=>{
    const {router}=await import('/src/main.tsx');
    const {useStudioConversationStore}=await import('/src/state/studioConversationStore.ts');
    const {useAIRequestTargetStore}=await import('/src/state/aiRequestTargetStore.ts');
    useStudioConversationStore.getState().update({presentation:'inline',mode:'full',expanded:'full'});
    useAIRequestTargetStore.getState().select('studio:workspace',${q(sessionID)});
    (await import('/src/state/uiContextStore.ts')).setUIContextEnabled(true);
    await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});
    await router.options.context.queryClient.invalidateQueries({queryKey:['studio']});
  })()`);
  await open(a);
  await js(`window.__contextComposer=document.querySelector(${q(composer)})`);
  await send('Explain current Page', a);
  // Hover the shared sent-message icon, checking its actual tooltip.
  const icon = await js(`(()=>{const rows=[...document.querySelectorAll('[data-studio-conversation] [data-transcript-message-role="user"]')];const r=rows.at(-1).querySelector('span[data-slot="tooltip-trigger"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  window.webContents.sendInputEvent({type:'mouseMove',x:Math.round(icon.x),y:Math.round(icon.y)});
  await waitFor(() => js(`[...document.querySelectorAll('[role="tooltip"]')].some(e=>e.textContent.includes(${q(a.name)}))`), 'sent context tooltip');
  window.webContents.sendInputEvent({type:'mouseMove',x:700,y:500});
  check('Studio Page sends structured context and uses the shared message tooltip without exposing an internal ID');

  await click(`${root} [data-ui-context]`);
  await send('Context disabled');
  assert.equal(await js(`document.querySelector('${root} [data-ui-context]').getAttribute('aria-pressed')`),'false');
  // Add a real Page selection, then switch resources while the context toggle is off.
  const editor = `[data-page="${a.id}"] .ProseMirror`;
  await click(editor);
  await js(`(()=>{const range=document.createRange();range.selectNodeContents(document.querySelector(${q(editor)}).querySelector('p'));const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);document.dispatchEvent(new Event('selectionchange'));})()`);
  await waitFor(() => js(`!!document.querySelector('[data-studio-toolbar] [data-project-selection-action]:not(:disabled)')`), 'Page selection available');
  await click('[data-studio-toolbar] [data-project-selection-action]');
  await waitFor(() => js(`!!document.querySelector('${root} [data-studio-reference]')`), 'selection card retained');
  await open(b);
  await begin('Explain explicit selection');
  const quoted = await complete('Explain explicit selection');
  const quote = await js(`import('/src/lib/studioReferences.ts').then(m=>m.readStudioReferenceMessage(${q(quoted.text)}))`);
  assert.equal(quote.text,'Explain explicit selection');
  assert.equal(quote.references.length,1);
  assert.equal(quote.references[0].itemID,a.id);
  assert.equal(quote.references[0].selectedText,'Alpha selected paragraph.');
  assert.ok(quote.references[0].revision);
  assert.equal(quoted.parts.some(part=>part.type==='ui_context'),false);
  check('disabling current-window context leaves explicit selection cards and original Page validation intact across tab switches');

  await click(`${root} [data-ui-context]`);
  await open(sheet);
  await send('Explain current Sheet', sheet);
  await open(widgetItem);
  await send('Explain current Widget', widgetItem);
  assert.equal(await js(`document.querySelector(${q(composer)})===window.__contextComposer`),true);
  check('Page, Sheet and Widget share one composer and structured context without creating implicit reference cards');

  await open(a);
  // Hold draft saving while the user changes tabs; the in-flight request keeps A.
  await js(`(async()=>{
    const {router}=await import('/src/main.tsx');
    const {studioKeys}=await import('/src/studio/client.ts');
    const {usePageDrafts}=await import('/src/studio/page/drafts.ts');
    const base=router.options.context.queryClient.getQueryData(studioKeys.content(${q(a.id)}));
    usePageDrafts.setState({drafts:{[${q(a.id)}]:{body:'Saved current-window draft',base}}});
    const original=window.fetch;
    window.__contextSaveStarted=false;
    const gate=new Promise(resolve=>window.__releaseContextSave=resolve);
    window.__restoreContextFetch=()=>{window.fetch=original;};
    window.fetch=async(url,init)=>{
      if(init?.method==='PUT'&&String(url).endsWith('/studio/items/${a.id}/content')){window.__contextSaveStarted=true;await gate;}
      return original(url,init);
    };
  })()`);
  await begin('Snapshot before tab switch');
  await waitFor(() => js('window.__contextSaveStarted'), 'current Page save started');
  await open(b);
  await js('window.__releaseContextSave()');
  const captured = await complete('Snapshot before tab switch');
  await js('window.__restoreContextFetch()');
  assert.equal(captured.parts.find(part=>part.type==='ui_context').id,a.id);
  assert.equal((await context()).id,b.id);
  assert.equal((await api(`/studio/items/${a.id}/content`)).body,'Saved current-window draft');
  check('current Page is saved before sending; switching tabs during the save cannot retarget the submitted context');

  await open(a);
  await js(`(()=>{
    const original=window.fetch; window.__contextAttempts=[];
    window.__restoreContextFetch=()=>{window.fetch=original;};
    window.fetch=async(url,init)=>{
      if(init?.method==='POST'&&String(url).endsWith('/sessions/${sessionID}/submit')) {
        window.__contextAttempts.push(JSON.parse(init.body));
        if(window.__contextAttempts.length===1) throw new TypeError('fixture submit offline');
      }
      return original(url,init);
    };
  })()`);
  await begin('Retry captured window');
  await waitFor(() => js(`window.__contextAttempts.length===1&&!!document.querySelector('${root} button[type="submit"]:not(:disabled)')`), 'failed send retained draft');
  await open(b);
  await click(`${root} button[type="submit"]:not(:disabled)`);
  const retried = await complete('Retry captured window');
  const attempts = await js('window.__contextAttempts');
  await js('window.__restoreContextFetch()');
  assert.equal(attempts.length,2);
  assert.equal(attempts[1].clientMessageID,attempts[0].clientMessageID);
  assert.deepEqual(attempts[1].parts,attempts[0].parts);
  assert.equal(retried.parts.find(part=>part.type==='ui_context').id,a.id);
  check('failed submission keeps the same context and request identity when retried after switching pages');

  await open();
  await send('Ordinary Studio chat');
  await open(b);
  await js(`import('/src/state/aiRequestTargetStore.ts').then(m=>m.useAIRequestTargetStore.getState().select('studio:workspace',${q(secondaryID)}))`);
  await waitFor(() => js(`document.querySelector('[data-studio-conversation]').dataset.sessionId===${q(secondaryID)}`), 'other conversation selected');
  assert.equal(await context(),undefined);
  await js(`import('/src/state/aiRequestTargetStore.ts').then(m=>m.useAIRequestTargetStore.getState().select('studio:workspace',${q(sessionID)}))`);
  await waitFor(async () => (await context())?.id===b.id, 'original conversation context restored');
  await navigate({session:sessionID});
  await waitFor(async () => !(await context()), 'leaving Studio clears its context');
  await open(b);
  assert.ok((await messages()).some(message=>message.text==='Explain current Page'&&message.parts.some(part=>part.type==='ui_context'&&part.id===a.id)));
  check('closing content and changing conversations or entry points clear stale context; sent messages retain their captured objects');

  await require('./studio-header-drag.cjs')({js,click,waitFor,window,nativeInput,screenPoint,check});
  await click('[data-studio] [data-focus-toggle]');
  await waitFor(() => js(`!document.querySelector('${root}[data-inline]')`), 'floating layout');
  await send('Floating current Page', b);
  await require('./floating-motion.cjs')({js,window,check,root,name:'studio-context',reportDir:process.env.PUDDING_SMOKE_OUTPUT});
  await screenshot('studio-current-window-context');
};
