const assert = require('node:assert/strict');

module.exports = async ({js,click,waitFor,window,check,screenshot,seedWidget,sessionID,nativeInput,screenPoint}) => {
  const metrics = () => js(`(()=>{const rect=s=>document.querySelector(s).getBoundingClientRect().toJSON();return {
    chat:rect('[data-studio-conversation-shell]'),header:rect('[data-studio-chat-toolbar]'),
    content:rect('[data-studio-detail-tab][aria-hidden="false"]'),toolbar:rect('[data-studio-toolbar]'),
    firstButton:rect('[data-studio-toolbar] button'),editor:!!document.querySelector('[data-studio-toolbar] .pudding-editor-toolbar'),
    divider:document.querySelector('[data-studio-split-handle]')?.getBoundingClientRect().toJSON()
  }})()`);
  const aligned = async () => {
    const m=await metrics();
    assert.ok(Math.abs(m.chat.right-m.header.right)<1,`chat/header boundary: ${JSON.stringify(m)}`);
    assert.ok(m.toolbar.left>=m.content.left && m.firstButton.left>=m.content.left,`content toolbar crosses divider: ${JSON.stringify(m)}`);
    if (m.editor) assert.ok(Math.abs(m.firstButton.left-m.content.left-6)<0.1,`editor leading button uses the workspace's 6px inset: ${JSON.stringify(m)}`);
    assert.ok(m.divider && Math.abs(m.divider.left-m.chat.right)<1 && Math.abs(m.divider.right-m.content.left)<1,`one divider for both columns: ${JSON.stringify(m)}`);
    return m;
  };
  const fillsContent = async () => {
    await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    const bounds=await js(`(()=>{const studio=document.querySelector('[data-studio]').getBoundingClientRect(),content=document.querySelector('[data-studio-content-column]').getBoundingClientRect();return {studio:studio.toJSON(),content:content.toJSON()}})()`);
    assert.ok(Math.abs(bounds.studio.left-bounds.content.left)<1 && Math.abs(bounds.studio.width-bounds.content.width)<1,`floating mode must remove the chat column: ${JSON.stringify(bounds)}`);
    assert.equal(await js(`document.querySelector('[data-studio-conversation-shell]').getAnimations().some(a=>a.effect.getKeyframes().some(k=>'height' in k))`),false,'inline column height must not become a floating collapse animation');
  };
  const before=await aligned();
  await js(`window.__splitEvents=[];window.__splitTrace=e=>window.__splitEvents.push({type:e.type,x:e.clientX,buttons:e.buttons,target:e.target?.getAttribute?.('data-studio-split-handle')});for(const type of ['pointerdown','pointermove','pointerup','pointercancel','blur'])window.addEventListener(type,window.__splitTrace,true)`);
  const zoom=window.webContents.getZoomFactor();
  const x=Math.round((before.divider.left+before.divider.width/2)*zoom),y=Math.round((before.divider.top+before.divider.height/2)*zoom);
  window.webContents.sendInputEvent({type:'mouseMove',x,y});
  window.webContents.sendInputEvent({type:'mouseDown',x,y,button:'left',clickCount:1});
  for(let i=1;i<=6;i++) {
    window.webContents.sendInputEvent({type:'mouseMove',x:x+20*i,y,button:'left',modifiers:['leftButtonDown']});
    await js('new Promise(r=>setTimeout(r,30))');
    await aligned();
  }
  window.webContents.sendInputEvent({type:'mouseUp',x:x+120,y,button:'left',clickCount:1});
  const dragged=await metrics();
  const events=await js(`(()=>{for(const type of ['pointerdown','pointermove','pointerup','pointercancel','blur'])window.removeEventListener(type,window.__splitTrace,true);return window.__splitEvents})()`);
  assert.ok(Math.abs(dragged.chat.width-before.chat.width-120/zoom)<2,JSON.stringify({before,dragged,events}));
  const after=await aligned();
  await screenshot('studio-inline-resized');
  await click('[data-studio] [data-focus-toggle]');
  await waitFor(()=>js(`!document.querySelector('[data-studio-conversation-shell][data-inline]')`),'Studio floating');
  await fillsContent();
  await click('[data-studio] [data-focus-toggle]');
  await waitFor(async()=>Math.abs((await metrics()).chat.width-after.chat.width)<1,'Studio restores inline ratio');
  await aligned();
  check('Studio inline toolbar aligns with each column, divider resizes and ratio survives focus');

  await js(`document.querySelector('[data-studio-split-handle]').focus()`);
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Left'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'Left'});
  await waitFor(async()=> (await metrics()).chat.width<after.chat.width-1,'keyboard resizes Studio columns');
  await aligned();
  await click('[data-sidebar-toggle]');
  await waitFor(()=>js(`!document.querySelector('[data-sidebar-animating]')`),'sidebar collapse settles');
  await aligned();
  assert.ok(await js(`(()=>{const title=document.querySelector('[data-studio-chat-toolbar] [data-ai-request-session]').getBoundingClientRect();const nav=document.querySelector('[data-sidebar-toggle]').getBoundingClientRect();return title.left>nav.right})()`),'title clears navigation');
  window.setContentSize(900,780);
  await js('new Promise(r=>setTimeout(r,350))');
  await aligned();
  await screenshot('studio-inline-narrow');
  window.setContentSize(1500,980);
  await js('new Promise(r=>setTimeout(r,350))');
  await click('[data-sidebar-toggle]');
  await waitFor(()=>js(`!document.querySelector('[data-sidebar-animating]')`),'sidebar restore settles');
  await aligned();
  assert.equal(await js(`document.querySelector('[data-studio-conversation] textarea')===window.__studioInput`),true);
  assert.equal(await js('window.__studioInput.value'),'Keep this draft while changing content');
  check('Studio columns support keyboard resize, narrow windows and sidebar changes without replacing the input');

  const pageSearch=await js('Object.fromEntries(new URL(location.href).searchParams)');
  const widget=await seedWidget(sessionID,'inline-resize','Inline resize guest','Native guest under the moving divider');
  await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['studio']}))`);
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'studio',item:${JSON.stringify(widget.itemID)}}}))`);
  await waitFor(()=>js(`!!document.querySelector('webview[data-widget-ready="true"][data-widget-guest^="${widget.itemID}:"]')`),'inline native guest ready');
  await js(`window.__inlineGuest=document.querySelector('webview[data-widget-ready="true"][data-widget-guest^="${widget.itemID}:"]');window.__inlineGuestLoads=0;window.__inlineGuest.addEventListener('did-finish-load',()=>window.__inlineGuestLoads++)`);
  await nativeInput('status');
  await require('./studio-header-drag.cjs')({js,click,waitFor,window,nativeInput,screenPoint,check,transitions:false});
  await require('./studio-header-drag.cjs')({js,click,waitFor,window,nativeInput,screenPoint,check,transitions:false,focusSelector:`webview[data-widget-ready="true"][data-widget-guest^="${widget.itemID}:"]`});
  const guestBefore=await aligned();
  // Both halves must be reachable, including the half over the separate guest
  // renderer. A host-side-only drag misses a guest covering the right hit area.
  for (const offset of [-3,3]) {
    const before=await aligned();
    const client={x:before.divider.left+before.divider.width/2+offset,y:before.divider.top+before.divider.height/2};
    window.webContents.sendInputEvent({type:'mouseMove',x:Math.round(client.x*zoom),y:Math.round(client.y*zoom)});
    await waitFor(()=>js(`(()=>{const hit=document.elementFromPoint(${client.x},${client.y});return hit?.closest('.pudding-native-resize-target') && getComputedStyle(hit.closest('.pudding-native-resize-target').firstElementChild).opacity==='1'})()`),'divider hover reaches the complete grip');
    const point=screenPoint(client);
    await nativeInput('drag',point.x,point.y,point.x+40,point.y);
    const after=await aligned();
    assert.ok(Math.abs(after.chat.width-before.chat.width-40/zoom)<3,`native drag starts ${offset}px from divider: ${JSON.stringify({before,after})}`);
  }
  const guestAfter=await aligned();
  assert.ok(Math.abs(guestAfter.chat.width-guestBefore.chat.width-80/zoom)<3,`native guest drag: ${JSON.stringify({guestBefore,guestAfter})}`);
  assert.equal(await js('window.__inlineGuestLoads'),0,'resizing does not reload the guest');
  assert.equal(await js(`!!document.querySelector('.pudding-agent-console-resize-shield')`),false,'drag shield is removed on release');
  await screenshot('studio-inline-widget-resized');
  for (let i=0;i<3;i++) {
    await click('[data-studio] [data-focus-toggle]');
    await fillsContent();
    assert.equal(await js(`Array.from(document.querySelectorAll('.pudding-native-resize-target')).some(el=>el.checkVisibility())`),false,'floating mode releases the lifted divider hit target');
    await waitFor(()=>js(`Math.abs(window.__inlineGuest.getBoundingClientRect().left-document.querySelector('[data-studio]').getBoundingClientRect().left)<1`),'floating widget fills the Studio width');
    if(i===0) await screenshot('studio-floating-widget-full-width');
    await click('[data-studio] [data-focus-toggle]');
    const restored=await aligned();
    assert.ok(Math.abs(restored.chat.width-guestAfter.chat.width)<1,'repeated focus toggles keep the split ratio');
  }
  assert.equal(await js(`document.querySelector('[data-studio-conversation] textarea')===window.__studioInput`),true);
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${JSON.stringify(pageSearch)}}))`);
  await waitFor(()=>js(`!!document.querySelector('[data-studio-detail-tab][aria-hidden="false"] .ProseMirror')`),'restore page after guest drag');
  assert.equal(await js('window.__inlineGuest.isConnected'),true);
  check('native macOS divider drag across a widget resizes without reloading its guest');
  check('floating Page and Widget fill Studio with no empty chat column; repeated toggles restore the split');
  const originalBounds = window.getBounds();
  const savedRatio = await js(`localStorage.getItem('pudding.studioConversationSplitRatio')`);
  await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({mode:'full',expanded:'full'}))`);
  await js(`window.__narrowEditor=document.querySelector('[data-studio-detail-tab][aria-hidden="false"] .ProseMirror')`);
  window.setContentSize(760, 680);
  await waitFor(()=>js(`!document.querySelector('[data-studio-conversation-shell][data-inline]') && document.querySelector('[data-studio] [data-focus-toggle]').getAttribute('aria-disabled')==='true'`),'narrow Studio temporarily floats the conversation');
  await fillsContent();
  assert.equal(await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().layout.presentation)`),'inline','responsive fallback preserves the requested layout');
  assert.equal(await js(`document.querySelector('[data-studio-conversation-shell]').dataset.mode`),'full','responsive fallback preserves the floating mode');
  assert.equal(await js(`document.querySelector('[data-studio-conversation] textarea')===window.__studioInput`),true);
  await click('[data-studio-conversation-action="toggle-history"]');
  await waitFor(()=>js(`document.querySelector('[data-studio-conversation-shell]').dataset.mode==='compact'`),'explicit history control collapses');
  await js(`document.querySelector('[data-studio-conversation-action="toggle-history"]').focus()`);
  assert.equal(await js(`document.activeElement?.dataset.studioConversationAction`),'toggle-history');
  await nativeInput('key',36); // Native Return includes the character event that activates a button.
  await waitFor(()=>js(`document.querySelector('[data-studio-conversation-shell]').dataset.mode==='full'`),'keyboard expands history');
  await screenshot('studio-narrow-floating');
  window.setBounds(originalBounds);
  await waitFor(()=>js(`!!document.querySelector('[data-studio-conversation-shell][data-inline]')`),'widening restores inline layout');
  assert.equal(await js(`localStorage.getItem('pudding.studioConversationSplitRatio')`),savedRatio,'temporary fallback preserves the split ratio');
  assert.equal(await js(`document.querySelector('[data-studio-detail-tab][aria-hidden="false"] .ProseMirror')===window.__narrowEditor`),true);
  await aligned();
  const pageGeometry=await js(`(()=>{const page=document.querySelector('[data-studio-detail-tab][aria-hidden="false"] .pudding-crepe-page'),editor=page.querySelector('.ProseMirror'),r=editor.getBoundingClientRect();return {width:page.clientWidth,padding:parseFloat(getComputedStyle(page).paddingRight),editorWidth:r.width}})()`);
  assert.ok(pageGeometry.padding<76 && pageGeometry.editorWidth>200,JSON.stringify(pageGeometry));
  check('narrow Studio preserves editor, input and layout preferences; explicit history controls support keyboard use');
};
