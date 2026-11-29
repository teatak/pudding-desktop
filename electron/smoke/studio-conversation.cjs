const assert = require('node:assert/strict');
const http = require('node:http');
module.exports = async ({ api, js, waitFor, click, check, screenshot, window, token }) => {
  let release, hold = false, nextQuestion;
  const provider = http.createServer(async (req, res) => {
    let raw=''; for await (const chunk of req) raw+=chunk;
    const body=JSON.parse(raw);
    const question=body.tools?.some(tool=>tool.function.name==='builtin_request_user_input') ? nextQuestion : undefined;
    if (question) nextQuestion=undefined;
    const delta=question ? {tool_calls:[{index:0,id:`question-${Date.now()}`,type:'function',function:{name:'builtin_request_user_input',arguments:JSON.stringify(question)}}]} : {content:'I reviewed the selected paragraph.'};
    if (hold) { hold = false; await new Promise(resolve => { release = resolve; }); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: question ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', { id: 'floating', displayName: 'Floating fixture', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'fixture', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    const a = await api('/sessions', 'POST', { title: 'Studio Alpha', provider: 'floating', model: 'fixture' });
    const b = await api('/sessions', 'POST', { title: 'Studio Beta', provider: 'floating', model: 'fixture' });
    const note = await api('/studio/items', 'POST', { kind: 'page', name: 'Floating note', sourceSessionID: a.id, body: 'First paragraph.\n\nLast paragraph.\n' });
    const navigate = (search) => js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:${JSON.stringify(search)}})})()`);
    await navigate({ view: 'studio', item: note.id });
    const root = `[data-page="${note.id}"]`;
    const shell = root + ' [data-studio-conversation-shell]';
    const input = root + ' [data-composer-text-input]';
    const mode = () => js(`document.querySelector('${shell}')?.dataset.mode`);
    const ready = (value) => waitFor(async () => await mode() === value, `floating mode ${value}`);
    const type = async (value) => { await js(`(()=>{const e=document.querySelector('${input}');e.focus();e.select()})()`); await window.webContents.insertText(value); };
    const focusInput = async () => {
      await js(`document.querySelector('${input}')?.focus()`);
      await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    };
    const size = async () => { await focusInput(); await click(`${root} [data-studio-conversation-action="size"]`); };
    const dock = async () => { await focusInput(); await click(`${root} [data-studio-conversation-action="dock"]`); };
    const open = () => click(`${root} [data-studio-conversation-toggle]`);
    const choose = async (title) => {
      await waitFor(()=>js(`!document.querySelector('${root} [data-ai-request-session]')?.disabled`),'session settings settled');
      await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
      await click(`${root} [data-ai-request-session]`);
      await waitFor(() => js(`!!document.querySelector('[data-ai-session-title="${title}"]')`), 'target session available');
      assert.ok(await js(`document.querySelector('[data-ai-session-title="${title}"] .truncate')?.getBoundingClientRect().width>10`),'session option title remains visible');
      await click(`[data-ai-session-title="${title}"]`);
    };
    await ready('docked');
    const count = (await api('/sessions')).sessions.length;
    await open(); await ready('compact');
    await waitFor(() => js(`!!document.querySelector('${input}')`), 'shared composer mounted');
    assert.equal((await api('/sessions')).sessions.length, count, 'opening does not create phantom sessions');
    // Compact-only sessions must reconcile the canonical final reply without
    // ever mounting Transcript, including a second request after dismissal.
    await type('Compact-only first request');
    await click(`${shell} button[type=submit]`);
    await waitFor(()=>js(`document.querySelector('${shell} [data-studio-summary]')?.textContent.includes('I reviewed')`),'compact-only final reply');
    assert.equal(await js(`!!document.querySelector('${shell} [data-studio-conversation-history]')`),false);
    await js(`document.querySelector('${input}').blur()`);
    await waitFor(()=>js(`document.querySelector('${shell} [data-studio-conversation-drag]').hidden`),'unfocused compact header hides');
    await screenshot('studio-conversation-idle-card');
    await click(`${shell} [data-studio-notice-dismiss]`);
    assert.equal(await js(`!!document.querySelector('${shell} [data-studio-notice]')`),false);
    await type('Compact-only second request');
    await waitFor(()=>js(`!document.querySelector('${shell} [data-studio-conversation-drag]').hidden`),'focus reveals compact header');
    await click(`${shell} button[type=submit]`);
    await waitFor(async()=>(await api(`/sessions/${a.id}/turns?limit=1`)).turns.at(-1)?.status==='completed','second compact turn completes');
    await waitFor(()=>js(`!!document.querySelector('${shell} [data-studio-notice]') && document.querySelector('${shell} [data-studio-summary]')?.dataset.studioRequestStatus==='completed'`),'new reply returns after dismissal');
    check('compact-only canonical replies, dismissible card and focus-only header');
    for (const prefix of ['@','/']) {
      await type(prefix);
      await waitFor(()=>js(`!!document.querySelector('[data-composer-suggestions] [role=listbox]')`),'shared suggestion menu');
      assert.ok(await js(`(()=>{const e=document.querySelector('[data-composer-suggestions]'),r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&document.activeElement===document.querySelector('${input}')})()`),'suggestions stay in viewport without stealing input focus');
      await js(`document.querySelector('${input}').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
      await waitFor(()=>js(`!document.querySelector('[data-composer-suggestions] [role=listbox]')`),'suggestion menu closes');
    }
    await type('Keep draft Alpha');
    await waitFor(() => js(`!!document.querySelector('${root} .pudding-crepe-content[contenteditable=true] p')`), 'note editor ready');
    // Select through the editor, remove and add it again, then add a second
    // selection. Both references must share one current source validator.
    const selectParagraph = async (index) => {
      await js(`(()=>{const e=document.querySelector('${root} .pudding-crepe-content[contenteditable=true]');e.focus();const r=document.createRange();r.selectNodeContents(e.querySelectorAll('p')[${index}]);getSelection().removeAllRanges();getSelection().addRange(r);e.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}))})()`);
      await waitFor(() => js(`!![...document.querySelectorAll('${root} [data-project-selection-action]')].find(e=>e.getBoundingClientRect().height)`), 'note selection action');
      await click(`${root} [data-project-selection-action]`);
    };
    await selectParagraph(0);
    await waitFor(() => js(`!!document.querySelector('${shell} [data-studio-reference]')`), 'selection arrives in composer');
    await click(`${shell} [data-studio-reference] button`);
    await waitFor(()=>js(`!document.querySelector('${shell} [data-studio-reference]')`),'selection removed');
    await selectParagraph(0);
    await waitFor(()=>js(`!!document.querySelector('${shell} [data-studio-reference]')`),'selection can be added again');
    await selectParagraph(1);
    await waitFor(()=>js(`document.querySelectorAll('${shell} [data-studio-reference]').length===2`),'two selections in draft');
    await js(`(()=>{const e=document.querySelector('${shell} input[type=file]');const d=new DataTransfer();d.items.add(new File(['attachment for the floating composer'],'fixture.txt',{type:'text/plain'}));e.files=d.files;e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await waitFor(() => js(`!!document.querySelector('${shell} [data-attachment-status="uploaded"]')`), 'attachment uploaded');
    await js(`window.__floatingComposer=document.querySelector('${input}')`);
    await click(`${shell} [data-studio-title-toggle]`); await ready('full');
    assert.ok(await js(`!!document.querySelector('${shell} [data-studio-conversation-history]')`));
    await screenshot('studio-conversation-full');
    await dock(); await ready('docked');
    assert.equal(await js(`!!document.querySelector('${shell} [data-studio-conversation-history]')`), false, 'docked does not render history');
    await open(); await ready('full');
    await size(); await ready('compact');
    assert.ok(await js(`window.__floatingComposer===document.querySelector('${input}')`), 'all three modes retain the same input instance');
    assert.equal(await js(`document.querySelector('${input}').value`), 'Keep draft Alpha');
    assert.ok(await js(`!!document.querySelector('${shell} [data-attachment-status="uploaded"]') && !!document.querySelector('${shell} [data-studio-reference]')`));
    check('three modes preserve input instance, draft, uploaded attachment and selection');
    await choose('Studio Beta');
    await waitFor(() => js(`document.querySelector('${input}')?.value===''`), 'Beta has independent draft');
    assert.equal(await js(`!!document.querySelector('${shell} [data-studio-reference]')`), true, 'pending selection follows explicitly selected destination');
    await type('Keep draft Beta');
    await choose('Studio Alpha');
    await waitFor(() => js(`document.querySelector('${input}')?.value==='Keep draft Alpha'`), 'Alpha draft restored');
    assert.ok(await js(`!!document.querySelector('${shell} [data-attachment-status="uploaded"]') && !!document.querySelector('${shell} [data-studio-reference]')`));
    check('switching sessions restores independent draft cards');

    const rect = (selector) => js(`(()=>{const r=document.querySelector('${selector}').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom}})()`);
    const drag = async (selector, dx, dy) => {
      const r = await rect(selector), zoom = window.webContents.getZoomFactor();
      const x = Math.round((r.x+r.width/2)*zoom), y = Math.round((r.y+r.height/2)*zoom);
      window.webContents.sendInputEvent({type:'mouseDown',x,y,button:'left',clickCount:1});
      for (let i=1;i<=5;i++) {
        window.webContents.sendInputEvent({type:'mouseMove',x:Math.round(x+dx*zoom*i/5),y:Math.round(y+dy*zoom*i/5),button:'left'});
        await new Promise(resolve=>setTimeout(resolve,25));
      }
      window.webContents.sendInputEvent({type:'mouseUp',x:Math.round(x+dx*zoom),y:Math.round(y+dy*zoom),button:'left',clickCount:1});
      await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    };
    const before = await rect(shell);
    await drag(`${root} [data-studio-drag-handle]`, -110, -95);
    const after = await rect(shell);
    assert.ok(Math.abs(after.x-before.x+110)<3 && Math.abs(after.y-before.y+95)<3, 'free dragging tracks pointer');
    await screenshot('studio-conversation-compact');
    await drag(`${shell} [data-studio-resize="w"]`, -60, 0);
    assert.ok(Math.abs((await rect(shell)).width - after.width - 60)<3, 'compact edge changes width');
    await size(); await ready('full');
    const fullBefore=await rect(shell);
    await drag(`${shell} [data-studio-resize="nw"]`, -40, -30);
    const fullAfter=await rect(shell);
    assert.ok(Math.abs(fullAfter.width-fullBefore.width-40)<3 && Math.abs(fullAfter.height-fullBefore.height-30)<3,'full corner changes width and height');
    await click(`${shell} [data-studio-title-toggle]`); await ready('compact');
    const remembered = await js(`JSON.parse(localStorage.getItem('pudding.studioConversationLayout.v1'))['studio:${note.id}']`);
    await size(); await ready('full');
    const bounds = window.getBounds(); window.setSize(760, 650);
    await waitFor(() => js(`(()=>{const a=document.querySelector('${shell}').getBoundingClientRect(),b=document.querySelector('${root} [data-studio-conversation-viewport]').getBoundingClientRect();return a.left>=b.left&&a.top>=b.top&&a.right<=b.right+1&&a.bottom<=b.bottom+1})()`), 'panel clamped inside Studio viewport');
    window.setBounds(bounds);
    await waitFor(() => js(`innerWidth===${bounds.width}`), 'window restored');
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    await dock(); await ready('docked');
    const dockBefore=await rect(shell);
    await drag(`${root} [data-studio-conversation-toggle]`, -100, -80);
    assert.equal(await mode(),'docked','dragging dock icon does not click-expand');
    const dockAfter=await rect(shell);
    assert.ok(Math.abs(dockAfter.x-dockBefore.x)<2 && dockAfter.y<dockBefore.y-20,'dock drag only changes vertical position');
    await open(); await ready('full');
    await size(); await ready('compact');
    await navigate({view:'tasks'});
    await navigate({view:'studio',item:note.id});
    await ready('compact');
    assert.deepEqual(await js(`JSON.parse(localStorage.getItem('pudding.studioConversationLayout.v1'))['studio:${note.id}'].position`), remembered.position);
    assert.equal(await js(`document.querySelector('${input}').value`),'Keep draft Alpha');
    assert.deepEqual(await js(`JSON.parse(localStorage.getItem('pudding.studioConversationLayout.v1'))['studio:${note.id}'].size`), remembered.size);
    check('dragging, dock-only vertical movement, viewport clamping and navigation memory');

    hold=true;
    await type('Explain the selected paragraph');
    await click(`${shell} button[type=submit]`);
    await waitFor(()=>!!release,'model request is in flight');
    await waitFor(async()=>(await api(`/sessions/${a.id}`)).running,'canonical running state');
    await dock(); await ready('docked');
    assert.ok(await js(`!!document.querySelector('${shell} [data-slot="spinner"]')`),'docked spinner represents active request');
    release(); release=undefined;
    await waitFor(async()=>!(await api(`/sessions/${a.id}`)).running,'request completes while docked');
    await open(); await ready('compact');
    await waitFor(()=>js(`document.querySelector('${shell} [data-studio-summary]')?.textContent.includes('I reviewed')`),'latest reply in summary');
    await click(`${shell} [data-studio-summary]`); await ready('full');
    await waitFor(()=>js(`document.querySelector('${shell} [data-studio-conversation-history]')?.textContent.includes('I reviewed')`),'full transcript contains canonical response');
    const messages=(await api(`/sessions/${a.id}/messages`)).messages;
    const submitted=messages.find(m=>m.role==='user'&&m.text.includes('Explain the selected paragraph'));
    assert.ok(submitted);
    const parsed=await js(`import('/src/lib/studioReferences.ts').then(m=>m.readStudioReferenceMessage(${JSON.stringify(submitted.text)}))`);
    assert.equal(parsed.references.length,2);
    assert.equal(parsed.references[1].selectedText,'Last paragraph.');
    assert.equal(parsed.references[0].revision,parsed.references[1].revision);
    assert.equal(parsed.references[0].selectedText,'First paragraph.');
    assert.ok(submitted.parts.some(p=>p.type==='attachment'));
    assert.equal(await js(`document.querySelector('${input}').value`),'');
    assert.equal(await js(`!!document.querySelector('${shell} [data-studio-conversation-input] [data-studio-reference]')`),false);
    await screenshot('studio-conversation-completed');
    check('shared Composer submits exact references and attachment; docking keeps job running; shared Transcript shows result');

    const beforeNewSession = await js(`document.querySelector('${root} [data-studio-conversation]').dataset.sessionId`);
    await click(`${root} [data-ai-request-session]`);
    await click('[data-ai-request-new-session]');
    await waitFor(async()=>(await api('/sessions')).sessions.length===count+1,'explicit new session created once');
    await waitFor(()=>js(`document.querySelector('${root} [data-studio-conversation]').dataset.sessionId!==${JSON.stringify(beforeNewSession)}&&!document.querySelector('${root} [data-ai-request-session]').disabled`),'new session configured and bound');
    await type('New conversation draft');
    await choose('Studio Beta');
    await waitFor(()=>js(`document.querySelector('${input}').value==='Keep draft Beta'`),'Beta draft survives new session creation');
    check('explicit new conversation creation and returning to prior draft');
    nextQuestion={title:'Review scope',type:'form',waitSeconds:0,steps:[{id:'answer',type:'text_input',title:'Which section?'}]};
    await type('Ask me which section to review');
    await click(`${shell} button[type=submit]`);
    await dock(); await ready('docked');
    await waitFor(()=>js(`!!document.querySelector('${shell} [data-studio-attention]')`),'pending question badge');
    await open(); await ready('full');
    await waitFor(()=>js(`document.querySelector('${shell} [data-input-flow-panel] input')?.getBoundingClientRect().height>0`),'question is actionable in full conversation');
    await js(`document.querySelector('${shell} [data-input-flow-panel] input').focus()`);
    await window.webContents.insertText('Keep this partial answer');
    await size(); await ready('compact');
    assert.ok(await js(`!!document.querySelector('${shell} [data-studio-attention-open]')`));
    assert.equal(await js(`document.querySelector('${shell} [data-input-flow-panel]').getBoundingClientRect().height`),0);
    await dock(); await open(); await ready('full');
    assert.equal(await js(`document.querySelector('${shell} [data-input-flow-panel] input').value`),'Keep this partial answer');
    await screenshot('studio-conversation-question');
    await click(`${shell} [data-input-flow-entry] button`);
    await waitFor(async()=>!(await api(`/sessions/${b.id}`)).running,'question answer completes');
    check('pending question badge, compact prompt, inline full form and partial answer survive mode switches');

    const sheet=await api('/studio/items','POST',{kind:'sheet',name:'Floating sheet',sourceSessionID:a.id,body:{columns:[{id:'name',name:'Name',type:'text'}],rows:[{id:'one',cells:{name:'First row'}}]}});
    await navigate({view:'studio',item:sheet.id});
    const sheetRoot=`[data-native-sheet="${sheet.id}"]`;
    await waitFor(()=>js(`!!document.querySelector('${sheetRoot} [data-sheet-row-menu="one"]')`),'sheet editor ready');
    await click(`${sheetRoot} [data-sheet-row-menu="one"]`);
    await click('[data-sheet-row-reference]');
    await waitFor(()=>js(`document.querySelector('${sheetRoot} [data-studio-conversation-shell]')?.dataset.mode==='compact' && !!document.querySelector('${sheetRoot} [data-composer-attachments] [data-studio-reference]')`),'sheet row opens shared compact composer');
    await click(`${sheetRoot} [data-studio-conversation-action="size"]`);
    await waitFor(()=>js(`!!document.querySelector('${sheetRoot} [data-studio-conversation-history]')`),'sheet uses full transcript');
    await screenshot('studio-conversation-sheet');
    check('sheet row reference uses the same three-state conversation');

    let widget=await api('/studio/items','POST',{kind:'widget',name:'Floating widget',sourceSessionID:a.id});
    let draft=await api(`/studio/items/${widget.id}/draft`,'POST',{});
    for(const [path,content] of Object.entries({
      'widget.json':JSON.stringify({schemaVersion:1,sdkVersion:'1',entry:'src/App.tsx',sources:{},operations:{}}),
      'src/App.tsx':'export default function App(){return <main style={{padding:32}}><h1>Floating widget</h1><p>Widget discussion fixture</p></main>}'
    })) draft=await api(`/studio/items/${widget.id}/draft/file`,'PUT',{path,content,expectedDraftHash:draft.draftHash});
    widget=await api(`/studio/items/${widget.id}/draft/commit`,'POST',{expectedDraftHash:draft.draftHash,clientRequestID:require('node:crypto').randomUUID()});
    assert.equal((await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${JSON.stringify(token)},${JSON.stringify(widget.id)},${JSON.stringify(widget.headRevision)}))`)).ok,true);
    widget=await api(`/studio/items/${widget.id}/activate`,'POST',{expectedRevision:widget.revision,revisionHash:widget.headRevision});
    await navigate({view:'studio',item:widget.id});
    const widgetRoot=`[data-studio-conversation-host="${widget.id}"]`;
    await waitFor(()=>js(`!!document.querySelector('webview[data-widget-ready="true"][data-session-id="library"][data-widget-guest^="${widget.id}:"]')`),'widget guest ready');
    await click(`${widgetRoot} [data-studio-conversation-toggle]`);
    await waitFor(()=>js(`document.querySelector('${widgetRoot} [data-studio-conversation-shell]')?.dataset.mode==='compact'`),'widget compact ready');
    const wBefore=await rect(`${widgetRoot} [data-studio-conversation-shell]`);
    await drag(`${widgetRoot} [data-studio-drag-handle]`,-200,-150);
    const wAfter=await rect(`${widgetRoot} [data-studio-conversation-shell]`);
    assert.ok(Math.abs(wAfter.x-wBefore.x+200)<3&&Math.abs(wAfter.y-wBefore.y+150)<3,`drag continues above widget guest: ${JSON.stringify({wBefore,wAfter})}`);
    assert.equal(await js(`!!document.querySelector('[data-studio-drag-shield]')`),false,'drag shield is removed');
    await click(`${widgetRoot} [data-studio-conversation-action="size"]`);
    await screenshot('studio-conversation-widget');
    const stored=await js(`JSON.parse(localStorage.getItem('pudding.studioConversationLayout.v1'))['studio:${widget.id}']`);
    window.webContents.reload();
    await waitFor(()=>js(`document.querySelector('${widgetRoot} [data-studio-conversation-shell]')?.dataset.mode==='full'`),'widget mode survives reload',30000);
    assert.deepEqual(await js(`JSON.parse(localStorage.getItem('pudding.studioConversationLayout.v1'))['studio:${widget.id}']`),stored);
    check('widget guest dragging and persisted position/mode after reload');

  } finally { release?.(); await new Promise(resolve=>provider.close(resolve)); }
};
