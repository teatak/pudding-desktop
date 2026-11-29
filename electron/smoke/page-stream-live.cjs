require('./content-smoke-compat.cjs').normalizeContentSmokeEnvironment(process.env);
// Opt-in: real configured provider, real tool calls, isolated Studio content.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');

module.exports = async ({api,js,waitFor,window,click,check,screenshot,token,reportDir}) => {
  const q=JSON.stringify;
  const model=process.env.PUDDING_PAGE_MODEL;
  assert.ok(model,'Select an explicit model for this paid, opt-in acceptance run');
  const session=await api('/sessions','POST',{
    title:'笔记动画真实验证',provider:process.env.PUDDING_PAGE_PROFILE,model,
  });
  const title='溪边散步 · 动画验收';
  const first='晨光落在窗边，我收好水杯和钥匙，准备出门。';
  const old='今天安排一次安静的散步。';
  const last='回家后，把路上看到的风景记下来。';
  let itemID, activeTurn;
  const compact = process.env.PUDDING_PAGE_COMPACT === '1';
  const results=[];
  const save=()=>fs.writeFileSync(path.join(reportDir,'live-animation.json'),q({model,reasoningEffort:process.env.PUDDING_PAGE_REASONING,results}),{mode:0o600});
  const navigate=async search=>js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['studio']});await router.navigate({to:'/',search:${q(search)}})})()`);
  if(compact) {
    // Match the user's workflow: an existing blank Page, an already selected
    // conversation, and the actual compact Composer (Transcript never mounts).
    itemID=(await api('/studio/items','POST',{kind:'page',name:title,body:'',sourceSessionID:session.id})).id;
    await navigate({view:'studio',item:itemID});
    await click('[data-page="'+itemID+'"] [data-studio-conversation-toggle]');
    await waitFor(()=>js(`document.querySelector('[data-studio-conversation]')?.dataset.sessionId===${q(session.id)}`),'compact conversation selected');
  } else await navigate({session:session.id});
  // Read-only instrumentation: observe the actual layout once per paint, without
  // dispatching editor transactions or altering provider chunk timing.
  await js(`(()=>{
    window.__pageLive={frames:[],step:'',follow:${q(last)}};
    function sample(t){
      const probe=window.__pageLive;if(!probe)return;
      const root=document.querySelector('.pudding-crepe-editor[data-visible="true"] .pudding-crepe-content')||document.querySelector('[data-page] .pudding-crepe-content');
      if(root&&probe.step){
        const active=root.querySelector('[data-ai-edit]');
        const content=active?.querySelector('.pudding-ai-preview-content');
        const clone=content?.cloneNode(true);clone?.querySelectorAll('.pudding-ai-caret').forEach(n=>n.remove());
        const p=content?.querySelector(':scope > p');
        const c=active?.querySelector('.pudding-ai-caret:not([hidden])');
        const b=c?.querySelector('.pudding-ai-author:not([hidden])');
        const rect=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {top:r.top,left:r.left,right:r.right,bottom:r.bottom,height:r.height}};
        const following=[...root.querySelectorAll(':scope > p')].find(n=>n.textContent===probe.follow);
        const visibleParagraphs=[...root.querySelectorAll('p')].filter(p=>p.getBoundingClientRect().height>0&&p.textContent.trim());
        const record={t,step:probe.step,phase:active?.dataset.aiPhase||'idle',text:clone?.textContent||'',paragraph:rect(p),lastParagraph:rect(visibleParagraphs.at(-1)),lineHeight:p?parseFloat(getComputedStyle(p).lineHeight):null,following:rect(following),caret:rect(c),badge:rect(b),caretCount:root.querySelectorAll('.pudding-ai-caret:not([hidden])').length,green:!!root.querySelector('.pudding-ai-completed'),hidden:root.querySelectorAll('.pudding-ai-original-hidden').length};
        if(active||probe.frames.at(-1)?.phase!=='idle')probe.frames.push(record);
        if(probe.frames.length>20000)probe.frames.shift();
      }
      probe.raf=requestAnimationFrame(sample);
    }
    window.__pageLive.raf=requestAnimationFrame(sample);
  })()`);
  async function run(name,prompt) {
    console.info('[page-stream-live] starting '+name);
    const result={name,status:'running',screenshots:[],captures:[],calls:[]};results.push(result);save();
    await js(`window.__pageLive.step=${q(name)}`);
    const input={clientMessageID:randomUUID(),reasoningEffort:process.env.PUDDING_PAGE_REASONING,parts:[{type:'text',text:prompt}]};
    if(compact) {
      const previous=new Set((await api(`/sessions/${session.id}/turns?limit=10`)).turns.map(t=>t.id));
      const editor='[data-studio-conversation] [data-composer-text-input]';
      await js(`(()=>{const e=document.querySelector(${q(editor)});e.focus();e.select()})()`);
      await window.webContents.insertText(prompt);
      await waitFor(()=>js(`!document.querySelector('[data-studio-conversation] button[type=submit]')?.disabled`),'compact send enabled');
      await click('[data-studio-conversation] button[type=submit]');
      await waitFor(async()=>{
        const turn=(await api(`/sessions/${session.id}/turns?limit=10`)).turns.find(t=>!previous.has(t.id));
        if(turn)activeTurn={turnID:turn.id};
        return !!activeTurn;
      },'compact submission accepted');
      assert.equal(await js(`!!document.querySelector('[data-studio-conversation-history]')`),false,'compact never mounts Transcript');
    } else activeTurn=await js(`import('/src/api/client.ts').then(m=>m.submitMessage(${q(token)},${q(session.id)},${q(input)}))`);
    const seen=new Set(), framesDir=path.join(reportDir,name+'-frames');
    fs.mkdirSync(framesDir,{recursive:true});
    let frameNo=0,latestCapture=0,lastAPI=0,current;
    await waitFor(async()=>{
      if(Date.now()-lastAPI>300){
        lastAPI=Date.now();current=await api(`/sessions/${session.id}/turns/${activeTurn.turnID}`);
        assert.notEqual(current.status,'failed',current.error);
        if(!itemID){
          const items=await api('/studio/items');
          const item=items.items.find(i=>i.kind==='page'&&i.name===title);
          if(item){itemID=item.id;await navigate({view:'studio',item:itemID});}
        }
      }
      const latest=await js(`window.__pageLive.frames.at(-1)||null`);
      if(latest?.step===name&&latest.phase!=='idle'){
        const key=latest.phase==='typing'?(latest.text?'typing':'empty-line'):latest.phase;
        if(!seen.has(key)){
          seen.add(key);await screenshot('live-'+name+'-'+key);result.screenshots.push('live-'+name+'-'+key+'.png');
        }
        if(Date.now()-latestCapture>=100&&frameNo<160){
          latestCapture=Date.now();
          const file=String(frameNo++).padStart(4,'0')+'.png';
          fs.writeFileSync(path.join(framesDir,file),(await window.webContents.capturePage()).toPNG());
          result.captures.push({file,at:Date.now()});
        }
      }
      return current?.status==='completed'&&(!latest||latest.phase==='idle');
    },'real model '+name,300000);
    await screenshot('live-'+name+'-complete');
    const allFrames=await js(`window.__pageLive.frames.filter(f=>f.step===${q(name)})`);
    const parts=current.messages.flatMap(m=>m.parts||[]);
    result.calls=parts.filter(p=>p.type==='tool_use').map(p=>({name:p.name,args:{...p.args,lease_token:undefined}}));
    result.failures=parts.filter(p=>p.type==='tool_result'&&!p.ok).map(p=>({name:p.name,content:p.content}));
    result.reply=current.messages.filter(m=>m.role==='assistant'&&m.kind==='text').map(m=>m.text).join('\n');
    result.frames=allFrames;
    result.body=itemID?(await api('/studio/items/'+itemID+'/content')).body:null;
    result.status='completed';save();activeTurn=undefined;
    assert.ok(result.calls.some(c=>c.name==='builtin_page_edit'&&c.args.action==='begin'),'model reserves the range before writing');
    assert.ok(result.calls.some(c=>c.name==='builtin_page_edit'&&c.args.action==='commit'),'model commits a streamed range');
    assert.ok(allFrames.some(f=>f.phase==='locating'),'caret is visible before typing');
    const typed=allFrames.filter(f=>f.phase==='typing'&&f.text);
    assert.ok(new Set(typed.map(f=>f.text)).size>2,'real response appears through several typewriter frames');
    assert.ok(allFrames.every(f=>f.caretCount<=1&&!f.green),'single caret, no green completed paragraph');
    assert.ok(allFrames.some(f=>f.badge),'session badge visible');
    assert.ok(allFrames.filter(f=>f.badge).every(f=>f.badge.top>f.caret.bottom&&f.badge.right-f.badge.left<=80.1),'badge stays narrow and below the caret');
    if(name==='replace'){
      assert.ok(allFrames.some(f=>f.phase==='fading'),'replacement fades the old text');
      const empty=allFrames.find(f=>f.phase==='typing'&&!f.text);
      assert.ok(empty?.paragraph,'cleared paragraph has a real empty line');
      assert.ok(empty.paragraph.height>=empty.lineHeight-.1,'empty paragraph retains a line height');
      const filled=typed.find(f=>f.paragraph&&f.paragraph.height<=empty.paragraph.height+.1);
      assert.ok(filled?.following&&empty.following,'following paragraph is visible in both frames');
      result.emptyToFirstTextShift=Math.abs(filled.following.top-empty.following.top);
      assert.ok(result.emptyToFirstTextShift<1,`paragraph jumped ${result.emptyToFirstTextShift}px after first token`);
      const locating=allFrames.filter(f=>f.phase==='locating').at(-1);
      result.erasingShift=Math.abs(locating.following.top-empty.following.top);
      assert.ok(result.erasingShift<1,'status/caret changes must not move the editor while erasing');
      const settled=allFrames.at(-1);
      assert.ok(typed.every(f=>f.following.top<=settled.following.top+.1),'badge must not add an extra line that collapses on completion');
    }
    if(name==='append')assert.ok(allFrames.every(f=>f.phase!=='fading'&&f.following?.height>0),'append never erases existing content');
    const finalParagraph=allFrames.at(-1)?.lastParagraph;
    if(finalParagraph)assert.ok(typed.every(f=>!f.lastParagraph||f.lastParagraph.bottom<=finalParagraph.bottom+.1),'typing must not add temporary lines that disappear on completion');
    save();check(`real ${model}: ${name}, visible caret and progressive writing${name==='replace'?', empty-to-first-text shift '+result.emptyToFirstTextShift+'px':''}`);
    return result;
  }
  try {
    const created=await run('create',`${compact?'请在当前空白笔记 @page/'+itemID+' 中写入内容，不要另建文档。':`请在 Studio 新建一篇可直接编辑的轻量 Markdown 笔记（Page），名称为“${title}”。`}正文只写下面三段，保持空行分段，不要重复标题，也不要放进代码块：\n\n${first}\n\n${old}\n\n${last}\n\n请直接写入，最后简短告诉我完成了。`);
    const creation=created.calls.find(c=>c.name==='builtin_page_create');
    if(!compact)assert.equal(creation?.args.body,'','first draft starts from an empty page');
    assert.equal(created.body.trim(),[first,old,last].join('\n\n'));
    const replaced=await run('replace',`请修改 @page/${itemID} 中“${old}”这一整段，把它改写成一段约 55 字、描写沿溪边缓慢行走的文字。只替换这一个段落，其他两段和标题保持原样。直接修改笔记，最后简单说明改了什么。`);
    assert.ok(!replaced.body.includes(old));assert.ok(replaced.body.startsWith(first)&&replaced.body.trimEnd().endsWith(last));
    const appended=await run('append',`请在 @page/${itemID} 正文末尾另起一段，追加约 60 字的温暖收尾，写回家泡茶和记录沿途风景。已有正文和标题都保持原样。直接追加到笔记，最后简单说明完成了。`);
    assert.ok(appended.body.startsWith(replaced.body),'append preserves all earlier body bytes');
    const begin=appended.calls.find(c=>c.name==='builtin_page_edit'&&c.args.action==='begin');
    if(begin.args.blocks) {
      assert.equal(begin.args.blocks.length,1);
      assert.equal(begin.args.blocks[0].placement,'after','append reserves a block insertion point');
    } else {
      const range=begin.args.ranges?.[0]||begin.args;
      assert.equal(range.from,range.to,'append reserves a point rather than rewriting the body');
      assert.equal(range.from,Buffer.byteLength(replaced.body),'append point is exact EOF');
    }
    assert.ok(replaced.calls.some(c=>c.name==='builtin_page_edit'&&c.args.action==='begin'&&c.args.blocks?.length),'model edits through stable block identities');
    if(compact) {
      // A broad request in an existing conversation was the reported bypass:
      // the model used body with no begin and replaced everything invisibly.
      await run('rewrite',`再改一下 @page/${itemID}：把整篇改写成约 160 字的三段短文，故事发生在雨后，语气自然。直接修改当前笔记。`);
    }
    save();
  } finally {
    if(activeTurn)await api(`/sessions/${session.id}/cancel`,'POST',{}).catch(()=>{});
    await js(`(()=>{cancelAnimationFrame(window.__pageLive?.raf);delete window.__pageLive})()`).catch(()=>{});
    save();
  }
};
