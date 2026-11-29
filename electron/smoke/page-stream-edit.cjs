const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({api, js, waitFor, window, check, screenshot}) => {
  const original = 'First old.\n\nHuman middle.\n\nSecond old.\n\n' + Array.from({length:150},(_,i)=>`Unchanged paragraph ${i}: a long note must stay responsive while AI writes.`).join('\n\n')+'\n';
  const item = await api('/studio/items','POST',{kind:'page',name:'笔记局部流式编辑',body:original});
  const route='/studio/items/'+item.id;
  await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['studio']});await router.navigate({to:'/',search:{view:'studio',item:${JSON.stringify(item.id)}}})})()`);
  const selector=`[data-page="${item.id}"] .pudding-crepe-content`;
  await waitFor(()=>js(`!!document.querySelector(${JSON.stringify(selector)})`),'note editor ready');
  const pageTop=()=>js(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().top`);
  const initialTop=await pageTop();
  const text = () => js(`document.querySelector(${JSON.stringify(selector)}).textContent`);
  const previews = () => js(`[...document.querySelectorAll(${JSON.stringify(selector+' [data-ai-preview]')})].map(e=>{const c=e.cloneNode(true);c.querySelectorAll('.pudding-ai-caret').forEach(n=>n.remove());return c.textContent})`);
  const selectEnd = async phrase => {
    await js(`(()=>{const root=document.querySelector(${JSON.stringify(selector)});root.focus();const p=[...root.querySelectorAll('p')].find(p=>!p.closest('[data-ai-preview]')&&p.textContent.includes(${JSON.stringify(phrase)}));const r=document.createRange();r.selectNodeContents(p);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r)})()`);
  };
  let stage=0, release, extend, beginWrite, writeText, latestLease, baseline, attempt=0;
  const errors=[];
  const provider=http.createServer(async(req,res)=>{
    try {
      let raw='';for await(const c of req)raw+=c;
      const input=JSON.parse(raw);
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      const chunk=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason}]})+'\n\n');
      let name,args;
      if (!input.tools.some(t=>t.function.name==='builtin_page_edit')) {name='builtin_plugin_load';args={plugin_id:'page-authoring'};}
      else if(stage===0) {name='builtin_page_edit';args={item_id:item.id,action:'begin',expected_hash:baseline.contentHash,ranges:[{target:'First old.'},{target:'Second old.'}]};stage++;}
      else if(stage===1) {
        stage++;
        latestLease=JSON.parse([...input.messages].reverse().find(m=>m.role==='tool').content);
        assert.ok(latestLease.operationID&&latestLease.leaseToken,JSON.stringify(latestLease));
        await new Promise(resolve=>beginWrite=resolve);
        const prefix=JSON.stringify({item_id:item.id,action:'commit',operation_id:latestLease.operationID,lease_token:latestLease.leaseToken}).slice(0,-1)+',"replacements":["';
        chunk({tool_calls:[{index:0,id:'stream-commit-'+attempt,type:'function',function:{name:'builtin_page_edit',arguments:prefix}}]});
        await new Promise(resolve=>writeText=resolve);
        chunk({tool_calls:[{index:0,function:{arguments:'First new'}}]});
        await new Promise(resolve=>extend=resolve);
        chunk({tool_calls:[{index:0,function:{arguments:'🙂.\\n\\n**Additional paragraph.**","Second new'}}]});
        await new Promise(resolve=>release=resolve);
        chunk({tool_calls:[{index:0,function:{arguments:' completed."]}'}}]},'tool_calls');
        res.end('data: [DONE]\n\n');return;
      }
      chunk(name?{tool_calls:[{index:0,id:'stream-'+attempt+'-'+stage+'-'+name,type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{content:'Done'},name?'tool_calls':'stop');
      res.end('data: [DONE]\n\n');
    } catch(error){errors.push(String(error));res.destroy(error);}
  });
  await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
  try {
    await api('/providers','POST',{id:'stream-smoke',displayName:'Stream fixture',protocol:'openai-compatible',baseURL:`http://127.0.0.1:${provider.address().port}/v1`,apiKey:'fixture',models:[{id:'stream',contextWindow:64000,capabilities:{tools:true},limits:{maxOutputTokens:4096}}]});
    const session=await api('/sessions','POST',{title:'Streaming author',provider:'stream-smoke',model:'stream'});
    const start=async()=>{ baseline=await api(route+'/content');stage=0;beginWrite=writeText=extend=release=undefined;attempt++;
      const turn=await api(`/sessions/${session.id}/submit`,'POST',{clientMessageID:'stream-'+attempt,text:`Rewrite the first and second old passages in @page/${item.id}; reserve both ranges, then stream one commit.`});
      await waitFor(()=>js(`document.querySelectorAll(${JSON.stringify(selector+' [data-ai-phase=locating]')}).length===1`),'carets locate before replacement generation');
      await waitFor(()=>Boolean(beginWrite),'model ready to write');
      if(attempt===1){await waitFor(()=>js(`document.querySelector(${JSON.stringify(selector+' .pudding-ai-author')})?.textContent==='Streaming author'`),'caret session badge');await screenshot('page-stream-locating');}
      assert.ok(Math.abs(await pageTop()-initialTop)<1,'active status preserves the editor top');
      beginWrite();
      await waitFor(()=>js(`!!document.querySelector(${JSON.stringify(selector+' [data-ai-phase=fading]')})`),'original fades before new text');
      if(attempt===1)await screenshot('page-stream-erasing');
      await waitFor(async()=>(await previews())[0]==='','erased paragraph waits for the next token');
      const layout=()=>js(`(()=>{
        const root=document.querySelector(${JSON.stringify(selector)}), preview=root.querySelector('[data-ai-preview]');
        const p=preview.querySelector('.pudding-ai-preview-content > p');
        const next=[...root.querySelectorAll('p')].find(p=>p.textContent.startsWith('Human middle.'));
        const caret=preview.querySelector('.pudding-ai-caret'), badge=preview.querySelector('.pudding-ai-author');
        const a=caret.getBoundingClientRect(),b=badge.getBoundingClientRect();
        return {height:p.getBoundingClientRect().height,lineHeight:parseFloat(getComputedStyle(p).lineHeight),nextTop:next.getBoundingClientRect().top,caretTop:a.top,caretBottom:a.bottom,badgeTop:b.top,badgeBottom:b.bottom};
      })()`);
      const empty=await layout();
      assert.ok(empty.height>=empty.lineHeight-.1,`erasing must retain at least one paragraph line: ${JSON.stringify(empty)}`);
      assert.ok(empty.badgeTop>empty.caretBottom,'author badge stays below the caret without adding a text line');
      if(attempt===1)await screenshot('page-stream-empty-line');
      await waitFor(()=>Boolean(writeText),'model ready to fill empty paragraph');writeText();
      await waitFor(async()=>{assert.deepEqual(errors,[]);return (await previews())[0]==='First new'},'first replacement streams before commit');
      assert.ok(Math.abs((await layout()).nextTop-empty.nextTop)<1,'typing into an erased line must not jump the next paragraph');
      return turn;
    };
    const done=async turn=>waitFor(async()=>['completed','cancelled'].includes((await api(`/sessions/${session.id}/turns/${turn.turnID}`)).status),'stream turn ended');
    const turn=await start();
    assert.equal((await api(route+'/content')).body,original,'preview must not autosave');
    assert.equal(await js(`document.querySelectorAll(${JSON.stringify(selector+' .pudding-ai-caret:not([hidden])')}).length`),1);
    await selectEnd('Human middle.');await window.webContents.insertText(' Human during stream.');
    extend();await waitFor(async()=>(await previews())[1]==='Second new','second disjoint replacement streams');
    await waitFor(()=>js(`document.querySelector(${JSON.stringify(selector+' [data-ai-preview] strong')})?.textContent==='Additional paragraph.'`),'first replacement finishes typing and formats');
    assert.ok((await text()).includes('Human during stream.'));
    await screenshot('page-stream-two-passages');
    // A paused stream must have no rendering timer or editor mutation loop.
    const mutations=await js(`new Promise(resolve=>{let n=0;const o=new MutationObserver(r=>n+=r.length);o.observe(document.querySelector(${JSON.stringify(selector)}),{subtree:true,childList:true,characterData:true});setTimeout(()=>{o.disconnect();resolve(n)},1200)})`);
    assert.ok(mutations<8,`idle stream mutated editor ${mutations} times`);
    release();await done(turn);
    await waitFor(async()=>{const d=await api(route+'/content');return d.body.includes('Second new completed.')&&d.body.includes('Human during stream.')},'batch and concurrent typing saved');
    await waitFor(async()=>(await previews()).length===0,'committed preview retired');
    assert.equal(await js(`document.querySelectorAll(${JSON.stringify(selector+' .pudding-ai-completed')}).length`),0,'no green completed-paragraph highlight');
    assert.equal(await js(`!!document.querySelector('[data-page="${item.id}"] [data-page-conflict]')`),false);
    await selectEnd('Human middle.');await window.webContents.insertText(' Human after commit.');
    await waitFor(async()=>(await api(route+'/content')).body.includes('Human after commit.'),'later human edit saved');
    await waitFor(()=>js(`!!document.querySelector('[data-studio-toolbar] [data-ai-edit-undo]:not(:disabled)')`),'whole batch undo ready');
    await js(`document.querySelector('[data-studio-toolbar] [data-ai-edit-undo]').click()`);
    await waitFor(async()=>{const b=(await api(route+'/content')).body;return b.includes('First old.')&&b.includes('Second old.')&&b.includes('Human after commit.')},'one undo restores both passages and preserves human edits');
    check('actual streamed tool arguments render two Markdown passages with AI carets before commit; one undo retains simultaneous and later human edits in a 150-paragraph note');
    const closeTurn=await start();extend();await waitFor(()=>Boolean(release),'close fixture release');release();await done(closeTurn);
    await waitFor(()=>js(`!!document.querySelector('[data-studio-toolbar] [data-ai-edit-dismiss]')`),'completed actions in toolbar');
    assert.ok(Math.abs(await pageTop()-initialTop)<1,'completion preserves the editor top');
    const savedBeforeClose=await api(route+'/content');
    await js(`document.querySelector('[data-studio-toolbar] [data-ai-edit-dismiss]').click()`);
    await waitFor(()=>js(`!document.querySelector('[data-studio-toolbar] [data-page-edit-status]')`),'close immediately dismisses completion');
    assert.ok(Math.abs(await pageTop()-initialTop)<1,'closing preserves the editor top');
    assert.equal((await api(route+'/content')).contentHash,savedBeforeClose.contentHash,'close preserves saved content');
    await new Promise(resolve=>setTimeout(resolve,1200));
    assert.equal(await js(`!!document.querySelector('[data-studio-toolbar] [data-page-edit-status]')`),false,'polling does not resurrect the dismissed notice');
    await api(route+'/content','PUT',{clientRequestID:'restore-after-dismiss',undoRevision:savedBeforeClose.revisionID});
    await waitFor(async()=>!(await text()).includes('Second new completed.'),'test content restored for cancellation');
    check('Page completion and close stay in the toolbar, preserve editor geometry and saved content, and survive polling');
    const cancelTurn=await start();extend();await waitFor(async()=>(await previews()).length===2,'cancel preview ready');
    await js(`document.querySelector('[data-studio-toolbar] [data-ai-edit-cancel]').click()`);
    await waitFor(async()=>(await previews()).length===0,'cancel restores original editor');
    release();await done(cancelTurn);
    assert.equal((await api(route+'/content')).body,baseline.body,'late commit after cancellation rejected');
    const stopTurn=await start();
    await api(`/sessions/${session.id}/cancel`,'POST',{});
    await waitFor(async()=>(await previews()).length===0,'conversation stop restores original editor');
    extend();await waitFor(()=>Boolean(release),'release stopped fixture');release();await done(stopTurn);
    assert.equal((await api(route+'/content')).body,baseline.body);
    await screenshot('page-stream-cancelled');
    assert.deepEqual(errors,[]);
    check('cancel and stopping the conversation discard previews, release both locks and reject late writes; idle stream causes no continuous editor mutations');
  } finally {beginWrite?.();writeText?.();extend?.();release?.();provider.closeAllConnections();await new Promise(resolve=>provider.close(resolve));}
  await require('./sheet-edit-toolbar.cjs')({api,js,waitFor,window,check,screenshot});
  await require('./page-insert-stream.cjs')({api,js,waitFor,window,check,screenshot});
};
