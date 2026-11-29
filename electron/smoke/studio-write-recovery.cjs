const assert = require('node:assert/strict');

// All requests reach the real daemon. Only delivery of selected replies is
// delayed/dropped; no application state, query result or write is fabricated.
module.exports = async ({api, js, waitFor, click, check, window}) => {
  await api('/providers', 'POST', {id:'write-recovery', displayName:'Write recovery fixture', protocol:'openai-compatible',
    baseURL:'http://127.0.0.1:1/v1', apiKey:'fixture', models:[{id:'fixture',contextWindow:64000,
      capabilities:{tools:true},limits:{maxOutputTokens:2048}}]});
  await js(`(async()=>{const {router}=await import('/src/main.tsx');const {useDraftStore}=await import('/src/state/draftStore.ts');useDraftStore.getState().setModel({provider:'write-recovery',model:'fixture'});await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{view:'studio'}})})()`);
  await click('[data-sheet-create]');
  await waitFor(()=>js(`!!document.querySelector('[data-native-sheet] [data-sheet-title]')`),'sheet title ready');
  const id = await js(`document.querySelector('[data-native-sheet]').dataset.nativeSheet`);
  const title = `[data-native-sheet="${id}"] [data-sheet-title]`;
  const type = async (selector, text) => {
    await js(`(()=>{const input=document.querySelector(${JSON.stringify(selector)});input.focus();input.select()})()`);
    await window.webContents.insertText(text);
  };
  await js(`(()=>{const original=window.fetch.bind(window);window.__studioWriteRecovery={original,created:[],renames:[],hold:true,loseCreation:true};
    window.fetch=async(input,init)=>{const state=window.__studioWriteRecovery,body=init?.body&&JSON.parse(init.body);
      const response=await original(input,init);
      if(init?.method==='PATCH'&&String(input).endsWith('/studio/items/${id}')&&body?.name){state.renames.push(body);if(state.hold){state.hold=false;await new Promise(resolve=>state.release=resolve);state.delivered=true;}}
      if(init?.method==='POST'&&String(input).endsWith('/sessions')){state.created.push({input:body,session:await response.clone().json()});if(state.loseCreation){state.loseCreation=false;throw new TypeError('test-only lost creation acknowledgement');}}
      return response;};})()`);
  try {
    await type(title,'First submitted');
    await js(`document.querySelector(${JSON.stringify(title)}).blur()`);
    await waitFor(()=>js(`!!window.__studioWriteRecovery.release`),'rename committed with reply held');
    await type(title,'Newer draft');
    await js(`window.__studioWriteRecovery.release()`);
    await waitFor(()=>js(`window.__studioWriteRecovery.delivered`),'rename acknowledgement delivered');
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    assert.equal(await js(`document.querySelector(${JSON.stringify(title)}).value`),'Newer draft');
    check('real sheet rename acknowledgement preserves text typed while waiting');
    await js(`document.querySelector(${JSON.stringify(title)}).blur()`);
    await waitFor(async()=>(await api(`/studio/items/${id}`)).name==='Newer draft','later title saved');
    check('later title saves with the confirmed item revision');
    const count=(await api('/sessions')).sessions.length;
    await click(`[data-native-sheet="${id}"] [data-studio-conversation-toggle]`);
    const chooseNew=async()=>{
      if (!await js(`!!document.querySelector('[data-ai-session-picker][data-state="open"]')`))
        await click(`[data-native-sheet="${id}"] [data-ai-request-session]`);
      await click('[data-ai-request-new-session]');
    };
    await chooseNew();
    await waitFor(()=>js(`window.__studioWriteRecovery.created.length===1`),'first creation committed');
    await waitFor(()=>js(`document.querySelector('[data-ai-session-picker] [role="alert"]')?.textContent.includes('lost creation acknowledgement')&&!document.querySelector('[data-ai-request-new-session]')?.disabled`),'creation error displayed');
    await chooseNew();
    await waitFor(()=>js(`window.__studioWriteRecovery.created.length===2`),'creation retried');
    await waitFor(()=>js(`import('/src/state/aiRequestTargetStore.ts').then(({useAIRequestTargetStore:s})=>s.getState().byResource['studio:${id}']===window.__studioWriteRecovery.created[0].session.id)`),'created session selected');
    const calls=await js(`window.__studioWriteRecovery.created`);
    assert.deepEqual(calls[0].input,calls[1].input);
    assert.ok(calls[0].input.clientRequestID);
    assert.equal(calls[0].session.id,calls[1].session.id);
    assert.equal((await api('/sessions')).sessions.length,count+1);
    check('lost creation reply retries the same request and binds exactly one real session');
  } finally {
    await js(`(()=>{const state=window.__studioWriteRecovery;state?.release?.();if(state)window.fetch=state.original;delete window.__studioWriteRecovery;})()`);
  }
};
