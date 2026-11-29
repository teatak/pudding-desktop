const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, click, input, check, screenshot, token }) => {
  const q = JSON.stringify, streams = new Set();
  const provider = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw), hold = body.tools?.length && JSON.stringify(body.messages.at(-1)).includes('B10_HOLD');
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'B10 fixture reply' }, finish_reason: hold ? null : 'stop' }] })}\n\n`);
    if (hold) { streams.add(res); res.on('close', () => streams.delete(res)); }
    else res.end('data: [DONE]\n\n');
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const area = '[data-chat-pane-role="primary"] textarea, .pudding-draft-stage textarea';
  const submit = '[data-chat-pane-role="primary"] button[type="submit"], .pudding-draft-stage button[type="submit"]';
  const card = id => `[data-attachment-id="${id}"]`;
  const retry = id => `${card(id)} button[aria-label^="重试上传"], ${card(id)} button[aria-label^="重試上傳"], ${card(id)} button[aria-label^="Retry upload"]`;
  const remove = id => `${card(id)} button[aria-label="移除附件"], ${card(id)} button[aria-label="Remove attachment"]`;
  const navigate = async search => {
    await js(`(async()=>{const{router}=await import('/src/main.tsx');await Promise.all([['sessions'],['providers']].map(queryKey=>router.options.context.queryClient.invalidateQueries({queryKey})));await router.navigate({to:'/',search:${q(search)}});})()`);
    await waitFor(() => js(`Boolean(document.querySelector(${q(area)}))`), 'composer mounted');
  };
  const content = (kind, key) => js(`import('/src/state/${kind === 'draft' ? 'draftStore' : 'sessionDraftStore'}.ts').then(m=>m.${kind === 'draft' ? 'useDraftStore' : 'useSessionDraftStore'}.getState().drafts[${q(key)}])`);
  const fileText = (kind, key, id) => js(`import('/src/state/${kind === 'draft' ? 'draftStore' : 'sessionDraftStore'}.ts').then(m=>m.${kind === 'draft' ? 'useDraftStore' : 'useSessionDraftStore'}.getState().drafts[${q(key)}].attachments.find(a=>a.id===${q(id)}).file.text())`);
  const idle = () => waitFor(() => js(`(async()=>{const{router}=await import('/src/main.tsx');return router.options.context.queryClient.getMutationCache().getAll().every(m=>m.state.status!=='pending');})()`), 'mutations settled');
  const restore = () => js('window.__b10Restore?.();void 0;');
  const fault = mode => js(`(()=>{window.__b10Restore?.();const original=window.fetch;const state=window.__b10={mode:${q(mode)},calls:[],submits:0,settled:0};window.__b10Restore=()=>{window.fetch=original;delete window.__b10Restore;};window.fetch=async(url,init)=>{const path=new URL(String(url),location.href).pathname;if(init?.method==='POST'&&path.endsWith('/submit'))state.submits++;if(init?.method!=='POST'||!path.endsWith('/attachments'))return original(url,init);const file=init.body.get('file');state.calls.push({path,name:file.name,origin:init.body.get('origin'),text:file.type==='text/plain'?await file.text():null});const mode=state.mode;if(mode==='network')throw new TypeError('offline');if(mode==='api')return Response.json({error:'unavailable'},{status:503});if(mode==='hold'||mode==='late-error')await new Promise(resolve=>state.release=resolve);const response=mode==='late-error'?Response.json({error:'unavailable'},{status:503}):await original(url,init);state.settled++;return response;};})()`);
  const mode = value => js(`window.__b10.mode=${q(value)};void 0;`);
  const upload = (name, image = false) => js(`(()=>{const data=new DataTransfer();const bytes=${image ? "Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII='),c=>c.charCodeAt(0))" : q('B10 ' + name)};data.items.add(new File([bytes],${q(name)},{type:${q(image ? 'image/png' : 'text/plain')}}));document.querySelector(${q(area)}).dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));})()`);
  const paste = text => js(`(()=>{const data=new DataTransfer();data.setData('text/plain',${q(text)});const event=new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true});document.querySelector(${q(area)}).dispatchEvent(event);return event.defaultPrevented;})()`);
  const dismiss = () => js(`(async()=>{const source=await(await fetch('/src/hooks/useSessionMetadata.ts')).text();const url=source.match(/from ["']([^"']*sonner[^"']*)["']/)[1];(await import(url)).toast.dismiss();})()`);
  try {
    await api('/providers', 'POST', { id: 'b10', displayName: 'B10 fixture', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'fixture', contextWindow: 64000, capabilities: { tools: true, image: true, audio: false }, limits: { maxOutputTokens: 2048 } }] });
    const other = await api('/sessions', 'POST', { title: 'B10 Other', provider: 'b10', model: 'fixture' });
    for (const locale of ['zh-CN', 'zh-TW', 'en']) for (const kind of ['draft', 'session']) {
      await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
      const session = kind === 'session' ? await api('/sessions', 'POST', { title: `B10 ${locale}`, provider: 'b10', model: 'fixture' }) : null;
      const key = session?.id || 'chat', target = session ? { session: session.id } : { draft: '1' };
      if (kind === 'draft') await js(`import('/src/state/draftStore.ts').then(m=>m.useDraftStore.setState({model:{provider:'b10',model:'fixture'},drafts:{}}))`);
      await navigate(target); await input(area, `B10 keep text ${locale} ${kind}`);
      await upload('successful.txt'); await waitFor(async () => (await content(kind, key)).attachments[0]?.status === 'uploaded', 'successful sibling');
      await fault(kind === 'draft' ? 'network' : 'api');
      const pasted = `B10 ${locale} ${kind}\n` + 'preserve every line of the long paste\n'.repeat(200);
      assert.equal(await paste(pasted), true);
      await upload('失败图片-with-a-long-name-to-check-truncation.png', true);
      await waitFor(async () => (await content(kind, key)).attachments.filter(a => a.status === 'error').length === 2, 'failed cards retained');
      const failed = await content(kind, key), [kept, text, image] = failed.attachments;
      assert.equal(await fileText(kind, key, text.id), pasted);
      assert.equal(await js(`document.querySelector(${q(submit)}).disabled`), true);
      // Both keyboard and direct form submission must reject partial sends.
      await js(`(()=>{const el=document.querySelector(${q(area)});el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));el.closest('form').requestSubmit();})()`); await idle();
      assert.equal(await js('window.__b10.submits'), 0);
      assert.equal(await js(`Boolean(document.querySelector(${q(retry(text.id))}))`), true);
      assert.equal(await js(`document.querySelector(${q(card(image.id) + ' img')}).naturalWidth>0`), true);
      await screenshot(`failed-${kind}-${locale}`);
      await navigate({ session: other.id }); await input(area, 'B10 independent other draft'); await navigate(target);
      assert.equal(await fileText(kind, key, text.id), pasted);
      // Explicit removal permits omitting this image; long text still blocks until retried.
      await click(remove(image.id)); assert.equal(await js(`document.querySelector(${q(submit)}).disabled`), true);
      await mode('pass'); await click(retry(text.id));
      await waitFor(async () => (await content(kind, key)).attachments.every(a => a.status === 'uploaded'), 'retry succeeds');
      const recovered = await content(kind, key);
      assert.deepEqual(recovered.attachments.map(a => a.id), [kept.id, text.id]);
      assert.deepEqual(recovered.partOrder.map(p => p.id), [kept.id, text.id]);
      const calls = await js('window.__b10.calls'), textCalls = calls.filter(c => c.name === text.name);
      assert.equal(textCalls.length, 2); assert.deepEqual(textCalls[1], textCalls[0]);
      assert.ok(textCalls[1].path.endsWith('/sessions/draft/attachments')); assert.equal(textCalls[1].origin, 'temp'); assert.equal(textCalls[1].text, pasted);
      const savedText = await js(`(async()=>{const{attachmentResourceURL}=await import('/src/lib/attachmentURL.ts');return(await fetch(attachmentResourceURL(${q(recovered.attachments[1].attachment)},${q(token)}))).text();})()`);
      assert.equal(savedText, pasted);
      await dismiss(); await waitFor(() => js(`!document.querySelector(${q(submit)}).disabled`), 'send reenabled'); await click(submit); await idle();
      const sentID = session?.id || await js(`import('/src/main.tsx').then(m=>m.router.state.location.search.session)`);
      await waitFor(async () => (await api(`/sessions/${sentID}/turns`)).turns.some(t => t.status === 'completed'), 'recovered message completed');
      const parts = (await api(`/sessions/${sentID}/turns`)).turns.flatMap(t => t.messages).filter(m => m.role === 'user').flatMap(m => m.parts).filter(p => p.type === 'attachment');
      assert.deepEqual(parts.map(p => p.name), ['successful.txt', text.name]);
      assert.equal((await content('session', other.id)).text, 'B10 independent other draft');
      check(`${locale} ${kind}: failure retains long paste/image, blocks partial send, retry/remove and canonical send preserve bytes/order`);
      await restore();
    }
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale('zh-CN'))`);
    const session = await api('/sessions', 'POST', { title: 'B10 late responses', provider: 'b10', model: 'fixture' });
    await navigate({ session: session.id }); await fault('api'); await upload('late.txt');
    await waitFor(async () => (await content('session', session.id)).attachments[0]?.status === 'error', 'late test failure');
    const item = (await content('session', session.id)).attachments[0];
    await mode('hold'); await click(retry(item.id)); await waitFor(() => js('Boolean(window.__b10.release)'), 'retry held');
    await navigate({ session: other.id }); await js('window.__b10.release()');
    await waitFor(async () => (await content('session', session.id)).attachments[0]?.status === 'uploaded', 'late retry returns to original draft');
    assert.equal((await content('session', other.id)).attachments.length, 0);
    check('retry completion after navigation updates only its original session');
    await navigate({ session: session.id }); await click(remove(item.id));
    for (const delayed of ['hold', 'late-error']) {
      await fault('api'); await upload(`removed-${delayed}.png`, true);
      await waitFor(async () => (await content('session', session.id)).attachments[0]?.status === 'error', 'removal test failure');
      const item = (await content('session', session.id)).attachments[0];
      await mode(delayed); await click(retry(item.id)); await waitFor(() => js('Boolean(window.__b10.release)'), 'remove during pending retry');
      await click(remove(item.id)); await js('window.__b10.release()');
      await waitFor(() => js('window.__b10.settled===1'), 'removed reply settled');
      assert.deepEqual((await content('session', session.id)).attachments, []);
      assert.deepEqual((await content('session', session.id)).partOrder, []);
      assert.equal(await js(`Boolean(document.querySelector(${q(card(item.id))}))`), false);
      check(`removed retry ignores late ${delayed === 'hold' ? 'success' : 'failure'} without reviving its card`);
      await restore(); await dismiss();
    }
    await api(`/sessions/${session.id}/submit`, 'POST', { clientMessageID: 'b10-held', text: 'B10_HOLD' });
    await waitFor(async () => streams.size > 0, 'active provider held');
    await api(`/sessions/${session.id}/submit`, 'POST', { clientMessageID: 'b10-edit', text: 'B10 queued' });
    await navigate({ session: session.id });
    await js(`import('/src/main.tsx').then(m=>m.router.options.context.queryClient.invalidateQueries({queryKey:['session',${q(session.id)},'queued-inputs']}))`);
    await waitFor(() => js(`Boolean(document.querySelector('[data-queued-input="b10-edit"]'))`), 'queued row');
    await click('[data-queued-input="b10-edit"] button[aria-label="编辑待发送消息"]');
    await waitFor(() => js("Boolean(document.querySelector('[data-queue-editor]'))"), 'queue editor');
    await fault('api'); await upload('queued.txt');
    const queueKey = JSON.stringify([session.id, 'b10-edit']);
    await waitFor(async () => (await content('session', queueKey)).attachments[0]?.status === 'error', 'queue attachment retained');
    assert.equal(await js(`document.querySelector('[data-queue-editor] button[type="submit"]').disabled`), true);
    const queued = (await content('session', queueKey)).attachments[0];
    await mode('pass'); await click(retry(queued.id));
    await waitFor(async () => (await content('session', queueKey)).attachments[0]?.status === 'uploaded', 'queue upload recovered');
    await click('[data-queue-editor] button[type="submit"]'); await idle();
    const queue = (await api(`/sessions/${session.id}/queued-inputs`)).queuedInputs;
    assert.equal(queue.find(i => i.clientMessageID === 'b10-edit').parts.find(p => p.type === 'attachment').name, 'queued.txt');
    check('queue editor retains failed attachment, blocks save, and retries into the original queued input');
    await restore(); await api(`/sessions/${session.id}/cancel`, 'POST');
    await waitFor(async () => (await api(`/sessions/${session.id}/turns`)).turns.some(t => t.status === 'completed'), 'recovered queue turn finishes before fixture shutdown');
  } finally {
    await restore(); for (const res of streams) res.end(); await new Promise(resolve => provider.close(resolve));
  }
};
