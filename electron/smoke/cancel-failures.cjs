const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, click, check, screenshot }) => {
  const streams = new Map(), failures = [];
  let sequence = 0;
  const send = (res, delta, finish) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
  const finish = marker => { const res = streams.get(marker); assert.ok(res, marker); send(res, {}, 'stop'); res.end('data: [DONE]\n\n'); };
  const provider = http.createServer(async (req, res) => {
    try {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      const marker = JSON.stringify(body.messages.findLast(message => message.role === 'user')).match(/B06_(?:MAIN|PARENT|CHILD)_\d+(?:_\d+)?/)?.[0];
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (!body.tools?.length || !marker) { send(res, { content: 'Fixture title' }, 'stop'); res.end('data: [DONE]\n\n'); return; }
      if (marker.startsWith('B06_PARENT') && !body.messages.some(message => message.role === 'tool' && message.tool_call_id?.startsWith('child-'))) {
        const loaded = body.tools.some(tool => tool.function.name === 'builtin_subsession_dispatch');
        const tools = loaded ? [1, 2].map(index => ({ index: index - 1, id: `child-${index}`, type: 'function', function: { name: 'builtin_subsession_dispatch', arguments: JSON.stringify({ title: `B06 child ${index}`, prompt: `B06_CHILD_${marker.split('_')[2]}_${index}` }) } }))
          : [{ index: 0, id: 'load-collaboration', type: 'function', function: { name: 'builtin_plugin_load', arguments: JSON.stringify({ plugin_id: 'subsession' }) } }];
        send(res, { tool_calls: tools }, 'tool_calls'); res.end('data: [DONE]\n\n'); return;
      }
      send(res, { content: `Partial output for ${marker}` }, null);
      streams.set(marker, res); res.on('close', () => { if (streams.get(marker) === res) streams.delete(marker); });
    } catch (error) { failures.push(error.message); res.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const q = JSON.stringify;
  const primary = '[data-chat-pane-role="primary"]';
  const button = pane => `${pane} button[aria-label="停止"]:not(:disabled)`;
  const navigate = async (id, enabled = true) => {
    await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});await router.navigate({to:'/',search:{session:${q(id)}}});})()`);
    const selector = enabled ? button(primary) : `${primary} button[aria-label="停止"]`;
    await waitFor(() => js(`Boolean(document.querySelector(${q(selector)}))`), 'stop control for running session');
  };
  const start = async (kind = 'MAIN') => {
    const marker = `B06_${kind}_${++sequence}`;
    const session = await api('/sessions', 'POST', { title: marker, provider: 'cancel-failures', model: 'fixture' });
    if (kind === 'PARENT') await api(`/sessions/${session.id}`, 'PATCH', { activeMode: 'work', modeLease: 'session' });
    const turn = await api(`/sessions/${session.id}/submit`, 'POST', { clientMessageID: marker, text: marker });
    await waitFor(() => streams.has(marker), 'provider partial stream');
    await navigate(session.id);
    return { session, turn, marker };
  };
  const status = fixture => api(`/sessions/${fixture.session.id}/turns/${fixture.turn.turnID}`);
  const settled = async (fixture, expected = 'cancelled') => {
    await waitFor(async () => (await status(fixture)).status === expected, `canonical ${expected}`);
    const turn = await status(fixture);
    assert.ok(turn.messages.some(message => message.role === 'assistant' && message.text.includes('Partial output')));
  };
  const feedback = text => waitFor(() => js(`Array.from(document.querySelectorAll('[data-sonner-toast][data-visible="true"]')).some(e=>e.textContent.includes(${q(text)}) && getComputedStyle(e).opacity==='1' && e.getAnimations().every(animation=>animation.playState!=='running'))`), `feedback: ${text}`);
  const dismiss = async () => {
    await js('window.__b06Toast.dismiss()');
    await waitFor(() => js(`!document.querySelector('[data-sonner-toast]')`), 'previous feedback dismissed');
  };
  const fault = (fixture, mode) => js(`(() => {
    window.__b06Restore?.(); const original=window.fetch;
    window.__b06Fault={hits:0,status:0}; window.__b06Release=null;
    window.__b06Restore=()=>{window.fetch=original;delete window.__b06Restore;};
    const base=${q(`/sessions/${fixture.session.id}`)}, mode=${q(mode)};
    window.fetch=async(input,init)=>{
      const url=String(input);
      if(mode==='offline' && (!init?.method || init.method==='GET') && url.includes(base)) throw new TypeError('fixture offline');
      if(init?.method!=='POST'||!url.endsWith(base+'/cancel')||++window.__b06Fault.hits>1) return original(input,init);
      if(mode==='network'||mode==='offline') throw new TypeError('fixture network failure');
      if(mode==='server') return Response.json({error:'fixture_unavailable'},{status:503});
      if(mode==='peer'||mode==='new-turn') await new Promise(resolve=>window.__b06Release=resolve);
      if(mode==='new-turn') return Response.json({error:'fixture_unavailable'},{status:503});
      const response=await original(input,init); window.__b06Fault.status=response.status;
      if(mode==='lost'||mode==='switch') await new Promise(resolve=>window.__b06Release=resolve);
      if(mode==='lost') throw new TypeError('fixture response lost after acceptance');
      return response;
    };
  })()`);
  const restore = () => js('window.__b06Restore?.()');
  try {
    await api('/providers', 'POST', { id: 'cancel-failures', displayName: 'Cancel failures', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'fixture', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});
      const source=await (await fetch('/src/hooks/useCancelTurn.ts')).text();
      const url=source.match(/from ["']([^"']*sonner[^"']*)["']/)[1];
      window.__b06Toast=(await import(url)).toast;
      window.__b06Unhandled=[];window.addEventListener('unhandledrejection',event=>window.__b06Unhandled.push(String(event.reason)));})()`);
    for (const mode of ['network', 'server', 'offline']) {
      const fixture = await start(); await fault(fixture, mode); await click(button(primary));
      await feedback(mode === 'offline' ? '未能确认停止结果。请检查连接' : '任务仍在运行');
      assert.equal((await status(fixture)).status, 'running');
      assert.equal(await js('window.__b06Fault.hits'), 1);
      await waitFor(() => js(`Boolean(document.querySelector(${q(button(primary))}))`), 'retry enabled');
      if (mode === 'server') await screenshot('stop-failed-feedback');
      await restore(); await click(button(primary)); await settled(fixture);
      check(`${mode}: stop failure is visible, running state is retained, deliberate retry cancels and keeps partial output`);
      await dismiss();
    }
    const lost = await start(); await fault(lost, 'lost'); await click(button(primary));
    await waitFor(() => js('Boolean(window.__b06Release)'), 'lost response held'); await settled(lost);
    await js('window.__b06Release()'); await feedback('本轮任务已结束');
    assert.equal(await js('window.__b06Fault.hits'), 1);
    await waitFor(() => js(`!document.querySelector(${q(button(primary))})`), 'stopped task no longer actionable');
    await screenshot('stop-lost-response-ended');
    check('a lost accepted response reports that the original turn ended, without another cancel or losing partial history');
    await restore(); await dismiss();

    const peer = await start(); await fault(peer, 'peer'); await click(button(primary));
    await waitFor(() => js('Boolean(window.__b06Release)'), 'request waiting for peer completion');
    finish(peer.marker); await settled(peer, 'completed'); await js('window.__b06Release()'); await feedback('本轮任务已结束');
    assert.equal(await js('window.__b06Fault.status'), 409);
    check('a natural completion racing Stop returns real Core 409 and is reported as ended, not stopped');
    await restore(); await dismiss();

    const origin = await start(), other = await start(); await navigate(origin.session.id);
    await fault(origin, 'switch'); await click(button(primary));
    await waitFor(() => js('Boolean(window.__b06Release)'), 'successful response held'); await settled(origin);
    await navigate(other.session.id, false); await js('window.__b06Release()');
    await waitFor(() => js(`(async()=>{const {router}=await import('/src/main.tsx');return router.options.context.queryClient.getMutationCache().getAll().filter(m=>m.state.variables?.sessionID===${q(origin.session.id)}).every(m=>m.state.status!=='pending');})()`), 'original stop callback settled');
    assert.equal((await status(other)).status, 'running');
    assert.equal(await js('window.__b06Fault.hits'), 1);
    check('switching sessions during Stop does not cancel or clear the new session');
    await restore(); await click(button(primary)); await settled(other);

    const queued = await start();
    const nextMarker = `B06_MAIN_${++sequence}`;
    await api(`/sessions/${queued.session.id}/submit`, 'POST', { clientMessageID: nextMarker, text: nextMarker });
    await fault(queued, 'new-turn'); await click(button(primary)); await waitFor(() => js('Boolean(window.__b06Release)'), 'failed response held');
    finish(queued.marker); await waitFor(() => streams.has(nextMarker), 'next queued turn started');
    await js('window.__b06Release()'); await feedback('本轮任务已结束');
    const next = (await api(`/sessions/${queued.session.id}/turns`)).turns.find(turn => turn.clientMessageID === nextMarker);
    assert.equal(next.status, 'running'); assert.equal(await js('window.__b06Fault.hits'), 1);
    await waitFor(() => js(`Boolean(document.querySelector(${q(button(primary))}))`), 'new turn stop remains available');
    check('a delayed failed response reconciles the original ended turn and leaves the next queued turn running');
    await restore(); await click(button(primary)); await settled({ session: queued.session, turn: { turnID: next.id } }); await dismiss();

    const parent = await start('PARENT');
    const children = (await api(`/sessions/${parent.session.id}/children`)).children;
    assert.equal(children.length, 2);
    const child = children[0], sibling = children[1];
    await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['session',${q(parent.session.id)},'children']});const {openWorkspaceTab,childWorkspaceTabKey}=await import('/src/state/workspaceStore.ts');openWorkspaceTab(${q(parent.session.id)},childWorkspaceTabKey(${q(child.session.id)}));})()`);
    const pane = `[data-session-id="${child.session.id}"]`;
    await waitFor(() => js(`Boolean(document.querySelector(${q(button(pane))}))`), 'child composer stop');
    const childFixture = { session: child.session, turn: { turnID: child.latestTurnID } };
    await fault(childFixture, 'server'); await click(button(pane)); await feedback('任务仍在运行');
    assert.equal((await status(childFixture)).status, 'running');
    assert.equal((await status(parent)).status, 'running');
    await restore(); await waitFor(() => js(`Boolean(document.querySelector(${q(button(pane))}))`), 'child retry'); await click(button(pane)); await settled(childFixture);
    const updated = (await api(`/sessions/${parent.session.id}/children`)).children;
    assert.equal(updated.find(item => item.session.id === sibling.session.id).status, 'running');
    assert.equal((await status(parent)).status, 'running');
    await screenshot('child-stop-recovered');
    check('child composer failure has feedback and retry stops only that child, preserving parent and sibling work');
    await js(`(async()=>{const {setWorkspaceOpen}=await import('/src/state/workspaceStore.ts');setWorkspaceOpen(${q(parent.session.id)},false);})()`);
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    await waitFor(() => js(`!document.querySelector('[data-workspace-closing]')`), 'workspace close animation completes');
    await waitFor(() => js(`Boolean(document.querySelector(${q(button(primary))}))`), 'parent stop');
    await click(button(primary)); await settled(parent);
    await waitFor(async () => (await api(`/sessions/${parent.session.id}/children`)).children.every(item => !item.session.running), 'parent cancellation stops remaining child');
    check('parent stop still cancels its remaining child work and retains canonical histories');
    assert.deepEqual(failures, []); assert.deepEqual(await js('window.__b06Unhandled'), []);
  } finally {
    await js('window.__b06Release?.();window.__b06Restore?.();').catch(() => {});
    for (const response of streams.values()) response.destroy();
    provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve));
  }
};
