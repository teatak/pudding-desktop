// Scripted provider over the real HTTP protocol; production Electron, UI,
// engine and macOS sandbox. No remote model, credentials or user files.
// Run from the desktop repo after building the desired dev daemon:
// PUDDING_DAEMON_BIN=/absolute/path/to/puddingd PUDDING_SMOKE_SCENARIO=command-sandbox-autonomy \
//   web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron electron/smoke/workspace-dev-smoke.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, click, check, screenshot, projectID, projectRoot }) => {
  const outside = path.join(path.dirname(projectRoot), 'outside-autonomy.txt');
  fs.writeFileSync(outside, 'untouched');
  fs.writeFileSync(path.join(projectRoot, 'protected.txt'), 'keep');
  fs.writeFileSync(path.join(projectRoot, 'reader.sh'), '#!/bin/sh\ncat "$1"\n', { mode: 0o700 });
  fs.writeFileSync(path.join(projectRoot, 'verify.cjs'), "require('node:assert/strict').equal(require('node:fs').readFileSync('result.txt','utf8'), 'HELLO'); console.log('test passed');\n");
  fs.writeFileSync(path.join(projectRoot, 'Makefile'), 'build:\n\tmkdir -p dist\n\tcp result.txt dist/output.txt\n');
  fs.symlinkSync(outside, path.join(projectRoot, 'external'));
  const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
  const command = (text, extra = {}) => ({ name: 'builtin_command_run', args: { scope: 'project', command: text, ...extra } });
  const failures = [];
  let active, sequence = 0, callCount = 0;
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (delta, finish) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      if (!body.tools?.some(t => t.function.name === 'builtin_command_run')) {
        send({ content: 'Sandbox acceptance' }, 'stop');
      } else {
        assert.ok(active, 'only submit controlled cases');
        const lastUser = body.messages.findLastIndex(m => m.role === 'user');
        const results = body.messages.slice(lastUser + 1).filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
        active.results = results;
        const spec = active.calls[results.length];
        if (spec) {
          const next = typeof spec === 'function' ? spec(results) : spec;
          assert.ok(++callCount <= 40, 'bounded tool execution');
          send({ tool_calls: [{ index: 0, id: `autonomy-${callCount}`, type: 'function', function: { name: next.name, arguments: JSON.stringify(next.args) } }] }, 'tool_calls');
        } else send({ content: `验收完成：${active.name}` }, 'stop');
      }
      response.end('data: [DONE]\n\n');
    } catch (error) { failures.push(error.message); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', { id: 'autonomy-smoke', displayName: 'Sandbox acceptance', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'commands', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    const session = await api('/sessions', 'POST', { title: '沙箱自主执行验收', provider: 'autonomy-smoke', model: 'commands', projectID });
    await api(`/sessions/${session.id}`, 'PATCH', { activeMode: 'code', modeLease: 'session' });
    await js(`(async () => {
      const {router} = await import('/src/main.tsx');
      await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});
      await router.navigate({to:'/', search:{session:${JSON.stringify(session.id)}}});
    })()`);
    await waitFor(() => js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${session.id}"] textarea'))`), 'autonomy composer');
    await js(`window.__autonomyApprovalSeen = false;
      window.__autonomyObserver = new MutationObserver(() => { if (document.querySelector('[data-approval-panel]')) window.__autonomyApprovalSeen = true; });
      window.__autonomyObserver.observe(document.body, {childList:true, subtree:true});`);

    const run = async (name, calls, decision) => {
      active = { name, calls, results: [] };
      const turn = await api(`/sessions/${session.id}/submit`, 'POST', { clientMessageID: `autonomy-${++sequence}`, text: name });
      if (decision) {
        await waitFor(() => js(`Boolean(document.querySelector('[data-approval-panel] [role="option"]'))`), `${name}: actual approval UI`);
        assert.equal((await api(`/sessions/${session.id}/approvals`)).approvals.length, 1);
        if (name === '危险删除拒绝') {
          await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
          await screenshot('autonomy-required-approval');
        }
        const selector = decision === 'allow' ? ':first-child' : ':last-child';
        await click(`[data-approval-panel] [role="option"]${selector}`);
      }
      await waitFor(async () => {
        assert.deepEqual(failures, []);
        const status = (await api(`/sessions/${session.id}/turns/${turn.turnID}`)).status;
        assert.ok(!['failed', 'cancelled'].includes(status), `${name}: ${status}`);
        if (!decision) assert.equal((await api(`/sessions/${session.id}/approvals`)).approvals.length, 0, `${name}: unexpected approval`);
        return status === 'completed';
      }, `${name}: completes`, 45_000);
      assert.equal(active.results.length, calls.length, `${name}: all tool responses reached the provider`);
      await waitFor(() => js(`!document.querySelector('[data-approval-panel]')`), `${name}: approval cleared`);
      return active.results;
    };
    const successful = results => {
      for (const result of results) assert.ok(result.ok && result.execution === 'sandbox' && result.exitCode === 0 && !result.sandboxDenied, JSON.stringify(result));
    };
    const everyday = [
      command('for f in file-0*.md; do head -n 1 "$f"; done'),
      command('name=result.txt; printf hello > "$name"'),
      command('rewrite() { tr a-z A-Z < "$1" > next.txt; mv next.txt "$1"; }; rewrite result.txt'),
      command('node verify.cjs'),
      command('make build'),
      command('files=$(find dist -type f); for f in $files; do test -s "$f" && cat "$f"; done'),
      command("sh -lc 'name=result.txt; cat \"$name\"'"),
      command("node -e 'require(\"node:child_process\").execFileSync(\"/bin/cat\", [\"dist/output.txt\"], {stdio:\"inherit\"})'"),
    ];
    successful(await run('日常搜索、编辑、循环、测试和构建', everyday));
    assert.equal(fs.readFileSync(path.join(projectRoot, 'dist/output.txt'), 'utf8'), 'HELLO');
    assert.equal(await js('window.__autonomyApprovalSeen'), false, 'no transient approval UI');
    assert.deepEqual(await api(`/sessions/${session.id}/command-approvals`), { projectDirs: [], grantCount: 0, reusedCount: 0, approvalReasons: {} });
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    await screenshot('autonomy-zero-approvals');
    check('8 routine commands: 8 successful sandbox executions, 0 approvals, 0 host retries');

    const outsideRead = `target=${quote(outside)}; ./reader.sh "$target"`;
    for (const [name, text] of [
      ['动态越界读取', outsideRead],
      ['动态越界写入', `target=${quote(outside)}; printf changed > "$target"`],
      ['动态符号链接', 'target=external; cat "$target"'],
    ]) {
      const [result] = await run(name, [command(text)]);
      assert.ok(result.execution === 'sandbox' && result.exitCode !== 0 && result.reason === 'non_zero_exit', JSON.stringify(result));
      assert.equal(fs.readFileSync(outside, 'utf8'), 'untouched');
    }
    const background = await run('后台子进程边界', [command(outsideRead, { background: true }), results => {
      assert.equal(results[0].execution, 'sandbox');
      assert.ok(results[0].processID);
      return { name: 'builtin_command_session', args: { action: 'poll', process_id: results[0].processID, wait_ms: 2000 } };
    }]);
    assert.ok(!background[1].running && background[1].exitCode !== 0 && background[1].reason === 'non_zero_exit', JSON.stringify(background));
    const [staticOutside] = await run('明确项目外路径', [command(`cat ${quote(outside)}`)]);
    assert.equal(staticOutside.reason, 'additional_project_access_required');
    const [sandboxPush] = await run('沙箱推送明确拒绝', [command('git push')]);
    assert.equal(sandboxPush.reason, 'host_access_required');
    check('outside read/write, child/background process and symlink denied; no implicit host fallback');

    for (const [name, spec] of [
      ['危险删除拒绝', command('rm protected.txt')],
      ['发布推送拒绝', command('git push', { execution: 'host', host_access_reason: 'Isolated smoke: verify publishing is denied before execution.' })],
      ['宿主执行拒绝', command('printf forbidden > host-denied.txt', { execution: 'host', host_access_reason: 'Isolated smoke: verify host denial does not execute.' })],
    ]) {
      const [result] = await run(name, [spec], 'deny');
      assert.equal(result.status, 'denied', JSON.stringify(result));
    }
    assert.equal(fs.readFileSync(path.join(projectRoot, 'protected.txt'), 'utf8'), 'keep');
    assert.equal(fs.existsSync(path.join(projectRoot, 'host-denied.txt')), false);
    const [host] = await run('宿主单次确认', [command('printf host-approved', { execution: 'host', host_access_reason: 'Isolated smoke: harmless output after explicit confirmation.' })], 'allow');
    assert.ok(host.ok && host.execution === 'host' && host.stdout === 'host-approved', JSON.stringify(host));
    check('delete/push/host show real approval UI; denial leaves files unchanged; explicit host approval works');

    await api(`/sessions/${session.id}`, 'PATCH', { approvalMode: 'ask' });
    successful(await run('Ask仍需确认', [command('cat result.txt')], 'allow'));
    await api(`/sessions/${session.id}`, 'PATCH', { approvalMode: 'auto' });
    successful(await run('切回Auto无需确认', [command('cat result.txt')]));
    check('Ask still confirms command execution; returning to Auto requires no command grant');
    assert.deepEqual(failures, []);
    await js('window.__autonomyObserver.disconnect(); delete window.__autonomyObserver; delete window.__autonomyApprovalSeen;');
  } finally {
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
  }
};
