const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {webContents} = require('electron');

// Non-game fixture verifies runtime state and durable item data through the real guest bridge.
module.exports = async ({api, js, waitFor, check, screenshot, window, token}) => {
  const code = `import {useState} from 'react';
import {pudding,useWidgetState,useStorage} from '@pudding/widget';
export default function App(){
 const local=useWidgetState(), saved=useStorage();
 const [error,setError]=useState('');
 const submit=async()=>{try{if(!saved.data)return;await pudding.storage.write({expectedVersion:saved.data.version,data:{tasks:['Review draft']}});setError('')}catch(e){setError(String(e))}};
 return <main style={{padding:32}}><h1>Shared task list</h1>
  <p data-local>{Number(local.data.step||0)}</p><button data-step onClick={()=>pudding.state.write({expectedVersion:local.version,data:{step:Number(local.data.step||0)+1}})}>Next step</button>
  <p data-tasks>{JSON.stringify(saved.data?.data.tasks||[])}</p><p data-version>{saved.data?.version ?? 'loading'}</p>
  <button data-save disabled={!saved.data} onClick={submit}>Save task</button><p data-error>{error||saved.error?.message}</p></main>;
}`;
  async function create(name) {
    let item=await api('/studio/items','POST',{kind:'widget',name});
    let draft=await api(`/studio/items/${item.id}/draft`,'POST',{});
    for(const [path,content] of Object.entries({
      'widget.json':JSON.stringify({schemaVersion:1,sdkVersion:'1',entry:'src/App.tsx',sources:{},operations:{}}),
      'src/App.tsx':code,
    })) draft=await api(`/studio/items/${item.id}/draft/file`,'PUT',{path,content,expectedDraftHash:draft.draftHash});
    item=await api(`/studio/items/${item.id}/draft/commit`,'POST',{expectedDraftHash:draft.draftHash,clientRequestID:randomUUID()});
    const build=await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${JSON.stringify(token)},${JSON.stringify(item.id)},${JSON.stringify(item.headRevision)}))`);
    assert.equal(build.ok,true,JSON.stringify(build.diagnostics));
    return api(`/studio/items/${item.id}/activate`,'POST',{expectedRevision:item.revision,revisionHash:item.headRevision});
  }
  const first=await create('Shared tasks'), second=await create('Separate tasks');
  const selector=(item,session='library')=>`webview[data-session-id="${session}"][data-widget-guest^="${item.id}:"][data-widget-ready="true"]`;
  async function guest(item,session='library') {
    await waitFor(()=>js(`document.querySelector(${JSON.stringify(selector(item,session))})?.closest('[data-widget-runtime]')?.dataset.presentation==='workspace'`),'guest visible');
    const page=webContents.fromId(await js(`document.querySelector(${JSON.stringify(selector(item,session))}).getWebContentsId()`));
    await waitFor(()=>page.executeJavaScript(`document.querySelector('[data-version]')?.textContent!=='loading'`),'storage loaded');
    return page;
  }
  async function studio(item) {
    await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{view:'studio',item:${JSON.stringify(item.id)}}})})()`);
    return guest(item);
  }
  const values=page=>page.executeJavaScript(`Object.fromEntries(['local','version','tasks','error'].map(key=>[key,document.querySelector('[data-'+key+']')?.textContent]))`);
  const press=async(page,selector)=>{
    const point=await page.executeJavaScript(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
    for(const type of ['mouseMove','mouseDown','mouseUp']) page.sendInputEvent({type,...point,...(type==='mouseMove'?{}:{button:'left',clickCount:1})});
  };
  let current=await studio(first);
  assert.deepEqual(await values(current),{local:'0',version:'0',tasks:'[]',error:''});
  await press(current,'[data-step]');
  await waitFor(async()=>(await values(current)).local==='1','local state updated');
  await press(current,'[data-save]');
  await waitFor(async()=>(await values(current)).version==='1','persistent write reflected via subscription');
  assert.deepEqual((await api(`/studio/items/${first.id}/data`)).data,{tasks:['Review draft']});
  assert.deepEqual((await api(`/studio/items/${second.id}/data`)).data,{});
  check('real guest state and persistent data work through distinct SDK paths; item data is isolated');

  const other=await studio(second);
  assert.equal((await values(other)).local,'0');
  current=await studio(first);
  assert.equal((await values(current)).local,'1','switching Studio tabs retains current runtime state');
  // Another authenticated view writes. Polling must observe it without a local UI event.
  await api(`/studio/items/${first.id}/data`,'PUT',{revisionHash:first.activeRevision,expectedVersion:1,data:{tasks:['Review draft','Submit form']}});
  await waitFor(async()=>(await values(current)).version==='2','visible storage refresh sees another view');
  check('tab switches preserve runtime state; external writes refresh the visible shared data');

  const session=await api('/sessions','POST',{provider:'mock',model:'mock',title:'Shared data reader'});
  const mount=await api(`/sessions/${session.id}/studio/items/${first.id}/open`,'POST',{});
  await js(`(async()=>{const {router}=await import('/src/main.tsx');const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${JSON.stringify(session.id)},true);w.setWorkspaceActiveTab(${JSON.stringify(session.id)},${JSON.stringify('studio:'+mount.id)});await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{session:${JSON.stringify(session.id)}}})})()`);
  const sessionPage=await guest(first,session.id);
  assert.equal((await values(sessionPage)).version,'2');
  assert.equal((await values(sessionPage)).local,'0','separate runtime has separate temporary state');
  check('a session and Studio read the same Widget storage, with separate page state');
  await press(sessionPage,'[data-step]');
  await waitFor(async()=>(await values(sessionPage)).local==='1','session page committed');
  await js(`document.querySelector('[data-workspace-tab-key="studio:${mount.id}"] .pudding-workspace-tab-close').click()`);
  await waitFor(()=>js(`!document.querySelector(${JSON.stringify(selector(first,session.id))})`),'conversation widget tab closed');
  await js(`import('/src/state/workspaceStore.ts').then(w=>w.openWorkspaceTab(${JSON.stringify(session.id)},${JSON.stringify('studio:'+mount.id)}))`);
  const reopenedSession=await guest(first,session.id);
  assert.equal((await values(reopenedSession)).local,'0');
  assert.equal((await values(reopenedSession)).version,'2');
  check('conversation tab close clears only its own page state through the real workspace close path');

  // An authoring inspection can share the mounted guest. Explicit close must
  // dismiss that registration too, not leave a live guest with a deleted lease.
  await press(reopenedSession,'[data-step]');
  await waitFor(async()=>(await values(reopenedSession)).local==='1','page ready before preview close');
  await js(`import('/src/studio/previewRuntime.ts').then(m=>m.showWidgetPreview(${JSON.stringify({sessionID:session.id,id:first.id,mountID:mount.id,revisionHash:first.activeRevision})}))`);
  await js(`document.querySelector('[data-workspace-tab-key="studio:${mount.id}"] .pudding-workspace-tab-close').click()`);
  await waitFor(()=>js(`!document.querySelector(${JSON.stringify(selector(first,session.id))})`),'explicit close destroys the shared authoring preview');
  assert.equal(await js(`import('/src/studio/previewRuntime.ts').then(m=>!!m.getWidgetPreviews()[${JSON.stringify(session.id)}])`),false);
  check('closing a conversation widget also dismisses its authoring preview');

  const secondMount=await api(`/sessions/${session.id}/studio/items/${second.id}/open`,'POST',{});
  await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();const w=await import('/src/state/workspaceStore.ts');w.openWorkspaceTab(${JSON.stringify(session.id)},${JSON.stringify('studio:'+mount.id)});w.openWorkspaceTab(${JSON.stringify(session.id)},${JSON.stringify('studio:'+secondMount.id)});w.setWorkspaceTabOrder(${JSON.stringify(session.id)},${JSON.stringify(['project','studio:'+mount.id,'studio:'+secondMount.id])})})()`);
  const secondPage=await guest(second,session.id);
  await press(secondPage,'[data-step]');
  await waitFor(async()=>(await values(secondPage)).local==='1','second page ready before partial close');
  // Fail only the second DELETE, after the first page was really deleted.
  await js(`window.__widgetSmokeFetch=window.fetch;window.__widgetCloseFailed=false;window.fetch=(url,options)=>{if(options?.method==='DELETE'&&String(url).includes('/studio/items/${second.id}/pages')){window.__widgetCloseFailed=true;return Promise.resolve(new Response(JSON.stringify({error:'simulated close failure'}),{status:500,headers:{'Content-Type':'application/json'}}))}return window.__widgetSmokeFetch(url,options)};true`);
  try {
    const closeAll = await js(`import('/src/i18n/index.ts').then(m=>m.translate('workspace.closeAllTabs'))`);
    await js(`document.querySelector('[data-workspace-tab-key="studio:${secondMount.id}"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:400,clientY:70}))`);
    await waitFor(()=>js(`Array.from(document.querySelectorAll('[role=menuitem]')).some(e=>e.textContent===${JSON.stringify(closeAll)})`),'close-all menu');
    await js(`Array.from(document.querySelectorAll('[role=menuitem]')).find(e=>e.textContent===${JSON.stringify(closeAll)}).click()`);
    await waitFor(()=>js(`window.__widgetCloseFailed`),'second close rejected');
    await waitFor(()=>js(`!document.querySelector('[data-workspace-tab-key="studio:${mount.id}"]')`),'successfully cleared page removed before later failure');
    assert.equal(await js(`!!document.querySelector('[data-workspace-tab-key="studio:${secondMount.id}"]')`),true);
    assert.equal((await values(secondPage)).local,'1');
    check('partial close-all failure removes cleared tabs and preserves the failed page');
  } finally {
    await js(`window.fetch=window.__widgetSmokeFetch;delete window.__widgetSmokeFetch;delete window.__widgetCloseFailed`);
  }

  current=await studio(first);
  // The real UI close path tears down the library runtime; reopening starts fresh.
  await js(`(async()=>{
    const {translate}=await import('/src/i18n/index.ts');
    const label=translate('studio.closeTab')+' '+${JSON.stringify(first.name)};
    const close=Array.from(document.querySelectorAll('button')).find(b=>b.getAttribute('aria-label')===label);
    if(!close)throw new Error('Missing Studio close action: '+label);
    close.click();
  })()`);
  await waitFor(()=>js(`!document.querySelector(${JSON.stringify(selector(first))})`),'closed library guest destroyed');
  current=await studio(first);
  assert.equal((await values(current)).local,'0');
  assert.equal((await values(current)).version,'2');
  await press(current,'[data-step]');
  await waitFor(async()=>(await values(current)).local==='1','state committed before renderer reload');
  window.webContents.reload();
  await waitFor(()=>js(`document.readyState==='complete'`),'renderer reloaded');
  current=await guest(first);
  assert.equal((await values(current)).local,'1');
  assert.equal((await values(current)).version,'2');
  assert.equal((await values(current)).error,'');
  await screenshot('widget-state-storage');
  check('explicit close/reopen resets page state; renderer reload preserves committed state and shared data');
};
