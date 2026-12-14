// Real provider protocol -> daemon policy -> approval UI -> sandbox runner.
// Fixtures use disposable directories; external access is explicitly approved.
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// The provider receives JSON metadata followed by any referenced text blocks.
function commandResult(content) {
  const result = JSON.parse(content.split('\n', 1)[0]);
  const ref = result.stdout?.$text_ref;
  if (ref) {
    const block = content.split(`\n--- text ${ref} | "/stdout"`)[1];
    const end = `\n--- end text ${ref} ---`;
    assert.ok(block?.includes(end), 'missing referenced command stdout');
    result.stdout = block.slice(block.indexOf('\n') + 1, block.indexOf(end));
  }
  return result;
}

module.exports = async ({ api, js, waitFor, click, clickElement, clickText, check, screenshot, projectID, projectRoot }) => {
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
        executions.push(commandResult(results.at(-1).content));
        send({ content: 'Command completed.' }, 'stop');
      } else {
        toolCalls++;
        assert.ok(toolCalls <= 20, 'bounded smoke tool count');
        const prompt = JSON.stringify(body.messages[lastUser]);
        const env = { PYTHONPATH: projectRoot };
        if (prompt.includes('CUSTOM_ENV')) env.NODE_OPTIONS = '--no-warnings';
        const command = prompt.includes('OUTSIDE') ? `cat '${extra}/input.txt'`
          : `cat ${prompt.includes('CHANGED') ? 'file-02.md' : 'file-01.md'}`;
        const args = { scope: 'project', command, env };
        send({ tool_calls: [{ index: 0, id: `command-${toolCalls}`, type: 'function', function: { name: 'builtin_command_run', arguments: JSON.stringify(args) } }] }, 'tool_calls');
      }
      response.end('data: [DONE]\n\n');
    } catch (error) { failures.push(error.message); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', { id: 'command-smoke', displayName: 'Command smoke', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'commands', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    // Reuse counts and approval reasons are opt-in in this disposable daemon.
    await api('/settings', 'PUT', { developer_approval_diagnostics: 'true' });
    const session = await api('/sessions', 'POST', { title: '命令复用验收', provider: 'command-smoke', model: 'commands', projectID });
    await api(`/sessions/${session.id}`, 'PATCH', { activeMode: 'code', modeLease: 'session', approvalMode: 'auto' });
    await js(`(async () => {
      const {router} = await import('/src/main.tsx');
      await router.options.context.queryClient.invalidateQueries({queryKey:['settings']});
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
    const status = () => api(`/sessions/${session.id}/command-approvals`);
    const labels = await js(`import('/src/i18n/index.ts').then(({ translate: t }) => ({
      once: t('transcript.approvalAllowToolCallDesc'),
      session: t('commandApproval.allowSession'),
      environment: t('commandApproval.reason.environment'),
      directories: t('commandApproval.reusableCommandDirectories'),
      title: t('commandApproval.title'),
      revoke: t('commandApproval.revoke'),
      reused: t('commandApproval.count', { count: 1, reused: 1 }),
      revoked: t('commandApproval.count', { count: 0, reused: 0 }),
    }))`);
    const option = label => `Array.from(document.querySelectorAll('[data-approval-panel] [role="option"]')).find(el => el.textContent.includes(${JSON.stringify(label)}))`;
    const shows = (selector, text) => js(`document.querySelector('${selector}')?.textContent.includes(${JSON.stringify(text)})`);
    const waitForCommand = async () => {
      await waitFor(() => js(`Boolean(document.querySelector('[data-command-approval-reasons]'))`), 'command reasons visible');
      assert.ok(await js(`Boolean(${option(labels.once)})`), 'single-call approval offered');
    };
    const approveSession = async () => {
      await waitForCommand();
      assert.ok(await js(`Boolean(${option(labels.session)})`), 'session approval offered');
      await clickElement(option(labels.session));
    };

    // A project-local PYTHONPATH is safe in Auto. NODE_OPTIONS requires a
    // decision but cannot be covered by a reusable sandbox grant.
    await completed(await submit());
    assert.equal(executions.length, 1);
    assert.equal((await status()).grantCount, 0);
    const custom = await submit('CUSTOM_ENV');
    await waitForCommand();
    assert.ok(await shows('[data-command-approval-reasons]', labels.environment));
    assert.equal(await js(`Boolean(${option(labels.session)})`), false, 'custom environment is single-use only');
    await clickElement(option(labels.once));
    await completed(custom);
    const singleUse = await status();
    assert.equal(singleUse.grantCount, 0);
    assert.deepEqual(singleUse.approvalReasons, { custom_environment: 1 });
    check('Auto runs project-local PYTHONPATH and requires a one-time decision for NODE_OPTIONS');

    await api(`/sessions/${session.id}`, 'PATCH', { approvalMode: 'ask' });
    const first = await submit();
    await approveSession();
    await completed(first);
    const second = await submit();
    await completed(second);
    assert.equal(executions.length, 4);
    assert.ok(executions.every(result => result.ok && result.execution === 'sandbox'), JSON.stringify(executions));
    const remembered = await status();
    assert.equal(remembered.diagnosticsEnabled, true);
    assert.deepEqual(remembered.projectDirs, []);
    assert.equal(remembered.grantCount, 1);
    assert.equal(remembered.reusedCount, 1);
    assert.deepEqual(remembered.approvalReasons, { ask_mode: 1 });
    check('Ask confirms a fixed command once and reuses the grant inside the sandbox');

    const menu = `[data-sidebar-session-menu="${session.id}"]`;
    await js(`document.querySelector(${JSON.stringify(menu)}).scrollIntoView({block:'nearest'})`);
    await click(menu);
    await clickText(labels.title, '[role="menuitem"]');
    await waitFor(() => shows('[data-command-approvals]', labels.reused), 'session permission status');
    await waitFor(() => js(`(() => { const dialog = document.querySelector('[data-command-approvals]'); return dialog && getComputedStyle(dialog).opacity === '1' && dialog.getAnimations({subtree:true}).every(a => a.playState !== 'running'); })()`), 'dialog entrance animation settles');
    await screenshot('command-permissions');
    await clickText(labels.revoke, '[data-command-approvals] button');
    await waitFor(() => shows('[data-command-approvals]', labels.revoked), 'revocation refreshed');
    await click('[data-command-approvals] button[data-slot="dialog-close"]');
    const third = await submit();
    await approveSession();
    await completed(third);
    check('real session menu revokes the grant; next execution asks again');

    await api(`/sessions/${session.id}`, 'PATCH', { projectID });
    assert.equal((await status()).grantCount, 1, 'same project keeps grant');
    const otherProject = await api('/projects', 'POST', { name: 'Other command scope', rootDirs: [projectRoot] });
    await api(`/sessions/${session.id}`, 'PATCH', { projectID: otherProject.id });
    await api(`/sessions/${session.id}`, 'PATCH', { projectID });
    assert.equal((await status()).grantCount, 0, 'moving away and back invalidates grant');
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
    assert.equal((await status()).grantCount, 0);
    check('changed arguments ask; approving a revoked pending request does not execute or recreate a grant');
    const outside = await submit('OUTSIDE');
    await waitFor(() => js(`Boolean(document.querySelector('[data-command-directory-approval]'))`), 'combined directory approval');
    assert.ok(await shows('[data-command-directory-approval]', labels.directories));
    await screenshot('combined-command-approval');
    await approveSession();
    await completed(outside);
    for (let i = 0; i < 4; i++) await completed(await submit('OUTSIDE'));
    assert.ok(executions.slice(-5).every(result => result.ok && result.execution === 'sandbox' && result.stdout.includes('combined approval fixture')), JSON.stringify(executions.slice(-5)));
    const combinedStatus = await status();
    assert.equal(combinedStatus.grantCount, 1);
    assert.equal(combinedStatus.reusedCount, 4);
    assert.deepEqual(combinedStatus.projectDirs, [], 'fixed command does not authorize general directory access');
    assert.deepEqual((await api(`/projects/${projectID}`)).rootDirs, [projectRoot]);
    check('combined directory and command: five turns, one confirmation, exact command remains sandboxed');
    await api(`/sessions/${session.id}/command-approvals`, 'DELETE');
    for (let i = 0; i < 2; i++) {
      const once = await submit('OUTSIDE');
      await waitFor(() => js(`Boolean(document.querySelector('[data-command-directory-approval]'))`), 'combined approval after revoke or allow once');
      await waitForCommand();
      await clickElement(option(labels.once));
      await completed(once);
      assert.equal((await status()).grantCount, 0);
    }
    check('combined grant revocation and allow-once both require a fresh confirmation');
    assert.deepEqual(failures, []);
  } finally {
    fs.rmSync(extra, { recursive: true, force: true });
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
  }
};
