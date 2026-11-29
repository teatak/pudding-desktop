// Real provider protocol -> daemon policy -> approval UI -> sandbox runner.
// Fixtures use disposable directories; external access is explicitly approved.
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

module.exports = async ({ api, js, waitFor, click, clickText, check, screenshot, projectID, projectRoot }) => {
  const failures = [], executions = [];
  const extra = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-command-access-')));
  fs.writeFileSync(path.join(extra, 'input.txt'), 'combined approval fixture');
  let toolCalls = 0;
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      const send = (delta, finish = null) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const lastUser = body.messages.findLastIndex(m => m.role === 'user');
      const results = body.messages.slice(lastUser + 1).filter(m => m.role === 'tool');
      if (!body.tools?.some(t => t.function.name === 'builtin_command_run')) {
        send({ content: 'Command approval fixture' }, 'stop');
      } else if (results.length) {
        executions.push(JSON.parse(results.at(-1).content));
        send({ content: 'Command completed.' }, 'stop');
      } else {
        toolCalls++;
        assert.ok(toolCalls <= 20, 'bounded smoke tool count');
        const changed = JSON.stringify(body.messages[lastUser]).includes('CHANGED');
        const outside = JSON.stringify(body.messages[lastUser]).includes('OUTSIDE');
        const args = { scope: 'project', command: outside ? `cat '${extra}/input.txt'` : `cat ${changed ? 'file-02.md' : 'file-01.md'}`, env: { PYTHONPATH: projectRoot } };
        send({ tool_calls: [{ index: 0, id: `command-${toolCalls}`, type: 'function', function: { name: 'builtin_command_run', arguments: JSON.stringify(args) } }] }, 'tool_calls');
      }
      response.end('data: [DONE]\n\n');
    } catch (error) { failures.push(error.message); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', { id: 'command-smoke', displayName: 'Command smoke', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'commands', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    const session = await api('/sessions', 'POST', { title: '命令复用验收', provider: 'command-smoke', model: 'commands', projectID });
    await api(`/sessions/${session.id}`, 'PATCH', { activeMode: 'code', modeLease: 'session' });
    await js(`(async () => {
      const {router} = await import('/src/main.tsx');
      await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});
      await router.navigate({to:'/', search:{session:${JSON.stringify(session.id)}}});
    })()`);
    await waitFor(() => js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${session.id}"] textarea'))`), 'command session composer');
    let sequence = 0;
    const submit = async (text = 'SAME') => api(`/sessions/${session.id}/submit`, 'POST', { clientMessageID: `command-smoke-${++sequence}`, text });
    const completed = async (turn) => waitFor(async () => {
      assert.deepEqual(failures, []);
      return (await api(`/sessions/${session.id}/turns/${turn.turnID}`)).status === 'completed';
    }, 'command turn completes');
    const approveSession = async () => {
      await waitFor(() => js(`Boolean(document.querySelector('[data-command-approval-reasons]'))`), 'command reasons visible');
      assert.ok(await js(`document.querySelector('[data-command-approval-reasons]').textContent.includes('自定义运行环境')`));
      assert.ok(await js(`document.querySelector('[data-approval-panel] [role="option"]:first-child').textContent.includes('仅批准这一次工具调用')`));
      await click('[data-approval-panel] [role="option"]:nth-child(2)');
    };
    const first = await submit();
    await approveSession();
    await completed(first);
    const second = await submit();
    await completed(second);
    assert.equal(executions.length, 2);
    assert.ok(executions.every(result => result.ok && result.execution === 'sandbox'), JSON.stringify(executions));
    assert.deepEqual(await api(`/sessions/${session.id}/command-approvals`), { projectDirs: [], grantCount: 1, reusedCount: 1, approvalReasons: { custom_environment: 1 } });
    check('Auto custom project environment: one confirmation, repeat stays sandboxed');

    const row = `[data-sidebar="menu-item"]:has([data-session-item-id="${session.id}"])`;
    await js(`document.querySelector(${JSON.stringify(row)}).scrollIntoView({block:'nearest'})`);
    await click(`${row} button[aria-label="操作"]`);
    await clickText('临时授权', '[role="menuitem"]');
    await waitFor(() => js(`document.querySelector('[data-command-approvals]')?.textContent.includes('已记住 1 项命令授权')`), 'session permission status');
    await waitFor(() => js(`(() => { const dialog = document.querySelector('[data-command-approvals]'); return dialog && getComputedStyle(dialog).opacity === '1' && dialog.getAnimations({subtree:true}).every(a => a.playState !== 'running'); })()`), 'dialog entrance animation settles');
    await screenshot('command-permissions');
    await clickText('撤销临时目录和命令授权');
    await waitFor(() => js(`document.querySelector('[data-command-approvals]')?.textContent.includes('已记住 0 项命令授权')`), 'revocation refreshed');
    await click('[data-command-approvals] button[data-slot="dialog-close"]');
    const third = await submit();
    await approveSession();
    await completed(third);
    check('real session menu revokes the grant; next execution asks again');

    await api(`/sessions/${session.id}`, 'PATCH', { projectID });
    assert.equal((await api(`/sessions/${session.id}/command-approvals`)).grantCount, 1, 'same project keeps grant');
    const otherProject = await api('/projects', 'POST', { name: 'Other command scope', rootDirs: [projectRoot] });
    await api(`/sessions/${session.id}`, 'PATCH', { projectID: otherProject.id });
    await api(`/sessions/${session.id}`, 'PATCH', { projectID });
    assert.equal((await api(`/sessions/${session.id}/command-approvals`)).grantCount, 0, 'moving away and back invalidates grant');
    const afterMove = await submit();
    await approveSession();
    await completed(afterMove);
    check('same project is stable; moving away and back invalidates the old grant');

    const fourth = await submit('CHANGED');
    await waitFor(async () => (await api(`/sessions/${session.id}/approvals`)).approvals.length === 1, 'changed args require approval');
    const pending = (await api(`/sessions/${session.id}/approvals`)).approvals[0];
    await api(`/sessions/${session.id}/command-approvals`, 'DELETE');
    await api(`/sessions/${session.id}/approvals/${pending.id}/approve`, 'POST', { scope: 'session' });
    await completed(fourth);
    assert.equal(executions.at(-1).reason, 'approval_context_changed');
    assert.equal((await api(`/sessions/${session.id}/command-approvals`)).grantCount, 0);
    check('changed arguments ask; approving a revoked pending request does not execute or recreate a grant');
    const outside = await submit('OUTSIDE');
    await waitFor(() => js(`Boolean(document.querySelector('[data-command-directory-approval]'))`), 'combined directory approval');
    assert.ok(await js(`document.querySelector('[data-command-directory-approval]').textContent.includes('不会授予其他命令目录访问权限')`));
    assert.ok(await js(`document.querySelector('[data-approval-panel] [role="option"]:nth-child(2)').textContent.includes('本对话允许此命令')`));
    await screenshot('combined-command-approval');
    await approveSession();
    await completed(outside);
    for (let i = 0; i < 4; i++) await completed(await submit('OUTSIDE'));
    assert.ok(executions.slice(-5).every(result => result.ok && result.execution === 'sandbox' && result.stdout.includes('combined approval fixture')), JSON.stringify(executions.slice(-5)));
    const combinedStatus = await api(`/sessions/${session.id}/command-approvals`);
    assert.equal(combinedStatus.grantCount, 1);
    assert.equal(combinedStatus.reusedCount, 4);
    assert.deepEqual(combinedStatus.projectDirs, [], 'fixed command does not authorize general directory access');
    assert.deepEqual((await api(`/projects/${projectID}`)).rootDirs, [projectRoot]);
    check('combined directory and command: five turns, one confirmation, exact command remains sandboxed');
    await api(`/sessions/${session.id}/command-approvals`, 'DELETE');
    for (let i = 0; i < 2; i++) {
      const once = await submit('OUTSIDE');
      await waitFor(() => js(`Boolean(document.querySelector('[data-command-directory-approval]'))`), 'combined approval after revoke or allow once');
      await click('[data-approval-panel] [role="option"]:first-child');
      await completed(once);
      assert.equal((await api(`/sessions/${session.id}/command-approvals`)).grantCount, 0);
    }
    check('combined grant revocation and allow-once both require a fresh confirmation');
    assert.deepEqual(failures, []);
  } finally {
    fs.rmSync(extra, { recursive: true, force: true });
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
  }
};
