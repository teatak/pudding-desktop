const assert = require('node:assert/strict');

// Real renderer/Core sessions; controlled voice responses never open hardware.
module.exports = async ({ api, js, waitFor, click, clickText, check, screenshot }) => {
  const q = JSON.stringify, recovery = '[data-audio-input-recovery]';
  const idle = () => waitFor(() => js(`import('/src/main.tsx').then(m=>m.router.options.context.queryClient.getMutationCache().getAll().every(x=>x.state.status!=='pending'))`), 'audio mutations settled');
  const label = key => js(`import('/src/i18n/index.ts').then(m=>m.translate(${q(key)}))`);
  const button = async key => {
    const selector = `button[aria-label=${q(await label(key))}]`;
    await waitFor(() => js(`Boolean(document.querySelector(${q(selector)})&&!document.querySelector(${q(selector)}).disabled)`), 'audio button ready');
    await click(selector);
  };
  const action = async key => { await clickText(await label(key), `${recovery} button`); await idle(); };
  const state = () => js(`import('/src/main.tsx').then(m=>m.router.options.context.queryClient.getQueryData(['audio','bindings'])?.bindings)`);
  const count = () => js(`window.__b12.posts.filter(p=>p.enabled&&p.mode==='transcribe').length`);
  const fault = mode => js(`window.__b12.mode=${q(mode)};void 0;`);
  const dismiss = () => js(`(async()=>{const source=await(await fetch('/src/hooks/useSessionMetadata.ts')).text();const url=source.match(/from ["']([^"']*sonner[^"']*)["']/)[1];(await import(url)).toast.dismiss();})()`);
  const publish = bindings => js(`import('/src/main.tsx').then(m=>{window.__b12.bindings=${q(bindings)};m.router.options.context.queryClient.setQueryData(['audio','bindings'],{bindings:structuredClone(window.__b12.bindings)});})`);
  const navigate = async id => {
    await js(`(async()=>{const{router}=await import('/src/main.tsx');await Promise.all([['sessions'],['providers']].map(queryKey=>router.options.context.queryClient.invalidateQueries({queryKey})));await router.navigate({to:'/',search:${q(id ? { session: id } : { draft: '1' })}});})()`);
    await waitFor(() => js(`Boolean(document.querySelector(${q(id ? '[data-chat-pane-role="primary"] textarea' : '.pudding-draft-stage textarea')}))`), 'composer mounted');
  };
  await api('/providers', 'POST', { id: 'b12', displayName: 'B12 voice fixture', protocol: 'openai-compatible', baseURL: 'http://127.0.0.1:1/v1', apiKey: 'fixture', models: ['raw','text'].map(id => ({ id, contextWindow: 64000, capabilities: { tools: true, audio: id === 'raw' }, limits: { maxOutputTokens: 2048 } })) });
  const other = await api('/sessions', 'POST', { title: 'B12 other owner', provider: 'b12', model: 'raw' });
  await js(`(()=>{
    const original=window.fetch, state=window.__b12={bindings:{inputOwner:'',inputMode:'',inputLevel:0},posts:[],deleted:[],mode:'pass'};
    window.__b12Restore=()=>{window.fetch=original;delete window.__b12Restore;};
    window.fetch=async(url,init)=>{
      const path=new URL(String(url),location.href).pathname;
      if(path.endsWith('/settings/audio/runtime'))return Response.json({ok:true,installed:true,running:false,state:'installed',release:'test',profile:'test',platformKey:'test',required:[],missing:[]});
      if(path.endsWith('/audio/bindings'))return Response.json({bindings:structuredClone(state.bindings)});
      if(init?.method==='DELETE'&&path.startsWith('/sessions/')&&!path.slice('/sessions/'.length).includes('/')){
        const response=await original(url,init), sessionID=path.split('/').at(-1);
        if(response.ok){
          state.deleted.push(sessionID);
          if(state.bindings.inputOwner===sessionID)state.bindings={inputOwner:'',inputMode:'',inputLevel:0};
        }
        return response;
      }
      if(!path.endsWith('/audio/input'))return original(url,init);
      const sessionID=path.split('/sessions/')[1].split('/')[0], body=JSON.parse(init.body), mode=state.mode;
      state.posts.push({sessionID,...body});
      const switching=body.enabled&&body.mode==='transcribe';
      const fail=()=>Response.json({error:'audio_binding_failed'},{status:500});
      if(!body.enabled&&mode==='stop-fail')return fail();
      if(switching){
        if(mode==='api')return fail();
        if(mode==='network')throw new TypeError('offline voice fixture');
        if(mode.startsWith('hold')){
          const response={ok:true,bindings:{inputOwner:sessionID,inputMode:'transcribe',inputLevel:0}};
          await new Promise(resolve=>state.release=resolve);
          return mode==='hold-error'?fail():Response.json(response);
        }
      }
      if(body.enabled)state.bindings={inputOwner:sessionID,inputMode:body.mode,inputLevel:0};
      else if(state.bindings.inputOwner===sessionID)state.bindings={inputOwner:'',inputMode:'',inputLevel:0};
      if(switching&&mode==='lost')throw new TypeError('lost voice ACK');
      return Response.json({ok:true,bindings:structuredClone(state.bindings)});
    };
  })()`);
  let session, entry;
  const model = async id => {
    if(entry==='draft')await js(`import('/src/state/draftStore.ts').then(m=>m.useDraftStore.getState().setModel({provider:'b12',model:${q(id)}}))`);
    else {
      await api(`/sessions/${session.id}`, 'PATCH', { provider: 'b12', model: id });
      await js(`import('/src/main.tsx').then(m=>m.router.options.context.queryClient.invalidateQueries({queryKey:['session',${q(session.id)}]}))`);
    }
  };
  const begin = async target => {
    await fault('pass'); await dismiss(); await navigate(other.id); await idle();
    await publish({inputOwner:'',inputMode:'',inputLevel:0});
    entry=target;
    if(entry==='draft'){
      await js(`import('/src/state/draftStore.ts').then(m=>m.useDraftStore.getState().setModel({provider:'b12',model:'raw'}))`);
      await navigate();
    }else{
      session=await api('/sessions','POST',{title:'B12 existing',provider:'b12',model:'raw'});await navigate(session.id);
    }
    await button('voice.inputRawOff'); await idle();
    await waitFor(async()=> (await state())?.inputMode==='raw','raw input active');
    if(entry==='draft')session={id:(await state()).inputOwner};
    await js(`window.__b12.posts=[];delete window.__b12.release;void 0;`);
  };
  const failed = async () => {
    await waitFor(()=>js(`Boolean(document.querySelector(${q(recovery)}))`),'persistent recovery'); await idle();
    assert.equal((await state()).inputMode,'raw');
  };
  const pulse = async () => {
    await js(`(async()=>{const{router}=await import('/src/main.tsx');for(let i=0;i<20;i++){window.__b12.bindings.inputLevel=i/20;router.options.context.queryClient.setQueryData(['audio','bindings'],{bindings:structuredClone(window.__b12.bindings)});await new Promise(r=>setTimeout(r,30));}})()`);
    await idle();
  };
  const stop = async () => { await fault('pass'); await button('voice.inputASROn'); await idle(); assert.equal((await state()).inputOwner,''); };
  try {
    for(const locale of ['zh-CN','zh-TW','en']){
      await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
      for(const target of ['session','draft'])for(const failure of ['api','network']){
        await begin(target); await fault(failure); await model('text'); await failed(); await pulse();
        assert.equal(await count(),1,'failure and level updates never restart automatic switch');
        assert.ok(await js(`document.querySelector(${q(recovery)}).textContent.includes(${q(await label('voice.autoTranscribeFailed'))})`));
        if(failure==='api'){
          await dismiss(); await screenshot(`${target}-recovery-${locale}`);
          await fault('pass'); await action('voice.retryTranscribe');
          assert.equal((await state()).inputMode,'transcribe');assert.equal(await count(),2);await stop();
        }else{
          await fault('stop-fail');await action('voice.stopInput');await failed();assert.equal(await count(),1);
          await fault('pass');await action('voice.stopInput');assert.equal((await state()).inputOwner,'');
        }
        check(`${locale} ${target} ${failure}: one automatic request, localized recovery, ${failure==='api'?'manual retry':'failed stop preserves binding; retry stops input'}`);
      }
    }
    await begin('session');await fault('api');await model('text');await failed();
    await navigate(other.id);await navigate(session.id);await failed();await pulse();assert.equal(await count(),1);
    await model('raw');await waitFor(()=>js(`!document.querySelector(${q(recovery)})`),'supported model clears warning');
    await model('text');await failed();assert.equal(await count(),2);
    await publish({inputOwner:'',inputMode:'',inputLevel:0});await waitFor(()=>js(`!document.querySelector(${q(recovery)})`),'off clears attempt');
    await publish({inputOwner:session.id,inputMode:'raw',inputLevel:0});await failed();assert.equal(await count(),3);
    await fault('pass');await action('voice.stopInput');
    check('existing session remount keeps failed attempt; model and binding transitions allow a new automatic attempt');

    for(const target of ['session','draft']){
      await begin(target);await fault('api');await model('text');await failed();
      await js(`window.__b12.bindings={inputOwner:${q(other.id)},inputMode:'raw',inputLevel:0};void 0;`);
      await action('voice.retryTranscribe');assert.equal(await count(),1);assert.equal((await state()).inputOwner,other.id);
      check(`${target}: retry rechecks real owner and skips a stale switch`);
      await begin(target);await fault('lost');await model('text');await idle();
      await waitFor(async()=> (await state()).inputMode==='transcribe','accepted lost ACK reconciled');await pulse();assert.equal(await count(),1);
      assert.equal(await js(`Boolean(document.querySelector(${q(recovery)}))`),false);await stop();
      check(`${target}: lost accepted ACK reads back transcription without repeated requests`);
      for(const result of ['hold-success','hold-error']){
        await begin(target);await fault(result);await model('text');await waitFor(()=>js('Boolean(window.__b12.release)'),'old request held');
        await publish({inputOwner:other.id,inputMode:'raw',inputLevel:0});await navigate(other.id);
        await js('window.__b12.release();void 0;');await idle();await pulse();
        assert.equal((await state()).inputOwner,other.id);assert.equal(await count(),1);
        check(`${target} ${result}: delayed response after navigation cannot overwrite another input owner`);
      }
    }
    await begin('draft');await fault('api');await model('text');await failed();
    await fault('stop-fail');await action('voice.stopInput');await failed();
    const abandoned=session.id;await navigate(other.id);
    await waitFor(()=>js(`window.__b12.deleted.includes(${q(abandoned)})`),'hidden session deleted despite failed stop');
    await waitFor(async()=> (await state()).inputOwner==='','deleted session releases input');
    check('leaving a draft after failed stop deletes its hidden session and releases input through Core lifecycle');
  } finally {
    await fault('pass');await navigate(other.id);await idle();await js('window.__b12Restore?.();void 0;');
  }
};
