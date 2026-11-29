const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, click, input, check, screenshot }) => {
  const provider = http.createServer(async (req, res) => {
    for await (const _chunk of req) { /* Consume the request before replying. */ }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'First submit recovery reply' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const q = JSON.stringify;
  const area = '.pudding-draft-stage textarea';
  const send = 'button[aria-label="发送"]:not(:disabled)';
  const idle = () => waitFor(() => js(`(async()=>{const{router}=await import('/src/main.tsx');return router.options.context.queryClient.getMutationCache().getAll().filter(m=>m.options.mutationKey?.[0]==='draft-submit').every(m=>m.state.status!=='pending');})()`), 'first-submit settled');
  const navigate = search => js(`(async()=>{const{router}=await import('/src/main.tsx');await Promise.all([['sessions'],['projects'],['providers']].map(queryKey=>router.options.context.queryClient.invalidateQueries({queryKey})));await router.navigate({to:'/',search:${q(search)}});})()`);
  const draft = () => js(`(async()=>{const{useDraftStore}=await import('/src/state/draftStore.ts');return useDraftStore.getState().drafts.chat;})()`);
  const install = mode => js(`(()=>{
    window.__b07Restore?.();const original=window.fetch;
    window.__b07={mode:${q(mode)},requests:[],created:null,accepted:null,failed:false,release:null};
    window.__b07Restore=()=>{window.fetch=original;delete window.__b07Restore;};
    window.fetch=async(url,init)=>{
      const method=init?.method||'GET',path=String(url),a=window.__b07;
      if(method==='GET')return original(url,init);
      a.requests.push({method,path,body:init?.body&&typeof init.body==='string'?JSON.parse(init.body):null});
      if(method==='POST'&&path.endsWith('/sessions')){
        if(!a.failed&&a.mode==='create-before'){a.failed=true;return Response.json({error:'unavailable'},{status:503});}
        const response=await original(url,init);a.created=await response.clone().json();
        if(!a.failed&&a.mode==='create-lost'){a.failed=true;throw new TypeError('lost create response');}return response;
      }
      if(method==='PATCH'&&path.includes('/sessions/')){
        if(!a.failed&&a.mode==='patch-before'){a.failed=true;return Response.json({error:'unavailable'},{status:503});}
        const response=await original(url,init);
        if(!a.failed&&a.mode==='patch-lost'){a.failed=true;throw new TypeError('lost configuration response');}return response;
      }
      if(method==='POST'&&path.endsWith('/submit')){
        if(!a.failed&&a.mode==='submit-rejected'){a.failed=true;return Response.json({error:'provider_config'},{status:400});}
        const response=await original(url,init);a.accepted=await response.clone().json();
        if(!a.failed&&['submit-lost','submit-503','navigate-lost'].includes(a.mode)){
          a.failed=true;
          if(a.mode==='navigate-lost')await new Promise(resolve=>a.release=resolve);
          if(a.mode==='submit-503')return Response.json({error:'unavailable'},{status:503});
          throw new TypeError('lost accepted submit response');
        }return response;
      }
      return original(url,init);
    };
  })()`);
  const dismiss = async () => {
    await js("import('/src/lib/notifications.ts').then(({toast}) => { toast.dismiss(); })");
    await waitFor(() => js('!document.querySelector("[data-sonner-toast]")'), 'feedback dismissed');
  };
  try {
    await api('/providers', 'POST', { id: 'first-submit', displayName: 'First submit', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'fixture', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    const project = await api('/projects', 'POST', { name: 'First submit project', rootDirs: [] });
    const other = await api('/sessions', 'POST', { title: 'Independent conversation', provider: 'first-submit', model: 'fixture' });
    const initialSessionCount = (await api('/sessions')).sessions.length;
    await js(`window.__b07Unhandled=[];window.addEventListener('unhandledrejection',event=>window.__b07Unhandled.push(String(event.reason)));`);
    for (const mode of ['create-before', 'create-lost', 'patch-before', 'patch-lost', 'submit-rejected', 'submit-lost', 'submit-503', 'navigate-lost']) {
      await js(`(async()=>{const{useDraftStore}=await import('/src/state/draftStore.ts');useDraftStore.setState({model:{provider:'first-submit',model:'fixture'},drafts:{chat:{text:'',attachments:[],localFolders:[],partOrder:[]}}});})()`);
      await navigate({ draft: '1', project: project.id });
      await waitFor(() => js(`Boolean(document.querySelector(${q(area)}))`), 'new conversation composer');
      const text = `First submit ${mode}`;
      await input(area, text);
      await js(`(()=>{const control=document.querySelector('.pudding-draft-stage input[type="file"]');const files=new DataTransfer();files.items.add(new File(['retained attachment'],'retained.txt',{type:'text/plain'}));control.files=files.files;control.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await waitFor(async () => (await draft()).attachments[0]?.status === 'uploaded', 'draft attachment uploaded');
      await install(mode); await click(send);
      if (mode === 'navigate-lost') {
        await waitFor(() => js('Boolean(window.__b07.release)'), 'accepted response held');
        await navigate({ session: other.id }); await navigate({ draft: '1', project: project.id });
        await waitFor(() => js(`Boolean(document.querySelector(${q(area)}))`), 'remounted pending draft');
        assert.ok(await js('document.querySelector("button[aria-label=发送]").disabled'), 'remount must not allow a concurrent submission');
        await navigate({ session: other.id }); await js('window.__b07.release()');
      }
      await idle();
      const beforeMessage = mode.startsWith('create-') || mode.startsWith('patch-');
      const attempts = await js('window.__b07.requests');
      assert.ok(!attempts.some(request => request.method === 'DELETE'));
      const originalDraft = await draft();
      const route = await js('location.search');
      const createdID = await js('window.__b07.created?.id');
      if (beforeMessage) {
        await waitFor(() => js(`!!document.querySelector('[data-sonner-toast][data-visible="true"]')`), 'visible preparation failure');
        assert.ok(route.includes(project.id) && route.includes('draft'));
        assert.equal(originalDraft.text, text); assert.equal(originalDraft.attachments[0].name, 'retained.txt');
        await navigate({ session: other.id }); await navigate({ draft: '1', project: project.id });
        await waitFor(() => js(`Boolean(document.querySelector(${q(area)}))`), 'retry composer');
        await dismiss(); await click(send); await idle();
      } else {
        assert.equal(originalDraft.text, ''); assert.equal(originalDraft.attachments.length, 0);
        assert.ok(route.includes(mode === 'navigate-lost' ? other.id : createdID));
        await navigate({ session: other.id }); await navigate({ session: createdID });
        if (mode === 'submit-rejected') {
          await waitFor(() => js('!!document.querySelector("[data-retry-delivery]")'), 'failed message after remount');
          await screenshot('rejected-first-message'); await click('[data-retry-delivery]');
        }
      }
      const result = await js('JSON.parse(JSON.stringify(window.__b07))');
      const creations = result.requests.filter(request => request.method === 'POST' && request.path.endsWith('/sessions'));
      assert.equal(creations.length, beforeMessage ? 2 : 1);
      assert.ok(creations.every(request => request.body.clientRequestID === creations[0].body.clientRequestID));
      const submits = result.requests.filter(request => request.path.endsWith('/submit'));
      const first = beforeMessage ? originalDraft.submission : submits[0].body;
      assert.ok(submits.every(request => request.body.clientMessageID === first.clientMessageID));
      const sessions = (await api('/sessions')).sessions;
      assert.equal(sessions.filter(session => session.id === result.created.id).length, 1);
      assert.equal(sessions.length, initialSessionCount + 1 + ['create-before', 'create-lost', 'patch-before', 'patch-lost', 'submit-rejected', 'submit-lost', 'submit-503', 'navigate-lost'].indexOf(mode));
      await waitFor(async () => (await api(`/sessions/${result.created.id}/turns`)).turns.some(turn => turn.status === 'completed'), 'canonical completion');
      const turns = (await api(`/sessions/${result.created.id}/turns`)).turns;
      assert.equal(turns.length, 1); assert.equal(turns[0].clientMessageID, first.clientMessageID);
      const users = turns.flatMap(turn => turn.messages.filter(message => message.role === 'user'));
      assert.equal(users.length, 1); assert.equal(users[0].text, text);
      assert.ok(users[0].parts.some(part => part.type === 'attachment' && part.name === 'retained.txt'));
      assert.equal((await api(`/sessions/${result.created.id}`)).projectID, project.id);
      assert.equal((await draft()).text, '');
      assert.equal((await draft()).attachments.length, 0);
      assert.ok(await js(`location.search.includes(${q(result.created.id)})`));
      check(`${mode}: visible error, retained project/text/upload, stable retry after remount, one session and canonical message`);
      await js('window.__b07Restore()');
    }
    assert.deepEqual(await js('window.__b07Unhandled'), []);
  } finally {
    await js('window.__b07?.release?.();window.__b07Restore?.();').catch(() => {});
    provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve));
  }
};
