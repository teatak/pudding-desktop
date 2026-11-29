const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, input, check, screenshot, reload }) => {
  const q = JSON.stringify;
  const provider = http.createServer(async (req, res) => {
    for await (const _ of req) { /* Drain request body. */ }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const chunk = (delta, finish_reason = null) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    chunk({ content: 'Task completed.' });
    chunk({ tool_calls: [{ index: 0, id: 'suggestion', type: 'function', function: { name: 'builtin_set_next_prompt', arguments: JSON.stringify({ text: 'Suggested next task' }) } }] });
    chunk({}, 'tool_calls'); res.end('data: [DONE]\n\n');
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const area = 'textarea[data-composer-text-input]';
  const navigate = async search => {
    await js(`(async()=>{const{router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});await router.navigate({to:'/',search:${q(search)}});})()`);
    await waitFor(() => js(`Boolean(document.querySelector(${q(area)}))`), 'composer mounted');
  };
  const content = key => js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().drafts[${q(key)}])`);
  const value = () => js(`document.querySelector(${q(area)})?.value`);
  const upload = name => js(`(()=>{const data=new DataTransfer();data.items.add(new File(['Persisted attachment'],${q(name)},{type:'text/plain'}));document.querySelector(${q(area)}).dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));})()`);
  try {
    await api('/providers', 'POST', { id: 'draft-persistence', displayName: 'Draft persistence fixture', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'fixture', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    const a = await api('/sessions', 'POST', { title: 'Persistent draft A', provider: 'draft-persistence', model: 'fixture' });
    const b = await api('/sessions', 'POST', { title: 'Persistent draft B', provider: 'draft-persistence', model: 'fixture' });
    await api(`/sessions/${a.id}/submit`, 'POST', { clientMessageID: 'seed', text: 'Complete a task' });
    await waitFor(async () => !(await api(`/sessions/${a.id}`)).running, 'seed turn completed');
    await navigate({ session: a.id });
    await waitFor(() => js(`document.querySelector(${q(area)})?.placeholder==='Suggested next task'`), 'suggestion from stored history');
    await input(area, 'Draft A 中文'); await upload('ready.txt');
    await waitFor(async () => (await content(a.id)).attachments[0]?.status === 'uploaded', 'attachment uploaded');
    const saved = (await content(a.id)).attachments[0].attachment;
    await navigate({ session: b.id }); await input(area, 'Draft B');
    await navigate({ session: a.id });
    await js(`(()=>{const original=window.fetch;window.fetch=(url,options)=>options?.method==='POST'&&String(url).endsWith('/attachments')?new Promise(()=>{}):original(url,options);})()`);
    await upload('unfinished.txt');
    await input(area, 'Draft A changed immediately before reload');
    await reload();
    await waitFor(async () => (await value()) === 'Draft A changed immediately before reload', 'restored text after renderer restart');
    const restored = await content(a.id);
    assert.deepEqual(restored.attachments.map(item => item.name), ['ready.txt']);
    assert.equal(restored.attachments[0].attachment.attachmentKey, saved.attachmentKey);
    assert.equal(await js(`document.querySelector(${q(area)}).placeholder==='Suggested next task'`), false);
    assert.equal(await js(`(async()=>{const{attachmentResourceURL}=await import('/src/lib/attachmentURL.ts');const{initialToken}=await import('/src/state/token.ts');const res=await fetch(attachmentResourceURL(${q(saved)},initialToken()));return res.ok;})()`), true);
    check('renderer restart restores text and readable uploaded references, drops unfinished upload, and keeps draft above suggestion');
    await screenshot('restored-session-draft');
    await navigate({ session: b.id }); assert.equal(await value(), 'Draft B');
    await navigate({ session: a.id }); assert.equal(await value(), 'Draft A changed immediately before reload');
    check('different conversations restore independent drafts');
    await js(`document.querySelector(${q(area)}).dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));void 0;`);
    await waitFor(async () => (await value()) === '' && !(await api(`/sessions/${a.id}`)).running, 'submission acknowledged');
    await reload();
    await waitFor(() => js(`Boolean(document.querySelector(${q(area)}))`), 'composer remounted');
    assert.equal(await value(), ''); assert.equal((await content(a.id))?.attachments.length || 0, 0);
    check('acknowledged draft stays cleared after reload');
    await navigate({}); await input(area, 'Unsent new conversation'); await upload('new-ready.txt');
    await waitFor(() => js(`import('/src/state/draftStore.ts').then(m=>m.useDraftStore.getState().drafts.chat?.attachments[0]?.status==='uploaded')`), 'new conversation upload');
    await reload();
    await waitFor(async () => (await value()) === 'Unsent new conversation', 'new conversation draft restored');
    const fresh = await js(`import('/src/state/draftStore.ts').then(m=>m.useDraftStore.getState().drafts.chat)`);
    assert.equal(fresh.attachments[0].name, 'new-ready.txt');
    check('new conversation text and uploaded attachment restore before a session exists');
    await api(`/sessions/${b.id}/archive`, 'POST');
    await js(`(async()=>{const{router}=await import('/src/main.tsx');await router.navigate({to:'/',search:{view:'settings',section:'archives'}});})()`);
    await waitFor(() => js(`Boolean(document.querySelector('button[aria-label="永久清理"]'))`), 'archived conversation delete action');
    assert.equal((await content(b.id)).text, 'Draft B', 'archiving preserves the draft');
    await js(`document.querySelector('button[aria-label="永久清理"]').click()`);
    await waitFor(() => js(`Boolean(document.querySelector('[role="alertdialog"]'))`), 'permanent deletion confirmation');
    await js(`[...document.querySelectorAll('[role="alertdialog"] button')].find(button=>button.textContent.trim()==='删除').click()`);
    await waitFor(async () => !(await content(b.id)), 'deleted conversation draft discarded');
    await reload();
    await waitFor(() => js(`Boolean(document.querySelector('main'))`), 'settings restored');
    assert.equal(await content(b.id), undefined);
    await navigate({}); assert.equal(await value(), 'Unsent new conversation');
    check('permanent deletion clears the stored conversation draft without affecting another draft');
  } finally { await new Promise(resolve => provider.close(resolve)); }
};
