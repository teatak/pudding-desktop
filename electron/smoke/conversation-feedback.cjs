const assert = require('node:assert/strict');

module.exports = async ({api, js, waitFor, click, input, check, screenshot, window, seedWidget, sessionID}) => {
  const q = JSON.stringify;
  const navigate = search => js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${q(search)}}))`);
  const cache = code => js(`import('/src/main.tsx').then(({router})=>{const client=router.options.context.queryClient;${code}})`);
  const studio = '[data-studio-conversation]';
  const main = '[data-chat-pane-role=primary]';
  const page = await api('/studio/items','POST',{kind:'page',name:'Feedback fixture',body:'Feedback regression fixture.'});
  window.setContentSize(1600,980);
  await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({presentation:'inline',mode:'full'}))`);
  await api('/providers','POST',{id:'feedback',displayName:'Feedback fixture',protocol:'openai-compatible',baseURL:'http://127.0.0.1:9/v1',apiKey:'fixture',models:[{id:'fixture'}]});
  await cache(`client.invalidateQueries({queryKey:['providers']});`);
  const target = await api('/sessions','POST',{title:'Cold feedback target',provider:'feedback',model:'fixture'});

  // Cold explicit targets must not appear as an empty selector during a failed GET.
  for (const entry of ['studio','conversation']) {
    await navigate({view:'studio'});
    await js(`(()=>{const original=window.fetch;window.__feedbackRestore=()=>{window.fetch=original};window.__feedbackMode='pending';window.fetch=async(...args)=>{const path=new URL(String(args[0]),location.href).pathname;if(path===${q('/sessions/'+target.id)}){if(window.__feedbackMode==='pending')await new Promise(r=>window.__feedbackRelease=r);if(window.__feedbackMode==='failed')return Response.json({error:'fixture_session_offline'},{status:503})}const response=await original(...args);if(path==='/sessions'){const data=await response.json();data.sessions=data.sessions.filter(s=>s.id!==${q(target.id)});return Response.json(data)}return response}})()`);
    await cache(`client.removeQueries({queryKey:['session',${q(target.id)}],exact:true});client.setQueryData(['sessions'],old=>({sessions:(old?.sessions||[]).filter(s=>s.id!==${q(target.id)})}));`);
    if(entry==='studio') {
      await js(`import('/src/state/aiRequestTargetStore.ts').then(m=>m.useAIRequestTargetStore.getState().select('studio:workspace',${q(target.id)}))`);
      await navigate({view:'studio',item:page.id});
    } else await navigate({session:target.id});
    const root=entry==='studio'?studio:main;
    await waitFor(()=>js(`!!document.querySelector('${root} [data-conversation-loading]')`),entry+' loading state');
    assert.equal(await js(`document.querySelector('${root}').innerText.includes('请选择或新建')`),false);
    await js(`window.__feedbackMode='failed';window.__feedbackRelease()`);
    await waitFor(()=>js(`!!document.querySelector('${root} [data-conversation-load-error]')`),entry+' retry state');
    assert.equal(await js(`!!document.querySelector('${root} textarea')`),false);
    await js(`window.__feedbackMode='live'`);
    await click(root+' [data-conversation-load-error] button');
    await waitFor(()=>js(`!!document.querySelector('${root} textarea')`),entry+' retry restores composer');
    await js(`window.__feedbackRestore()`);
    check(entry+' cold target shows loading/error/retry without selecting another conversation');
  }

  // Delivery failures stay on the message. Command failures still use one
  // toast and must leave the draft and input geometry intact in both views.
  for (const entry of ['conversation','studio']) {
    const root=entry==='studio'?studio:main;
    if(entry==='studio') await navigate({view:'studio',item:page.id});
    else await navigate({session:target.id});
    await waitFor(()=>js(`!!document.querySelector('${root} textarea')`),'error composer');
    const failed = 'Failed delivery '+entry;
    await input(root+' textarea',failed);
    await waitFor(()=>js(`!document.querySelector('${root} button[type=submit]').disabled`),'send enabled after controlled input');
    await js(`import('/src/lib/notifications.ts').then(m=>m.toast.dismiss())`);
    await waitFor(()=>js(`!document.querySelector('[data-sonner-toast]')`),'previous toast finished closing');
    await js(`(()=>{const original=window.fetch;window.__feedbackRestore=()=>{window.fetch=original};window.fetch=(...args)=>{
      const path=new URL(String(args[0]),location.href).pathname;
      if(path.endsWith('/submit') || (path===${q('/sessions/'+target.id)} && args[1]?.method==='PATCH')) return Promise.resolve(Response.json({error:'fixture_submission_failed'},{status:503}));
      return original(...args);
    }})()`);
    await click(root+' button[type=submit]');
    await waitFor(()=>js(`Array.from(document.querySelectorAll('${root} [data-transcript-message-role=user]')).some(el=>el.innerText.includes(${q(failed)})&&el.querySelector('[data-retry-delivery]'))`),'failed message with retry');
    assert.deepEqual(await js(`Array.from(document.querySelectorAll('[data-sonner-toast][data-type=error]'),el=>el.innerText)`),[]);
    const command='/rename Preserve failed draft '+entry;
    await input(root+' textarea',command);
    await waitFor(()=>js(`!document.querySelector('${root} button[type=submit]').disabled`),'command submission enabled');
    const rect=await js(`document.querySelector('${root} textarea').getBoundingClientRect().toJSON()`);
    await click(root+' button[type=submit]');
    await waitFor(()=>js(`!!document.querySelector('[data-sonner-toast][data-type=error]')`),'single error toast');
    await waitFor(()=>js(`!document.querySelector('${root} button[type=submit]').disabled`),'failed send settled');
    assert.equal(await js(`document.querySelector('${root} textarea').value`),command);
    assert.equal(await js(`import('/src/lib/notifications.ts').then(m=>m.toast.getToasts().filter(t=>t.id==='conversation-submit:${target.id}').length)`),1);
    assert.equal(await js(`document.querySelectorAll('${root} [role=status]').length`),0);
    const after=await js(`document.querySelector('${root} textarea').getBoundingClientRect().toJSON()`);
    assert.ok(Math.abs(after.bottom-rect.bottom)<1);
    await js(`window.__feedbackRestore()`);
    check(entry+' failed delivery keeps retry; failed command reports once and preserves input position and draft');
  }

  // Use canonical-shaped fixture snapshots. No model calls or real app capture.
  const child = await api('/sessions','POST',{title:'Feedback child',provider:'mock',model:'mock'});
  const widget = await seedWidget(target.id,'feedback-widget','Feedback widget','Feedback native preview');
  const detail=await api('/studio/items/'+widget.itemID);
  const childView={session:child,taskTitle:'Feedback child',status:'running',canArchive:false,pendingUserInputs:0,pendingApprovals:0,resultCollected:false};
  const task={id:'feedback-task',sessionID:target.id,name:'Feedback scheduled task',prompt:'Fixture',schedule:{kind:'daily',time:'10:00',timezone:'Asia/Singapore'},enabled:true,revision:1,scheduleRevision:1,createdAt:child.createdAt,updatedAt:child.updatedAt,sessionTitle:target.title,sessionArchived:false,state:'enabled'};
  await js(`(()=>{const original=window.fetch;window.__activityRestore=()=>{window.fetch=original};window.fetch=(...args)=>{const p=new URL(String(args[0]),location.href).pathname;if(p===${q('/sessions/'+target.id+'/children')})return Promise.resolve(Response.json({children:[${q(childView)}]}));if(p==='/scheduled-tasks')return Promise.resolve(Response.json({tasks:[${q(task)}]}));return original(...args)}})()`);
  await cache(`client.invalidateQueries({queryKey:['sessions']});client.invalidateQueries({queryKey:['scheduled-tasks']});client.invalidateQueries({queryKey:['session',${q(target.id)}]});`);
  // The main workspace is remembered open while Studio owns the visible chat.
  window.setContentSize(2800,1000);
  await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspacePresentation(${q(target.id)},'standard'))`);
  await navigate({view:'studio',item:page.id});
  await waitFor(()=>js(`document.querySelector('${studio} [data-conversation-activity-card]')?.innerText.includes('Feedback')||!!document.querySelector('${studio} [data-conversation-activity-card] button')`),'Studio activities despite remembered workspace');
  const buttons=await js(`Array.from(document.querySelectorAll('${studio} [data-conversation-activity-card] button')).map(b=>b.getAttribute('aria-label')||b.textContent)`);
  assert.ok(buttons.some(v=>v.includes('Feedback widget')),JSON.stringify(buttons));
  assert.ok(buttons.some(v=>v.includes('Feedback scheduled task')),JSON.stringify(buttons));
  assert.ok(buttons.some(v=>v.includes('Feedback child')),JSON.stringify(buttons));
  await screenshot('studio-execution-feedback');
  check('Studio shares child tasks, scheduled tasks and artifacts even when the main workspace preference is open');

  // Widget source stays in its own card. Browser and App previews float separately.
  await waitFor(()=>js(`document.querySelector('${studio} .pudding-conversation')?.dataset.activityRail==='wide'`),'wide Studio activity rail');
  await js(`import('/src/studio/previewRuntime.ts').then(m=>m.showWidgetPreview(${q({sessionID:target.id,id:widget.itemID,mountID:widget.id,revisionHash:detail.activeRevision})}))`);
  await waitFor(()=>js(`!!document.querySelector('${studio} [data-widget-preview-pip]')`),'Studio source preview');
  await waitFor(()=>js(`Array.from(document.querySelectorAll('webview[data-widget-ready="true"]')).some(v=>v.dataset.sessionId===${q(target.id)}&&v.getBoundingClientRect().width>0)`),'source preview anchors the shared native guest');
  assert.equal(await js(`document.querySelectorAll('[data-widget-preview-pip]').length`),1);
  await js(`import('/src/studio/previewRuntime.ts').then(m=>m.closeWidgetPreview(${q(widget.itemID)}))`);
  const browser = await api(`/sessions/${target.id}/browser/tabs`,'POST');
  await api(`/sessions/${target.id}/browser/tabs/${browser.id}/open`,'POST',{url:process.env.PUDDING_DEV_URL+'/__workspace_smoke?feedback=1'});
  await waitFor(()=>js(`!!document.querySelector('${studio} [data-browser-preview="${browser.id}"]')`),'Studio browser automation feedback');
  await waitFor(()=>js(`Array.from(document.querySelectorAll('.pudding-browser-runtime-host[data-pip="true"][data-anchored="true"]')).some(v=>v.getBoundingClientRect().width>0)`),'browser preview anchors the existing native runtime');
  assert.equal(await js(`document.querySelectorAll('[data-browser-preview]').length`),1);
  assert.equal(await js(`!!document.querySelector('[data-conversation-activity-card] [data-browser-preview]')`),false);
  await screenshot('studio-native-execution-previews');
  check('Studio uses the existing widget and browser preview components with one anchored native runtime');
  // Real IPC delivery drives the existing shared ComputerUsePip without capturing apps.
  const preview={sessionID:target.id,turnID:'feedback-turn',appID:'feedback.fixture',windowID:1,version:1,activityVersion:1,expiresAt:Date.now()+30000,width:320,height:180,status:'live',imageURL:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#ccc"/></svg>')};
  await js(`import('/src/state/overlayStore.ts').then(m=>m.useOverlayStore.setState(s=>({runningTurns:{...s.runningTurns,[${q(target.id)}]:'feedback-turn'}})))`);
  await new Promise(r=>setTimeout(r,200));
  window.webContents.send('pudding:desktop:computer-preview',preview);
  await waitFor(()=>js(`!!document.querySelector('${studio} [data-computer-preview]')`),'Studio computer preview');
  assert.equal(await js(`document.querySelectorAll('[data-computer-preview]').length`),1);
  window.setContentSize(1600,980);
  await waitFor(()=>js(`document.querySelector('${studio} .pudding-conversation')?.dataset.activityRail==='toolbar' && !document.querySelector('[data-computer-preview], [data-browser-preview], [data-pip="true"][data-anchored="true"]')`),'narrow Studio column hides both previews and the native browser surface');
  window.setContentSize(2800,1000);
  await waitFor(()=>js(`document.querySelector('${studio} .pudding-conversation')?.dataset.activityRail==='wide'`),'wide Studio activity rail returns');
  window.webContents.send('pudding:desktop:computer-preview',{...preview,version:2});
  await waitFor(()=>js(`!!document.querySelector('${studio} [data-computer-preview]')`),'wide Studio receives App previews again');
  await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({presentation:'floating',mode:'compact'}))`);
  await waitFor(()=>js(`!document.querySelector('[data-computer-preview]')`),'floating layout does not keep a hidden preview viewport');
  await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({presentation:'inline',mode:'full'}))`);
  await waitFor(()=>js(`!!document.querySelector('${studio} textarea')`),'restored inline');
  await new Promise(r=>setTimeout(r,200));
  window.webContents.send('pudding:desktop:computer-preview',{...preview,version:3,expiresAt:Date.now()+30000});
  await waitFor(()=>js(`!!document.querySelector('${studio} [data-computer-preview]')`),'preview resubscribes');
  check('Studio receives shared computer feedback; floating layout releases hidden preview subscriptions');

  // Clicking a card must reveal its owning workspace, not silently mutate a hidden one.
  await js(`document.querySelector('${studio} [data-conversation-activity-card] button[aria-label*="Feedback widget"]').click()`);
  await waitFor(()=>js(`import('/src/main.tsx').then(m=>m.router.state.location.search.session===${q(target.id)}&&!m.router.state.location.search.view)`),'artifact navigates to owning conversation');
  await waitFor(()=>js(`!!document.querySelector('[data-workspace-tab-key="studio:feedback-widget"]')`),'artifact workspace tab');
  check('Studio artifact action reveals the correct conversation workspace');
  await js(`window.__activityRestore(); import('/src/state/overlayStore.ts').then(m=>m.useOverlayStore.setState(s=>{const runningTurns={...s.runningTurns};delete runningTurns[${q(target.id)}];return {runningTurns}}))`);
};
