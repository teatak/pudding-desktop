const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {webContents}=require('electron');
const http=require('node:http');
const createSmokeMCPClient = require('./fixtures/session-mcp-client.cjs');

module.exports=async({api,js,waitFor,check,screenshot,token,home})=>{
  const source=`import {useState} from 'react';
import {z} from 'zod';
import {pudding,useStorage,useWidgetState} from '@pudding/widget';
async function addTodo(input:{title:string},context?:{signal:AbortSignal}) {
 const saved=await pudding.storage.read();
 if(context?.signal.aborted)throw new Error('Cancelled');
 const tasks=Array.isArray(saved.data.tasks)?saved.data.tasks:[];
 await pudding.storage.write({expectedVersion:saved.version,data:{tasks:[...tasks,input.title]}});
 const local=pudding.state.read();await pudding.state.write({expectedVersion:local.version,data:{added:Number(local.data.added||0)+1}});
 return {added:input.title};
}
pudding.defineInterface({name:'hang',description:'Test timeout cleanup',input:z.object({}),run:()=>new Promise(()=>{})});
pudding.defineInterface({name:'addTodo',description:'Add a task to the shared list',input:z.object({title:z.string().min(1)}).strict(),run:addTodo});
export default function App(){
 const [title,setTitle]=useState(''),[error,setError]=useState('');const saved=useStorage(),local=useWidgetState();
 return <main style={{padding:24}}><h1>Shared tasks</h1><input id="task-title" aria-label="Task title" value={title} onChange={event=>setTitle(event.target.value)}/>
 <button id="add-task" onClick={()=>{void addTodo({title}).catch(e=>setError(String(e)))}}>Add task</button>
 <p id="tasks">{JSON.stringify(saved.data?.data.tasks||[])}</p><p id="state-version">{local.version}</p><p id="error">{error}</p>
 <section style={{display:'grid',gridTemplateColumns:'repeat(15,30px)',gap:2}}>{Array.from({length:225},(_,index)=><button key={index} aria-label={'Cell '+index} style={{height:30}} onClick={()=>pudding.state.write({expectedVersion:pudding.state.read().version,data:{selected:index}})}>{index}</button>)}</section>
 <canvas id="canvas" width={300} height={100} style={{background:'#def'}} onClick={()=>pudding.state.write({expectedVersion:pudding.state.read().version,data:{canvasClicked:true}})}/>
 <div style={{height:800}}>Scroll space</div></main>;
}`;
  let item=await api('/studio/items','POST',{kind:'widget',name:'Interactive tasks'});
  let draft=await api(`/studio/items/${item.id}/draft`,'POST',{});
  for(const [path,content] of Object.entries({'widget.json':JSON.stringify({schemaVersion:1,sdkVersion:'1',entry:'src/App.tsx',sources:{},operations:{}}),'src/App.tsx':source}))
    draft=await api(`/studio/items/${item.id}/draft/file`,'PUT',{path,content,expectedDraftHash:draft.draftHash});
  item=await api(`/studio/items/${item.id}/draft/commit`,'POST',{expectedDraftHash:draft.draftHash,clientRequestID:randomUUID()});
  const build=await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${JSON.stringify(token)},${JSON.stringify(item.id)},${JSON.stringify(item.headRevision)}))`);
  assert.equal(build.ok,true,JSON.stringify(build.diagnostics));
  item=await api(`/studio/items/${item.id}/activate`,'POST',{expectedRevision:item.revision,revisionHash:item.headRevision});
  const session=await api('/sessions','POST',{provider:'mock',model:'mock',title:'Widget participant'});
  const other=await api('/sessions','POST',{provider:'mock',model:'mock',title:'Unrelated session'});
  await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{session:${JSON.stringify(session.id)}}})})()`);
  // Start from a saved widget without a mounted page or an authoring plugin.
  const agent = createSmokeMCPClient(home);
  let mount;
  try {
    await agent.request('initialize', { protocolVersion:'2025-06-18', capabilities:{}, clientInfo:{name:'widget-smoke',version:'1'} });
    const inviteFor = sid => js(`import('/src/api/client.ts').then(m => m.createAgentInvite(${JSON.stringify(token)},${JSON.stringify(sid)}))`);
    const {invite} = await inviteFor(session.id);
    const {bindingID, mode} = await agent.call('pudding_connect',{invite});
    assert.equal(mode, 'chat');
    const {turnID} = await agent.call('pudding_turn_begin',{bindingID,task:'Open the saved task list and read its controls'});
    const invoke = (tool,args) => agent.call('pudding_session_call',{bindingID,turnID,tool,arguments:args});
    const earlyOpen = await agent.request('tools/call', {
      name: 'pudding_session_call', arguments: {bindingID, turnID, tool: 'widget_open', arguments: {id:item.id}},
    });
    assert.equal(earlyOpen.isError, true);
    const guidance = JSON.parse(earlyOpen.content[0].text);
    assert.equal(guidance.reason, 'plugin_not_loaded');
    assert.equal(guidance.pluginID, 'widget-interaction');
    await invoke('builtin_plugin_load',{plugin_id:guidance.pluginID});
    const catalog = await agent.call('pudding_session_tools',{bindingID});
    assert.ok(catalog.tools.includes('widget_open'));
    assert.ok(!catalog.tools.includes('widget_draft_open'));
    const draftOnly = await api('/studio/items', 'POST', {kind:'widget', name:'Unpublished widget'});
    const unpublished = await invoke('widget_open', {id:draftOnly.id});
    assert.equal(unpublished.page.status, 'draft');
    assert.equal(unpublished.page.targetID, undefined);
    let previewDraft = await api('/studio/items/'+draftOnly.id+'/draft','POST',{});
    for (const [path,content] of Object.entries({'widget.json':JSON.stringify({schemaVersion:1,sdkVersion:'1',entry:'src/App.tsx',sources:{},operations:{}}),
      'src/App.tsx':'export default function App(){return <p>Unpublished preview</p>}' })) {
      previewDraft = await api('/studio/items/'+draftOnly.id+'/draft/file','PUT',{path,content,expectedDraftHash:previewDraft.draftHash});
    }
    await api('/studio/items/'+draftOnly.id+'/draft/commit','POST',{expectedDraftHash:previewDraft.draftHash,clientRequestID:randomUUID()});
    const preview = await invoke('widget_open',{id:draftOnly.id});
    assert.equal(preview.item.itemID,draftOnly.id);
    assert.equal(preview.page.status,'preview');
    assert.equal(preview.page.targetID,undefined);
    assert.equal(preview.page.interactive,false);
    const saved = await invoke('widget_list',{});
    assert.ok(saved.items.some(widget=>widget.id===item.id));
    const opened = await invoke('widget_open',{id:item.id});
    assert.equal(opened.page.status,'ready');
    mount = opened.item;
    const observed = await invoke('widget_observe',{targetID:opened.page.targetID,include:['interfaces','controls']});
    assert.ok(observed.interfaces.some(op=>op.name==='addTodo'));
    const field = observed.page.elements.find(el=>el.tag==='input');
    assert.ok(field?.selector);
    await invoke('widget_type',{targetID:opened.page.targetID,selector:field.selector,text:'External MCP',clear:true});
    await agent.call('pudding_turn_end',{bindingID,turnID,status:'completed'});
    check('external MCP in Chat lists, opens and operates a saved widget without loading widget authoring');

    const author = await api('/sessions','POST',{provider:'mock',model:'mock',title:'Widget author'});
    await api('/sessions/'+author.id,'PATCH',{activeMode:'code',modeLease:'session'});
    const authorBinding = await agent.call('pudding_connect',{invite:(await inviteFor(author.id)).invite});
    const authorTurn = await agent.call('pudding_turn_begin',{bindingID:authorBinding.bindingID,task:'Read widget authoring guides'});
    const load = skill => agent.call('pudding_session_call',{bindingID:authorBinding.bindingID, turnID:authorTurn.turnID,
      tool:'builtin_plugin_load', arguments:{plugin_id:'widget-authoring',skill_id:skill}});
    const index = await load('widget-code');
    for (const [topic, heading] of [['widget-data','Widget data and UI'],['widget-collaboration','Widget collaboration'],
                                    ['widget-host','Widget host APIs'],['widget-diagnostics','Widget drafts and diagnostics']]) {
      assert.ok(index.content.includes(topic));
      const guide = await load(topic);
      assert.equal(guide.reference.skillID,topic);
      assert.ok(guide.content.startsWith('# '+heading));
      assert.ok(!index.content.includes(guide.content));
    }
    await agent.call('pudding_turn_end',{bindingID:authorBinding.bindingID,turnID:authorTurn.turnID,status:'completed'});
    check('a bound Code agent reads the authoring index and selects each topic individually');
  } finally { agent.close(); }
  // Call the actual registered tool handlers, keeping the injected session explicit.
  const call=(name,args={},sessionID=session.id)=>js(`import('/src/mcp/widgetInteractionTools.ts').then(m=>m.createWidgetInteractionTools(${JSON.stringify(token)}).find(t=>t.name===${JSON.stringify(name)}).handler(${JSON.stringify({...args,_pudding_session_id:sessionID})}))`);
  const data=result=>JSON.parse(result.content[0].text);
  let target;
  await waitFor(async()=>{const targets=data(await call('widget_targets')).targets;target=targets[0];return !!target;},'interaction target available');
  const targetID=target.targetID;
  const selector=`webview[data-session-id="${session.id}"][data-widget-ready="true"]`;
  const page=webContents.fromId(await js(`document.querySelector(${JSON.stringify(selector)}).getWebContentsId()`));
  assert.equal(await page.executeJavaScript("document.querySelector('#task-title').value"), 'External MCP');
  const observe=()=>call('widget_observe',{targetID});
  const nativeCalls=[];
  const sendCommand=page.debugger.sendCommand.bind(page.debugger);
  const capturePage=page.capturePage.bind(page);
  let captures=0;
  page.capturePage=async(...args)=>{captures++;return capturePage(...args);};
  page.debugger.sendCommand=async(method,...args)=>{nativeCalls.push(method);return sendCommand(method,...args);};
  const first=await observe();
  assert.equal(first.content.length,1);
  assert.match(data(first).page.text,/Shared tasks/);
  assert.equal(data(first).page.elements,undefined);
  assert.equal(data(first).page.nextOffset,undefined);
  assert.equal(captures,0);
  assert.ok(data(first).interfaces.some(item=>item.name==='addTodo'));
  nativeCalls.length=0;
  const schemas=data(await call('widget_observe',{targetID,include:['interfaces']}));
  assert.ok(schemas.interfaces.some(item=>item.name==='addTodo'));
  assert.equal(schemas.page,undefined);
  assert.deepEqual(nativeCalls,[],'interface discovery neither evaluates DOM nor captures the page');
  assert.equal(captures,0);
  const visual=await call('widget_observe',{targetID,include:['screenshot']});
  assert.equal(visual.content[1].type,'image');
  assert.ok(visual.content[1].data.length>100);
  assert.equal(data(visual).page,undefined);
  assert.equal(data(visual).interfaces,undefined);
  assert.ok(Number.isInteger(data(visual).stateVersion));
  assert.equal(captures,1);
  page.debugger.sendCommand=sendCommand;
  page.capturePage=capturePage;
  await assert.rejects(call('widget_targets',{},''),/_pudding_session_id/);
  const controls=[];let offset=0;
  do {
    const response=await call('widget_observe',{targetID,include:['controls'],offset});
    assert.equal(response.content.length,1);
    const result=data(response);
    assert.equal(result.interfaces,undefined);
    assert.equal(result.page.text,undefined);
    controls.push(...result.page.elements);offset=result.page.nextOffset;
  } while(offset!==null);
  // React can also expose its event-delegating root after the first input.
  const fixtureControls = controls.filter(control=>control.selector!=='#root');
  assert.equal(fixtureControls.length,228);
  assert.equal(new Set(controls.map(control=>control.selector)).size,controls.length);
  assert.ok(await page.executeJavaScript(`(${JSON.stringify(controls)}).every(c=>document.querySelectorAll(c.selector).length===1)`));
  assert.ok(controls.every(c=>c.selector.length<60));
  assert.ok(controls.every(c=>!Object.values(c).includes('')));
  assert.ok(controls.every(c=>c.disabled===undefined));
  assert.deepEqual(data(await call('widget_targets',{},other.id)).targets,[]);
  await assert.rejects(call('widget_click',{targetID,selector:'#add-task'},other.id),/unavailable|expired/);
  check('observation defaults omit controls and screenshot; explicit sections collect only requested data; compact controls paginate uniquely across all 225 cells');

  await call('widget_type',{targetID,selector:'#task-title',text:'From page',clear:true});
  await call('widget_click',{targetID,selector:'#add-task'});
  await waitFor(async()=>JSON.stringify((await api(`/studio/items/${item.id}/data`)).data.tasks)==='["From page"]','page operation saved task');
  let snapshot=data(await observe());
  const invalid=await call('widget_invoke',{targetID,name:'addTodo',input:{title:''},expectedStateVersion:snapshot.stateVersion});
  assert.equal(invalid.isError,true);
  assert.equal(data(invalid).ok,false);
  assert.equal(data(invalid).error.code,'widget_interaction_failed');
  assert.match(data(invalid).error.message,/title.*≥\s*1/u);
  assert.deepEqual((await api('/studio/items/'+item.id+'/data')).data.tasks,['From page']);
  assert.equal(data(invalid).error.executed,undefined);
  await call('widget_invoke',{targetID,name:'addTodo',input:{title:'From interface'},expectedStateVersion:snapshot.stateVersion});
  assert.deepEqual((await api(`/studio/items/${item.id}/data`)).data.tasks,['From page','From interface']);
  const conflict=await call('widget_invoke',{targetID,name:'addTodo',input:{title:'Stale'},expectedStateVersion:snapshot.stateVersion});
  assert.equal(conflict.isError,true);
  assert.equal(data(conflict).ok,false);
  assert.equal(data(conflict).error.code,'widget_state_conflict');
  assert.equal(data(conflict).error.executed,false);
  assert.equal(data(conflict).error.expectedStateVersion,snapshot.stateVersion);
  assert.equal(data(conflict).error.actualStateVersion,snapshot.stateVersion+1);
  assert.deepEqual((await api(`/studio/items/${item.id}/data`)).data.tasks,['From page','From interface']);
  check('CDP typing/clicking and author interface update the same durable Todo data; invalid parameters and stale state are rejected');

  const last=controls.find(control=>control.ariaLabel==='Cell 224');
  await call('widget_click',{targetID,selector:last.selector});
  assert.equal(data(await observe()).stateVersion,snapshot.stateVersion+2);
  const scrolled=data(await call('widget_scroll',{targetID,deltaY:500}));
  assert.ok(scrolled.y>0);
  // Canvas uses the same pointer operation. Derive its observed viewport position from CDP.
  await call('widget_click',{targetID,selector:'#canvas'});
  snapshot=data(await observe());
  assert.equal(snapshot.stateVersion,4);
  // At non-default zoom, coordinates come from the observed CSS bounds, not PNG pixels.
  page.setZoomFactor(1.25);
  async function canvasPosition() {
    let offset = 0;
    do {
      const {page} = data(await call('widget_observe',{targetID,include:['controls'],offset}));
      const canvas = page.elements.find(control=>control.tag==='canvas');
      if (canvas) return {x:canvas.bounds.x+canvas.bounds.width/2, y:canvas.bounds.y+canvas.bounds.height/2, viewport:page.viewport};
      offset = page.nextOffset;
    } while (offset !== null);
    throw new Error('Canvas missing from observed controls');
  }
  let point = await canvasPosition();
  if (point.y < 0 || point.y >= point.viewport.height) {
    await call('widget_scroll',{targetID,deltaY:point.y-point.viewport.height/2});
    point = await canvasPosition();
  }
  assert.ok(point.x>=0 && point.x<point.viewport.width && point.y>=0 && point.y<point.viewport.height);
  await call('widget_click',{targetID,x:point.x,y:point.y});
  assert.equal(data(await observe()).stateVersion,5);
  page.setZoomFactor(1);
  await screenshot('widget-interaction');
  check('dense controls, scrolling and Canvas pointer interaction work in the real sandboxed guest');

  page.reload();
  await assert.rejects(observe(),/unavailable|expired|not connected|interrupted/);
  await waitFor(async()=>{target=data(await call('widget_targets')).targets[0];return target&&target.targetID!==targetID;},'fresh target after reload');
  assert.equal(data(await call('widget_observe',{targetID:target.targetID})).stateVersion,5);
  assert.deepEqual((await api(`/studio/items/${item.id}/data`)).data.tasks,['From page','From interface']);
  await assert.rejects(call('widget_click',{targetID,selector:'#add-task'}),/unavailable|expired/);
  check('reloading invalidates old target IDs and preserves committed page state and shared storage');
  const currentID=target.targetID;
  const restoredVersion=data(await call('widget_observe',{targetID:currentID})).stateVersion;
  // A scripted model turn exercises Core plugin loading, runtime routing, private
  // session injection, screenshot transport and the canonical tool result path.
  let step=0;
  const failures=[];
  const operations=[
    ['builtin_plugin_load',{plugin_id:'widget-interaction'}],
    ['widget_targets',{}],
    ['widget_observe',{targetID:currentID,include:['interfaces','screenshot']}],
    ['widget_invoke',{targetID:currentID,name:'addTodo',input:{title:'Stale model request'},expectedStateVersion:restoredVersion-1}],
    ['widget_observe',{targetID:currentID}],
    ['widget_invoke',{targetID:currentID,name:'addTodo',input:{title:'From model tool'},expectedStateVersion:restoredVersion}],
  ];
  const provider=http.createServer(async(request,response)=>{
    try {
      let raw='';for await(const chunk of request)raw+=chunk;
      const body=JSON.parse(raw);
      const last=body.messages.filter(message=>message.role==='tool').at(-1);
      if(last){
        const output=JSON.parse(last.content);
        if(step===4){
          assert.equal(output.ok,false);
          assert.equal(output.error.code,'widget_state_conflict');
          assert.equal(output.error.executed,false);
          assert.equal(output.error.expectedStateVersion,restoredVersion-1);
          assert.equal(output.error.actualStateVersion,restoredVersion);
          assert.match(output.error.message,/rejected before the interface ran/);
        }else assert.notEqual(output.ok,false,last.content);
      }
      const operation=operations[step++];
      if(operation) {
        const definition=body.tools.find(tool=>tool.function.name===operation[0]);
        assert.ok(definition,'missing tool '+operation[0]);
        assert.equal(definition.function.parameters.properties._pudding_session_id,undefined);
      }
      response.writeHead(200,{'Content-Type':'text/event-stream'});
      const delta=operation?{tool_calls:[{index:0,id:'interaction-'+step,type:'function',function:{name:operation[0],arguments:JSON.stringify(operation[1])}}]}:{content:'Shared task added'};
      response.end('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason:operation?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n');
    } catch(error){failures.push(error.message);response.destroy(error);}
  });
  await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
  try {
    await api('/providers','POST',{id:'widget-interaction-smoke',displayName:'Widget interaction smoke',protocol:'openai-compatible',baseURL:'http://127.0.0.1:'+provider.address().port+'/v1',apiKey:'fixture',models:[{id:'interact',contextWindow:64000,capabilities:{tools:true,vision:true},limits:{maxOutputTokens:2048}}]});
    await api('/sessions/'+session.id,'PATCH',{provider:'widget-interaction-smoke',model:'interact'});
    const turn=await js(`import('/src/api/client.ts').then(m=>m.submitMessage(${JSON.stringify(token)},${JSON.stringify(session.id)},{clientMessageID:'widget-interaction',parts:[{type:'text',text:'Add a task through this widget'}]}))`);
    await waitFor(async()=>{assert.deepEqual(failures,[]);return (await api('/sessions/'+session.id+'/turns/'+turn.turnID)).status==='completed';},'model widget tool turn completed');
    assert.equal(step,7);
    assert.deepEqual((await api('/studio/items/'+item.id+'/data')).data.tasks,['From page','From interface','From model tool']);
    check('model request receives explicit conflict status and versions through Core; re-observation and a fresh invocation succeed without executing the stale action');
  } finally {provider.closeAllConnections();await new Promise(resolve=>provider.close(resolve));}

  await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceActiveTab(${JSON.stringify(session.id)},'library'))`);
  await waitFor(async()=>data(await call('widget_targets')).targets.length===0,'hidden target excluded');
  await assert.rejects(call('widget_click',{targetID:currentID,selector:'#add-task'}),/unavailable/);
  await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceActiveTab(${JSON.stringify(session.id)},${JSON.stringify('studio:'+mount.id)}))`);
  await waitFor(async()=>data(await call('widget_targets')).targets.length===1,'target visible again');
  await assert.rejects(call('widget_invoke',{targetID:currentID,name:'hang',input:{},expectedStateVersion:restoredVersion+1}),/timed out|interrupted/);
  assert.deepEqual(data(await call('widget_targets')).targets,[]);
  await assert.rejects(call('widget_click',{targetID:currentID,selector:'#add-task'}),/expired|unavailable/);
  check('hidden targets reject interaction; timed-out invocations revoke the target until reload');
};
