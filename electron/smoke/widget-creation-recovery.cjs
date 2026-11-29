const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');

// Real renderer authoring tools + Core + filesystem. Faults discard a response
// only after Core has committed, never replace the server operation with a mock.
module.exports = async ({api,js,waitFor,check,screenshot,window,token,sessionID,secondarySessionID}) => {
  const q = JSON.stringify, sha = text => createHash('sha256').update(text).digest('hex');
  const call = async (args, sid=sessionID) => {
    const result = await js(`(async()=>{try{const {router}=await import('/src/main.tsx');const {createWidgetSourceTools}=await import('/src/mcp/widgetSourceTools.ts');const tool=createWidgetSourceTools(${q(token)},router.options.context.queryClient).find(t=>t.name==='widget_draft_open');const result=await tool.handler(${q({...args,_pudding_session_id:sid})});return {value:JSON.parse(result.content.find(c=>c.type==='text').text)}}catch(error){return {error:String(error)}}})()`);
    if (result.error) throw new Error(result.error);
    return result.value;
  };
  const count = async () => (await api('/studio/items')).items.length;
  const arm = route => js(`(()=>{const original=window.fetch.bind(window);window.__widgetCreationLoss={original,calls:[],lost:false};window.fetch=async(input,init)=>{const response=await original(input,init);if(init?.method==='POST'&&new URL(String(input),location.href).pathname===${q(route)}){const s=window.__widgetCreationLoss;s.calls.push({input:JSON.parse(init.body),status:response.status,body:await response.clone().json()});if(response.ok&&!s.lost){s.lost=true;throw new TypeError('committed widget response lost')}}return response}})()`);
  const disarm = () => js('window.fetch=window.__widgetCreationLoss.original;delete window.__widgetCreationLoss');
  async function edit(id) {
    const draft = await api(`/studio/items/${id}/draft`);
    const content = 'export default ()=> <p>Later author edit must survive</p>';
    return api(`/studio/items/${id}/draft/file`,'PUT',{path:'src/App.tsx',content,expectedDraftHash:draft.draftHash});
  }
  for (const template of [undefined,'report']) {
    const args={name:template?'Report response loss':'Blank response loss',template,clientRequestID:randomUUID()};
    const before=await count();
    await arm('/studio/items');
    try {
      await assert.rejects(call(args),/committed widget response lost/);
      const first=(await js('window.__widgetCreationLoss.calls'))[0];
      assert.equal(first.status,201);
      assert.equal(await count(),before+1);
      const draft=await api(`/studio/items/${first.body.id}/draft`);
      assert.deepEqual(draft.files.sort(),Object.keys(first.input.initialFiles).sort(),'complete starter published before response');
      const edited=await edit(first.body.id);
      const recovered=await call(args);
      assert.equal(recovered.widget.id,first.body.id);
      assert.equal(recovered.draft.draftHash,edited.draftHash);
      assert.equal(await count(),before+1);
      const calls=await js('window.__widgetCreationLoss.calls');
      assert.deepEqual(calls[1].input,calls[0].input);
      assert.deepEqual(calls.map(c=>c.status),[201,201]);
      check(`${template||'blank'} creation survives lost HTTP reply without a duplicate or overwriting later draft edits`);
    } finally {await disarm()}
  }

  const restartArgs={name:'Lost tool result',template:'tasks',clientRequestID:randomUUID()};
  const beforeRestart=await count();
  const first=await call(restartArgs); // All HTTP calls succeeded; discard the MCP result.
  const edited=await edit(first.widget.id);
  await new Promise(resolve=>{window.webContents.once('did-finish-load',resolve);window.webContents.reload()});
  await waitFor(()=>js("Boolean(document.querySelector('[data-activity-entries]'))"),'renderer recreated');
  const recovered=await call(restartArgs);
  assert.equal(recovered.widget.id,first.widget.id);
  assert.equal(recovered.draft.draftHash,edited.draftHash);
  assert.equal(await count(),beforeRestart+1);
  check('lost final tool result recovers the same item and edited draft after renderer/runtime recreation');

  const files={'widget.json':q({schemaVersion:1,sdkVersion:'1',entry:'src/App.tsx',sources:{},operations:{}}),'src/App.tsx':'export default ()=> <p>Original package</p>'};
  const pkg={kind:'pudding.widget.source-package',schemaVersion:2,id:'test/hub/widgets/creation-recovery',version:'1.0.0',title:{en:'Original'},description:{en:'Recovery fixture'},requires:{protocolVersion:18,sdkVersion:'1'},source:{files},fileHashes:Object.fromEntries(Object.entries(files).map(([name,source])=>[name,sha(source)]))};
  const raw=q(pkg);
  let original=await api('/studio/items/install','POST',{packageJSON:raw,packageHash:sha(raw),packageID:pkg.id,version:pkg.version,registryURL:'https://hub.test/widgets/registry.json',clientRequestID:randomUUID(),mode:'install',locale:'en'});
  const built=await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(original.id)},${q(original.headRevision)}))`);
  assert.equal(built.ok,true,q(built.diagnostics));
  original=await api(`/studio/items/${original.id}/activate`,'POST',{expectedRevision:original.revision,revisionHash:original.headRevision});
  await api(`/studio/items/${original.id}/data`,'PUT',{revisionHash:original.activeRevision,expectedVersion:0,data:{tasks:['original']}});
  const copyArgs={id:original.id,clientRequestID:randomUUID()},beforeCopy=await count();
  await arm(`/studio/items/${original.id}/draft`);
  let copy;
  try {
    await assert.rejects(call(copyArgs),/committed widget response lost/);
    copy=(await js('window.__widgetCreationLoss.calls'))[0].body.widget;
    const edited=await edit(copy.id),initial=await api(`/studio/items/${copy.id}/data`);
    await api(`/studio/items/${copy.id}/data`,'PUT',{revisionHash:copy.activeRevision,expectedVersion:initial.version,data:{tasks:['independent edit'],marker:'retained'}});
    const retry=await call(copyArgs);
    assert.equal(retry.widget.id,copy.id);
    assert.equal(retry.draft.draftHash,edited.draftHash);
    assert.deepEqual((await api(`/studio/items/${copy.id}/data`)).data,{tasks:['independent edit'],marker:'retained'});
    assert.deepEqual((await api(`/studio/items/${original.id}/data`)).data,{tasks:['original']});
    const calls=await js('window.__widgetCreationLoss.calls');
    assert.deepEqual(calls[0].input,calls[1].input);
    assert.deepEqual(calls.map(c=>c.status),[200,200]);
    assert.equal(await count(),beforeCopy+1);
    check('lost first-edit response reuses its copy and preserves independent source/storage without changing the original');
  } finally {await disarm()}
  // A second lost MCP result after successful HTTP is still the same creation.
  assert.equal((await call(copyArgs)).widget.id,copy.id);
  assert.equal((await call({id:copy.id})).widget.id,copy.id);
  assert.equal(await count(),beforeCopy+1);
  check('copy recovery also survives acknowledged HTTP and resumes directly from the returned copy ID');

  const concurrent={name:'Concurrent creation',template:'timeline',clientRequestID:randomUUID()},beforeConcurrent=await count();
  const [left,right]=await Promise.all([call(concurrent),call(concurrent)]);
  assert.equal(left.widget.id,right.widget.id);
  assert.equal(await count(),beforeConcurrent+1);
  await assert.rejects(call({...concurrent,name:'Changed intent'}),/different creation parameters/);
  await assert.rejects(call({...concurrent,template:'report'}),/different creation parameters/);
  assert.equal(await count(),beforeConcurrent+1);
  const independent=await call({...concurrent,clientRequestID:randomUUID()});
  assert.notEqual(independent.widget.id,left.widget.id);
  const otherSession=await call(concurrent,secondarySessionID);
  assert.notEqual(otherSession.widget.id,left.widget.id);
  assert.equal(await count(),beforeConcurrent+3);
  const secondCopy=await call({...copyArgs,clientRequestID:randomUUID()});
  assert.notEqual(secondCopy.widget.id,copy.id);
  assert.deepEqual((await api(`/studio/items/${secondCopy.widget.id}/data`)).data,{tasks:['original']});
  check('concurrent retries deduplicate; changed payloads reject reuse; new keys, sessions and intentional second copies remain independent');
  const beforeMissing=await count();
  await assert.rejects(call({name:'Missing key'}),/clientRequestID is required/);
  await assert.rejects(call({id:original.id}),/clientRequestID is required/);
  assert.equal(await count(),beforeMissing);
  check('missing creation identities fail before creating or forking content');
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'studio'}}))`);
  await screenshot('widget-creation-recovered');
};
