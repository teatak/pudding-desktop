const assert = require('node:assert/strict');

// The production header in both hosts; all mutations use disposable smoke data.
module.exports = async ({api,js,click,input,waitFor,window,check,screenshot,nativeInput,screenPoint,sessionID,secondaryID}) => {
  const q=JSON.stringify, header='[data-studio-chat-toolbar]', composer='[data-studio-conversation] [data-composer-text-input]';
  const labels=await js(`import('/src/i18n/index.ts').then(({translate})=>Object.fromEntries(['session.actions','session.rename','conversationSearch.open'].map(key=>[key,translate(key)])))`);
  const actions=`button[aria-label=${q(labels['session.actions'])}]`;
  const studioRoute=await js('Object.fromEntries(new URL(location.href).searchParams)');
  const navigate=search=>js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${q(search)}}))`);
  const key=(keyCode,modifiers=[])=>{window.webContents.sendInputEvent({type:'keyDown',keyCode,modifiers});window.webContents.sendInputEvent({type:'keyUp',keyCode,modifiers});};
  const nativeClick=async selector=>{
    const p=screenPoint(await js(`(()=>{const r=document.querySelector(${q(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`));
    await nativeInput('click',p.x,p.y);
  };
  const choose=async label=>{
    await js(`(()=>{const el=[...document.querySelectorAll('[role=menuitem]')].find(el=>el.textContent.trim()===${q(label)});if(!el)throw Error('menu item missing: '+${q(label)});el.setAttribute('data-smoke-choice','')})()`);
    await click('[data-smoke-choice]');
  };
  const menuLabels=()=>js(`[...document.querySelectorAll('[role=menuitem]')].map(el=>el.textContent.trim())`);
  const idle=()=>waitFor(()=>js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.getMutationCache().getAll().every(m=>m.state.status!=='pending'))`),'header mutation settled');
  await nativeInput('status');
  const dragBlankHeader = async label => {
    const points = await js(`(()=>{const h=document.querySelector('${header} header'),r=h.getBoundingClientRect();const y=r.top+r.height/2;return [.25,.4,.55,.7,.85].map(f=>({x:r.left+r.width*f,y})).filter(p=>!document.elementFromPoint(p.x,p.y)?.closest('button,input,[role=button]'))})()`);
    assert.ok(points.length, label+' has blank header points');
    for (const point of points) {
      const before=window.getBounds(), p=screenPoint(point);
      await nativeInput('drag',p.x,p.y,p.x+40,p.y+30);
      const after=window.getBounds();
      assert.ok(Math.abs(after.x-before.x-40)<2&&Math.abs(after.y-before.y-30)<2,`${label}: ${JSON.stringify({point,before,after})}`);
      window.setBounds(before);
    }
  };
  await dragBlankHeader('initial Studio');
  // Explicit native drag, not just a computed app-region assertion.
  const originalBounds=window.getBounds();
  const p=screenPoint(await js(`(()=>{const h=document.querySelector('${header} header'),title=h.firstElementChild.getBoundingClientRect(),actions=h.lastElementChild.getBoundingClientRect(),r=h.getBoundingClientRect();return {x:(title.right+actions.left)/2,y:r.top+r.height/2}})()`));
  await nativeInput('drag',p.x,p.y,p.x+40,p.y+30);
  const moved=window.getBounds();
  assert.ok(Math.abs(moved.x-originalBounds.x-40)<2&&Math.abs(moved.y-originalBounds.y-30)<2,`native toolbar drag: ${JSON.stringify({originalBounds,moved})}`);
  window.setBounds(originalBounds);
  await nativeClick(`${header} ${actions}`);
  await waitFor(()=>js('!!document.querySelector("[role=menu]")'),'Studio title menu receives native click');
  const studioMenu=await menuLabels();
  await choose(labels['session.rename']);
  const titleInput=`${header} input[aria-label=${q(labels['session.rename'])}]`;
  await waitFor(()=>js(`!!document.querySelector(${q(titleInput)})`),'shared rename editor');
  const originalTitle=(await api(`/sessions/${sessionID}`)).title;
  await input(titleInput,'Shared Studio header');
  key('Enter');
  await idle();
  await waitFor(async()=> (await api(`/sessions/${sessionID}`)).title==='Shared Studio header','title persisted');
  assert.equal(await js(`document.querySelector('${header} [data-session-title]').textContent`),'Shared Studio header');
  assert.equal(await js(`document.querySelector(${q(composer)})===window.__studioInput`),true);
  await js(`(()=>{const original=window.fetch;window.__headerRestoreFetch=()=>window.fetch=original;window.fetch=(url,init)=>init?.method==='PATCH'&&new URL(String(url),location.href).pathname.endsWith('/sessions/'+${q(sessionID)})?Promise.resolve(Response.json({error:'unavailable'},{status:503})):original(url,init)})()`);
  try {
    await click(`${header} ${actions}`); await choose(labels['session.rename']);
    await waitFor(()=>js(`!!document.querySelector(${q(titleInput)})`),'rename editor after menu closes');
    await input(titleInput,'Keep failed title'); key('Enter'); await idle();
    assert.equal(await js(`document.querySelector(${q(titleInput)}).value`),'Keep failed title');
    assert.equal((await api(`/sessions/${sessionID}`)).title,'Shared Studio header');
    key('Escape');
  } finally { await js('window.__headerRestoreFetch();delete window.__headerRestoreFetch'); }
  await js(`import('/src/lib/notifications.ts').then(({toast})=>{toast.dismiss()})`);
  await waitFor(()=>js(`![...document.querySelectorAll('[data-sonner-toast]')].some(el=>el.getBoundingClientRect().height>0)`),'rename error toast dismissed');

  // Capture actual session-search requests, including native Find menu routing.
  await js(`(()=>{const original=window.fetch;window.__headerSearches=[];window.__headerRestoreFetch=()=>window.fetch=original;window.fetch=(url,init)=>{const path=new URL(String(url),location.href).pathname;if(path.endsWith('/messages/search'))window.__headerSearches.push(path);return original(url,init)}})()`);
  try {
    await click(`${header} ${actions}`);
    await choose(labels['conversationSearch.open']);
    await waitFor(()=>js(`!!document.querySelector('[data-studio-conversation] [role=search] input')`),'Studio search menu');
    await input('[data-studio-conversation] [role=search] input','header-query');
    await waitFor(()=>js('window.__headerSearches.length>0'),'search request');
    assert.ok((await js('window.__headerSearches')).every(path=>path.endsWith(`/sessions/${sessionID}/messages/search`)));
    key('Escape');
    await waitFor(()=>js(`!document.querySelector('[data-studio-conversation] [role=search]')`),'Escape closes search');
    await click(composer);
    key('f',['meta']);
    await waitFor(()=>js(`document.activeElement===document.querySelector('[data-studio-conversation] [role=search] input')`),'Cmd+F focuses shared search');
    key('Escape');
    await click('[data-studio-detail-tab][aria-hidden="false"] .ProseMirror');
    key('f',['meta']);
    await waitFor(()=>js('!!document.querySelector("[data-content-find]")'),'document Find keeps ownership');
    assert.equal(await js(`!!document.querySelector('[data-studio-conversation] [role=search]')`),false);
    key('Escape');
    await click(composer);
    window.webContents.send('pudding:desktop:menu-command','search-conversation');
    await waitFor(()=>js(`document.activeElement===document.querySelector('[data-studio-conversation] [role=search] input')`),'native Find menu targets Studio');
    key('Escape');
  } finally { await js('window.__headerRestoreFetch();delete window.__headerRestoreFetch'); }
  check('Studio shares title rename/menu and search; document Find retains its own target and draft');

  // Loaded-plugin fixture: no plugin activation, credential access or model calls.
  const snapshot=await api(`/sessions/${sessionID}`);
  await js(`(async()=>{const original=window.fetch;const snapshot=${q(snapshot)};window.__headerPluginLoaded=true;window.__headerUnload=[];window.__headerRestoreFetch=()=>window.fetch=original;window.fetch=async(url,init)=>{
    const path=new URL(String(url),location.href).pathname,method=init?.method||'GET';
    if(method==='DELETE'&&path.endsWith('/sessions/'+snapshot.id+'/plugins/widget')){window.__headerUnload.push(path);window.__headerPluginLoaded=false;return Response.json({...snapshot,loadedPluginIDs:[]})}
    const response=await original(url,init);
    if(method==='GET'&&response.ok&&(path.endsWith('/sessions')||path.endsWith('/sessions/'+snapshot.id))){const body=await response.json(),patch=s=>s.id===snapshot.id?{...s,loadedPluginIDs:window.__headerPluginLoaded?['widget']:[]}:s;return Response.json(body.sessions?{...body,sessions:body.sessions.map(patch)}:patch(body))}return response;
  };const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});})()`);
  try {
    const plugin=`${header} .pudding-session-plugins-compact`;
    await waitFor(()=>js(`document.querySelector('${header} .pudding-session-plugins-wide')?.getBoundingClientRect().width>0`),'wide Studio plugin icons');
    // Both presentations expose the same remove action. Reuse its accessible
    // name so a copy/locale change cannot masquerade as a failed native click.
    const removeLabel=await js(`document.querySelector('${header} .pudding-session-plugins-wide button').getAttribute('aria-label')`);
    const removeButton=`[data-slot=popover-content][data-state=open] button[aria-label=${q(removeLabel)}]`;
    await dragBlankHeader('Studio with plugins');
    await click('[data-sidebar-toggle]');
    await new Promise(r=>setTimeout(r,350));
    await dragBlankHeader('Studio with sidebar collapsed and plugins');
    await click('[data-sidebar-toggle]');
    await new Promise(r=>setTimeout(r,350));
    window.setContentSize(1100,980);
    await waitFor(()=>js('innerWidth===1100'),'native window resize delivered to renderer');
    await waitFor(()=>js(`document.querySelector(${q(plugin)})?.getBoundingClientRect().width>0`),'Studio compact plugin entry');
    await nativeClick(plugin);
    await waitFor(()=>js(`document.querySelector(${q(removeButton)})?.checkVisibility()`),'native plugin entry opens visible remove action');
    await nativeClick(removeButton);
    await idle();
    const unload=await js('window.__headerUnload');
    assert.equal(unload.length,1); assert.ok(unload[0].endsWith(`/sessions/${sessionID}/plugins/widget`));
    await waitFor(()=>js(`!document.querySelector(${q(plugin)})`),'unloaded plugin disappears');
    key('Escape');
  } finally { await js('window.__headerRestoreFetch();delete window.__headerRestoreFetch'); window.setContentSize(1500,980); }
  check('Studio uses SessionPluginsControl with responsive entry and session-scoped unload');

  const divider=await js(`(()=>{const line=document.querySelector('.pudding-toolbar-leading-divider'),split=document.querySelector('[data-studio-split-handle]');return {leading:line.getBoundingClientRect().height,studio:getComputedStyle(split,'::after').backgroundSize}})()`);
  assert.equal(divider.leading,20); assert.equal(divider.studio,'1px 20px');
  await screenshot('studio-shared-header');
  await nativeClick(`${header} [data-studio-conversation-action="open"]`);
  await waitFor(()=>js(`!!document.querySelector('[data-chat-pane-role=primary] [data-session-title]')`),'native open-session action');
  assert.equal(await js(`new URL(location.href).searchParams.get('session')`),sessionID);
  assert.equal(await js(`document.querySelector('[data-chat-pane-role=primary] [data-session-title]').textContent`),'Shared Studio header');
  await require('./studio-header-drag.cjs')({js,click,waitFor,window,nativeInput,screenPoint,check,transitions:false,header:'[data-chat-pane-role=primary] .pudding-chat-pane-header',focusSelector:'[data-chat-pane-role=primary] textarea'});
  const primaryActions=`[data-chat-pane-role=primary] ${actions}`;
  await click(primaryActions);
  assert.deepEqual(await menuLabels(),studioMenu,'both entries use identical title actions');
  key('Escape');
  await waitFor(()=>js(`!document.querySelector('[role=menu]')&&document.activeElement===document.querySelector(${q(primaryActions)})`),'menu exit animation restores its trigger before navigation');
  await navigate({session:sessionID,split:secondaryID});
  await waitFor(()=>js(`!!document.querySelector('[data-chat-pane-role=split] textarea')`),'secondary conversation');
  await js(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
  await click('[data-chat-pane-role=split] [data-session-title]');
  await waitFor(()=>js(`document.activeElement.closest('[data-chat-pane-role]')?.dataset.chatPaneRole==='split'`),'split pane focused');
  key('f',['meta']);
  await waitFor(()=>js(`!!document.querySelector('[data-chat-pane-role=split] [role=search]')`),'split pane owns Find');
  assert.equal(await js(`!!document.querySelector('[data-chat-pane-role=primary] [role=search]')`),false);
  key('Escape');
  await api(`/sessions/${sessionID}`,'PATCH',{title:originalTitle});
  await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['sessions']}))`);
  await navigate(studioRoute);
  await waitFor(()=>js(`!!document.querySelector('${header} [data-session-title]')`),'Studio header restored');
  // Leaving Studio unmounts its Conversation body; the shared draft store owns
  // the text across routes. Content/layout switches above retain the DOM node.
  await waitFor(()=>js(`!!document.querySelector(${q(composer)})`),'Studio composer restored');
  assert.equal(await js(`document.querySelector(${q(composer)}).value`),'Keep this draft while changing content');
  await js(`window.__studioInput=document.querySelector(${q(composer)})`);
  check('shared header parity, split search ownership, 20px separators and native window drag/buttons');
};
