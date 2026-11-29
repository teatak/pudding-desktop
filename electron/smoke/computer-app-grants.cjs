// Real provider protocol, Core consent and desktop UI. The native host is a
// fixture so this regression never opens or operates the user's applications.
const assert = require('node:assert/strict');
const http = require('node:http');

const appID = 'com.example.PuddingGrantFixture';
const otherAppID = 'com.example.PuddingGrantNotes';
const calls = [];
const nameFor = id => id === appID ? '审批测试应用' : '审批测试笔记';

function installHostFixture() {
  const { ComputerUseHost } = require('../computer-use-host.cjs');
  ComputerUseHost.prototype.request = async function (command, params) {
    if (command === 'permissions') return { accessibility: true, screenRecording: true };
    if (command === 'app_identity') return { name: nameFor(params.bundleID) };
    assert.equal(command, 'use_app', 'no native operations beyond the fixture');
    assert.ok([appID, otherAppID].includes(params.bundleID));
    calls.push(params.bundleID);
    return { bundleID: params.bundleID, name: nameFor(params.bundleID), pid: 12345, newlyLaunched: false, windowStatus: 'none', windows: [] };
  };
}

async function run({ api, js, waitFor, click, clickText, check, screenshot, reload }) {
  const failures = [];
  let sequence = 0;
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      const send = (delta, finish) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (!body.tools?.length) {
        send({ content: '应用授权回归' }, 'stop');
      } else {
        const lastUser = body.messages.findLastIndex(message => message.role === 'user');
        const results = body.messages.slice(lastUser + 1).filter(message => message.role === 'tool');
        for (const result of results.filter(message => String(message.tool_call_id).startsWith('use-'))) {
          assert.equal(JSON.parse(result.content).ok, true, `application fixture failed: ${result.content}`);
        }
        const delegate = JSON.stringify(body.messages[lastUser]).includes('DELEGATE_GRANT_FIXTURE');
        if (!/EDITOR|NOTES|DELEGATE_GRANT_FIXTURE/.test(JSON.stringify(body.messages[lastUser])) || results.some(message => /^(use|dispatch)-/.test(String(message.tool_call_id)))) {
          send({ content: '应用请求已处理。' }, 'stop');
        } else {
          assert.ok(++sequence < 40, 'bounded fixture tool calls');
          const toolName = delegate ? 'builtin_subsession_dispatch' : 'builtin_computer_use_app';
          const loaded = body.tools.some(tool => tool.function.name === toolName);
          const name = loaded ? toolName : 'builtin_plugin_load';
          const args = loaded ? delegate ? { title: '子会话授权', prompt: 'CHILD_EDITOR_FIXTURE' } : { appID: JSON.stringify(body.messages[lastUser]).includes('NOTES') ? otherAppID : appID } : { plugin_id: delegate ? 'subsession' : 'computer-use' };
          send({ tool_calls: [{ index: 0, id: `${loaded ? delegate ? 'dispatch' : 'use' : 'load'}-${sequence}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, 'tool_calls');
        }
      }
      response.end('data: [DONE]\n\n');
    } catch (error) {
      failures.push(error.message);
      response.destroy(error);
    }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', { id: 'app-grants-smoke', displayName: 'App grants smoke', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'grants', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    const create = async title => {
      const session = await api('/sessions', 'POST', { title, provider: 'app-grants-smoke', model: 'grants' });
      await api(`/sessions/${session.id}`, 'PATCH', { activeMode: 'work', modeLease: 'session' });
      return session;
    };
    const session = await create('应用授权验收');
    const other = await create('独立授权对话');
    await js(`(async () => {
      const {router} = await import('/src/main.tsx');
      await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});
      await router.navigate({to:'/',search:{session:${JSON.stringify(session.id)}}});
    })()`);
    const row = `[data-sidebar="menu-item"]:has([data-session-item-id="${session.id}"])`;
    const dialog = '[data-computer-app-grants]';
    const appRow = `${dialog} [data-app-grant="${appID}"]`;
    const open = async (header = false) => {
      if (header) {
        await click('.pudding-chat-pane-header button[aria-label="操作"]');
      } else {
        await waitFor(() => js(`Boolean(document.querySelector(${JSON.stringify(row)}))`), 'session menu mounted');
        await js(`document.querySelector(${JSON.stringify(row)}).scrollIntoView({block:'nearest'})`);
        await click(`${row} button[aria-label="操作"]`);
      }
      await clickText('应用授权', '[role="menuitem"]');
      await waitFor(() => js(`Boolean(document.querySelector('${dialog}'))`), 'app permissions dialog');
    };
    const close = () => click(`${dialog} button[data-slot="dialog-close"]`);
    await open();
    await waitFor(() => js(`Boolean(document.querySelector('[data-app-grants-empty]'))`), 'empty authorization list');
    await close();
    check('session menu exposes an empty app authorization list');

    let turns = 0;
    const submit = (target = session.id, text = 'EDITOR') => api(`/sessions/${target}/submit`, 'POST', { clientMessageID: `grant-smoke-${++turns}`, text });
    const completed = (turn, target = session.id) => waitFor(async () => {
      assert.deepEqual(failures, []);
      return (await api(`/sessions/${target}/turns/${turn.turnID}`)).status === 'completed';
    }, 'app turn completes');
    const approve = async () => {
      await waitFor(() => js(`Boolean(document.querySelector('[data-approval-panel] button[aria-label="允许"]:not(:disabled)'))`), 'app approval ready');
      await click('[data-approval-panel] button[aria-label="允许"]');
    };
    const first = await submit();
    await approve();
    await completed(first);
    await completed(await submit());
    assert.equal(calls.length, 2, 'saved app grant reused');
    const notes = await submit(session.id, 'NOTES');
    await approve();
    await completed(notes);
    const otherTurn = await submit(other.id);
    let pending;
    await waitFor(async () => {
      pending = (await api(`/sessions/${other.id}/approvals`)).approvals[0];
      return Boolean(pending);
    }, 'separate conversation app approval');
    await api(`/sessions/${other.id}/approvals/${pending.id}/approve`, 'POST', { scope: 'session' });
    await completed(otherTurn, other.id);
    check('real Core app approval persists and reuses consent in the correct conversation');

    await open();
    await waitFor(() => js(`document.querySelector('${dialog}')?.textContent.includes('审批测试应用') && document.querySelector('${dialog}')?.textContent.includes('审批测试笔记')`), 'both granted apps listed by name');
    await waitFor(() => js(`document.querySelector('${dialog}').getAnimations({subtree:true}).every(animation => animation.playState !== 'running')`), 'dialog animation completes');
    await screenshot('computer-app-grants');
    const before = await api(`/sessions/${session.id}/messages`);
    await js(`(() => {
      const original = window.fetch;
      window.__restoreGrantFetch = () => { window.fetch = original; delete window.__restoreGrantFetch; };
      window.fetch = (input, init) => init?.method === 'DELETE' && String(input).includes('/computer-app-grants/')
        ? Promise.resolve(new Response(JSON.stringify({error:'fixture_revoke_failure'}), {status:503,headers:{'Content-Type':'application/json'}}))
        : original(input, init);
    })()`);
    await click(`${appRow} button`);
    await waitFor(() => js(`document.querySelector('${dialog} [role="alert"]')?.textContent.includes('撤销失败')`), 'failed revoke visible');
    assert.equal((await api(`/sessions/${session.id}/computer-app-grants`)).grants.length, 2);
    await js('window.__restoreGrantFetch()');
    check('failed revocation is visible and preserves the server authorization');

    await click(`${appRow} button`);
    await waitFor(() => js(`!document.querySelector(${JSON.stringify(appRow)}) && Boolean(document.querySelector('${dialog} [data-app-grant="${otherAppID}"]'))`), 'only chosen app revoked');
    assert.deepEqual(await api(`/sessions/${session.id}/messages`), before, 'revocation preserves canonical history');
    assert.deepEqual((await api(`/sessions/${other.id}/computer-app-grants`)).grants.map(grant => grant.appID), [appID]);
    await close();
    reload();
    await waitFor(() => js(`Boolean(document.querySelector(${JSON.stringify(row)}))`), 'reloaded session menu');
    await open();
    await waitFor(() => js(`Boolean(document.querySelector('${dialog} [data-app-grant="${otherAppID}"]')) && !document.querySelector(${JSON.stringify(appRow)})`), 'reloaded list remains revoked');
    await close();
    check('single-app revoke survives UI reload, preserving history, other apps and other conversations');

    const nativeCount = calls.length;
    const afterRevoke = await submit();
    await waitFor(() => js(`Boolean(document.querySelector('[data-approval-panel]'))`), 'access after revoke asks again');
    assert.equal(calls.length, nativeCount, 'revoked access has not reached the native host');
    await approve();
    await completed(afterRevoke);
    assert.equal(calls.length, nativeCount + 1);
    await open(true);
    await waitFor(() => js(`Boolean(document.querySelector(${JSON.stringify(appRow)}))`), 'header menu sees new approval');
    await click(`${appRow} button`);
    await waitFor(() => js(`!document.querySelector(${JSON.stringify(appRow)})`), 'app re-revoked');
    await click(`${dialog} [data-app-grant="${otherAppID}"] button`);
    await waitFor(() => js(`Boolean(document.querySelector('[data-app-grants-empty]'))`), 'last grant revoked');
    await screenshot('computer-app-grants-empty');
    check('revoked access waits for fresh approval; reapproval and removal of the last grant update the UI');
    await close();

    const parentTurn = await submit(session.id, 'DELEGATE_GRANT_FIXTURE');
    let child;
    await waitFor(async () => {
      child = (await api(`/sessions/${session.id}/children`)).children[0];
      return Boolean(child && child.pendingApprovals);
    }, 'child app requires independent approval');
    pending = (await api(`/sessions/${child.session.id}/approvals`)).approvals[0];
    await api(`/sessions/${child.session.id}/approvals/${pending.id}/approve`, 'POST', { scope: 'session' });
    await completed({ turnID: child.latestTurnID }, child.session.id);
    await completed(parentTurn);
    await js(`(async () => {
      const {router} = await import('/src/main.tsx');
      const workspace = await import('/src/state/workspaceStore.ts');
      await router.options.context.queryClient.invalidateQueries({queryKey:['session', ${JSON.stringify(session.id)}, 'children']});
      workspace.openWorkspaceTab(${JSON.stringify(session.id)}, ${JSON.stringify('child:' + child.session.id)});
      workspace.setWorkspaceOpen(${JSON.stringify(session.id)}, true);
    })()`);
    await waitFor(() => js(`Boolean(document.querySelector('button[aria-label="应用授权"]'))`), 'child authorization action');
    await waitFor(() => js(`document.querySelector('.pudding-workspace-stage')?.dataset.transition === 'idle'`), 'child workspace entrance settles');
    await click('button[aria-label="应用授权"]');
    await waitFor(() => js(`Boolean(document.querySelector(${JSON.stringify(appRow)}))`), 'child grant shown');
    const childHistory = await api(`/sessions/${child.session.id}/messages`);
    await click(`${appRow} button`);
    await waitFor(() => js(`Boolean(document.querySelector('[data-app-grants-empty]'))`), 'child grant revoked');
    assert.deepEqual(await api(`/sessions/${child.session.id}/messages`), childHistory);
    assert.deepEqual((await api(`/sessions/${child.session.id}/computer-app-grants`)).grants, []);
    assert.deepEqual((await api(`/sessions/${session.id}/computer-app-grants`)).grants, []);
    assert.equal((await api(`/sessions/${other.id}/computer-app-grants`)).grants.length, 1);
    check('child workspace manages the child authorization, preserving child history and other sessions');
    assert.deepEqual(failures, []);
  } finally {
    await js('window.__restoreGrantFetch?.()').catch(() => {});
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
  }
}

module.exports = { installHostFixture, run };
