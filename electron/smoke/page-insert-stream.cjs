const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({api, js, waitFor, window, check, screenshot}) => {
  let current, stage, write, finish, itemID, lease;
  const errors = [];
  const provider = http.createServer(async(req,res)=>{
    try {
      let raw='';for await(const c of req)raw+=c;
      const input=JSON.parse(raw);
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      const chunk=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason}]})+'\n\n');
      let name,args;
      const result=()=>JSON.parse([...input.messages].reverse().find(m=>m.role==='tool').content);
      if(!input.tools.some(t=>t.function.name==='builtin_page_edit')) {name='builtin_plugin_load';args={plugin_id:'page-authoring'};}
      else if(stage===0 && current.create) {name='builtin_page_create';args={name:'AI 首次写入',body:''};stage=1;}
      else if(stage<=1) {
        if(current.create)itemID=result().itemID;
        const body=await api('/studio/items/'+itemID+'/content');
        name='builtin_page_edit';args={item_id:itemID,action:'begin',expected_hash:body.contentHash,from:current.at,to:current.to??current.at};stage=2;
      } else if(stage===2) {
        stage=3;lease=result();assert.ok(lease.leaseToken);
        await new Promise(resolve=>write=resolve);
        const prefix=JSON.stringify({item_id:itemID,action:'commit',operation_id:lease.operationID,lease_token:lease.leaseToken}).slice(0,-1)+',"replacement":';
        const encoded=JSON.stringify(current.text);
        // Deliberately deliver a large chunk, then pause before the closing JSON.
        chunk({tool_calls:[{index:0,id:'insert-commit',type:'function',function:{name:'builtin_page_edit',arguments:prefix+encoded.slice(0,-1)}}]});
        await new Promise(resolve=>finish=resolve);
        chunk({tool_calls:[{index:0,function:{arguments:'"}'}}]},'tool_calls');
        res.end('data: [DONE]\n\n');return;
      }
      chunk(name?{tool_calls:[{index:0,id:'insert-'+stage+'-'+name,type:'function',function:{name,arguments:JSON.stringify(args)}}]}:{content:'Done'},name?'tool_calls':'stop');
      res.end('data: [DONE]\n\n');
    }catch(error){errors.push(String(error));res.destroy(error);}
  });
  await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
  try {
    await api('/providers','POST',{id:'insert-smoke',displayName:'Insertion fixture',protocol:'openai-compatible',baseURL:`http://127.0.0.1:${provider.address().port}/v1`,apiKey:'fixture',models:[{id:'stream',contextWindow:64000,capabilities:{tools:true},limits:{maxOutputTokens:4096}}]});
    for(current of [
      {name:'replace-heading',body:'- Above the section\n\n## Existing section title\n\nFollowing paragraph.\n',at:21,to:46,text:'## Updated section title with enough words to see the caret while typing'},
      {name:'empty',create:true,body:'',at:0,text:'这是首次写入的新内容。可以看见光标从这里逐字写下文字。'},
      {name:'heading',create:true,body:'',at:0,text:'# 第一个标题在创作过程中就应当按标题样式逐渐出现\n\n后面的正文继续逐字写入，光标和名称徽标留在当前输入的位置。'},
      {name:'inline',body:'Hello world.\n\nEnd.\n',at:6,text:'new words appearing at the insertion point '},
      {name:'between',body:'Hello world.\n\nEnd.\n',at:14,text:'An inserted paragraph appears here.\n\n'},
      {name:'append',body:'Hello world.\n',at:13,text:'\nAn appended paragraph appears at the end.\n'},
    ]) {
      stage=0;write=finish=undefined;itemID=undefined;
      if(!current.create)itemID=(await api('/studio/items','POST',{kind:'page',name:current.name,body:current.body})).id;
      const session=await api('/sessions','POST',{title:'Insert '+current.name,provider:'insert-smoke',model:'stream'});
      const turn=await api(`/sessions/${session.id}/submit`,'POST',{clientMessageID:'insert-'+current.name,text:'Write at the requested insertion point using begin and commit.'});
      await waitFor(()=>{assert.deepEqual(errors,[]);return !!write&&!!itemID},'insertion reserved');
      await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['studio']});await router.navigate({to:'/',search:{view:'studio',item:${JSON.stringify(itemID)}}})})()`);
      const root=`[data-page="${itemID}"] .pudding-crepe-content`;
      const query = suffix => JSON.stringify(root+' '+suffix);
      await waitFor(()=>js(`!!document.querySelector(${query('[data-ai-phase=locating]')})`),'insertion caret');
      const replacing=current.to!==undefined;
      let assertOriginalAligned;
      assert.equal(await js(`document.querySelectorAll(${query('.pudding-ai-original-hidden')}).length`),replacing?1:0,'only a replacement hides the original block');
      if(replacing) {
        const alignment=()=>js(`(()=>{
          const preview=document.querySelector(${query('[data-ai-edit]')}), heading=preview.querySelector('.pudding-ai-preview-content h2');
          const range=document.createRange();range.setStart(heading.firstChild,0);range.setEnd(heading.firstChild,1);
          const line=range.getBoundingClientRect(),caret=preview.querySelector('.pudding-ai-caret').getBoundingClientRect(),label=preview.querySelector('.pudding-ai-author'),badge=label.getBoundingClientRect();
          return {lineTop:line.top,lineBottom:line.bottom,caretTop:caret.top,caretBottom:caret.bottom,badgeTop:badge.top,badgeWidth:badge.width,zoom:label.currentCSSZoom||1,clipped:label.scrollWidth>label.clientWidth,ellipsis:getComputedStyle(label).textOverflow,caretFades:!!preview.querySelector('.pudding-ai-caret').closest('.pudding-ai-fading')};
        })()`);
        const assertAligned=async()=>{
          const a=await alignment();
          assert.ok(a.caretTop>=a.lineTop-1&&a.caretBottom<=a.lineBottom+1,`caret belongs to the heading's text line: ${JSON.stringify(a)}`);
          assert.ok(a.badgeTop>a.caretBottom,'session badge sits below the caret');
          assert.ok(a.badgeWidth<=80*a.zoom+.1,'badge width includes padding within its 80px limit');
          assert.ok(a.clipped&&a.ellipsis==='ellipsis','a long session name truncates with an ellipsis');
          assert.equal(a.caretFades,false,'the caret stays visible as the original text fades');
        };
        assertOriginalAligned=assertAligned;
        await assertAligned();
        const size=window.getSize();window.setSize(860,size[1]);
        await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        await assertAligned();
        window.setSize(...size);
        await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
        await assertAligned();
        for(const zoom of [1.35,1]) {
          await js(`document.querySelector(${JSON.stringify(`[data-page="${itemID}"] .pudding-crepe-page`)}).style.zoom=${JSON.stringify(String(zoom))}`);
          await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
          await assertAligned();
        }
        await screenshot('page-replacement-heading-caret');
      }
      await screenshot('page-insertion-'+current.name+'-caret');
      write();
      if(assertOriginalAligned) {
        await waitFor(()=>js(`!!document.querySelector(${query('[data-ai-phase=fading]')})`),'heading replacement begins erasing');
        await assertOriginalAligned();
      }
      await waitFor(()=>js(`(()=>{const e=document.querySelector(${query('[data-ai-preview]')});if(!e)return false;const c=e.cloneNode(true);c.querySelectorAll('.pudding-ai-caret').forEach(n=>n.remove());return c.textContent.length>0&&c.textContent.length<${current.text.length}})()`),'partially typed insertion');
      assert.equal((await api('/studio/items/'+itemID+'/content')).body,current.body,'partial writing is not saved');
      let headingLayout;
      if(current.name==='heading') {
        await waitFor(()=>js(`!!document.querySelector(${query('[data-ai-phase=typing] h1 .pudding-ai-caret')})`),'heading renders while typing, with its inline caret');
        headingLayout=await js(`(()=>{const h=document.querySelector(${query('[data-ai-phase=typing] h1')});return {text:h.textContent,fontSize:getComputedStyle(h).fontSize,top:h.getBoundingClientRect().top}})()`);
        assert.ok(headingLayout.text&&!headingLayout.text.includes('#'),'heading markers are not shown as source');
      }
      await screenshot('page-insertion-'+current.name+'-typing');
      // Commit while the animation is still catching up, not after a long pause.
      finish();
      await waitFor(async()=>(await api(`/sessions/${session.id}/turns/${turn.turnID}`)).status==='completed','insertion committed');
      await waitFor(()=>js(`!document.querySelector(${query('[data-ai-edit]')})`),'insertion presentation finished');
      const saved=await api('/studio/items/'+itemID+'/content');
      assert.equal(saved.body,current.body.slice(0,current.at)+current.text+current.body.slice(current.to??current.at));
      if(headingLayout) {
        const settled=await js(`(()=>{const h=document.querySelector(${JSON.stringify(root+' > h1')});return {fontSize:getComputedStyle(h).fontSize,top:h.getBoundingClientRect().top}})()`);
        assert.equal(settled.fontSize,headingLayout.fontSize,'the heading keeps its font size at commit');
        assert.ok(Math.abs(settled.top-headingLayout.top)<1,'the first heading stays in place when the preview retires');
      }
      const undone=await api('/studio/items/'+itemID+'/content','PUT',{clientRequestID:'undo-'+current.name,undoRevision:saved.revisionID});
      assert.equal(undone.body,current.body,'one undo restores insertion baseline');
      check(`${current.name}: real streamed insertion shows a caret then partial typing, persists atomically, and undoes as one edit`);
    }
    assert.deepEqual(errors,[]);
  } finally {write?.();finish?.();provider.closeAllConnections();await new Promise(resolve=>provider.close(resolve));}
};
