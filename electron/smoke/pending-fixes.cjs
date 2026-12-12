// Source Electron/Vite/daemon acceptance for directory leases and close vetoes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { Menu, webContents } = require('electron');

module.exports = async ({api, js, waitFor, click, clickText, check, screenshot, projectID, projectRoot, sessionID, window, leaveChoices, leaveWarnings}) => {
  const q = JSON.stringify;
  const route = `/sessions/${sessionID}/browser/tabs`;
  const tabs = [];
  for (let i=0;i<3;i++) tabs.push(await api(route, 'POST', {}));
  await js(`(async()=>{const {router}=await import('/src/main.tsx'); const w=await import('/src/state/workspaceStore.ts'); await router.options.context.queryClient.invalidateQueries({queryKey:['session',${q(sessionID)},'browser-tabs']}); w.openWorkspaceTab(${q(sessionID)},w.browserWorkspaceTabKey(${q(tabs[1].id)}));})()`);
  const guests = [];
  for (const [i, tab] of tabs.entries()) {
    const url = `${process.env.PUDDING_DEV_URL}/__workspace_smoke?close=${i}`;
    await api(`${route}/${tab.id}/open`, 'POST', {url});
    let guest;
    await waitFor(()=>{guest=webContents.getAllWebContents().find(c=>c.getType()==='webview'&&c.getURL()===url); return Boolean(guest);}, 'real close fixture guest');
    guests.push(guest);
  }
  const revealClose = async () => {
    await js(`document.querySelector('[data-workspace-tab-key="browser:${tabs[1].id}"]').scrollIntoView({inline:'center'})`);
    const point = await js(`(()=>{const r=document.querySelector('[data-workspace-tab-key="browser:${tabs[1].id}"]').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()`);
    window.webContents.sendInputEvent({type:'mouseMove',...point});
    await waitFor(()=>js(`getComputedStyle(document.querySelector('[data-workspace-tab-key="browser:${tabs[1].id}"] .pudding-workspace-tab-close')).pointerEvents !== 'none'`),'hover reveals close control');
  };
  const original = guests[1];
  await original.executeJavaScript(`document.querySelector('input').value='尚未提交的内容'; window.onbeforeunload=e=>{e.preventDefault();e.returnValue='';}; void 0;`, true);
  await waitFor(()=>js(`Boolean(document.querySelector('[data-workspace-tab-key="browser:${tabs[1].id}"] .pudding-workspace-tab-close'))`),'close button');
  await js(`(async()=>{const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceActiveTab(${q(sessionID)},w.browserWorkspaceTabKey(${q(tabs[1].id)}));await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));document.querySelector('[data-workspace-tab-key="browser:${tabs[1].id}"]').scrollIntoView({inline:'center'});})()`);
  await revealClose();
  leaveChoices.push(1);
  await click(`[data-workspace-tab-key="browser:${tabs[1].id}"] .pudding-workspace-tab-close`);
  await waitFor(()=>leaveWarnings.length===1,'native stay choice');
  await waitFor(()=>js(`!document.querySelector('[data-workspace-tab-key="browser:${tabs[1].id}"] .pudding-workspace-tab-close').disabled`),'close cancellation settles');
  assert.equal(original.isDestroyed(),false);
  assert.equal(await original.executeJavaScript(`document.querySelector('input').value`),'尚未提交的内容');
  assert.equal((await api(route)).tabs.some(t=>t.id===tabs[1].id),true);
  const lastClosed = () => js(`import('/src/state/workspaceStore.ts').then(m => m.lastClosedBrowserTab(${q(sessionID)})?.url || '')`);
  assert.equal(await lastClosed(), '', 'Stay does not add a closed tab');
  check('single close: native Stay retains canonical tab, original guest and draft');
  leaveChoices.push(1);
  const point=await js(`(()=>{const r=document.querySelector('[data-workspace-tab-key="browser:${tabs[1].id}"]').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()`);
  window.webContents.sendInputEvent({type:'mouseDown',...point,button:'right',clickCount:1});
  window.webContents.sendInputEvent({type:'mouseUp',...point,button:'right',clickCount:1});
  const label = key => js(`import('/src/i18n/index.ts').then(m => m.translate(${q(key)}, 'zh-CN'))`);
  await clickText(await label('workspace.closeAllTabs'),'[role="menuitem"]');
  await waitFor(()=>leaveWarnings.length===2,'batch stay choice');
  await waitFor(()=>js(`!document.querySelector('[data-workspace-tab-key="browser:${tabs[1].id}"] .pudding-workspace-tab-close').disabled`),'batch cancellation settles');
  assert.equal(guests[0].isDestroyed(),true);
  assert.equal(original.isDestroyed(),false);
  assert.equal(guests[2].isDestroyed(),false);
  assert.equal(await original.executeJavaScript(`document.querySelector('input').value`),'尚未提交的内容');
  await screenshot('browser-close-cancel');
  check('batch close stops at Stay; previously closed tab stays closed and remaining guests survive');
  await js(`document.querySelector('[data-workspace-tab-key="browser:${tabs[1].id}"]').scrollIntoView({inline:'center'})`);
  await revealClose();
  leaveChoices.push(0);
  await click(`[data-workspace-tab-key="browser:${tabs[1].id}"] .pudding-workspace-tab-close`);
  await waitFor(()=>original.isDestroyed(),'confirmed page closes');
  await waitFor(async()=>!(await api(route)).tabs.some(t=>t.id===tabs[1].id),'confirmed canonical tab removed');
  assert.equal(leaveChoices.length,0);

  const reopen = Menu.getApplicationMenu().getMenuItemById('reopen-browser-tab');
  assert.equal(reopen.accelerator, 'CmdOrCtrl+Shift+T');
  const closedURL = i => `${process.env.PUDDING_DEV_URL}/__workspace_smoke?close=${i}`;
  // A surviving tab at the same URL must not replace a closed tab.
  await api(`${route}/${tabs[2].id}/open`, 'POST', {url:closedURL(1)});
  await waitFor(()=>js(`!document.querySelector('[data-workspace-tab-key="browser:${tabs[2].id}"] .pudding-workspace-tab-close').disabled`),'close settled');
  for (const i of [1,0]) {
    assert.equal(await lastClosed(), closedURL(i));
    reopen.click();
    await waitFor(async () => {
      const tab = (await api(route)).tabs.find(t => t.url === closedURL(i) && !tabs.some(old => old.id === t.id));
      return tab && (await lastClosed()) !== closedURL(i) && js(`Boolean(document.querySelector('[data-workspace-tab-key="browser:${tab.id}"][data-selected="true"]'))`);
    }, 'restored browser tab selected with a new ID');
  }
  assert.equal((await api(route)).tabs.length, 3);
  assert.equal(await lastClosed(), '');
  check('File menu reopens closed tabs in reverse order including a duplicate URL, ignoring cancelled closes');

  const extra=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'pudding-lease-smoke-')));
  fs.writeFileSync(path.join(extra,'input.txt'),'permission fixture');
  const failures=[],results=[];
  const provider=http.createServer(async(req,res)=>{
    try {
      let raw='';for await(const chunk of req)raw+=chunk;
      const body=JSON.parse(raw), last=body.messages.findLastIndex(m=>m.role==='user');
      const outputs=body.messages.slice(last+1).filter(m=>m.role==='tool');
      const send=(delta,finish)=>res.write(`data: ${JSON.stringify({choices:[{index:0,delta,finish_reason:finish}]})}\n\n`);
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      if(!body.tools?.some(t=>t.function.name==='builtin_command_run'))send({content:'Directory lease acceptance'},'stop');
      else if(outputs.length){
        // Model output starts with JSON metadata, followed by separate stdout blocks.
        results.push(JSON.parse(outputs.at(-1).content.split('\n', 1)[0]));
        send({content:'Completed'},'stop');
      }
      else {
        const capability=JSON.stringify(body.messages[last]).includes('CAP');
        const name=capability?'builtin_request_capability':'builtin_command_run';
        const args=capability?{targetMode:'code',reason:'读取临时授权目录',projectDirs:[extra]}:{scope:'project',cwd:projectRoot,command:`cat '${path.join(extra,'input.txt').replaceAll("'","'\\''")}'`};
        send({tool_calls:[{index:0,id:`lease-${results.length}`,type:'function',function:{name,arguments:JSON.stringify(args)}}]},'tool_calls');
      }
      res.end('data: [DONE]\n\n');
    }catch(error){failures.push(error.message);res.destroy(error);}
  });
  await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
  try {
    await api('/providers','POST',{id:'lease-smoke',displayName:'Lease smoke',protocol:'openai-compatible',baseURL:`http://127.0.0.1:${provider.address().port}/v1`,apiKey:'fixture',models:[{id:'lease',contextWindow:64000,capabilities:{tools:true},limits:{maxOutputTokens:2048}}]});
    const sess=await api('/sessions','POST',{title:'临时目录授权验收',provider:'lease-smoke',model:'lease',projectID});
    await api(`/sessions/${sess.id}`,'PATCH',{activeMode:'code',modeLease:'session'});
    await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});await router.navigate({to:'/',search:{session:${q(sess.id)}}});})()`);
    let sequence=0;
    const submit=text=>api(`/sessions/${sess.id}/submit`,'POST',{clientMessageID:`lease-${++sequence}`,text});
    const complete=turn=>waitFor(async()=>{assert.deepEqual(failures,[]);return(await api(`/sessions/${sess.id}/turns/${turn.turnID}`)).status==='completed';},'permission turn completed');
    const cap=await submit('CAP');
    await waitFor(()=>js(`document.querySelector('[data-approval-panel]')?.textContent.includes(${q(extra)})`),'directory approval visible');
    await click('[data-approval-panel] [role="option"]:nth-child(2)');
    await complete(cap);
    assert.deepEqual((await api(`/projects/${projectID}`)).rootDirs,[projectRoot]);
    const directories = () => api(`/sessions/${sess.id}/directories`);
    assert.deepEqual((await directories()).rootDirs,[extra]);
    assert.deepEqual((await api(`/sessions/${sess.id}/command-approvals`)).projectDirs,[]);
    const reused=await submit('READ');await complete(reused);
    assert.equal(results.at(-1).ok,true,JSON.stringify(results.at(-1)));assert.equal(results.at(-1).execution,'sandbox');
    assert.equal((await api(`/sessions/${sess.id}/approvals`)).approvals.length,0);
    check('session directory grant leaves shared project unchanged and authorizes a later sandboxed read');
    const row=`[data-sidebar="menu-item"]:has([data-session-item-id="${sess.id}"])`;
    await js(`document.querySelector(${q(row)}).scrollIntoView({block:'nearest'})`);
    await click(`${row} button[aria-label="${await label('session.actions')}"]`);
    await clickText(await label('project.manageDirectories'),'[role="menuitem"]');
    const remove = (await label('project.removeDirectory')).replace('{name}', path.basename(extra));
    await click(`[data-project-directory="${extra}"] button[aria-label="${remove}"]`);
    await clickText(await label('common.save'), '[role="dialog"] button');
    await waitFor(async () => (await directories()).rootDirs.length === 0, 'session directory revoked');
    const combined=await submit('READ');
    await waitFor(()=>js(`document.querySelector('[data-command-directory-approval]')?.textContent.includes(${q(extra)})`),'combined command and directory approval');
    await screenshot('combined-command-directory-approval');
    await click('[data-approval-panel] [role="option"]:first-child');
    await complete(combined);
    assert.equal(results.at(-1).ok,true,JSON.stringify(results.at(-1)));assert.equal(results.at(-1).execution,'sandbox');
    assert.deepEqual((await api(`/sessions/${sess.id}/command-approvals`)).projectDirs,[]);
    assert.deepEqual((await directories()).rootDirs,[]);
    assert.deepEqual((await api(`/projects/${projectID}`)).rootDirs,[projectRoot]);
    check('revocation clears directory lease; next external command gets one call-scoped confirmation and remains sandboxed');
  } finally {await new Promise(resolve=>provider.close(resolve));fs.rmSync(extra,{recursive:true,force:true});}
};
