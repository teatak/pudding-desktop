const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({ api, js, waitFor, click, check, reportDir }) => {
  const ui = await require('./ui-text.cjs')(js, {"close": "common.close"});
  const q = JSON.stringify;
  const navigate = search => js(`(async()=>{const{router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['studio']});await router.navigate({to:'/',search:${q(search)}})})()`);
  const upload = async (selector, name, body) => {
    await waitFor(()=>js(`!!document.querySelector(${q(selector)})`), 'import input');
    await js(`(()=>{const input=document.querySelector(${q(selector)}),transfer=new DataTransfer();transfer.items.add(new File([${q(body)}],${q(name)},{type:'text/plain'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  };
  const settle = async () => {
    await waitFor(()=>js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.isMutating()===0)`), 'creation settled');
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  };
  const dismiss = async () => {
    await js(`document.querySelectorAll(${q(`[data-sonner-toast] button${ui.aria.close}`)}).forEach(button=>button.click())`);
    await waitFor(()=>js(`!document.querySelector('[data-sonner-toast]:not([data-removed="true"])')`), 'notices dismissed');
  };
  const activeItem = () => js(`import('/src/main.tsx').then(({router})=>router.state.location.search.item)`);
  const seed = await api('/studio/items','POST',{kind:'sheet',name:'CSV import host',body:{columns:[{id:'c',name:'Text',type:'text'}],rows:[]}});
  // Sheet controls are projected into Studio's shared toolbar.
  const csvInput = '[data-studio-toolbar] [data-sheet-import]';
  const cases = [
    {name:'Page new',prepare:()=>navigate({view:'studio'}),run:()=>click('[data-page-create]')},
    {name:'Sheet new',prepare:()=>navigate({view:'studio'}),run:()=>click('[data-sheet-create]')},
    {name:'Markdown import',prepare:()=>navigate({view:'studio'}),run:()=>upload('[data-studio-import-markdown]','recovery.md','# Imported\n\nContent retained.\n')},
    {name:'TXT import',prepare:()=>navigate({view:'studio'}),run:()=>upload('[data-studio-import-markdown]','recovery.txt','Text content retained.\n')},
    {name:'CSV import',prepare:()=>navigate({view:'studio',item:seed.id}),run:()=>upload(csvInput,'recovery.csv','Name,Count\nAlpha,1\n')},
  ];
  // Requests reach real Core. Only delivery of the first committed reply fails.
  await js(`(()=>{const original=window.fetch.bind(window);window.__creationRecovery={original,calls:[],mode:''};window.fetch=async(input,init)=>{const state=window.__creationRecovery;const creation=init?.method==='POST'&&new URL(String(input),location.href).pathname==='/studio/items';if(!creation)return original(input,init);const mode=state.mode;state.mode='';const call={input:JSON.parse(init.body)};state.calls.push(call);if(mode==='before')throw new TypeError('B20 before commit');const response=await original(input,init);call.status=response.status;call.item=await response.clone().json();if(mode==='lose')throw new TypeError('B20 committed reply lost');if(mode==='hold')await new Promise(resolve=>state.release=resolve);return response;};})()`);
  const evidence = [];
  try {
    for (const scenario of cases) {
      await dismiss(); await scenario.prepare();
      const before = (await api('/studio/items')).items.length;
      await js(`window.__creationRecovery.calls=[];window.__creationRecovery.mode='lose'`);
      await scenario.run();
      await waitFor(()=>js(`document.body.textContent.includes('B20 committed reply lost')`), 'lost reply feedback');
      await settle();
      // Unmount the creation surface; the unconfirmed intent must survive.
      await navigate({view:'studio',item:seed.id}); await scenario.prepare(); await dismiss();
      await scenario.run();
      await waitFor(()=>js('window.__creationRecovery.calls.length===2&&!!window.__creationRecovery.calls[1].item'), 'retry reply');
      const calls = await js('window.__creationRecovery.calls');
      assert.deepEqual(calls.map(call=>call.status), [201,201]);
      assert.ok(calls[0].input.clientRequestID);
      assert.deepEqual(calls[1].input, calls[0].input, 'retry reuses exact payload, including generated IDs and appearance');
      assert.equal(calls[1].item.id, calls[0].item.id);
      await waitFor(async()=>await activeItem()===calls[0].item.id, 'retry opens original content');
      assert.equal((await api('/studio/items')).items.length, before+1);
      const history = await api(`/studio/items/${calls[0].item.id}/revisions`);
      assert.equal(history.revisions.length, 1);
      evidence.push({scenario:scenario.name,requests:calls});
      check(`${scenario.name}: retry after lost committed reply creates one item and one revision`);
      // Once acknowledged, even an identical import is an explicit new intent.
      await settle(); await scenario.prepare(); await scenario.run();
      await waitFor(()=>js('window.__creationRecovery.calls.length===3&&!!window.__creationRecovery.calls[2].item'), 'independent creation');
      const next = await js('window.__creationRecovery.calls[2]');
      assert.notEqual(next.input.clientRequestID, calls[0].input.clientRequestID);
      assert.notEqual(next.item.id, calls[0].item.id);
      await waitFor(async()=>await activeItem()===next.item.id, 'new item opened');
      assert.equal((await api('/studio/items')).items.length, before+2);
      check(`${scenario.name}: a confirmed later action creates separate content`);
    }
    // A failure before commit uses the same retry path, without orphan content.
    await settle(); await navigate({view:'studio'}); await dismiss();
    const before = (await api('/studio/items')).items.length;
    await js(`window.__creationRecovery.calls=[];window.__creationRecovery.mode='before'`);
    await click('[data-page-create]');
    await waitFor(()=>js(`document.body.textContent.includes('B20 before commit')`), 'precommit error');
    await settle(); await dismiss();
    assert.equal((await api('/studio/items')).items.length, before);
    await click('[data-page-create]');
    await waitFor(()=>js('window.__creationRecovery.calls.length===2&&!!window.__creationRecovery.calls[1].item'), 'precommit retry');
    const calls = await js('window.__creationRecovery.calls');
    assert.deepEqual(calls[1].input, calls[0].input);
    assert.equal((await api('/studio/items')).items.length, before+1);
    await waitFor(async()=>await activeItem()===calls[1].item.id, 'precommit retry opened');
    check('failure before commit preserves the intent and retries successfully');

    for (const scenario of [cases[0], cases[4]]) {
      await settle(); await scenario.prepare();
      await js(`window.__creationRecovery.calls=[];window.__creationRecovery.mode='hold'`);
      await scenario.run();
      await waitFor(()=>js('!!window.__creationRecovery.release'), 'committed reply held');
      await navigate({view:'studio',item:calls[1].item.id});
      const location = await js(`import('/src/main.tsx').then(({router})=>router.state.location.href)`);
      await js('window.__creationRecovery.release();delete window.__creationRecovery.release');
      await settle();
      await waitFor(()=>js(`import('/src/main.tsx').then(({router})=>!!router.options.context.queryClient.getQueryData(['studio',window.__creationRecovery.calls[0].item.id]))`), 'late result cached');
      assert.equal(await js(`import('/src/main.tsx').then(({router})=>router.state.location.href)`), location);
      check(`${scenario.name}: late acknowledgement does not change the newly selected target`);
    }
    // A newer selected file owns the UI even when the older file replies later.
    await navigate({view:'studio',item:seed.id});
    await js(`window.__creationRecovery.calls=[];window.__creationRecovery.mode='hold'`);
    await upload(csvInput,'changing.csv','Name\nFirst');
    await waitFor(()=>js('!!window.__creationRecovery.release'), 'first file held');
    await js(`window.__creationRecovery.mode='lose'`);
    await upload(csvInput,'changing.csv','Name\nChanged');
    await waitFor(()=>js(`document.body.textContent.includes('B20 committed reply lost')`), 'new file error');
    await js('window.__creationRecovery.release();delete window.__creationRecovery.release');
    await waitFor(()=>js(`import('/src/main.tsx').then(({router})=>!!router.options.context.queryClient.getQueryData(['studio',window.__creationRecovery.calls[0].item.id]))`), 'older file cached');
    assert.equal(await activeItem(), seed.id, 'older response cannot consume the new file selection');
    await settle(); await dismiss();
    await upload(csvInput,'changing.csv','Name\nChanged');
    await waitFor(()=>js('window.__creationRecovery.calls.length===3&&!!window.__creationRecovery.calls[2].item'), 'changed file retry');
    const files = await js('window.__creationRecovery.calls');
    assert.notEqual(files[0].input.clientRequestID, files[1].input.clientRequestID);
    assert.deepEqual(files[2].input, files[1].input);
    assert.equal(files[2].item.id, files[1].item.id);
    await waitFor(async()=>await activeItem()===files[1].item.id, 'changed file opened');
    check('changing an import file keeps separate identities; late success cannot replace the newer failed intent');
    evidence.push({scenario:'changed CSV while pending',requests:files});
    fs.writeFileSync(path.join(reportDir,'creation-recovery.json'), JSON.stringify(evidence,null,2));
  } finally {
    await js('window.__creationRecovery.release?.();window.fetch=window.__creationRecovery.original;delete window.__creationRecovery');
  }
};
