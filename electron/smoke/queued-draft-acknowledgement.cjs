const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, click, clickText, input, check, screenshot }) => {
  const q = JSON.stringify, streams = new Set();
  const provider = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw), hold = body.tools?.length && JSON.stringify(body.messages.at(-1)).includes('B11_HOLD');
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'B11 fixture reply' }, finish_reason: hold ? null : 'stop' }] })}\n\n`);
    if (hold) { streams.add(res); res.on('close', () => streams.delete(res)); }
    else res.end('data: [DONE]\n\n');
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const area = '[data-chat-pane-role="primary"] textarea', save = '[data-queue-editor] button[type="submit"]';
  const content = key => js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().drafts[${q(key)}])`);
  const editing = id => js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().queueEdits[${q(id)}])`);
  const idle = () => waitFor(() => js(`(async()=>{const{router}=await import('/src/main.tsx');return router.options.context.queryClient.getMutationCache().getAll().every(m=>m.state.status!=='pending');})()`), 'mutations settled');
  const navigate = async id => {
    await js(`(async()=>{const{router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});await router.navigate({to:'/',search:{session:${q(id)}}});})()`);
    await waitFor(() => js(`Boolean(document.querySelector(${q(area)}))`), 'composer mounted');
  };
  const refresh = id => js(`import('/src/main.tsx').then(m=>m.router.options.context.queryClient.invalidateQueries({queryKey:['session',${q(id)},'queued-inputs']}))`);
  const restore = () => js('window.__b11Restore?.();void 0;');
  const dismiss = () => js(`(async()=>{const source=await(await fetch('/src/hooks/useSessionMetadata.ts')).text();const url=source.match(/from ["']([^"']*sonner[^"']*)["']/)[1];(await import(url)).toast.dismiss();})()`);
  const upload = name => js(`(()=>{const data=new DataTransfer();data.items.add(new File(['B11 '+${q(name)}],${q(name)},{type:'text/plain'}));document.querySelector(${q(area)}).dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));})()`);
  const enter = () => js(`document.querySelector(${q(area)}).dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));void 0;`);
  const install = (sid, id, mode, holdUpload = false) => js(`(()=>{
    window.__b11Restore?.();const original=window.fetch;
    const state=window.__b11={mode:${q(mode)},patches:[],submits:[],holdUpload:${holdUpload}};
    window.__b11Restore=()=>{window.fetch=original;delete window.__b11Restore;};
    window.fetch=async(url,init)=>{
      const path=new URL(String(url),location.href).pathname;
      if(init?.method==='POST'&&path.endsWith('/attachments')&&state.holdUpload){const response=await original(url,init);await new Promise(resolve=>state.releaseUpload=resolve);return response;}
      if(init?.method==='POST'&&path.endsWith('/submit')){state.submits.push(JSON.parse(init.body));const response=await original(url,init);if(state.holdSubmit)await new Promise(resolve=>state.releaseSubmit=resolve);return response;}
      if(init?.method!=='PATCH'||!path.endsWith(${q(`/sessions/${sid}/queued-inputs/${id}`)}))return original(url,init);
      state.patches.push(JSON.parse(init.body));
      if(state.mode==='pass')return original(url,init);
      if(state.mode==='api'||state.mode==='network'){
        await new Promise(resolve=>state.release=resolve);
        if(state.mode==='network')throw new TypeError('offline queue update');
        return Response.json({error:'unavailable'},{status:503});
      }
      const response=await original(url,init);state.accepted=await response.clone().json();
      await new Promise(resolve=>state.release=resolve);
      if(state.mode==='lost')throw new TypeError('lost queue ACK');
      return response;
    };
  })()`);
  let session, holdIndex = 0;
  const startHold = async () => {
    await api(`/sessions/${session.id}/submit`, 'POST', { clientMessageID: `b11-hold-${++holdIndex}`, text: 'B11_HOLD' });
    await waitFor(() => streams.size > 0, 'provider held');
  };
  const finishHold = async () => {
    for (const res of streams) res.end('data: [DONE]\n\n');
    await waitFor(async () => !(await api(`/sessions/${session.id}`)).running, 'held and queued turns complete');
  };
  const queueItem = async id => (await api(`/sessions/${session.id}/queued-inputs`)).queuedInputs.find(i => i.clientMessageID === id);
  const begin = async (id, label) => {
    await api(`/sessions/${session.id}/submit`, 'POST', { clientMessageID: id, text: `B11 original ${id}` });
    await navigate(session.id); await refresh(session.id);
    await waitFor(() => js(`Boolean(document.querySelector('[data-queued-input="${id}"]'))`), 'queue row');
    await click(`[data-queued-input="${id}"] button[aria-label="${label}"]`); await idle();
    await waitFor(() => js(`Boolean(document.querySelector(${q(save)}))`), 'queue editor');
    return JSON.stringify([session.id, id]);
  };
  const discardQueued = async id => {
    await restore(); await api(`/sessions/${session.id}/queued-inputs/${id}`, 'PATCH', { status: 'cancelled' }); await refresh(session.id); await dismiss();
  };
  try {
    await api('/providers', 'POST', { id: 'b11', displayName: 'B11 fixture', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'fixture', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    session = await api('/sessions', 'POST', { title: 'B11 edits', provider: 'b11', model: 'fixture' });
    const other = await api('/sessions', 'POST', { title: 'B11 other', provider: 'b11', model: 'fixture' });
    await navigate(other.id); await input(area, 'B11 other ordinary draft');
    await navigate(session.id); await input(area, 'B11 independent ordinary draft'); await startHold();
    for (const [locale, editLabel] of [['zh-CN','编辑待发送消息'],['zh-TW','編輯待發送訊息'],['en','Edit queued message']]) {
      await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
      const id = `b11-success-${locale}`, key = await begin(id, editLabel);
      await input(area, 'B11 saved snapshot'); await upload('saved.txt');
      await waitFor(async () => (await content(key)).attachments[0]?.status === 'uploaded', 'saved attachment uploaded');
      await install(session.id, id, 'hold', true); await click(save);
      await waitFor(() => js('Boolean(window.__b11.release)'), 'save accepted and ACK held');
      await input(area, 'B11 later text'); await upload('later.txt');
      await waitFor(() => js('Boolean(window.__b11.releaseUpload)'), 'later upload ACK held');
      await enter(); assert.equal(await js('window.__b11.patches.length'), 1);
      await navigate(other.id); await navigate(session.id);
      assert.equal(await js(`document.querySelector(${q(save)}).disabled`), true, 'remounted editor respects in-flight save');
      await enter(); assert.equal(await js('window.__b11.patches.length'), 1);
      await navigate(other.id); await js('window.__b11.release()'); await idle();
      assert.equal(await editing(session.id), id); assert.equal((await content(key)).text, 'B11 later text');
      assert.equal((await content(key)).attachments[1].status, 'uploading');
      assert.equal((await queueItem(id)).text, 'B11 saved snapshot');
      assert.equal((await content(session.id)).text, 'B11 independent ordinary draft'); assert.equal((await content(other.id)).text, 'B11 other ordinary draft');
      await js('window.__b11.releaseUpload()');
      await waitFor(async () => (await content(key)).attachments[1]?.status === 'uploaded', 'later upload stays in original edit');
      await navigate(session.id); await screenshot(`later-edit-retained-${locale}`);
      await js("window.__b11.mode='pass';void 0;"); await click(save); await idle();
      assert.equal(await editing(session.id), undefined); assert.equal(await content(key), undefined);
      const saved = await queueItem(id);
      assert.equal(saved.text, 'B11 later text'); assert.deepEqual(saved.parts.filter(p => p.type === 'attachment').map(p => p.name), ['saved.txt','later.txt']);
      check(`${locale}: delayed save preserves later text/upload across navigation; second save replaces full queued content once`);
      await discardQueued(id);
      for (const fault of ['api', 'network']) {
        const id = `b11-${locale}-${fault}`, key = await begin(id, editLabel);
        await input(area, 'B11 failed save snapshot'); await install(session.id, id, fault); await click(save);
        await waitFor(() => js('Boolean(window.__b11.release)'), 'failing save held');
        await input(area, 'B11 changed before failed ACK'); await js('window.__b11.release()'); await idle();
        assert.equal((await content(key)).text, 'B11 changed before failed ACK'); assert.equal(await editing(session.id), id);
        await waitFor(() => js(`Array.from(document.querySelectorAll('[data-sonner-toast]')).some(e=>e.textContent.includes(${q(locale==='en'?'Your edits are kept':locale==='zh-CN'?'修改已保留':'修改已保留')}))`), 'localized save failure');
        assert.equal((await queueItem(id)).text, `B11 original ${id}`);
        await js("window.__b11.mode='pass';void 0;"); await dismiss(); await click(save); await idle();
        assert.equal((await queueItem(id)).text, 'B11 changed before failed ACK'); assert.equal(await editing(session.id), undefined);
        check(`${locale} ${fault}: failed save retains later edits, reports failure and supports retry`);
        await discardQueued(id);
      }
    }
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale('zh-CN'))`);
    const lostID = 'b11-lost', lostKey = await begin(lostID, '编辑待发送消息');
    await input(area, 'B11 save with lost response'); await install(session.id, lostID, 'lost'); await click(save);
    await waitFor(() => js('Boolean(window.__b11.release)'), 'lost ACK accepted'); await js('window.__b11.release()'); await idle();
    assert.equal((await content(lostKey)).text, 'B11 save with lost response'); assert.equal((await queueItem(lostID)).text, 'B11 save with lost response');
    await js("window.__b11.mode='pass';void 0;"); await dismiss(); await click(save); await idle();
    assert.equal(await js('window.__b11.submits.length'), 0); assert.equal(await editing(session.id), undefined);
    assert.equal((await api(`/sessions/${session.id}/queued-inputs`)).queuedInputs.filter(i => i.clientMessageID === lostID).length, 1);
    check('lost save response keeps the draft; retry updates the same queued input without a duplicate submission');
    await discardQueued(lostID);

    const consumedID = 'b11-consumed', consumedKey = await begin(consumedID, '编辑待发送消息');
    await input(area, 'B11 consumed saved snapshot'); await install(session.id, consumedID, 'hold'); await click(save);
    await waitFor(() => js('Boolean(window.__b11.release)'), 'consumed save accepted'); await input(area, 'B11 unsaved after consumption');
    await finishHold(); await refresh(session.id);
    assert.equal((await content(consumedKey)).text, 'B11 unsaved after consumption');
    await js('window.__b11.release()'); await idle();
    await waitFor(() => js(`document.querySelector(${q(save)})?.textContent.includes('作为新消息发送')`), 'departed input recovery');
    await waitFor(() => js(`!document.querySelector(${q(save)}).disabled`), 'recovery action ready');
    await enter(); assert.equal(await js('window.__b11.submits.length'), 0, 'Enter cannot implicitly resend a departed queue item');
    await screenshot('consumed-input-retains-later-edit');
    const originalMessages = (await api(`/sessions/${session.id}/turns`)).turns.flatMap(t => t.messages).filter(m => m.role === 'user');
    assert.ok(originalMessages.some(m => m.text === 'B11 consumed saved snapshot'));
    await js("window.__b11.holdSubmit=true;void 0;"); await click(save);
    await waitFor(() => js('Boolean(window.__b11.releaseSubmit)'), 'send-as-new accepted');
    assert.notEqual(await js('window.__b11.submits[0].clientMessageID'), consumedID);
    assert.equal(await editing(session.id), undefined);
    assert.equal((await content(session.id)).text, 'B11 independent ordinary draft');
    await input(area, 'B11 typed while sending recovered draft'); await js('window.__b11.releaseSubmit()'); await idle();
    assert.equal(await content(consumedKey), undefined);
    assert.equal((await content(session.id)).text, 'B11 typed while sending recovered draft');
    assert.equal(await js(`document.querySelector(${q(area)}).value`), 'B11 typed while sending recovered draft');
    check('consumed queued input retains later edits, explicit resend uses a fresh ID and protects edits made during that resend');
    await restore(); await startHold();

    const removedID = 'b11-removed', removedKey = await begin(removedID, '编辑待发送消息');
    await input(area, 'B11 retain externally removed edit'); await upload('removed-kept.txt');
    await waitFor(async () => (await content(removedKey)).attachments[0]?.status === 'uploaded', 'removed edit file uploaded');
    await api(`/sessions/${session.id}/queued-inputs/${removedID}`, 'PATCH', { status: 'cancelled' }); await refresh(session.id);
    assert.equal((await content(removedKey)).text, 'B11 retain externally removed edit');
    await waitFor(() => js(`document.querySelector(${q(save)})?.textContent.includes('作为新消息发送')`), 'removed edit recovery');
    await clickText('丢弃修改', '[data-queue-editor] button');
    assert.equal(await editing(session.id), undefined); assert.equal(await content(removedKey), undefined);
    assert.equal((await content(session.id)).text, 'B11 typed while sending recovered draft');
    check('externally removed queue item keeps its text/attachment until explicit discard, preserving the ordinary draft');

    const cancelID = 'b11-cancel', cancelKey = await begin(cancelID, '编辑待发送消息');
    await install(session.id, cancelID, 'hold'); await clickText('取消', '[data-queue-editor] button');
    await waitFor(() => js('Boolean(window.__b11.release)'), 'cancel ACK held'); await input(area, 'B11 typed during cancel');
    await js('window.__b11.release()'); await idle(); assert.equal((await content(cancelKey)).text, 'B11 typed during cancel');
    await js("window.__b11.mode='pass';void 0;"); await click(save); await idle();
    assert.equal((await queueItem(cancelID)).text, 'B11 typed during cancel');
    check('cancel acknowledgement also preserves edits made after clicking cancel');
    await discardQueued(cancelID); await finishHold();
  } finally {
    await restore(); for (const res of streams) res.end(); await new Promise(resolve => provider.close(resolve));
  }
};
