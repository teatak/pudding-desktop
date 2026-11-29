const assert = require('node:assert/strict');

module.exports = async ({ api, js, waitFor, check, screenshot, window, shell, click, openPicker, resourceKey }) => {
  const q = JSON.stringify;
  const input = `${shell} [data-composer-text-input]`;
  const activeID = () => js(`document.querySelector('${shell} [data-studio-conversation]').dataset.sessionId || ''`);
  const previous = await activeID();
  const previousMode = await js(`document.querySelector('${shell}').dataset.mode`);
  await api('/providers', 'POST', { id: 'lifecycle', displayName: 'Lifecycle fixture', protocol: 'openai-compatible', baseURL: 'http://127.0.0.1:9/v1', apiKey: 'fixture', models: [{id:'fixture'}] });
  await js(`import('/src/main.tsx').then(m=>m.router.options.context.queryClient.invalidateQueries({queryKey:['providers']}))`);
  const target = await api('/sessions', 'POST', { title: 'Lifecycle target', provider: 'lifecycle', model: 'fixture' });
  const refresh = () => js(`import('/src/main.tsx').then(m=>m.router.options.context.queryClient.invalidateQueries({queryKey:['sessions'],exact:true}))`);
  const select = async (id, title) => {
    await refresh();
    await openPicker();
    await window.webContents.insertText(title);
    const row = `[data-ai-session-title=${q(title)}]`;
    await waitFor(() => js(`!!document.querySelector(${q(row)})`), 'lifecycle conversation available');
    await click(row);
    await waitFor(() => js(`!document.querySelector('[data-ai-session-picker]')&&document.activeElement===document.querySelector('${input}')`), 'lifecycle selected and focused');
    assert.equal(await activeID(), id);
  };
  const unselected = async () => {
    await waitFor(async () => await activeID() === '' && await js(`!document.querySelector('${input}')`), 'archived conversation unselected');
    assert.equal(await js(`document.querySelector('${shell} [data-ai-request-session]').textContent.includes('选择')`), true);
    assert.equal(await js(`document.querySelector('${shell} [role=alert]')`), null, 'no error row below the input');
    assert.equal(await js(`JSON.parse(localStorage.getItem('pudding.aiRequestTargets'))[${q(resourceKey)}]`), '');
  };
  await select(target.id, target.title);
  await window.webContents.insertText('Session lifecycle draft');
  await js(`(()=>{const e=document.querySelector('${shell} input[type=file]'),d=new DataTransfer();d.items.add(new File(['keep attachment'],'lifecycle.txt',{type:'text/plain'}));e.files=d.files;e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await waitFor(() => js(`!!document.querySelector('${shell} [data-attachment-status=uploaded]')`), 'lifecycle attachment uploaded');
  await api(`/sessions/${target.id}/archive`, 'POST');
  await refresh();
  await unselected();
  await openPicker();
  assert.equal(await js(`!!document.querySelector('[data-ai-session-title="Lifecycle target"]')`), false, 'archived target absent from options');
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await waitFor(() => js(`!document.querySelector('[data-ai-session-picker]')`), 'lifecycle picker closed');
  await api(`/sessions/${target.id}/restore`, 'POST');
  await refresh();
  await unselected();
  await select(target.id, target.title);
  check('external archive clears the selected target without fallback; restore requires explicit selection');

  await js(`document.querySelector('${input}').focus();document.querySelector('${input}').select()`);
  await window.webContents.insertText('Ordinary failure draft');
  await waitFor(() => js(`document.querySelector('${input}').value==='Ordinary failure draft'`), 'ordinary send failure draft ready');

  // An ordinary send failure must never add a footer or resize the window.
  await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({mode:'compact',expanded:'compact'}))`);
  await waitFor(() => js(`document.querySelector('${shell}').dataset.mode==='compact'`), 'compact failure fixture');
  await js(`document.querySelector('${input}').focus()`);
  await waitFor(() => js(`document.querySelector('${shell} [data-studio-conversation-drag]').dataset.visible==='true'&&document.querySelector('${shell}').getAnimations({subtree:true}).every(a=>a.playState==='finished')&&!document.querySelector('${shell} button[type=submit]').disabled`), 'compact input layout settled');
  await js(`(()=>{const original=window.fetch;window.__lifecycleRestore=()=>{window.fetch=original};window.__lifecycleFailed=false;window.fetch=async(...args)=>{if(new URL(String(args[0]),location.href).pathname.endsWith('/submit')){window.__lifecycleFailed=true;return Response.json({error:'fixture_submit_failed',detail:'Unable to send. Please retry.'},{status:503})}return original(...args)}})()`);
  const height = await js(`document.querySelector('${shell}').getBoundingClientRect().height`);
  try {
    await click(`${shell} button[type=submit]`);
    await waitFor(() => js(`window.__lifecycleFailed&&!!document.querySelector('[data-sonner-toast][data-type=error]')`), 'failure toast shown');
    await waitFor(() => js(`!document.querySelector('${shell} button[type=submit]').disabled`), 'failed submit settled');
    // Sending temporarily disables the focused button; compact mode may hide
    // its focus-only header. Compare like-for-like focused layouts.
    await js(`document.querySelector('${input}').focus()`);
    await waitFor(() => js(`document.querySelector('${shell} [data-studio-conversation-drag]').dataset.visible==='true'&&document.querySelector('${shell}').getAnimations({subtree:true}).every(a=>a.playState==='finished')`), 'failure input layout settled');
    assert.equal(await activeID(), target.id);
    assert.equal(await js(`document.querySelector('${input}').value`), 'Ordinary failure draft');
    assert.ok(Math.abs(await js(`document.querySelector('${shell}').getBoundingClientRect().height`) - height) < 1, 'error leaves floating height unchanged');
    assert.equal(await js(`document.querySelector('${shell} [role=alert]')`), null);
    assert.equal(await js(`document.querySelector('[data-sonner-toast][data-type=error]').closest('[data-sonner-toaster]').dataset.yPosition`), 'top');
    await screenshot('studio-submit-failure-toast');
  } finally { await js('window.__lifecycleRestore()'); }
  check('send failures use a top toast, preserve drafts, and leave the floating layout unchanged');

  // Real daemon archive exactly between clicking Send and accepting the request.
  // No model call is made; /submit returns its real not_found response.
  await js(`(()=>{const original=window.fetch;window.__lifecycleRestore=()=>{window.fetch=original};window.fetch=async(...args)=>{const p=new URL(String(args[0]),location.href).pathname;if(p===${q(`/sessions/${target.id}/submit`)}){const r=await original(String(args[0]).replace(/submit$/, 'archive'),{method:'POST',headers:args[1].headers});if(!r.ok)throw Error('archive fixture failed')}return original(...args)}})()`);
  try {
    await click(`${shell} button[type=submit]`);
    await unselected();
    await waitFor(() => js(`!![...document.querySelectorAll('[data-sonner-toast]')].find(e=>e.textContent.includes('重新选择'))`), 'localized unavailable toast');
    assert.equal(await js(`document.querySelector('${shell}').textContent.includes('not_found')`), false);
    await screenshot('studio-archived-target');
  } finally { await js('window.__lifecycleRestore()'); }
  await api(`/sessions/${target.id}/restore`, 'POST');
  assert.equal((await api(`/sessions/${target.id}/messages`)).messages.length, 0, 'failed send never invokes a model');
  await select(previous, (await api(`/sessions/${previous}`)).title);
  await api('/providers/lifecycle', 'DELETE');
  await js(`import('/src/main.tsx').then(m=>m.router.options.context.queryClient.invalidateQueries({queryKey:['providers']}))`);
  await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({mode:${q(previousMode)},expanded:${q(previousMode)}}))`);
  await js(`document.querySelector('${input}').focus()`);
  await waitFor(() => js(`document.querySelector('${shell}').getAnimations({subtree:true}).every(a=>a.playState==='finished')`), 'restored original floating size');
  check('archive during send clears the target and hides backend codes');
};

// Real daemon events and retained React/DOM state across application routes.
// Run with PUDDING_SMOKE_SCENARIO=studio-workspace PUDDING_SMOKE_STUDIO_RETENTION=1.
module.exports.retention = async ({ api, js, waitFor, click, input, check, window, secondaryID }) => {
  const q = JSON.stringify;
  const navigate = search => js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${q(search)}}))`);
  const studio = '[data-studio-conversation]';
  const composer = `${studio} [data-composer-text-input]`;
  const transcript = `${studio} [data-transcript-viewport]`;
  await api('/providers','POST',{id:'mock',displayName:'Retention mock',protocol:'openai-compatible',baseURL:'http://127.0.0.1:1/v1',apiKey:'local-fixture',models:[{id:'mock',contextWindow:32000,limits:{maxOutputTokens:2048}}]});
  const target = await api('/sessions','POST',{title:'Retained Studio conversation',provider:'mock',model:'mock'});
  await api(`/sessions/${target.id}/submit`,'POST',{clientMessageID:'retention-history',parts:[{type:'text',text:'Retained reading fixture.\n\n'.repeat(30)}]});
  await waitFor(async()=>(await api(`/sessions/${target.id}/turns`)).turns.some(turn=>turn.clientMessageID==='retention-history' && turn.status==='completed'),'seed reading history');
  const page = await api('/studio/items','POST',{kind:'page',name:'Retention document',body:'# Retained conversation'});
  const eventsPath = `/sessions/${target.id}/events`;
  window.setContentSize(1440, 920);
  await navigate({session:secondaryID});
  await js(`(async()=>{
    const NativeEventSource=window.EventSource,live=new Set();
    window.__retentionEvents={live,maximum:0};
    window.__restoreRetentionEvents=()=>{window.EventSource=NativeEventSource;delete window.__retentionEvents;delete window.__restoreRetentionEvents};
    window.EventSource=class extends NativeEventSource {
      constructor(url,options){super(url,options);if(new URL(url,location.href).pathname===${q(eventsPath)}){live.add(this);window.__retentionEvents.maximum=Math.max(window.__retentionEvents.maximum,live.size)}}
      close(){live.delete(this);super.close()}
    };
    const {router}=await import('/src/main.tsx');
    await Promise.all(['studio','providers','sessions'].map(key=>router.options.context.queryClient.invalidateQueries({queryKey:[key]})));
    (await import('/src/state/studioConversationStore.ts')).useStudioConversationStore.getState().update({presentation:'inline',mode:'full',expanded:'full'});
    (await import('/src/state/aiRequestTargetStore.ts')).useAIRequestTargetStore.getState().select('studio:workspace',${q(target.id)});
  })()`);
  try {
    await navigate({view:'studio',item:page.id});
    await waitFor(()=>js(`document.querySelector(${q(composer)})?.checkVisibility() && !!document.querySelector(${q(transcript)})`),'Studio conversation mounted');
    await click(`${studio} [data-transcript-message-role="user"] button[aria-expanded="false"]`);
    await waitFor(()=>js(`(()=>{const v=document.querySelector(${q(transcript)});return v.scrollHeight>v.clientHeight+500})()`),'expanded history is scrollable');
    await input(composer, 'Retained draft and selection');
    await js(`window.__retainedInput=document.querySelector(${q(composer)});window.__retainedTranscript=document.querySelector(${q(transcript)});window.__retainedInput.setSelectionRange(3,10)`);
    // Ordinary chat and Studio point at exactly the same target in both layouts.
    for (const presentation of ['inline', 'floating', 'inline', 'floating', 'inline', 'floating']) {
      await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({presentation:${q(presentation)}}))`);
      await js(`new Promise(resolve=>setTimeout(resolve,150))`);
      await js(`window.__retainedTranscript.dispatchEvent(new Event('transcript:detach-follow'));window.__retainedTranscript.scrollTop=320`);
      await waitFor(()=>js(`Math.abs(window.__retainedTranscript.scrollTop-320)<1`),'reading position before leaving Studio');
      await js(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
      await navigate({session:target.id});
      await waitFor(()=>js(`!![...document.querySelectorAll('[data-composer-text-input]')].find(e=>e.checkVisibility())`),'main conversation visible');
      assert.equal(await js(`document.querySelector(${q(composer)})===window.__retainedInput && document.querySelector(${q(transcript)})===window.__retainedTranscript`),true,'hidden Studio keeps its input and transcript instance');
      assert.equal(await js(`window.__retainedInput.checkVisibility()`),false,'retained Studio input stays hidden');
      assert.deepEqual(await js(`[window.__retainedInput.selectionStart,window.__retainedInput.selectionEnd]`),[3,10]);
      assert.equal(await js(`window.__retentionEvents.live.size`),1,'one event stream when both surfaces use the same session');
      assert.equal(await js(`[...document.querySelectorAll('[data-composer-text-input]')].filter(e=>e.checkVisibility()).length`),1,'one visible composer');
      // Let the hidden viewport's ResizeObserver run before returning. Keeping
      // a DOM instance alone is insufficient if its virtual rows were cleared.
      await js('new Promise(resolve=>setTimeout(resolve,100))');
      const frames=await js(`(async()=>{
        const {router}=await import('/src/main.tsx');
        const frames=[],deadline=performance.now()+5000;
        let started;
        const recording=new Promise(resolve=>{
          function sample(now){
            if(window.__retainedInput.checkVisibility()) {
              started ??= now;
              const viewport=window.__retainedTranscript,rect=viewport.getBoundingClientRect();
              const walker=document.createTreeWalker(viewport,NodeFilter.SHOW_TEXT),range=document.createRange();
              let textVisible=false;
              while(walker.nextNode()) {
                if(!walker.currentNode.textContent.trim())continue;
                range.selectNodeContents(walker.currentNode);
                if([...range.getClientRects()].some(r=>r.height>0 && r.width>0 && r.bottom>rect.top && r.top<rect.bottom && r.right>rect.left && r.left<rect.right)){textVisible=true;break;}
              }
              frames.push({textVisible,rows:viewport.querySelectorAll('[role="listitem"]').length,height:rect.height,scroll:viewport.scrollTop});
            }
            if(now>=deadline || started!==undefined && now-started>250)resolve(frames);else requestAnimationFrame(sample);
          }
          requestAnimationFrame(sample);
        });
        await router.navigate({to:'/',search:{view:'studio',item:${q(page.id)}}});
        return recording;
      })()`);
      assert.ok(frames.length>1, 'sampled visible Studio frames');
      assert.ok(frames.every(frame=>frame.textVisible && frame.rows>0),`${presentation}: conversation text is visible from the first frame: ${JSON.stringify(frames)}`);
      assert.ok(frames.every(frame=>Math.abs(frame.scroll-320)<1),`${presentation}: hidden conversation retains its reading position: ${JSON.stringify(frames)}`);
      await waitFor(()=>js(`window.__retainedInput.checkVisibility()`),'same Studio input shown again');
      assert.equal(await js(`document.querySelector(${q(transcript)})===window.__retainedTranscript`),true);
      assert.equal(await js(`window.__retainedInput.value`),'Retained draft and selection');
    }
    check('six inline/floating switches show text from the first frame and retain reading position, input and selection; shared sessions use one event stream');

    // Send once from normal chat while the same Studio conversation is hidden.
    await navigate({session:target.id});
    const mainInput = '[data-chat-pane-role="primary"] [data-composer-text-input]';
    await waitFor(()=>js(`document.querySelector(${q(mainInput)})?.checkVisibility()`),'normal chat input');
    const message = 'Background retained output ' + 'stream '.repeat(100);
    await input(mainInput, message);
    await waitFor(()=>js(`window.__retainedInput.value===${q(message)}`),'both surfaces share the draft');
    await click('[data-chat-pane-role="primary"] button[type="submit"]:not(:disabled)');
    await waitFor(async()=>(await api(`/sessions/${target.id}`)).running,'real mock turn started');
    await navigate({session:secondaryID});
    await waitFor(()=>js(`import('/src/state/overlayStore.ts').then(m=>Object.values(m.useOverlayStore.getState().assistants).some(a=>a.sessionID===${q(target.id)} && a.text.includes('stream stream stream')))`),'hidden Studio receives streaming output');
    await waitFor(()=>js(`import('/src/state/overlayStore.ts').then(m=>m.useOverlayStore.getState().completedSessions[${q(target.id)}]===true)`),'hidden completion remains unread');
    assert.equal(await js(`import('/src/state/conversationReadStore.ts').then(m=>Object.values(m.useConversationReadStore.getState().sessions).includes(${q(target.id)}))`),false,'hidden Studio is not a reading surface');
    const turns = (await api(`/sessions/${target.id}/turns`)).turns;
    const submitted = turns.filter(turn=>turn.messages.some(entry=>entry.role==='user' && entry.text===message.trim()));
    assert.equal(turns.length,2,'one click creates exactly one additional turn');
    assert.equal(submitted.length,1);
    assert.equal(submitted[0].status,'completed');
    await navigate({view:'studio',item:page.id});
    await waitFor(()=>js(`document.querySelector(${q(studio)}).textContent.includes('stream stream stream')`),'completed response displayed on return');
    assert.equal(await js(`document.querySelector(${q(composer)})===window.__retainedInput && document.querySelector(${q(transcript)})===window.__retainedTranscript`),true);
    assert.equal(await js(`window.__retainedInput.value`),'','submitted draft clears in both surfaces');
    assert.equal(await js('window.__retentionEvents.maximum'),1,'no duplicate live target streams during navigation');
    check('same-session submission sends once, shares drafts, and streams/completes while another conversation is visible');

    // Retention does not depend on leaving a document tab open.
    await navigate({view:'studio',studioLibrary:'all'});
    await js(`import('/src/state/studioTabsStore.ts').then(m=>m.useStudioTabsStore.getState().tabs.forEach(id=>m.useStudioTabsStore.getState().close(id)))`);
    await navigate({session:secondaryID});
    assert.equal(await js(`document.querySelector(${q(composer)})===window.__retainedInput`),true,'no open content tabs still retains the selected conversation');
    assert.equal(await js('window.__retentionEvents.live.size'),1);
    await navigate({view:'studio',item:page.id});
    await waitFor(()=>js(`window.__retainedInput.checkVisibility()`),'return after closing all content tabs');
    assert.equal(await js(`document.querySelector(${q(composer)})===window.__retainedInput`),true);
    // Invalid targets still release the retained instance and subscription.
    await navigate({session:secondaryID});
    await api(`/sessions/${target.id}/archive`,'POST');
    await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['sessions'],exact:true}))`);
    await waitFor(()=>js(`!document.querySelector(${q(composer)}) && window.__retentionEvents.live.size===0`),'archived hidden target released');
    check('closing content tabs preserves Studio chat; archiving the target releases its instance and subscription');
  } finally {
    await js(`window.__restoreRetentionEvents();delete window.__retainedInput;delete window.__retainedTranscript`);
  }
};
