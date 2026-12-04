// Real Core approvals and UI actions with controlled HTTP failures. Computer
// operations use the app-grants native fixture; command reads stay sandboxed.
const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, click, check, screenshot, projectID, projectRoot }) => {
  const failures = [], results = new Map();
  let sequence = 0;
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      const last = body.messages.findLastIndex(message => message.role === 'user');
      const marker = JSON.stringify(body.messages[last]).match(/B04_(tool|capability|app|work)_\d+/)?.[0];
      const output = body.messages.slice(last + 1).find(message => message.role === 'tool' && message.tool_call_id.startsWith('decision-'));
      const send = (delta, finish) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (!body.tools?.length || !marker || output) {
        if (output) { assert.ok(!results.has(marker), 'one decision result per turn'); results.set(marker, JSON.parse(output.content)); }
        send({ content: '审批请求已处理。' }, 'stop');
      } else {
        const kind = marker.split('_')[1];
        const loaded = kind !== 'app' || body.tools.some(tool => tool.function.name === 'builtin_computer_use_app');
        const name = kind === 'capability' || kind === 'work' ? 'builtin_request_capability' : kind === 'tool' ? 'builtin_command_run' : loaded ? 'builtin_computer_use_app' : 'builtin_plugin_load';
        const args = kind === 'work' ? { targetMode: 'work', reason: '工作权限审批回归', risk: '浏览器访问需要工作权限' }
          : kind === 'capability' ? { targetMode: 'code', reason: '审批故障回归', projectDirs: [projectRoot] }
          : kind === 'tool' ? { scope: 'project', command: 'cat file-01.md', env: { PYTHONPATH: projectRoot } }
          : loaded ? { appID: 'com.example.PuddingGrantFixture' } : { plugin_id: 'computer-use' };
        send({ tool_calls: [{ index: 0, id: `${loaded ? 'decision' : 'load'}-${marker}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, 'tool_calls');
      }
      response.end('data: [DONE]\n\n');
    } catch (error) { failures.push(error.message); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', { id: 'approval-failures', displayName: 'Approval failures', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'decisions', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    await js(`window.__approvalUnhandled = []; window.addEventListener('unhandledrejection', event => window.__approvalUnhandled.push(String(event.reason)));`);
    const start = async (kind, presentation) => {
      await waitFor(() => js(`!document.querySelector('[data-sonner-toast]')`), 'previous feedback dismissed');
      const marker = `B04_${kind}_${++sequence}`;
      const session = await api('/sessions', 'POST', { title: marker, provider: 'approval-failures', model: 'decisions', ...(kind === 'tool' ? { projectID } : {}) });
      if (kind === 'app') await api(`/sessions/${session.id}`, 'PATCH', { activeMode: 'work', modeLease: 'session' });
      if (presentation) {
        const note = await api('/studio/items', 'POST', { kind: 'page', name: 'Work approval fixture', body: 'Keep this document open while approving Work.' });
        await js(`(async()=>{
          const {router}=await import('/src/main.tsx');
          const {useStudioConversationStore}=await import('/src/state/studioConversationStore.ts');
          const {useAIRequestTargetStore}=await import('/src/state/aiRequestTargetStore.ts');
          useStudioConversationStore.getState().update({presentation:${JSON.stringify(presentation)},mode:'full',expanded:'full'});
          useAIRequestTargetStore.getState().select('studio:workspace',${JSON.stringify(session.id)});
          await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});
          await router.navigate({to:'/',search:{view:'studio',item:${JSON.stringify(note.id)}}});
        })()`);
      } else await js(`(async () => { const {router} = await import('/src/main.tsx'); await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']}); await router.navigate({to:'/',search:{session:${JSON.stringify(session.id)}}}); })()`);
      const turn = await api(`/sessions/${session.id}/submit`, 'POST', { clientMessageID: marker, text: marker });
      let approval;
      await waitFor(async () => { approval = (await api(`/sessions/${session.id}/approvals`)).approvals[0]; return Boolean(approval); }, 'pending approval in Core');
      await waitFor(() => js(`Boolean(document.querySelector('[data-approval-panel]'))`), 'approval panel');
      return { kind, marker, session, turn, approval };
    };
    const choose = async (fixture, action) => {
      const selector = fixture.kind === 'app'
        ? `[data-approval-panel] button[aria-label="${action === 'approve' ? '允许' : '拒绝'}"]:not(:disabled)`
        : `[data-approval-panel] [role="option"]:${action === 'approve' ? 'first-child' : 'last-child'}:not([aria-disabled="true"])`;
      await click(selector);
    };
    const complete = async fixture => {
      await waitFor(async () => { assert.deepEqual(failures, []); return (await api(`/sessions/${fixture.session.id}/turns/${fixture.turn.turnID}`)).status === 'completed'; }, 'decision turn completes');
      await waitFor(() => js(`!document.querySelector('[data-approval-panel]')`), 'resolved approval disappears');
      return results.get(fixture.marker);
    };
    const feedback = text => waitFor(() => js(`Array.from(document.querySelectorAll('[data-sonner-toast][data-mounted="true"][data-visible="true"]')).some(element => element.textContent.includes(${JSON.stringify(text)}) && getComputedStyle(element).opacity === '1' && element.getAnimations().every(animation => animation.playState !== 'running'))`), 'localized decision feedback');
    const fault = (fixture, action, mode) => js(`(() => {
      window.__restoreApprovalFetch?.();
      const original = window.fetch;
      window.__approvalFault = { hits: 0, peerStatus: 0 };
      window.__restoreApprovalFetch = () => { window.fetch = original; delete window.__restoreApprovalFetch; };
      window.fetch = async (input, init) => {
        if (init?.method !== 'POST' || !String(input).endsWith(${JSON.stringify(`/sessions/${fixture.session.id}/approvals/${fixture.approval.id}/${action}`)}) || ++window.__approvalFault.hits > 1) return original(input, init);
        const mode = ${JSON.stringify(mode)};
        if (mode === 'network') throw new TypeError('fixture network failure');
        if (mode === 'server') return Response.json({error:'fixture_unavailable'}, {status:503});
        if (mode === 'peer') {
          const peerURL = String(input).slice(0, String(input).lastIndexOf('/')) + '/approve';
          const peer = await original(peerURL, {...init, body:JSON.stringify({scope:'turn'})});
          window.__approvalFault.peerStatus = peer.status;
          return original(input, init);
        }
        const accepted = await original(input, init);
        window.__approvalFault.peerStatus = accepted.status;
        throw new TypeError('fixture response lost after acceptance');
      };
    })()`);

    for (const presentation of ['inline', 'floating']) {
      const fixture = await start('work', presentation);
      const notices = await js(`import('/src/lib/notifications.ts').then(m=>m.toast.getHistory().length)`);
      await click('[data-studio-conversation] [data-approval-panel] [role="option"]:nth-child(2):not([aria-disabled="true"])');
      const result = await complete(fixture);
      assert.equal(result.ok, true);
      assert.equal(result.mode, 'work');
      assert.equal(result.scope, 'session');
      assert.equal((await api(`/sessions/${fixture.session.id}`)).activeMode, 'work');
      // Exercise the canonical refresh after summary/Composer observers re-render.
      await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['session',${JSON.stringify(fixture.session.id)},'approvals'],exact:true},{throwOnError:true}))`);
      assert.deepEqual(await js(`import('/src/lib/notifications.ts').then(m=>m.toast.getHistory().slice(${notices}).filter(t=>!t.dismiss).map(t=>t.title))`), []);
      assert.equal(await js(`import('/src/main.tsx').then(({router})=>router.state.location.search.view)`), 'studio');
      check(`Studio ${presentation}: Work session approval succeeds, refreshes and stays in Studio without a false error`);
    }

    for (const kind of ['tool', 'capability', 'app']) for (const action of ['approve', 'deny']) {
      const fixture = await start(kind);
      await fault(fixture, action, action === 'approve' ? 'network' : 'server');
      await choose(fixture, action);
      await feedback(action === 'approve' ? '未能确认批准结果' : '未能确认拒绝结果');
      assert.equal((await api(`/sessions/${fixture.session.id}/approvals`)).approvals[0].id, fixture.approval.id);
      assert.equal(results.has(fixture.marker), false, 'failed submission has not executed or resolved');
      assert.equal(await js('window.__approvalFault.hits'), 1, 'no automatic decision retry');
      if (kind === 'app' && action === 'approve') await screenshot('app-approval-retry');
      await choose(fixture, action);
      const result = await complete(fixture);
      assert.equal(result.ok, action === 'approve', JSON.stringify(result));
      assert.equal(await js('window.__approvalFault.hits'), 2, 'one user retry');
      await js('window.__restoreApprovalFetch()');
      check(`${kind} ${action}: visible failure, unchanged pending request, explicit retry resolves once`);
    }

    const expired = await start('capability');
    await api(`/sessions/${expired.session.id}/command-approvals`, 'DELETE');
    await choose(expired, 'approve');
    await feedback('授权范围已变化');
    const expiredResult = await complete(expired);
    assert.equal(expiredResult.ok, false);
    assert.equal(expiredResult.reason, 'approval_context_changed');
    assert.equal((await api(`/sessions/${expired.session.id}`)).activeMode, 'chat');
    await screenshot('expired-capability');
    check('real 409 context change reports expiration and preserves the original mode');

    for (const action of ['approve', 'deny']) {
      const concurrent = await start('tool');
      await fault(concurrent, action, 'peer');
      await choose(concurrent, action);
      await feedback('这项审批已被处理或不再可用');
      const result = await complete(concurrent);
      assert.equal(result.ok, true, 'the other client approved; never pretend that this client rejected');
      assert.equal(result.execution, 'sandbox');
      assert.equal(await js('window.__approvalFault.peerStatus'), 202);
      await js('window.__restoreApprovalFetch()');
      check(`peer resolves before ${action}: real 404 refreshes the UI and does not duplicate execution`);
    }

    const lost = await start('app');
    await fault(lost, 'approve', 'lost');
    await choose(lost, 'approve');
    await feedback('未能确认批准结果');
    assert.equal((await complete(lost)).ok, true);
    assert.equal(await js('window.__approvalFault.peerStatus'), 202);
    assert.equal((await api(`/sessions/${lost.session.id}/computer-app-grants`)).grants.length, 1);
    assert.equal(await js('window.__approvalFault.hits'), 1, 'lost response never resubmits a completed decision');
    check('lost accepted response remains unconfirmed feedback; fresh Core status removes the request without retry');
    assert.deepEqual(await js('window.__approvalUnhandled'), []);
    assert.deepEqual(failures, []);
  } finally {
    await js('window.__restoreApprovalFetch?.()').catch(() => {});
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
  }
};
