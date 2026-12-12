// PUDDING_DAEMON_BIN=/path/to/current/puddingd PUDDING_SMOKE_SCENARIO=file-copy
// Run electron/smoke/workspace-dev-smoke.cjs with source Electron.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, click, clickText, check, screenshot, projectID, projectRoot }) => {
  const html = '<!doctype html><title>Copy acceptance</title><h1>Copied from temp</h1>';
  const externalRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-copy-external-'));
  const externalPath = path.join(externalRoot, 'export.html');
  fs.writeFileSync(externalPath, 'existing external target');
  const calls = [
    ['builtin_file_write', { scope: 'temp', path: 'page.html', content: html }],
    ['builtin_file_copy', { from: { scope: 'temp', path: 'page.html' }, to: { path: path.join(projectRoot, 'page.html') } }],
    ['builtin_file_copy', { from: { path: path.join(projectRoot, 'page.html') }, to: { scope: 'temp', path: 'export.html' } }],
    ['builtin_file_slice', { scope: 'temp', path: 'export.html' }],
    ['builtin_file_copy', { from: { path: path.join(projectRoot, 'page.html') }, to: { path: externalPath }, overwrite: true }],
    ['builtin_file_copy', { from: { path: externalPath }, to: { path: path.join(projectRoot, 'import.html') } }],
  ];
  let executions = [], requestCount = 0;
  const failures = [];
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = ''; for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      const send = (delta, finish) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const definition = body.tools?.find(t => t.function.name === 'builtin_file_copy');
      if (definition) {
        assert.deepEqual(definition.function.parameters.required, ['from', 'to']);
        assert.equal(definition.function.parameters.properties.scope, undefined);
        assert.deepEqual(definition.function.parameters.properties.from.required, ['path']);
        assert.deepEqual(definition.function.parameters.properties.to.required, ['path']);
        assert.ok(++requestCount <= 7);
        const lastUser = body.messages.findLastIndex(m => m.role === 'user');
        executions = body.messages.slice(lastUser + 1).filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
        assert.ok(executions.every(result => result.ok), JSON.stringify(executions));
        const next = calls[executions.length];
        if (next) send({ tool_calls: [{ index: 0, id: `copy-${executions.length}`, type: 'function', function: { name: next[0], arguments: JSON.stringify(next[1]) } }] }, 'tool_calls');
        else send({ content: '临时 HTML 已保存到项目，回读校验完成。' }, 'stop');
      } else send({ content: 'Copy acceptance' }, 'stop');
      response.end('data: [DONE]\n\n');
    } catch (error) { failures.push(error.message); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', { id: 'copy-smoke', displayName: 'Copy acceptance', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'copy', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    const session = await api('/sessions', 'POST', { title: '临时文件复制验收', provider: 'copy-smoke', model: 'copy', projectID });
    await api(`/sessions/${session.id}`, 'PATCH', { activeMode: 'code', modeLease: 'session' });
    await js(`(async () => { const {router} = await import('/src/main.tsx'); await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']}); await router.navigate({to:'/',search:{session:${JSON.stringify(session.id)}}}); })()`);
    const submitted = await api(`/sessions/${session.id}/submit`, 'POST', { clientMessageID: 'copy-smoke', text: '将临时文件保存到项目，然后复制回临时区检查内容。' });
    const route = `/sessions/${session.id}/turns/${submitted.turnID}`;
    const approved = new Set();
    await waitFor(async () => {
      assert.deepEqual(failures, []);
      const pending = (await api(`/sessions/${session.id}/approvals`)).approvals;
      for (const approval of pending) {
        if (approved.has(approval.id)) continue;
        assert.equal(approval.payload.fileCopy.externalAccess, true, 'Only external copies may ask in Auto');
        assert.ok(approval.payload.fileCopy.from.path && approval.payload.fileCopy.to.path);
        await waitFor(() => js(`document.querySelector('[data-file-copy-approval]')?.innerText.includes(${JSON.stringify(approval.payload.fileCopy.to.path)})`), 'current copy approval details visible');
        await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        assert.ok(await js(`document.querySelector('[data-file-copy-approval]').innerText.includes('读取源路径')`));
        assert.ok(await js(`document.querySelector('[data-file-copy-approval]').innerText.includes('写入目标路径')`));
        if (approval.payload.fileCopy.to.external) {
          assert.ok(await js(`document.querySelector('[data-file-copy-approval]').innerText.includes('将替换已有目标')`));
          await screenshot('external-copy-approval');
        }
        approved.add(approval.id);
        await click('[data-approval-panel] [role="option"]');
      }
      return (await api(route)).status === 'completed';
    }, 'cross-scope copy completes');
    assert.equal(executions.length, 6);
    assert.equal(approved.size, 2, 'one approval for each external copy');
    assert.equal(executions[3].numberedContent, `1: ${html}`);
    assert.equal(executions[3].hasMore, false);
    assert.equal(fs.readFileSync(path.join(projectRoot, 'page.html'), 'utf8'), html);
    const turn = await api(route);
    assert.equal(turn.fileChanges.length, 2);
    assert.deepEqual(turn.fileChanges.map(c => c.path).sort(), ['import.html', 'page.html']);
    assert.equal(fs.readFileSync(externalPath, 'utf8'), html);
    assert.deepEqual((await api(`/projects/${projectID}`)).rootDirs, [projectRoot]);
    check('scope-free absolute endpoints; two external copies request one approval each without expanding the project');
    await waitFor(() => js(`document.body.innerText.includes('临时 HTML 已保存到项目')`), 'canonical copy response');
    await clickText('处理多个文件', 'summary');
    await waitFor(() => js(`document.body.innerText.includes('[temp] page.html → [project] page.html')`), 'cross-scope summary rendered');
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    await screenshot('cross-scope-file-copy');
    await api(`${route}/file-changes/undo`, 'POST', { expectedRevision: (await api(route)).fileChangeRevision });
    assert.equal(fs.existsSync(path.join(projectRoot, 'page.html')), false);
    assert.equal(fs.existsSync(path.join(projectRoot, 'import.html')), false);
    assert.equal(fs.readFileSync(externalPath, 'utf8'), html);
    await api(`${route}/file-changes/redo`, 'POST', { expectedRevision: (await api(route)).fileChangeRevision });
    assert.equal(fs.readFileSync(path.join(projectRoot, 'page.html'), 'utf8'), html);
    check('destination artifacts and scope summaries; API undo/redo restores only project destinations');
  } finally {
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
    fs.rmSync(externalRoot, { recursive: true, force: true });
  }
};
