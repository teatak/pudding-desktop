const assert = require('node:assert/strict');

module.exports = async ({api,js,waitFor,click,input,check,screenshot,window,nativeInput,screenPoint,reportDir,sessionID}) => {
  const q=JSON.stringify;
  await api('/providers','POST',{id:'mock',displayName:'Baseline mock',protocol:'openai-compatible',baseURL:'http://127.0.0.1:1/v1',apiKey:'local-fixture',models:['mock','raw'].map(id=>({id,contextWindow:32000,capabilities:{tools:true,audio:id==='raw'},limits:{maxOutputTokens:2048}}))});
  await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['providers']}))`);
  const submitted=await api(`/sessions/${sessionID}/submit`,'POST',{clientMessageID:'baseline-history',parts:[{type:'text',text:'小窗恢复验收。保持输入区底部对齐。'.repeat(16)}]});
  await waitFor(async()=> (await api(`/sessions/${sessionID}/turns?limit=1`)).turns.some(t=>t.id===submitted.turnID&&t.status==='completed'),'baseline history completed');
  window.setContentSize(1500,980);
  for (const studio of [false,true]) {
    if (studio) {
      const page=await api('/studio/items','POST',{kind:'page',name:'Floating composer fixture',body:'Mini conversation layout.\n'});
      await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({presentation:'floating',mode:'docked'}))`);
      await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'studio',item:${q(page.id)}}}))`);
      await click('[data-studio-conversation-toggle]');
      await click('[data-ai-request-session]');
      await click('[data-ai-session-title="Workspace acceptance"]');
    } else {
      await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspacePresentation(${q(sessionID)},'focused'))`);
    }
    if(!studio && process.env.PUDDING_SMOKE_NATIVE_PLUS) {
      await waitFor(()=>js(`document.querySelector('[data-workspace-add]')?.getBoundingClientRect().width>0`),'new tab button visible');
      await js('new Promise(r=>setTimeout(r,400))');
      const count=await js(`document.querySelectorAll('[data-workspace-tab-key]:not([data-workspace-start-tab])').length`);
      await js(`window.__nativePlus=false;document.querySelector('[data-workspace-add]').addEventListener('pointerdown',()=>window.__nativePlus=true,{once:true})`);
      const point=screenPoint(await js(`(()=>{const r=document.querySelector('[data-workspace-add]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`));
      await nativeInput('click',point.x,point.y);
      await js('new Promise(r=>setTimeout(r,200))');
      assert.equal(await js('window.__nativePlus'),true,'native click must reach the new-tab button');
      await waitFor(()=>js(`!!document.querySelector('[data-workspace-start-tab][data-selected=true]') && document.querySelectorAll('[data-workspace-tab-key]').length===${count+1} && document.activeElement === document.querySelector('[data-overview-search]')`),'native plus selects one start tab and focuses search');
      check('native macOS click on the workspace plus opens the new tab page');
      return;
    }
    const root=studio?'[data-studio-conversation-shell]':'[data-focus-conversation] [data-studio-conversation-shell]';
    const selector=root+' textarea';
    // The Studio session picker can consume all the draggable space beside the title.
    const historyToggle=root+(studio?' [data-studio-conversation-action="toggle-history"]':' [data-studio-history-toggle]');
    await waitFor(()=>js(`!!document.querySelector(${q(selector)})`),'baseline composer');
    await input(selector,'');
    await require('./floating-composer-fit.cjs')({api,js,waitFor,input,check,screenshot,root,sessionID});
    const settle=()=>js(`new Promise(r=>setTimeout(r,350))`);
    const bounds=()=>js(`(()=>{const p=document.querySelector(${q(root)}),c=p.querySelector('[data-conversation-composer]');return {mode:p.dataset.mode,p:p.getBoundingClientRect().toJSON(),c:c.getBoundingClientRect().toJSON(),input:p.querySelector('textarea').getBoundingClientRect().toJSON(),buttons:[...p.querySelectorAll('[data-composer-toolbar-actions] button')].map(e=>e.getBoundingClientRect().toJSON())}})()`);
    const fits=async()=>{const b=await bounds();b.ancestors=await js(`(()=>{const p=document.querySelector(${q(root)});let el=p.querySelector('[data-conversation-composer]');const result=[];while(el&&el!==p){const s=getComputedStyle(el);result.push({tag:el.tagName,cls:el.className,style:el.getAttribute('style'),display:s.display,flex:s.flex,height:el.getBoundingClientRect().height});el=el.parentElement;}return result})()`);assert.ok(b.input.bottom<=b.p.bottom && b.buttons.every(r=>r.bottom<=b.p.bottom),JSON.stringify(b));assert.ok(Math.abs(b.c.bottom-b.p.bottom)<3,JSON.stringify(b));};
    await settle(); await fits();
    for(let i=0;i<3;i++) {
      await click(selector);
      // The fixture runs in a background window. Set the focus-within state
      // explicitly; the following toggle is still a renderer mouse click.
      await js(`(()=>{const el=document.querySelector(${q(selector)});el.focus({preventScroll:true});el.dispatchEvent(new FocusEvent('focusin',{bubbles:true}))})()`);
      await settle();
      await js(`window.__motion=[];(function record(){const p=document.querySelector(${q(root)}),input=p.querySelector('textarea'),c=p.querySelector('[data-conversation-composer]');window.__motion.push({panel:p.getBoundingClientRect().toJSON(),input:input.getBoundingClientRect().toJSON(),composer:c.getBoundingClientRect().toJSON(),header:p.querySelector('header').getBoundingClientRect().height});window.__motionFrame=requestAnimationFrame(record)})()`);
      await click(historyToggle);await settle();await fits();
      const motion=await js('cancelAnimationFrame(window.__motionFrame);window.__motion');
      const offsets=motion.map(m=>m.input.bottom-m.panel.bottom);
      const bottoms=motion.map(m=>m.panel.bottom);
      assert.ok(Math.max(...bottoms)-Math.min(...bottoms)<0.5,`panel motion: ${JSON.stringify(motion)}`);
      assert.ok(Math.max(...offsets)-Math.min(...offsets)<0.5,`input motion: ${JSON.stringify(motion)}`);
      await screenshot(`${studio?'studio':'conversation'}-baseline-${i}`);
    }
    await click(root+' [data-studio-conversation-action="dock"]');await settle();
    assert.equal((await bounds()).mode,'docked');
    await click(root+' [data-studio-conversation-toggle]');await settle();await fits();
    await screenshot(`${studio?'studio':'conversation'}-baseline-reopened`);
    await require('./floating-motion.cjs')({js,window,check,root,name:studio?'studio':'conversation',reportDir});
    await require('./floating-find.cjs')({js,waitFor,input,window,check,root,name:studio?'studio':'conversation'});
    check(`${studio?'Studio':'Conversation'} 0.7.0 input layout, history toggles, dock and reopen`);
    if (!studio) {
      await click('[data-focus-toggle][aria-pressed="true"]');
      await click('[data-workspace-toggle][aria-expanded="true"]');
      await settle();
      const normal=await js(`(()=>{const p=document.querySelector('[data-chat-pane-role=primary]').getBoundingClientRect();const c=document.querySelector('[data-chat-pane-role=primary] [data-conversation-composer]').getBoundingClientRect();return {pane:p.height,bottom:p.bottom,input:c.bottom,window:innerHeight}})()`);
      assert.ok(normal.pane>normal.window*0.9&&Math.abs(normal.input-normal.window)<2,`restored normal conversation: ${JSON.stringify(normal)}`);
      check('exit focus restores the full-height normal conversation');
    }
  }
};
