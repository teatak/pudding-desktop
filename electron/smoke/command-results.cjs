// Run workspace-dev-smoke.cjs with PUDDING_SMOKE_SCENARIO=command-results and
// the current dev daemon. All commands and provider data use disposable fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, click, check, screenshot, projectID, projectRoot }) => {
  fs.writeFileSync(path.join(projectRoot, 'go'), '#!/bin/sh\nprintf "test failed" >&2\nexit 7\n', { mode: 0o700 });
  fs.writeFileSync(path.join(projectRoot, 'failure.sh'), '#!/bin/sh\nprintf "xcrun_db: operation not permitted\\nld: malformed file\\n" >&2\nexit 7\n', { mode: 0o700 });
  fs.writeFileSync(path.join(projectRoot, 'package.json'), JSON.stringify({ scripts: { test: 'node -e "process.exit(7)"' } }));
  fs.writeFileSync(path.join(projectRoot, 'long.cjs'), 'process.stdout.write("stdout-head" + "x".repeat(30000) + "stdout-tail"); process.stderr.write("stderr evidence"); process.exitCode = 7;\n');
  const calls = ['kill -TERM $$', './failure.sh', '! ./go test', './go test | tail -n 1', 'npm --prefix . test', 'node long.cjs', 'kill -TERM $$', './go test | tail -n 1'];
  const failures = [];
  let results = [], callCount = 0;
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (delta, finish) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      if (!body.tools?.some(tool => tool.function.name === 'builtin_command_run')) {
        send({ content: 'Command results' }, 'stop');
      } else {
        const lastUser = body.messages.findLastIndex(message => message.role === 'user');
        results = body.messages.slice(lastUser + 1).filter(message => message.role === 'tool').map(message => JSON.parse(message.content));
        if (results.length < calls.length) {
          assert.ok(++callCount <= calls.length, 'bounded command execution');
          send({ tool_calls: [{ index: 0, id: `result-${callCount}`, type: 'function', function: { name: 'builtin_command_run', arguments: JSON.stringify({ scope: 'project', command: calls[results.length], ...(results.length >= 6 ? { background: true } : {}) }) } }] }, 'tool_calls');
        } else send({ content: '命令结果验收完成' }, 'stop');
      }
      response.end('data: [DONE]\n\n');
    } catch (error) { failures.push(error.message); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', { id: 'command-results', displayName: 'Command results', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'commands', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    const session = await api('/sessions', 'POST', { title: '命令结果验收', provider: 'command-results', model: 'commands', projectID });
    await api(`/sessions/${session.id}`, 'PATCH', { activeMode: 'code', modeLease: 'session' });
    await js(`(async () => { const {router} = await import('/src/main.tsx'); await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']}); await router.navigate({to:'/',search:{session:${JSON.stringify(session.id)}}}); })()`);
    await waitFor(() => js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${session.id}"] textarea'))`), 'command result composer');
    const turn = await api(`/sessions/${session.id}/submit`, 'POST', { clientMessageID: 'command-results', text: '命令结果验收' });
    let approvals = 0;
    await waitFor(async () => {
      assert.deepEqual(failures, []);
      const pending = (await api(`/sessions/${session.id}/approvals`)).approvals;
      if (pending.length) {
        assert.ok(++approvals <= 2, 'only the foreground and background kill commands need risk approval');
        await waitFor(() => js(`Boolean(document.querySelector('[data-approval-panel] [role="option"]'))`), 'signal command risk approval');
        await click('[data-approval-panel] [role="option"]:first-child');
      }
      const status = (await api(`/sessions/${session.id}/turns/${turn.turnID}`)).status;
      assert.ok(!['failed', 'cancelled'].includes(status), status);
      return status === 'completed';
    }, 'all command result cases complete', 60_000);
    assert.equal(results.length, calls.length);
    for (const result of results) assert.equal(result.execution, 'sandbox', JSON.stringify(result));
    assert.equal(results[0].exitCode, -1);
    assert.equal(results[0].signal, 'terminated');
    assert.match(results[0].error, /signal: terminated/);
    assert.equal(results[0].reason, 'non_zero_exit');
    assert.equal(results[1].exitCode, 7);
    assert.equal(results[1].sandboxDenied, false);
    assert.match(results[1].stderr, /malformed file/);
    for (const result of results.slice(2, 4)) {
      assert.equal(result.exitCode, 0);
      assert.equal(result.verificationStatus, undefined);
    }
    assert.equal(results[3].verificationWarning.code, 'pipeline_exit_status');
    assert.match(results[3].verificationWarning.message, /does not prove/);
    assert.equal(results[4].verificationStatus, 'failed');
    assert.equal(results[5].preview_only, true);
    assert.ok(results[5].result_ref);
    assert.ok(results[5].stdout.head.startsWith('stdout-head'));
    assert.ok(results[5].stdout.tail.endsWith('stdout-tail'));
    assert.equal(results[5].stderr.head, 'stderr evidence');
    assert.equal(results[5].stderr.omitted_chars, 0);
    assert.equal(results[5].exitCode, 7);
    assert.equal(results[5].shell, 'sh');
    assert.equal(results[5].sandboxKind, 'macos-seatbelt');
    assert.equal(typeof results[5].durationMs, 'number');
    check('signal facts, mixed EPERM, shell exit attribution, npm --prefix and per-stream model preview');
    await waitFor(() => js(`document.body.innerText.includes('命令结果验收完成')`), 'canonical response rendered');
    for (let depth = 0; depth < 3; depth++) {
      await js(`document.querySelectorAll('.pudding-conversation details:not([open]) > summary').forEach(summary => summary.click())`);
      await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    }
    const terminal = command => js(`(() => { const pre = [...document.querySelectorAll('.pudding-conversation pre')].find(node => node.innerText.includes(${JSON.stringify(command)})); const host = pre?.closest('.overflow-hidden.rounded-md'); return host ? {text:host.innerText, clock:Boolean(host.querySelector('[class*="lucide-clock"]'))} : null; })()`);
    const signal = await terminal(calls[0]);
    assert.ok(signal, 'signal terminal visible');
    assert.match(signal.text, /因信号结束：terminated/);
    assert.match(signal.text, /signal: terminated/);
    assert.equal(signal.clock, false);
    const mixed = await terminal(calls[1]);
    assert.match(mixed.text, /malformed file/);
    assert.doesNotMatch(mixed.text, /受项目权限限制/);
    assert.equal(mixed.clock, false);
    const pipeline = await terminal(calls[3]);
    assert.match(pipeline.text, /尚未确认是否通过/);
    assert.match(pipeline.text, /日志处理成功，也不代表检查通过/);
    assert.doesNotMatch(pipeline.text, /测试通过/);
    assert.equal(pipeline.clock, false);
    check('real desktop transcript shows signal failure, original toolchain errors and unconfirmed pipeline verification');
    await js(`(() => { const pre = [...document.querySelectorAll('.pudding-conversation pre')].find(node => node.innerText.includes(${JSON.stringify(calls[3])})); pre.closest('.pudding-transcript-viewport').dispatchEvent(new Event('transcript:detach-follow')); pre.closest('.overflow-hidden.rounded-md').scrollIntoView({block:'center'}); })()`);
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    assert.equal(await js(`(() => { const pre = [...document.querySelectorAll('.pudding-conversation pre')].find(node => node.innerText.includes(${JSON.stringify(calls[3])})); const box=pre.closest('.overflow-hidden.rounded-md').getBoundingClientRect(), viewport=pre.closest('.pudding-transcript-viewport').getBoundingClientRect(); return box.top >= viewport.top && box.bottom <= viewport.bottom; })()`), true, 'pipeline warning is visible in the screenshot');
    await screenshot('command-result-diagnostics');
    await waitFor(async () => {
      const { processes } = await api(`/sessions/${session.id}/processes`);
      return processes.length === 2 && processes.every(process => !process.running);
    }, 'background diagnostic fixtures finish');
    const { processes } = await api(`/sessions/${session.id}/processes`);
    assert.equal(processes.find(process => process.command === calls[6]).signal, 'terminated');
    assert.equal(processes.find(process => process.command === calls[7]).verificationWarning.code, 'pipeline_exit_status');
    await click('.pudding-conversation button[aria-label="后台任务 0"]');
    await waitFor(() => js(`Boolean(document.querySelector('[role="dialog"]'))`), 'background process panel');
    const panelClick = async text => {
      await js(`(() => {const button=[...document.querySelectorAll('[role="dialog"] button')].find(node=>node.textContent.includes(${JSON.stringify(text)})); if(!button) throw new Error('missing background row'); button.click();})()`);
    };
    await panelClick('最近完成');
    await panelClick(calls[6]);
    await waitFor(() => js(`document.querySelector('[role="dialog"]').innerText.includes('signal: terminated')`), 'signal wait error in background panel');
    const panelText = () => js(`document.querySelector('[role="dialog"]').innerText`);
    assert.match(await panelText(), /因信号结束：terminated/);
    assert.doesNotMatch(await panelText(), /暂无输出/);
    await panelClick(calls[7]);
    await waitFor(() => js(`document.querySelector('[role="dialog"]').innerText.includes('日志处理成功，也不代表检查通过')`), 'pipeline warning in background panel');
    assert.match(await panelText(), /尚未确认是否通过/);
    await screenshot('background-process-diagnostics');
    check('background panel shares signal and pipeline diagnostics with the transcript');
    assert.deepEqual((await api(`/projects/${projectID}`)).rootDirs, [projectRoot]);
  } finally {
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
  }
};
