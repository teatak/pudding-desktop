// Real provider -> engine -> sandbox -> transcript, with disposable project data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');

module.exports = async ({ api, js, waitFor, check, screenshot, projectID, projectRoot }) => {
  execFileSync('git', ['init', '--quiet', projectRoot]);
  fs.writeFileSync(path.join(projectRoot, 'probe.c'), 'int main(void) { return 0; }\n');
  const lines = Array.from({ length: 60 }, (_, index) => `line-${index + 1}`);
  lines[19] = lines[49] = 'old';
  const original = lines.join('\n') + '\n';
  const target = path.join(projectRoot, 'feedback.txt');
  fs.writeFileSync(target, original);
  const command = text => ['builtin_command_run', { scope: 'project', command: text }];
  const patch = hunks => ['builtin_file_patch', { scope: 'project', files: [{ path: 'feedback.txt', action: 'edit', hunks }] }];
  const calls = [
    command('git status --short'),
    command('clang probe.c -o probe && ./probe'),
    command('npm --version'),
    patch([{ start_line: 1, old_lines: ['old'], new_lines: ['new'] }]),
    ['builtin_file_slice', { scope: 'project', path: 'feedback.txt', start: 1, end: 22, order: 'natural' }],
    patch([{ start_line: 1, old_lines: [], new_lines: ['inserted'] }, { start_line: 20, old_lines: ['old'], new_lines: ['changed', 'extra'] }]),
    command('pnpm store path'),
  ];
  const failures = [];
  let results = [], count = 0;
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (delta, finish) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      if (!body.tools?.some(tool => tool.function.name === 'builtin_command_run')) {
        send({ content: 'Code tool feedback' }, 'stop');
      } else {
        const lastUser = body.messages.findLastIndex(message => message.role === 'user');
        results = body.messages.slice(lastUser + 1).filter(message => message.role === 'tool').map(message => JSON.parse(message.content));
        if (results.length === 4) assert.equal(fs.readFileSync(target, 'utf8'), original, 'recovery must not apply a candidate');
        if (results.length < calls.length) {
          assert.ok(++count <= calls.length, 'bounded tool sequence');
          const [name, args] = calls[results.length];
          send({ tool_calls: [{ index: 0, id: `feedback-${count}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, 'tool_calls');
        } else send({ content: '工具链和补丁反馈验收完成' }, 'stop');
      }
      response.end('data: [DONE]\n\n');
    } catch (error) { failures.push(error.message); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', { id: 'code-feedback', displayName: 'Code feedback', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'tools', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    const session = await api('/sessions', 'POST', { title: '工具链与补丁反馈验收', provider: 'code-feedback', model: 'tools', projectID });
    await api(`/sessions/${session.id}`, 'PATCH', { activeMode: 'code', modeLease: 'session' });
    await js(`(async () => { const {router} = await import('/src/main.tsx'); await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']}); await router.navigate({to:'/',search:{session:${JSON.stringify(session.id)}}}); })()`);
    await waitFor(() => js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${session.id}"] textarea'))`), 'feedback composer');
    const turn = await api(`/sessions/${session.id}/submit`, 'POST', { clientMessageID: 'code-feedback', text: '工具链和补丁反馈验收' });
    await waitFor(async () => {
      assert.deepEqual(failures, []);
      assert.equal((await api(`/sessions/${session.id}/approvals`)).approvals.length, 0, 'no permission extension');
      return (await api(`/sessions/${session.id}/turns/${turn.turnID}`)).status === 'completed';
    }, 'feedback turn completes', 60_000);
    assert.equal(results.length, calls.length);
    for (const result of results.slice(0, 3)) {
      assert.equal(result.execution, 'sandbox');
      assert.equal(result.exitCode, 0, JSON.stringify(result));
      assert.doesNotMatch(result.stderr, /xcrun_db|operation not permitted|unknown architecture|malformed file|Unknown env config/i);
    }
    const recovery = results[3].recovery;
    assert.equal(results[3].ok, false);
    assert.deepEqual(recovery.candidates.map(candidate => candidate.startLine), [20, 50]);
    for (const candidate of recovery.candidates) {
      assert.equal(candidate.context[2].line, candidate.startLine);
      assert.equal(candidate.context[2].text, 'old');
    }
    assert.equal(recovery.candidateStartLines, undefined);
    assert.equal(results[4].ok, true);
    assert.match(results[4].numberedContent, /20: old/);
    assert.equal(results[5].ok, true);
    assert.deepEqual(results[5].files[0].lineRanges, [{ startLine: 1, lineCount: 1 }, { startLine: 21, lineCount: 2 }]);
    assert.equal(results[6].execution, 'sandbox');
    assert.equal(results[6].exitCode, 0, JSON.stringify(results[6]));
    assert.doesNotMatch(results[6].stderr, /MODULE_NOT_FOUND|Cannot find module|operation not permitted|sandbox: deny|Unknown env config/i);
    assert.match(results[6].stdout, /runtime\/command-sandbox\/[^/]+\/node\/pnpm-home\/store\//);
    const expected = [...lines]; expected.splice(19, 1, 'changed', 'extra'); expected.unshift('inserted');
    assert.equal(fs.readFileSync(target, 'utf8'), expected.join('\n') + '\n');
    assert.deepEqual((await api(`/projects/${projectID}`)).rootDirs, [projectRoot]);
    check('default Git/Clang and npm complete in the real sandbox without toolchain/config noise');
    check('cold Corepack launches bundled pnpm and keeps its store inside the private sandbox');
    check('candidate context reaches the model; explicit correction returns post-patch ranges; failed batch stays untouched');
    await waitFor(() => js(`document.body.innerText.includes('工具链和补丁反馈验收完成')`), 'canonical feedback response');
    await screenshot('code-tools-feedback');
  } finally {
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
  }
};
