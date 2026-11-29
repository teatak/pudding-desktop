const assert = require('node:assert/strict');
const http = require('node:http');
const { webContents } = require('electron');

// Studio keeps content visible; explicit conversation resources open in chat's workspace.
module.exports = async ({ api, js, waitFor, click, input, check, screenshot, window, seedWidget, sessionID, secondaryID }) => {
  const q = JSON.stringify;
  const composer = '[data-studio-conversation] [data-composer-text-input]';
  const navigate = search => js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${q(search)}}))`);
  const context = (id = sessionID) => js(`import('/src/state/uiContextStore.ts').then(m=>m.getVisibleUIContext(${q(id)}))`);
  const pause = () => js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
  const setTarget = id => js(`import('/src/state/aiRequestTargetStore.ts').then(m=>m.useAIRequestTargetStore.getState().select('studio:workspace',${q(id)}))`);
  const server = http.createServer((_req, res) => { res.setHeader('Content-Type','text/html'); res.end('<title>Workspace browser</title><h1>LOCAL WORKSPACE</h1><input id="draft">'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  try {
    window.setContentSize(1500, 980);
    await api('/providers','POST',{id:'mock',displayName:'Workspace mock',protocol:'openai-compatible',baseURL:'http://127.0.0.1:1/v1',apiKey:'local-fixture',models:[{id:'mock',contextWindow:32000,limits:{maxOutputTokens:2048}}]});
    const page = await api('/studio/items','POST',{kind:'page',name:'Preserved document',body:'# Original content\n\nKeep this document while browsing.\n\n'+('Paragraph for scrolling.\n\n'.repeat(30))});
    const editor = `[data-page="${page.id}"] .ProseMirror`;
    await js(`(async()=>{const {router}=await import('/src/main.tsx');
      (await import('/src/state/studioConversationStore.ts')).useStudioConversationStore.getState().update({presentation:'inline',mode:'full',expanded:'full'});
      (await import('/src/state/aiRequestTargetStore.ts')).useAIRequestTargetStore.getState().select('studio:workspace',${q(sessionID)});
      (await import('/src/state/workspaceStore.ts')).openWorkspaceView(${q(sessionID)},'project');
      await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});
    })()`);
    await navigate({view:'studio',item:page.id});
    await waitFor(async () => (await context())?.id===page.id, 'document context');
    await waitFor(() => js(`!!document.querySelector(${q(editor)})&&!!document.querySelector(${q(composer)})`), 'editor and composer');
    await js(`window.__originalEditor=document.querySelector(${q(editor)});window.__originalComposer=document.querySelector(${q(composer)});`);
    await input(composer, 'Retained chat draft');
    assert.equal(await js(`!!document.querySelector('[data-studio] [data-workspace-tab-key], [data-studio-workspace-toggle]')`),false);
    assert.equal(await js(`document.querySelector(${q(editor)}).checkVisibility()`),true);
    assert.equal(await js(`document.querySelector('[data-studio-toolbar]').getBoundingClientRect().top < 60`),true);
    await screenshot('studio-content-inline');
    check('Studio keeps its document visible despite saved conversation workspace state, with one content toolbar and no extra workspace tabs');

    await click(`${editor} p`);
    await window.webContents.insertText('Retained editor edit. ');
    await waitFor(()=>js(`document.querySelector(${q(editor)}).textContent.includes('Retained editor edit.')`),'document edit');
    await js(`document.querySelector(${q(editor)}).closest('.pudding-editor-viewport').scrollTop=160`);
    for (const mode of ['floating', 'docked', 'inline']) {
      await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({presentation:${q(mode === 'inline' ? 'inline' : 'floating')},mode:${q(mode === 'docked' ? 'docked' : 'full')},expanded:'full'}))`);
      await waitFor(()=>js(`document.querySelector('[data-studio-inline]').dataset.studioInline===${q(String(mode === 'inline'))}`),'chat layout changed');
      assert.equal(await js(`document.querySelector(${q(editor)})===window.__originalEditor&&document.querySelector(${q(editor)}).checkVisibility()`),true);
      assert.equal(await js(`document.querySelector(${q(composer)})===window.__originalComposer`),true);
      assert.equal(await js(`document.querySelector(${q(composer)}).value`),'Retained chat draft');
    }
    await setTarget(secondaryID);
    await waitFor(async()=> (await context(secondaryID))?.id===page.id,'other conversation sees same content');
    assert.equal(await context(),undefined);
    await setTarget(sessionID);
    await waitFor(async()=> (await context())?.id===page.id,'original conversation restored');
    assert.equal(await js(`document.querySelector(${q(editor)})===window.__originalEditor`),true);
    check('floating, docked, inline and conversation switches retain the content and drafts');

    await navigate({session:sessionID});
    await waitFor(()=>js(`document.querySelector('.pudding-workspace-stage [data-workspace-add]')?.checkVisibility()`),'ordinary workspace');
    await click('.pudding-workspace-stage [data-workspace-add]');
    const address = '.pudding-workspace-stage .pudding-browser-workspace-surface:not(.hidden) input[aria-label="搜索或输入网址"]';
    await waitFor(()=>js(`!!document.querySelector(${q(address)})`),'new browser');
    await input(address,url); await js(`document.querySelector(${q(address)}).form.requestSubmit()`);
    let browserID, guestID;
    await waitFor(async()=>{const tabs=(await api(`/sessions/${sessionID}/browser/tabs`)).tabs;browserID=tabs.find(tab=>tab.url===url)?.id;return !!browserID;},'browser registered');
    await waitFor(async()=>{guestID=await js(`(()=>{const v=document.querySelector('.pudding-browser-runtime-host[data-presentation="visible"] webview');return v?.getWebContentsId()})()`);return !!guestID;},'browser guest');
    const guest = () => webContents.fromId(guestID);
    await waitFor(async()=>await guest().executeJavaScript('!!document.querySelector("#draft")'),'browser loaded');
    await guest().executeJavaScript(`document.querySelector('#draft').value='Preserve native input';window.__retainedBrowser=true`);
    await navigate({view:'studio',item:page.id});
    await waitFor(async()=> (await context())?.id===page.id,'Studio returns to document, not remembered browser');
    assert.equal(await js(`document.querySelector(${q(editor)})===window.__originalEditor`),true);
    assert.equal(await js(`document.querySelector(${q(editor)}).closest('.pudding-editor-viewport').scrollTop`),160);
    await click('[data-studio-toolbar] button[aria-label="撤销"]');
    await waitFor(()=>js(`!document.querySelector(${q(editor)}).textContent.includes('Retained editor edit.')`),'undo history retained');
    await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceActiveTab(${q(sessionID)},'project'))`);
    assert.equal((await context()).id,page.id,'background selection cannot displace Studio');
    await js(`import('/src/state/browserRevealStore.ts').then(m=>m.openBrowserReveal(${q(sessionID)},${q(browserID)}))`);
    await waitFor(()=>js(`new URL(location.href).searchParams.get('session')===${q(sessionID)}`),'explicit resource opens conversation');
    await waitFor(async()=> (await context())?.id===browserID,'browser context in ordinary workspace');
    assert.equal(guest().id,guestID);
    assert.equal(await guest().executeJavaScript('document.querySelector("#draft").value'),'Preserve native input');
    await navigate({view:'studio',item:page.id});
    await waitFor(async()=> (await context())?.id===page.id,'document restored after browser handoff');
    await js(`import('/src/state/projectRevealStore.ts').then(m=>m.requestProjectFileReveal({sessionID:${q(sessionID)},relativePath:'README.md'}))`);
    await waitFor(()=>js(`new URL(location.href).searchParams.get('session')===${q(sessionID)}`),'file link opens conversation');
    await waitFor(()=>js(`document.querySelector('.pudding-workspace-stage [data-project-workspace]')?.checkVisibility()`),'ordinary project workspace');
    await navigate({view:'studio',item:page.id});
    await waitFor(async()=> (await context())?.id===page.id,'document restored after file handoff');
    check('browser/file opens leave Studio explicitly; returning preserves document undo/scroll and the native browser');

    await require('./studio-entry-pages.cjs')({ api, js, waitFor, click, input, check, screenshot, navigate, context, guest, guestID, page, sessionID });
    await js(`window.__processFetch=window.fetch;window.__processButtons=[];
      window.fetch=async(...args)=>{if(/\\/sessions\\/[^/]+\\/processes$/.test(String(args[0])))await new Promise(r=>setTimeout(r,200));return window.__processFetch(...args)};
      (function record(){window.__processButtons.push([...document.querySelectorAll('[data-composer-toolbar-leading] button[aria-label^="后台任务"]')].filter(b=>b.getBoundingClientRect().width>0).length);window.__processFrame=requestAnimationFrame(record)})()`);
    try {
      for (const search of [{session:sessionID},{view:'studio',item:page.id},{session:sessionID},{view:'studio',item:page.id}]) {
        await navigate(search);
        await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['session',${q(sessionID)},'processes']}))`);
        await pause();
      }
      assert.equal(await js('Math.max(...window.__processButtons)'),0,'empty background-process refresh never displays a terminal entry while switching views');
      check('conversation/Studio switches and delayed process refreshes keep empty terminal entries hidden');
    } finally {
      await js('cancelAnimationFrame(window.__processFrame);window.fetch=window.__processFetch;delete window.__processFetch;delete window.__processButtons;delete window.__processFrame');
    }

    const widget = await seedWidget(sessionID,'content-studio-widget','Retained widget','Keep native widget live');
    await navigate({view:'studio',item:widget.itemID});
    await waitFor(async()=>(await context())?.id===widget.itemID,'widget context');
    await waitFor(()=>js(`!!document.querySelector('[data-widget-runtime][aria-hidden="false"] webview')`),'native widget');
    const widgetGuestID=await js(`document.querySelector('[data-widget-runtime][aria-hidden="false"] webview').getWebContentsId()`);
    const widgetGuest=webContents.fromId(widgetGuestID);
    await waitFor(async()=> (await widgetGuest.executeJavaScript('document.body.innerText')).includes('Keep native widget live'),'widget ready');
    await widgetGuest.executeJavaScript('window.__studioRetained=true');
    for (const presentation of ['floating','inline']) {
      await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({presentation:${q(presentation)}}))`);
      await navigate({view:'studio',item:page.id});
      await navigate({view:'studio',item:widget.itemID});
      await waitFor(async()=>(await context())?.id===widget.itemID,'widget returns');
      assert.equal(await js(`document.querySelector('[data-widget-runtime][aria-hidden="false"] webview').getWebContentsId()`),widgetGuestID);
      assert.equal(await widgetGuest.executeJavaScript('window.__studioRetained'),true);
    }
    await screenshot('studio-content-widget');
    check('content switches and layout changes retain the same native widget instance');
  } finally {
    await new Promise(resolve=>server.close(resolve));
  }
};
