const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

module.exports = async ({api,js,waitFor,click,clickText,check,screenshot,token}) => {
  const q = JSON.stringify;
  async function fixture(name, activeHead=false) {
    const files={'widget.json':q({schemaVersion:1,sdkVersion:'1',entry:'src/App.tsx',sources:{},operations:{}}),'src/App.tsx':'export default ()=> <p>Initial</p>'};
    let item=await api('/studio/items','POST',{kind:'widget',name,clientRequestID:randomUUID(),initialFiles:files});
    const hashes=[];
    for(let n=0;n<3;n++) {
      let draft=await api(`/studio/items/${item.id}/draft`);
      draft=await api(`/studio/items/${item.id}/draft/file`,'PUT',{path:'src/App.tsx',content:`export default ()=> <p>${name} version ${n}</p>`,expectedDraftHash:draft.draftHash});
      item=await api(`/studio/items/${item.id}/draft/commit`,'POST',{expectedDraftHash:draft.draftHash,clientRequestID:randomUUID()});
      hashes.push(item.headRevision);
      const built=await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);
      assert.equal(built.ok,true,q(built.diagnostics));
    }
    item=await api(`/studio/items/${item.id}/activate`,'POST',{expectedRevision:item.revision,revisionHash:hashes[activeHead?2:0]});
    return {item,hashes};
  }
  const pin = id => api(`/studio/items/${id}/pages/select`,'POST',{scope:'library'}).then(r=>r.revisionHash);
  const uiPin = id => js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.getQueryData(['widget-page-selection',${q(id)},'library'])?.revisionHash)`);
  const open = async ({item}) => {
    await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['studio']});await router.navigate({to:'/',search:{view:'studio',item:${q(item.id)},revision:${q(item.headRevision)}}})})()`);
    await waitFor(async()=>!!await uiPin(item.id),'initial page selected');
    await waitFor(()=>js(`!!document.querySelector('webview[data-widget-guest^="${item.id}:"][data-widget-ready="true"]')`),'widget ready');
  };
  const history = async () => { await click('button[aria-label="更多操作"]'); await clickText('版本历史','[role="menuitem"]'); await waitFor(()=>js("!!document.querySelector('[data-widget-preview]')"),'history loaded'); };
  const activate = async () => { await waitFor(()=>js("!!document.querySelector('[data-widget-activate]:not(:disabled)')"),'activation available'); await click('[data-widget-activate]'); };
  const complete = async (f,hash=f.hashes[2]) => {
    await waitFor(async()=>await uiPin(f.item.id)===hash,'UI selected requested version');
    await waitFor(()=>js("!document.querySelector('[data-widget-activation-error]')"),'activation settled without error');
    assert.equal((await api(`/studio/items/${f.item.id}`)).activeRevision,hash);
    assert.equal(await pin(f.item.id),hash);
  };
  const arm = (f,step,mode,other=f.hashes[1]) => js(`(()=>{
    const original=window.fetch.bind(window),id=${q(f.item.id)},step=${q(step)},mode=${q(mode)},other=${q(other)};
    const state=window.__activationFault={original,calls:[],hit:false};
    window.fetch=async(input,init)=>{
      const route=new URL(String(input),location.href).pathname;
      const body=init?.body?JSON.parse(init.body):{};
      if(state.offline&&route==='/studio/items/'+id&&(!init?.method||init.method==='GET'))return new Response(JSON.stringify({error:'read unavailable fixture'}),{status:503});
      const relevant=init?.method==='POST'&&route.startsWith('/studio/items/'+id+'/');
      if(relevant)state.calls.push({route,body});
      const match=relevant&&route.endsWith('/'+step)&&(step!=='pages/select'||body.revisionHash);
      if(match&&!state.hit){
        state.hit=true;
        if(mode==='offline'){state.offline=true;throw new TypeError('selection unavailable fixture')}
        if(mode==='before')throw new TypeError('selection unavailable fixture');
        if(mode==='race'){
          const itemURL=new URL(String(input),location.href);itemURL.pathname='/studio/items/'+id;
          const current=await(await original(itemURL.toString(),{headers:init.headers})).json();
          itemURL.pathname+='/activate';
          const changed=await original(itemURL.toString(),{...init,body:JSON.stringify({expectedRevision:current.revision,revisionHash:other})});
          if(!changed.ok)throw new Error('race fixture failed');
        }
        const response=await original(input,init);
        state.status=response.status;
        if(mode==='after')throw new TypeError('committed response lost fixture');
        if(mode==='hold')return new Promise(resolve=>{state.release=()=>resolve(response)});
        return response;
      }
      return original(input,init);
    };
  })()`);
  const disarm = () => js('window.fetch=window.__activationFault.original;delete window.__activationFault');
  const calls = () => js('window.__activationFault.calls');
  const writes = async () => (await calls()).filter(c=>c.route.endsWith('/activate'));

  const lost=await fixture('Lost activation response');
  await open(lost); await arm(lost,'activate','after');
  try {
    await activate(); await complete(lost);
    assert.equal((await writes()).length,1);
    assert.equal(await js('window.__activationFault.status'),200);
    check('successful activation with a lost reply reconciles metadata and finishes the page without repeating activation');
  } finally { await disarm(); }

  for(const mode of ['before','after']) {
    const f=await fixture(`Selection ${mode}`);
    await open(f); await arm(f,'pages/select',mode);
    try {
      await activate();
      await waitFor(()=>js("!!document.querySelector('[data-widget-activation-retry]')"),'partial-success retry visible');
      assert.equal((await api(`/studio/items/${f.item.id}`)).activeRevision,f.hashes[2]);
      assert.equal(await js("!!document.querySelector('[data-widget-activate]')"),false,'activation facts update even when selection failed');
      await click('[data-widget-activation-retry]'); await complete(f);
      assert.equal((await writes()).length,1);
      assert.equal((await calls()).filter(c=>c.route.endsWith('/pages/select')&&c.body.revisionHash).length,2);
      check(`page selection ${mode==='before'?'failure':'lost reply'} retains a visible retry and does not activate twice`);
    } finally { await disarm(); }
  }

  const offline=await fixture('Selection and reconciliation unavailable');
  await open(offline); await arm(offline,'pages/select','offline');
  try {
    await activate();
    await waitFor(()=>js("!!document.querySelector('[data-widget-activation-retry]')"),'retry after unavailable reconciliation');
    // Exercise a failed detail refetch as well: known metadata must not hide
    // the pending operation's recovery controls when the network is down.
    await js(`(async()=>{const {router}=await import('/src/main.tsx');const {getStudioItem}=await import('/src/studio/client.ts');await router.options.context.queryClient.fetchQuery({queryKey:['studio',${q(offline.item.id)}],queryFn:()=>getStudioItem(${q(token)},${q(offline.item.id)}),retry:false,staleTime:0}).catch(()=>{})})()`);
    await waitFor(()=>js("!!document.querySelector('[data-widget-activation-retry]')"),'retry remains after detail read failure');
    await js('window.__activationFault.offline=false');
    await click('[data-widget-activation-retry]'); await complete(offline);
    assert.equal((await writes()).length,1);
    check('unavailable reconciliation and failed detail refresh preserve a usable retry until connectivity returns');
  } finally { await disarm(); }

  const restored=await fixture('Historical restoration',true);
  await open(restored); await history(); await arm(restored,'pages/select','before');
  try {
    await click(`[data-widget-restore="${restored.hashes[0]}"]`);
    await waitFor(()=>js("!!document.querySelector('[role=dialog] [data-widget-activation-retry]')"),'history retry inside dialog');
    assert.equal((await api(`/studio/items/${restored.item.id}`)).activeRevision,restored.hashes[0]);
    await click('[role=dialog] [data-widget-activation-retry]'); await complete(restored,restored.hashes[0]);
    await waitFor(()=>js("!document.querySelector('[role=dialog]')"),'history closes after selection recovers');
    assert.equal((await writes()).length,1);
    check('historical restoration recovers its original selected version and closes history only after the page succeeds');
  } finally { await disarm(); }

  for(const step of ['activate','pages/select']) {
    const f=await fixture(`Concurrent ${step.replace('/',' ')}`);
    await open(f); await arm(f,step,'race');
    try {
      await activate();
      await waitFor(()=>js("document.querySelector('[data-widget-activation-error]')?.textContent.includes('小组件已发生变化')"),'real conflict shown');
      assert.equal((await api(`/studio/items/${f.item.id}`)).activeRevision,f.hashes[1]);
      assert.equal(await pin(f.item.id),f.hashes[0]);
      assert.equal(await js("!!document.querySelector('[data-widget-activation-retry]')"),false);
      assert.equal((await writes()).length,1);
      await screenshot(`activation-conflict-${step.replace('/','-')}`);
      check(`concurrent change during ${step} preserves the other active source and the existing page, with explicit conflict feedback`);
    } finally { await disarm(); }
  }

  const moving=await fixture('Navigate while activating'),other=await fixture('New selected widget');
  await open(moving); await arm(moving,'activate','hold');
  try {
    await activate(); await waitFor(()=>js('!!window.__activationFault.release'),'activation committed and held');
    await open(other);
    await js('window.__activationFault.release()');
    await waitFor(()=>js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.getQueryData(['studio',${q(moving.item.id)}])?.activeRevision===${q(moving.hashes[2])})`),'old result reconciled');
    assert.equal((await calls()).some(c=>c.route.endsWith('/pages/select')&&c.body.revisionHash),false);
    assert.equal(await uiPin(other.item.id),other.hashes[0]);
    assert.equal(await pin(other.item.id),other.hashes[0]);
    assert.equal(await js("!!document.querySelector('[data-widget-activation-error]')"),false);
    check('late activation after navigating to another widget never selects a page or changes the new view');
  } finally { await disarm(); }

  const preview=await fixture('Change history while activating');
  await open(preview); await arm(preview,'activate','hold');
  try {
    await activate(); await waitFor(()=>js('!!window.__activationFault.release'),'held activation before history preview');
    await history(); await click(`[data-widget-preview="${preview.hashes[1]}"]`);
    await waitFor(()=>js("document.body.textContent.includes('正在查看历史内容')"),'new history preview');
    await js('window.__activationFault.release()');
    await waitFor(()=>js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.getQueryData(['studio',${q(preview.item.id)}])?.activeRevision===${q(preview.hashes[2])})`),'activation metadata reconciled');
    assert.equal((await calls()).some(c=>c.route.endsWith('/pages/select')&&c.body.revisionHash),false);
    assert.equal(await pin(preview.item.id),preview.hashes[0]);
    assert.equal(await js("document.body.textContent.includes('正在查看历史内容')"),true);
    await screenshot('history-preserved-after-late-activation');
    check('choosing another history preview while activation is pending preserves that preview and the page pin');
  } finally { await disarm(); }
};
