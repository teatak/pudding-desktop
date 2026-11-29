const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({api, js, waitFor, window, check, screenshot}) => {
  const original = '# 协作编辑\n\n用户段落🙂。\n\nAI 目标段落。\n\n保持不变。\n';
  const item = await api('/studio/items', 'POST', {kind:'page',name:'范围事务验收',body:original});
  const route = '/studio/items/'+item.id;
  await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['studio']});await router.navigate({to:'/',search:{view:'studio',item:${JSON.stringify(item.id)}}})})()`);
  const selector = `[data-page="${item.id}"] .pudding-crepe-content`;
  await waitFor(()=>js(`!!document.querySelector(${JSON.stringify(selector)})`),'leased document ready');
  const select = async (text, end = false) => js(`(()=>{const root=document.querySelector(${JSON.stringify(selector)});root.focus();const p=[...root.querySelectorAll('p')].find(p=>p.textContent.includes(${JSON.stringify(text)}));const r=document.createRange();r.selectNodeContents(p);if(${end})r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r)})()`);
  const baseline = await api(route+'/content');
  let release, step = 0;
  const errors = [];
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = ''; for await (const chunk of request) raw += chunk;
      const input = JSON.parse(raw);
      let name, args;
      if (!input.tools.some(tool=>tool.function.name==='builtin_page_edit')) {
        name='builtin_plugin_load'; args={plugin_id:'page-authoring'};
      } else if (step===0) {
        name='builtin_page_edit'; args={item_id:item.id,action:'begin',expected_hash:baseline.contentHash,target:'AI 目标段落。'}; step++;
      } else if (step===1) {
        const result = JSON.parse([...input.messages].reverse().find(message=>message.role==='tool').content);
        assert.ok(result.operationID && result.leaseToken);
        await new Promise(resolve=>release=resolve);
        // Keep the shipped doc alias on commit; only page_* is advertised.
        name='builtin_doc_edit'; args={item_id:item.id,action:'commit',operation_id:result.operationID,lease_token:result.leaseToken,replacement:'AI 已完成🙂。'}; step++;
      }
      response.writeHead(200,{'Content-Type':'text/event-stream'});
      const delta=name ? {tool_calls:[{index:0,id:'lease-'+step+'-'+name,type:'function',function:{name,arguments:JSON.stringify(args)}}]} : {content:'Done'};
      response.write('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason:name?'tool_calls':'stop'}]})+'\n\n');
      response.end('data: [DONE]\n\n');
    } catch(error) { errors.push(String(error)); response.destroy(error); }
  });
  await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
  try {
  await api('/providers','POST',{id:'lease-smoke',displayName:'Lease smoke',protocol:'openai-compatible',baseURL:`http://127.0.0.1:${provider.address().port}/v1`,apiKey:'fixture',models:[{id:'doc',contextWindow:64000,capabilities:{tools:true},limits:{maxOutputTokens:2048}}]});
  const session=await api('/sessions','POST',{title:'Range author',provider:'lease-smoke',model:'doc'});
  const turn=await api(`/sessions/${session.id}/submit`,'POST',{clientMessageID:'lease-edit',text:`Rewrite AI 目标段落 in @page/${item.id}; reserve the range first.`});
  await waitFor(()=>js(`!!document.querySelector(${JSON.stringify(selector+' .pudding-ai-editing')})`),'AI range is visibly locked');
  await select('AI 目标');
  await window.webContents.insertText('不应写入');
  assert.ok((await api(route+'/content')).body.includes('AI 目标段落。'));
  assert.equal(await js(`document.querySelector(${JSON.stringify(selector)}).textContent.includes('不应写入')`),false);
  await screenshot('document-lease-active');
  // Commit before the human autosave debounce: the dirty paragraph must rebase.
  await select('用户段落',true);
  await window.webContents.insertText('人工补充。');
  await waitFor(()=>{assert.deepEqual(errors,[]);return Boolean(release)},'model is generating inside its lease');
  release();
  await waitFor(()=>js(`!!document.querySelector(${JSON.stringify(selector+' .pudding-ai-completed')})`),'saved completion highlight');
  await screenshot('document-lease-completed');
  await waitFor(async()=>{const doc=await api(route+'/content');return doc.body.includes('人工补充。')&&doc.body.includes('AI 已完成🙂。')},'dirty human edit and AI commit both saved');
  assert.equal(await js(`!!document.querySelector('[data-page="${item.id}"] [data-page-conflict]')`),false);
  check('Core lease blocks native input; concurrent dirty paragraph merges and saves; completed animation follows persisted revision');
  await waitFor(()=>js(`!!document.querySelector('[data-page="${item.id}"] [data-page-edit-status] button:not(:disabled)')`),'undo enabled after human save');
  await js(`document.querySelector('[data-page="${item.id}"] [data-page-edit-status] button').click()`);
  await waitFor(async()=>{const doc=await api(route+'/content');return doc.body.includes('AI 目标段落。')&&doc.body.includes('人工补充。')},'selective undo retains human text');
  const afterUndo=await api(route+'/content');
  const next=await api(route+'/edit-operations','POST',{action:'begin',clientRequestID:'next',expectedHash:afterUndo.contentHash,target:'AI 目标段落。'});
  await waitFor(()=>js(`!!document.querySelector('[data-edit-operation="${next.operationID}"]')`),'second lease active');
  await js(`document.querySelector('[data-page="${item.id}"] [data-page-edit-status] button').click()`);
  await waitFor(async()=>!(await api(route+'/edit-operations')).operations.some(op=>op.state==='active'),'cancel releases Core lease');
  await waitFor(()=>js(`!document.querySelector(${JSON.stringify(selector+' .pudding-ai-editing')})`),'cancel releases editor guard');
  await select('AI 目标',true); await window.webContents.insertText('可继续。');
  await waitFor(async()=>(await api(route+'/content')).body.includes('可继续。'),'editing resumes after cancellation');
  assert.ok((await api(route+'/content')).body.includes('可继续。'));
  await waitFor(async()=>(await api(`/sessions/${session.id}/turns/${turn.turnID}`)).status==='completed','leased model tool loop completes');
  await waitFor(()=>js(`document.querySelector('[data-page="${item.id}"] [data-editor-save-state]')?.dataset.state==='saved'`),'final human save acknowledged before closing');
  assert.deepEqual(errors,[]);
  check('real model tool calls acquire and commit the range; completion undo preserves human edits; cancellation unlocks');
  } finally { release?.(); provider.closeAllConnections(); await new Promise(resolve=>provider.close(resolve)); }
};
