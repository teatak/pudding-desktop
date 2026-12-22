const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

module.exports = async ({ api, js, waitFor, click, check, screenshot, window, home, dialog }) => {
  const q = JSON.stringify;
  const navigate = search => js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${q(search)}}))`);
  await api('/providers', 'POST', {id:'workspace-fixture', displayName:'Workspace fixture', protocol:'openai-compatible', baseURL:'http://127.0.0.1:9/v1', apiKey:'fixture', models:[{id:'fixture'}]});
  await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['providers']}))`);
  await navigate({view:'assistant'});
  await waitFor(() => js(`!!document.querySelector('[data-assistant-page] textarea')`), 'assistant composer');
  const assistantID = (await api('/assistant')).assistant.sessionID;
  const ordinary = await api('/sessions','POST',{title:'Workspace regression', provider:'workspace-fixture', model:'fixture'});
  const assertAssistant = async () => {
    await waitFor(() => js(`new URLSearchParams(location.search).get('view')==='assistant' && !!document.querySelector('[data-assistant-page] textarea')`), 'assistant session route and composer');
    assert.equal(await js(`new URLSearchParams(location.search).has('session')`), false);
    assert.equal(await js(`document.querySelector('[data-rail-assistant]')?.getAttribute('data-active')`), 'true');
    assert.equal(await js(`!!document.querySelector('[data-assistant-profile-trigger]')`), true);
    assert.equal(await js(`!!document.querySelector('[data-assistant-page] .pudding-composer-mascot-anchor .assistant-appearance')`), true);
    assert.deepEqual(await js(`Array.from(document.querySelectorAll('[data-chat-pane-role="primary"]'), pane => pane.hasAttribute('data-assistant-page'))`), [true], 'assistant is the only primary conversation');
  };
  await navigate({session:ordinary.id});
  const historyLength = await js('history.length');
  await navigate({session:assistantID});
  await assertAssistant();
  assert.equal(await js('history.length'), historyLength + 1, 'canonicalization replaces the generic entry instead of pushing another');
  await js('history.back()');
  await waitFor(() => js(`new URLSearchParams(location.search).get('session')===${q(ordinary.id)}`), 'back returns to the previous conversation');
  await js('history.forward()');
  await assertAssistant();
  await navigate({session:ordinary.id});
  window.webContents.send('pudding:session:open', {sessionID:assistantID});
  await assertAssistant();
  await navigate({session:ordinary.id,split:assistantID});
  await assertAssistant();
  await waitFor(() => js(`!!document.querySelector('[data-chat-pane-role="split"] .pudding-conversation[data-session-id="${ordinary.id}"]')`), 'other conversation remains in split');
  assert.equal(await js(`new URLSearchParams(location.search).get('split')`), ordinary.id);
  await navigate({view:'tasks',session:assistantID});
  await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  assert.equal(await js(`new URLSearchParams(location.search).get('view')`), 'tasks', 'explicit task pages are not redirected by their source session');
  check('session-ID links, native notifications, history and split entries use the assistant page, profile control, mascot and selected sidebar');
  const item = await api('/studio/items','POST',{kind:'page', name:'Workspace artifact', body:'# Workspace regression\nKeep artifacts in the open workspace.'});
  for (const sessionID of [assistantID, ordinary.id]) {
    await api(`/sessions/${sessionID}/studio/items/${item.id}/open`, 'POST', {});
    await js(`Promise.all([import('/src/main.tsx'),import('/src/api/queryKeys.ts')]).then(([{router},{queryKeys}])=>router.options.context.queryClient.invalidateQueries({queryKey:queryKeys.studioMounts(${q(sessionID)})}))`);
  }
  const toggle = '[data-workspace-toggle]';
  const {text: focusLabels} = await require('./ui-text.cjs')(js, {exit: 'workspace.exitFocus'});
  const settle = () => waitFor(() => js(`!document.querySelector('.pudding-workspace-stage[data-transition="opening"], .pudding-workspace-stage[data-transition="closing"]')`), 'workspace transition settles');
  for (const [theme, width, rail] of [['light',1680,'wide'], ['dark',1100,'toolbar']]) {
    window.setContentSize(width, 920);
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme('${theme}'))`);
    for (const [label, sessionID, search] of [['ordinary',ordinary.id,{session:ordinary.id}], ['assistant',assistantID,{view:'assistant'}]]) {
      const conversation = `.pudding-conversation[data-session-id="${sessionID}"]`;
      const card = `${rail === 'wide' ? conversation : '[data-workspace-activity-preview]'} [data-conversation-activity-card]`;
      const expectArtifact = async description => {
        await waitFor(() => js(`document.querySelector(${q(conversation)})?.dataset.activityRail===${q(rail)}`), label+' activity layout '+rail);
        if (rail === 'toolbar') {
          window.webContents.sendInputEvent({type:'mouseMove', x:100, y:100});
          await waitFor(() => js(`!document.querySelector('${toggle}:hover')`), 'pointer leaves the workspace toggle before hovering again');
          const point = await js(`(() => {
            const r = document.querySelector('${toggle}').getBoundingClientRect();
            return {x:r.x+r.width/2, y:r.y+r.height/2};
          })()`);
          const zoom = window.webContents.getZoomFactor();
          window.webContents.sendInputEvent({type:'mouseMove', x:Math.round(point.x*zoom), y:Math.round(point.y*zoom)});
        }
        await waitFor(() => js(`document.querySelector(${q(card)})?.textContent.includes(${q(item.name)})`), label+description);
      };
      await navigate(search);
      await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceOpen(${q(sessionID)},false))`);
      await settle();
      await expectArtifact(' closed workspace shows artifact');
      await click(toggle);
      await waitFor(() => js(`document.querySelector('${toggle}')?.getAttribute('aria-expanded')==='true'`), 'workspace opens');
      await settle();
      assert.equal(await js(`!!document.querySelector(${q(card)})`), false, label+' open workspace hides duplicate artifact');
      await screenshot(`${label}-workspace-${theme}`);
      await click(toggle);
      await settle();
      await expectArtifact(' artifact returns after collapse');
      await click(card+' button[aria-label$="'+item.name+'"]');
      await waitFor(() => js(`document.querySelector('${toggle}')?.getAttribute('aria-expanded')==='true'`), 'artifact reveals workspace');
      await settle();
      assert.equal(await js(`!!document.querySelector(${q(card)})`), false);
      assert.equal(await js(`import('/src/main.tsx').then(({router})=>router.state.location.search.view || null)`), search.view || null, 'revealing artifact preserves conversation route');
      check(`${label} ${theme}: artifact hides on open, returns on collapse and reveals without changing route`);

      const enter = '[data-focus-toggle][aria-pressed="false"]';
      const exit = '[data-focus-toggle][aria-pressed="true"]';
      assert.equal(await js(`document.querySelector('${enter}').textContent.trim()`), '', 'enter focus stays icon-only');
      await click(enter);
      await click('[data-workspace-add]');
      const startPage = '[data-workspace-overview][aria-hidden="false"][aria-busy="false"]';
      await waitFor(() => js(`!!document.querySelector('${startPage}')`), 'focused new tab ready');
      assert.equal(await js(`!!document.querySelector('${toggle}')`), false, 'collapse is absent in focus');
      assert.equal(await js(`document.querySelector('${exit}').textContent.trim()`), focusLabels.exit);
      await click(exit);
      assert.equal(await js(`!!document.querySelector('[data-focus-conversation]')`), false);
      await click(toggle);
      await settle();
      await expectArtifact(' conversation returns after exiting focus and collapsing');
      await click(toggle);
      await settle();
      await waitFor(() => js(`!!document.querySelector('${startPage}')`), 'reopening restores the new tab');
      check(`${label} ${theme}: exit focus before collapsing, then reopen the same start page`);
    }
  }
  await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceOpen(${q(assistantID)},false))`);
  await settle();
  await js(`(async()=>{
    (await import('/src/state/aiRequestTargetStore.ts')).useAIRequestTargetStore.getState().select('studio:workspace',${q(assistantID)});
    (await import('/src/state/studioConversationStore.ts')).useStudioConversationStore.getState().update({presentation:'inline',mode:'full',expanded:'full'});
  })()`);
  for (let pass=0;pass<3;pass++) {
    await navigate({view:'assistant'});
    await assertAssistant();
    const frames=await js(`(async()=>{
      const {router}=await import('/src/main.tsx');
      const frames=[],deadline=performance.now()+5000;
      let started;
      const recording=new Promise(resolve=>{
        function sample(now){
          const avatar=document.querySelector('[data-studio-conversation] .pudding-composer-mascot-anchor [data-slot="mascot-scene-v1"]');
          if(avatar?.checkVisibility()) {
            started ??= now;
            frames.push({container:avatar.getBoundingClientRect().width,art:avatar.querySelector('.mascot-scene-prototype').getBoundingClientRect().width});
          }
          if(now>=deadline || started!==undefined && now-started>200)resolve(frames);else requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
      });
      await router.navigate({to:'/',search:{view:'studio',item:${q(item.id)}}});
      return recording;
    })()`);
    assert.ok(frames.length>1,'Studio assistant avatar is visible');
    assert.ok(frames.every(f=>f.container>0 && f.art<=f.container+1),`avatar never paints at the oversized scene default: ${JSON.stringify(frames)}`);
    assert.ok(Math.abs(frames.at(-1).art-frames.at(-1).container)<1,'avatar resolves to its actual display size');
  }
  check('switching from assistant conversation to Studio never paints an oversized, clipped mascot');
  await screenshot('studio-assistant-avatar');
  // A legacy session-only route saved before this fix must recover on a cold
  // renderer with no assistant/profile query cache.
  window.setContentSize(1680, 920);
  const reloadURL = await js(`(() => {
    localStorage.setItem('pudding.lastRoute.v1', JSON.stringify({session:${q(assistantID)}}));
    const url = new URL(location.href); url.search=''; url.hash=''; return url.href;
  })()`);
  await window.loadURL(reloadURL);
  await assertAssistant();
  await waitFor(() => js(`!!document.querySelector('[data-assistant-page] [data-conversation-activity-card]')`), 'restored assistant history and artifacts loaded');
  await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  assert.deepEqual(await js(`JSON.parse(localStorage.getItem('pudding.lastRoute.v1'))`), {view:'assistant'});
  await screenshot('assistant-session-route-restored');
  check('cold restore upgrades a persisted session-only link to the assistant page and saves the canonical route');
  // Both the fixed assistant and ordinary conversations have folders without a project.
  const folder = path.join(home, 'conversation-folder');
  fs.mkdirSync(folder);
  execFileSync('git', ['init', '--quiet', folder]);
  fs.writeFileSync(path.join(folder, 'consent.txt'), 'Saved conversation directory\n');
  const scratch = require('./session-workspace.cjs')(home, assistantID);
  const {text} = await require('./ui-text.cjs')(js, {sessionFiles: 'workspace.sessionFiles'});
  assert.equal((await api(`/sessions/${assistantID}`)).projectID || '', '');
  assert.equal((await api('/projects')).projects.length, 0, 'opening the assistant creates no project');
  const chooseMenu = async () => {
    await click('[data-assistant-menu]');
    await waitFor(() => js(`Array.from(document.querySelectorAll('[role="menuitem"]')).some(e=>e.textContent==='管理目录')`), 'directory action');
    await js(`Array.from(document.querySelectorAll('[role="menuitem"]')).find(e=>e.textContent==='管理目录').click()`);
    await waitFor(() => js(`!!document.querySelector('[role="dialog"] form')`), 'directory editor');
  };
  const originalPicker = dialog.showOpenDialog;
  dialog.showOpenDialog = async () => ({canceled:false, filePaths:[folder]});
  try {
    await chooseMenu();
    assert.equal(await js(`!!document.querySelector('[role="dialog"] input')`), false, 'directory editor has no project name');
    await js(`Array.from(document.querySelectorAll('[role="dialog"] button')).find(e=>e.textContent.includes('添加文件夹')).click()`);
    await waitFor(() => js(`document.querySelector('[role="dialog"]').textContent.includes('conversation-folder')`), 'chosen folder');
    await click('[role="dialog"] button[type="submit"]');
    await waitFor(() => js(`!document.querySelector('[role="dialog"]')`), 'directory saved');
  } finally { dialog.showOpenDialog = originalPicker; }
  assert.deepEqual((await api(`/sessions/${assistantID}/directories`)).rootDirs, [folder]);
  await api(`/sessions/${ordinary.id}/directories`, 'PUT', {rootDirs:[folder]});
  for (const [label, sid, search] of [['assistant',assistantID,{view:'assistant'}], ['ordinary',ordinary.id,{session:ordinary.id}]]) {
    await navigate(search);
    await js(`import('/src/state/workspaceStore.ts').then(m=>m.openWorkspaceView(${q(sid)},'project'))`);
    await waitFor(() => js(`document.querySelector('[data-project-workspace]')?.textContent.includes('conversation-folder') && document.querySelector('[data-project-workspace]')?.textContent.includes('本会话')`), label+' folder source');
    if (sid === assistantID) {
      const tempRoot = (await api(`/sessions/${sid}/project/tree`)).roots.find(root=>root.temporary);
      assert.ok(tempRoot, 'empty scratch stays authorized');
      await waitFor(() => js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.getQueryData(['session',${q(sid)},'project','tree',${q(tempRoot.id)},'.'])?.entries.length===0)`), 'empty scratch listing loaded');
      assert.equal(await js(`document.querySelector('[data-project-tree]').textContent.includes(${q(text.sessionFiles)})`), false);
      const result = path.join(scratch, 'temporary-result.txt');
      fs.writeFileSync(result, 'temporary output');
      await waitFor(() => js(`document.querySelector('[data-project-tree]')?.textContent.includes(${q(text.sessionFiles)})`), 'session folder appears after external file creation');
      await screenshot('temporary-files-visible');
      await click('[data-project-workspace] button[aria-label="源代码管理"]');
      await waitFor(() => js(`document.querySelector('[data-project-git-list]')?.textContent.includes('consent.txt')`), 'Git status loaded');
      assert.equal(await js(`document.querySelector('[data-project-git-list]').textContent.includes(${q(text.sessionFiles)})`), false, 'unversioned session files do not appear as a repository');
      execFileSync('git', ['init', '--quiet', scratch]);
      await waitFor(() => js(`document.querySelector('[data-project-git-repositories]')?.textContent.includes(${q(text.sessionFiles)})`), 'initialized scratch repository appears');
      fs.rmSync(path.join(scratch, '.git'), {recursive:true, force:true});
      await waitFor(() => js(`!document.querySelector('[data-project-git-repositories]')?.textContent.includes(${q(text.sessionFiles)})`), 'removed scratch Git repository disappears');
      await click('[data-project-workspace] button[aria-label="项目文件"]');
      fs.unlinkSync(result);
      await waitFor(() => js(`!document.querySelector('[data-project-tree]')?.textContent.includes(${q(text.sessionFiles)})`), 'empty session folder disappears again');
      check('file watching hides empty session folders and restores them when files arrive');
    }
    await waitFor(() => js(`!!document.querySelector('[data-project-workspace] button[aria-label="源代码管理"]')`), label+' Git without project');
    await click('[data-project-workspace] button[aria-label="源代码管理"]');
    await waitFor(() => js(`document.querySelector('[data-project-git-list]')?.textContent.includes('consent.txt')`), label+' Git status');
    await screenshot(label+'-session-directories');
    assert.equal((await api(`/sessions/${sid}`)).projectID || '', '');
  }
  await navigate({view:'assistant'});
  await chooseMenu();
  await click('[role="dialog"] button[aria-label="移除目录“conversation-folder”"]');
  await click('[role="dialog"] button[type="submit"]');
  await waitFor(() => js(`!document.querySelector('[role="dialog"]') && !document.querySelector('[data-project-workspace] button[aria-label="源代码管理"]')`), 'revoked roots and Git disappear');
  assert.deepEqual((await api(`/sessions/${assistantID}/directories`)).rootDirs, []);
  assert.deepEqual((await api(`/sessions/${ordinary.id}/directories`)).rootDirs, [folder], 'other conversation retains independent consent');
  assert.equal((await api('/projects')).projects.length, 0, 'directory editing never creates a project');
  check('assistant and ordinary conversation folders appear in files and Git without a project; folder-only management saves and revokes independently');

  // Exercise a real guest surface across both layouts without starting a call.
  window.setContentSize(1600, 920);
  await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceOpen(${q(assistantID)}, false))`);
  await settle();
  const tab = await api(`/sessions/${assistantID}/browser/tabs`, 'POST');
  await api(`/sessions/${assistantID}/browser/tabs/${tab.id}/open`, 'POST', {url: process.env.PUDDING_DEV_URL + '/__workspace_smoke?call=1'});
  const preview = `[data-browser-preview="${tab.id}"]`;
  const live = `[data-live-preview="${assistantID}"]`;
  const assertPreview = parent => waitFor(() => js(`(() => {
    const pip = document.querySelector('${parent} ${preview}');
    const surfaces = document.querySelectorAll('[data-pip="true"][data-anchored="true"]');
    if (!pip || document.querySelectorAll('${preview}').length !== 1 || surfaces.length !== 1) return false;
    const r = pip.getBoundingClientRect(), f = surfaces[0].getBoundingClientRect();
    return r.width > 0 && Math.abs(r.top - f.top) <= 2 && Math.abs(r.left - f.left) <= 2 &&
      document.elementFromPoint(r.x+r.width/2, r.y+r.height/2)?.closest('${preview}') === pip;
  })()`), 'one aligned and clickable browser preview in ' + parent);
  await assertPreview('[data-activity-surface]');
  await js(`import('/src/state/assistantLiveStore.ts').then(({useAssistantLive}) => {
    const canvas = document.createElement('canvas');
    canvas.width=640; canvas.height=360;
    const stream=canvas.captureStream(1);
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#164e63'; ctx.fillRect(0,0,640,360);
    ctx.fillStyle='#5eead4'; ctx.fillRect(200,120,240,120);
    useAssistantLive.setState({
    compact:false, view:{stream,source:'camera'}, call:{sessionID:${q(assistantID)}, controller:new AbortController(), voice:'Lumi',
      options:{model:'gemini-live-1',profileID:'fixture',voice:'Lumi',thinkingLevel:'medium'},
      state:{id:'preview',phase:'connected',video:'frames',seconds:1,muted:false,speaking:false,level:0,user:'',answer:'',receipt:''}}
    });
  })`);
  const assertSharedVideo = () => waitFor(() => js(`(() => {
    const panel=document.querySelector('${live}')?.closest('section');
    const video=panel?.querySelector('video');
    if (!video?.videoWidth || video.paused) return false;
    const rect=video.getBoundingClientRect(), area=panel.getBoundingClientRect();
    const mic=panel.querySelector('button[aria-pressed]')?.getBoundingClientRect();
    return rect.height>0 && mic && rect.bottom<mic.top &&
      Math.abs(rect.x+rect.width/2-area.x-area.width/2)<2;
  })()`), 'moving video centered above the call controls');
  await assertPreview(live);
  await assertSharedVideo();
  assert.equal(await js(`!!document.querySelector('[data-activity-surface] ${preview}')`), false);
  await screenshot('assistant-live-browser-preview');
  window.setContentSize(900, 920);
  await waitFor(() => js(`!!document.querySelector('${live}') && !document.querySelector('${preview}, [data-pip="true"][data-anchored="true"]')`), 'narrow call releases the preview');
  await assertSharedVideo();
  window.setContentSize(1600, 920);
  await assertPreview(live);
  await js(`import('/src/state/assistantLiveStore.ts').then(({useAssistantLive}) => useAssistantLive.setState({compact:true}))`);
  await assertPreview('[data-activity-surface]');
  await js(`import('/src/state/assistantLiveStore.ts').then(({useAssistantLive}) => {
    useAssistantLive.getState().view.stream.getTracks().forEach(t=>t.stop());
    useAssistantLive.setState({call:undefined,compact:false,view:{}});
  })`);
  await click(preview);
  await waitFor(() => js(`document.querySelector('[data-workspace-tab-key="browser:${tab.id}"]') && !document.querySelector('${preview}')`), 'opening the browser removes the duplicate preview');
  await settle();
  assert.equal(await js(`import('/src/state/workspaceStore.ts').then(m=>m.getWorkspaceSessionUI(${q(assistantID)}).activeTab)`), 'browser:' + tab.id);
  check('Live and Chat share the same browser, release it on narrow layouts and reveal its exact tab');
};
