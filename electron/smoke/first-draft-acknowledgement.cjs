const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

module.exports = async ({ api, js, waitFor, click, input, check, screenshot }) => {
  const provider = http.createServer(async (req, res) => {
    for await (const _chunk of req) { /* Consume the model request. */ }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'First draft acknowledgement reply' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const folders = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-b08-folders-'));
  for (const name of ['sent', 'later']) fs.mkdirSync(path.join(folders, name));
  const q = JSON.stringify, area = '.pudding-draft-stage textarea', send = 'button[aria-label="发送"]:not(:disabled)';
  const draft = (key = 'chat') => js(`(async()=>{const{useDraftStore}=await import('/src/state/draftStore.ts');return useDraftStore.getState().drafts[${q(key)}];})()`);
  const idle = () => waitFor(() => js(`(async()=>{const{router}=await import('/src/main.tsx');return router.options.context.queryClient.getMutationCache().getAll().filter(m=>m.options.mutationKey?.[0]==='draft-submit').every(m=>m.state.status!=='pending');})()`), 'first submit settled');
  const navigate = async search => {
    await js(`(async()=>{const{router}=await import('/src/main.tsx');await Promise.all([['sessions'],['projects'],['providers']].map(queryKey=>router.options.context.queryClient.invalidateQueries({queryKey})));await router.navigate({to:'/',search:${q(search)}});})()`);
    await waitFor(() => js('Boolean(document.querySelector("textarea"))'), 'composer mounted');
  };
  const upload = name => js(`(()=>{const files=new DataTransfer();files.items.add(new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII='),c=>c.charCodeAt(0))],${q(name)},{type:'image/png'}));const control=document.querySelector('.pudding-draft-stage input[type="file"]');control.files=files.files;control.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  const addFolder = name => js(`(async()=>{const{useDraftStore}=await import('/src/state/draftStore.ts');const{createLocalFolderPath}=await import('/src/lib/localFolders.ts');const item=createLocalFolderPath(${q(path.join(folders, name))}),state=useDraftStore.getState();state.setLocalFolders('chat',items=>[...items,item]);state.setPartOrder('chat',items=>[...items,{type:'local_folder',id:item.id}]);})()`);
  const complete = async (id, expected) => {
    await waitFor(async () => { const turns = (await api(`/sessions/${id}/turns`)).turns; return turns.length === expected && turns.every(turn => turn.status === 'completed'); }, 'completed canonical turns');
    return (await api(`/sessions/${id}/turns`)).turns.flatMap(turn => turn.messages.filter(message => message.role === 'user'));
  };
  const install = phase => js(`(async()=>{
    window.__b08Restore?.();const original=window.fetch;
    const client=(await import('/src/main.tsx')).router.options.context.queryClient,invalidate=client.invalidateQueries;
    window.__b08={phase:${q(phase)},created:null,accepted:false,held:false,requests:[],submits:0,holdUpload:false,release:null,releaseUpload:null};
    const a=window.__b08;
    window.__b08Restore=()=>{window.fetch=original;client.invalidateQueries=invalidate;delete window.__b08Restore;};
    if(window.__b08.phase==='refresh')client.invalidateQueries=async(...args)=>{
      const result=await invalidate.apply(client,args);
      if(a.accepted&&args[0]?.queryKey?.[0]==='sessions'){
        if(!a.refreshGate){a.held=true;a.refreshGate=new Promise(resolve=>a.release=resolve);}
        await a.refreshGate;
      }return result;
    };
    window.fetch=async(url,init)=>{
      const p=String(url),method=init?.method||'GET';
      if(method==='POST'&&p.endsWith('/attachments')){const response=await original(url,init);if(a.holdUpload)await new Promise(resolve=>a.releaseUpload=resolve);return response;}
      if(method!=='GET')a.requests.push({path:p,method,body:typeof init?.body==='string'?JSON.parse(init.body):null});
      if(method==='POST'&&p.endsWith('/submit')&&a.phase==='retry'&&!a.rejected){a.rejected=true;return Response.json({error:'unavailable'},{status:503});}
      const response=await original(url,init);
      let stage;
      if(method==='POST'&&p.endsWith('/sessions')){a.created=await response.clone().json();stage='create';}
      if(method==='PATCH'&&p.includes('/sessions/'))stage='configure';
      if(method==='POST'&&p.endsWith('/submit')){
        a.accepted=true;a.submits++;stage='submit';
        if(a.phase==='lost')throw new TypeError('lost accepted first response');
        if(a.phase==='retry')stage='retry';
      }
      if(!a.held&&stage===a.phase){a.held=true;await new Promise(resolve=>a.release=resolve);}
      return response;
    };
  })()`);
  try {
    await api('/providers', 'POST', { id: 'first-draft', displayName: 'First draft', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'fixture', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    const project = await api('/projects', 'POST', { name: 'Draft snapshot project', rootDirs: [] });
    const other = await api('/sessions', 'POST', { title: 'Other draft', provider: 'first-draft', model: 'fixture' });
    const route = { draft: '1', project: project.id };
    await js(`window.__b08Unhandled=[];window.addEventListener('unhandledrejection',e=>window.__b08Unhandled.push(String(e.reason)));window.__b08Revoked=[];window.__b08Revoke=URL.revokeObjectURL;URL.revokeObjectURL=url=>{window.__b08Revoked.push(url);window.__b08Revoke.call(URL,url);};void 0;`);
    const setup = async (text, widget = false) => {
      await js(`(async()=>{const{useDraftStore}=await import('/src/state/draftStore.ts');useDraftStore.setState({model:{provider:'first-draft',model:'fixture'},drafts:{chat:{text:'',attachments:[],localFolders:[],partOrder:[]}}});})()`);
      await navigate({ ...route, ...(widget ? { widgetDraft: 'new' } : {}) });
      await waitFor(() => js(`Boolean(document.querySelector(${q(area)}))`), 'new draft composer');
      await input(area, text);
    };
    for (const phase of ['create', 'configure', 'submit', 'refresh']) {
      const firstText = `B08 ${phase} first`, laterText = phase === 'configure' ? '' : `B08 ${phase} later`;
      await setup(firstText); await upload('sent.png'); await addFolder('sent');
      await waitFor(async () => (await draft()).attachments[0]?.status === 'uploaded', 'first file uploaded');
      const sentPreview = (await draft()).attachments[0].previewURL;
      await install(phase); await click(send); await waitFor(() => js('Boolean(window.__b08.release)'), `${phase} response held`);
      if (phase === 'submit') { await navigate({ session: other.id }); await input('textarea', 'Independent session draft'); await navigate(route); }
      if (phase === 'refresh') {
        await js(`(async()=>{const{router}=await import('/src/main.tsx');await router.navigate({to:'/',search:${q(route)}});})()`);
        await waitFor(() => js(`Boolean(document.querySelector(${q(area)}))`), 'draft open while session refresh is held');
      }
      if (laterText) await input(area, laterText);
      if (phase === 'configure') await js('window.__b08.holdUpload=true');
      await upload('later.png'); await addFolder('later');
      await waitFor(async () => phase === 'configure' ? js('Boolean(window.__b08.releaseUpload)') : (await draft()).attachments.find(a => a.name === 'later.png')?.status === 'uploaded', 'later upload ready or held');
      const laterPreview = (await draft()).attachments.find(a => a.name === 'later.png').previewURL;
      if (phase === 'submit') await navigate({ session: other.id });
      await js('window.__b08.release()'); await idle();
      const remaining = await draft(), firstID = await js('window.__b08.created.id');
      assert.equal(remaining.text, laterText); assert.deepEqual(remaining.attachments.map(item => item.name), ['later.png']);
      assert.deepEqual(remaining.localFolders.map(item => item.name), ['later']); assert.equal(remaining.partOrder.length, 2);
      const revoked = await js('window.__b08Revoked'); assert.equal(revoked.filter(url => url === sentPreview).length, 1); assert.ok(!revoked.includes(laterPreview));
      if (phase === 'submit') {
        assert.ok(await js(`location.search.includes(${q(other.id)})`));
        assert.equal(await js('document.querySelector("textarea").value'), 'Independent session draft'); await navigate(route);
      }
      assert.ok(await js('location.search.includes("draft")')); assert.equal(await js(`document.querySelector(${q(area)}).value`), laterText);
      if (phase === 'configure') {
        assert.equal(remaining.attachments[0].status, 'uploading'); assert.ok(await js('document.querySelector("button[aria-label=发送]").disabled'));
        await js('window.__b08.releaseUpload()'); await waitFor(async () => (await draft()).attachments[0]?.status === 'uploaded', 'late upload finishes');
      }
      if (phase === 'create') await screenshot('later-first-draft-retained');
      const original = await complete(firstID, 1); assert.equal(original[0].text, firstText);
      assert.ok(original[0].parts.some(part => part.type === 'attachment' && part.name === 'sent.png'));
      assert.ok(!original[0].parts.some(part => part.name === 'later.png' || part.name === 'later'));
      await js('window.__b08Restore()'); await click(send); await idle();
      const nextID = await js('new URLSearchParams(location.search).get("session")'); assert.ok(nextID); assert.notEqual(nextID, firstID);
      const next = await complete(nextID, 1); assert.equal(next[0].text, laterText);
      assert.ok(next[0].parts.some(part => part.type === 'attachment' && part.name === 'later.png'));
      assert.ok(next[0].parts.some(part => part.type === 'local_folder' && part.name === 'later'));
      assert.equal((await draft()).text, ''); assert.equal((await draft()).attachments.length, 0); assert.equal((await draft()).localFolders.length, 0);
      check(`${phase}: later text/files/folders remain visible, only sent previews are released, retained draft sends independently and clears`);
    }
    const sessionArea = '[data-chat-pane-role="primary"] textarea';
    for (const mode of ['lost', 'retry']) {
      await setup('B08 first message'); await install(mode); await click(send); await idle();
      const id = await js('window.__b08.created.id');
      assert.equal((await draft()).text, '');
      await waitFor(() => js(`!!document.querySelector(${q(sessionArea)})`), 'conversation owns the first message');
      await input(sessionArea, 'B08 independent later text');
      if (mode === 'retry') {
        await click('[data-retry-delivery]'); await waitFor(() => js('Boolean(window.__b08.release)'), 'original retry held');
        await input(sessionArea, 'B08 typed during retry'); await js('window.__b08.release()');
      }
      const users = await complete(id, 1); assert.equal(users[0].text, 'B08 first message');
      await waitFor(() => js('!document.querySelector("[data-retry-delivery]")'), 'first message confirmed');
      assert.equal(await js(`document.querySelector(${q(sessionArea)}).value`), mode === 'retry' ? 'B08 typed during retry' : 'B08 independent later text');
      const requests = await js('window.__b08.requests'), submits = requests.filter(r => r.path.endsWith('/submit'));
      assert.equal(requests.filter(r => r.path.endsWith('/sessions')).length, 1);
      assert.equal(submits.length, mode === 'retry' ? 2 : 1); assert.deepEqual(submits[0].body, submits.at(-1).body);
      await js('window.__b08Restore()'); check(`${mode}: first message reconciles once; later text stays in the conversation editor`);
    }
    await setup('B08 widget first', true); await install('submit'); await click(send); await waitFor(() => js('Boolean(window.__b08.release)'), 'widget response held');
    await navigate(route); await input(area, 'B08 independent chat draft'); await js('window.__b08.release()'); await idle();
    assert.equal((await draft()).text, 'B08 independent chat draft'); assert.equal((await draft('widget:new')).text, '');
    assert.equal(await js(`document.querySelector(${q(area)}).value`), 'B08 independent chat draft'); assert.ok(!await js('location.search.includes("widgetDraft")'));
    const widgetID = await js('window.__b08.created.id'); await complete(widgetID, 1); assert.equal((await api(`/sessions/${widgetID}`)).activeMode, 'code');
    check('widget acknowledgement clears only its submitted draft and leaves the current ordinary draft in place');
    assert.deepEqual(await js('window.__b08Unhandled'), []);
  } finally {
    await js('window.__b08?.release?.();window.__b08?.releaseUpload?.();window.__b08Restore?.();if(window.__b08Revoke)URL.revokeObjectURL=window.__b08Revoke;void 0;').catch(() => {});
    provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve)); fs.rmSync(folders, { recursive: true, force: true });
  }
};
