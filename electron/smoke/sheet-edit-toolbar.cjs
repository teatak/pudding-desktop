const assert=require('node:assert/strict');
const http=require('node:http');
module.exports=async({api,js,waitFor,window,check,screenshot})=>{
  const item=await api('/studio/items','POST',{kind:'sheet',name:'AI toolbar fixture',body:{columns:[{id:'c',name:'Value',type:'text'}],rows:[{id:'r',cells:{c:'Original'}}]}});
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'studio',item:${JSON.stringify(item.id)}}}))`);
  const root=`[data-native-sheet="${item.id}"]`;
  await waitFor(()=>js(`!!document.querySelector('${root} [data-cell-input]')`),'sheet rendered');
  const top=()=>js(`document.querySelector('${root}').getBoundingClientRect().top`),baseline=await top();
  let stage=0,value='First AI',iteration=0;
  const errors=[];
  const provider=http.createServer(async(req,res)=>{
    try {
      let raw='';for await(const c of req)raw+=c;const body=JSON.parse(raw);
      let name,args;
      if(!body.tools.some(t=>t.function.name==='builtin_sheet_edit')){name='builtin_plugin_load';args={plugin_id:'sheet-authoring'};}
      else if(stage++===0){name='builtin_sheet_read';args={item_id:item.id};}
      else if(stage===2){name='builtin_sheet_edit';args={item_id:item.id,operations:[{kind:'set_cell',rowID:'r',columnID:'c',value}]};}
      const delta=name?{tool_calls:[{index:0,id:`sheet-${iteration}-${stage}-${name}`,type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{content:'Done'};
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      res.end('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason:name?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n');
    }catch(e){errors.push(String(e));res.destroy(e);}
  });
  await new Promise(r=>provider.listen(0,'127.0.0.1',r));
  try{
    await api('/providers','POST',{id:'sheet-toolbar',displayName:'Sheet toolbar',protocol:'openai-compatible',baseURL:`http://127.0.0.1:${provider.address().port}/v1`,apiKey:'fixture',models:[{id:'sheet',contextWindow:64000,capabilities:{tools:true},limits:{maxOutputTokens:4096}}]});
    const session=await api('/sessions','POST',{provider:'sheet-toolbar',model:'sheet',title:'Sheet author'});
    await js(`import('/src/state/aiRequestTargetStore.ts').then(m=>m.useAIRequestTargetStore.getState().select('studio:workspace',${JSON.stringify(session.id)}))`);
    await waitFor(()=>js(`import('/src/state/studioConversationStore.ts').then(m=>Object.values(m.useStudioConversationStore.getState().sessions).includes(${JSON.stringify(session.id)}))`),'sheet author subscribed');
    const run=async next=>{stage=0;value=next;iteration++;const turn=await api(`/sessions/${session.id}/submit`,'POST',{clientMessageID:`toolbar-${iteration}`,text:`Set c on row r to ${value} in @sheet/${item.id}`});await waitFor(async()=>['completed','failed'].includes((await api(`/sessions/${session.id}/turns/${turn.turnID}`)).status),'sheet edit completed');assert.deepEqual(errors,[]);assert.equal((await api(`/studio/items/${item.id}/content`)).body.rows[0].cells.c,next,'model edited the real sheet');await waitFor(()=>js(`!!document.querySelector('[data-studio-toolbar] [data-ai-edit-dismiss]')`),'sheet completion toolbar');};
    await run('First AI');
    assert.ok(Math.abs(await top()-baseline)<1,'completion preserves sheet bounds');
    const saved=await api(`/studio/items/${item.id}/content`);
    await js(`document.querySelector('[data-studio-toolbar] [data-ai-edit-dismiss]').click()`);
    await waitFor(()=>js(`!document.querySelector('[data-studio-toolbar] [data-page-edit-status]')`),'sheet notice closed');
    assert.equal((await api(`/studio/items/${item.id}/content`)).contentHash,saved.contentHash);
    assert.ok(Math.abs(await top()-baseline)<1,'close preserves sheet bounds');
    await run('Second AI');
    await js(`document.querySelector('[data-studio-toolbar] [data-ai-edit-undo]').click()`);
    await waitFor(async()=>(await api(`/studio/items/${item.id}/content`)).body.rows[0].cells.c==='First AI','selective sheet undo');
    await run('Third AI');
    await js(`document.querySelector('[data-studio-toolbar]').style.cssText='width:380px;max-width:380px;flex:none'`);
    await waitFor(()=>js(`!document.querySelector('[data-studio-toolbar] .pudding-ai-edit-actions').checkVisibility()`),'narrow toolbar collapses actions');
    await js(`document.querySelector('[data-studio-toolbar] .pudding-ai-edit-trigger').click()`);
    await waitFor(()=>js(`!!document.querySelector('[data-ai-edit-menu]')`),'narrow actions menu');
    await screenshot('sheet-ai-edit-toolbar-narrow');
    await js(`document.querySelector('[data-ai-edit-menu] [data-ai-edit-dismiss]').click();document.querySelector('[data-studio-toolbar]').style.cssText=''`);
    check('Sheet AI edits share toolbar completion, close preserves data, undo restores the preceding AI version, and narrow toolbars expose a menu');
  }finally{provider.closeAllConnections();await new Promise(r=>provider.close(r));}
};
