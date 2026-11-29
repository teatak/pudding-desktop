const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

function install(home, repo) {
  const gate = path.join(home, 'rename-gate');
  const runtime = path.join(home, 'rename-runtime');
  const bin = path.join(runtime, 'language-servers');
  fs.mkdirSync(gate); fs.mkdirSync(bin, { recursive: true });
  const daemon = path.join(runtime, 'puddingd');
  fs.copyFileSync(process.env.PUDDING_DAEMON_BIN, daemon);
  fs.chmodSync(daemon, 0o755);
  process.env.PUDDING_DAEMON_BIN = daemon;
  const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
  const server = path.join(repo, 'bin/language-servers/typescript-language-server');
  assert.ok(fs.existsSync(server), 'build the bundled TypeScript language server first');
  fs.writeFileSync(path.join(bin, 'typescript-language-server'),
    `#!/bin/sh\nexec node ${quote(path.join(__dirname, 'fixtures/rename-delay-proxy.cjs'))} ${quote(server)} ${quote(gate)} "$@"\n`, { mode: 0o755 });
  process.env.PATH = bin + path.delimiter + process.env.PATH;
  return gate;
}

async function run({ api, js, waitFor, check, screenshot, home, projectID, projectRoot }) {
  const gate = path.join(home, 'rename-gate');
  const original = 'export function target(): number { return 1 }\n';
  const use = "import { target } from './main'\nexport const use = target()\n";
  const saved = 'export function manual(): number { return 2 }\n';
  fs.writeFileSync(path.join(projectRoot, 'package.json'), '{"private":true}');
  fs.writeFileSync(path.join(projectRoot, 'tsconfig.json'), '{"compilerOptions":{"strict":true},"include":["*.ts"]}');
  fs.writeFileSync(path.join(projectRoot, 'main.ts'), original);
  fs.writeFileSync(path.join(projectRoot, 'use.ts'), use);
  const results = {}, failures = [];
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = ''; for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (delta, finish_reason) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
      if (!body.tools?.some(t => t.function.name === 'builtin_code_rename')) send({ content: 'Rename conflict' }, 'stop');
      else {
        const user = body.messages.findLastIndex(m => m.role === 'user');
        const key = JSON.stringify(body.messages[user].content).includes('RETRY') ? 'retry' : 'conflict';
        const output = body.messages.slice(user + 1).filter(m => m.role === 'tool');
        if (output.length === 0) send({ tool_calls: [{ index: 0, id: 'rename-' + key, type: 'function', function: {
          name: 'builtin_code_rename', arguments: JSON.stringify({ scope: 'project', path: 'main.ts', line: 1, column: 17, new_name: 'renamedTarget' }),
        } }] }, 'tool_calls');
        else { results[key] = JSON.parse(output.at(-1).content); send({ content: 'B31_DONE_' + key }, 'stop'); }
      }
      response.end('data: [DONE]\n\n');
    } catch (error) { failures.push(error.message); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', { id: 'b31', displayName: 'B31', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'tools', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    const session = await api('/sessions', 'POST', { title: 'B31 rename recovery', provider: 'b31', model: 'tools', projectID });
    await api(`/sessions/${session.id}`, 'PATCH', { activeMode: 'code', modeLease: 'session' });
    await js(`import('/src/main.tsx').then(async ({router}) => {await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});await router.navigate({to:'/',search:{session:${JSON.stringify(session.id)}}});})`);
    const first = await api(`/sessions/${session.id}/submit`, 'POST', { clientMessageID: 'b31-conflict', text: 'B31_CONFLICT' });
    await waitFor(() => fs.existsSync(path.join(gate, 'computed.json')), 'real LSP has computed rename coordinates', 30000);
    const computed = JSON.parse(fs.readFileSync(path.join(gate, 'computed.json'), 'utf8'));
    assert.ok(computed.result && !computed.error, JSON.stringify(computed));
    fs.writeFileSync(path.join(projectRoot, 'main.ts'), saved);
    fs.writeFileSync(path.join(gate, 'release'), 'release old coordinates');
    const complete = id => waitFor(async () => { assert.deepEqual(failures, []); return (await api(`/sessions/${session.id}/turns/${id}`)).status === 'completed'; }, 'rename turn completes', 30000);
    await complete(first.turnID);
    assert.equal(results.conflict.ok, false); assert.equal(results.conflict.reason, 'rename_conflict');
    assert.equal(fs.readFileSync(path.join(projectRoot, 'main.ts'), 'utf8'), saved);
    assert.equal(fs.readFileSync(path.join(projectRoot, 'use.ts'), 'utf8'), use);
    assert.equal((await api(`/sessions/${session.id}/turns/${first.turnID}`)).fileChanges?.length || 0, 0);
    check('delayed real TypeScript rename preserves the later save and leaves every other file untouched');
    await waitFor(() => js(`document.body.innerText.includes('B31_DONE_conflict')`), 'conflict turn rendered');
    for (let i = 0; i < 3; i++) {
      await js(`document.querySelectorAll('.pudding-conversation details:not([open]) > summary').forEach(e => e.click())`);
      await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    }
    await waitFor(() => js(`document.body.innerText.includes('文件已变化，重命名已停止。已保留你的修改')`), 'friendly conflict shown');
    await screenshot('B31-conflict');
    check('the actual transcript explains the conflict and that saved changes were preserved');
    // A deliberate fresh request after reviewing the code can still rename normally.
    fs.writeFileSync(path.join(projectRoot, 'main.ts'), original);
    const retry = await api(`/sessions/${session.id}/submit`, 'POST', { clientMessageID: 'b31-retry', text: 'B31_RETRY' });
    await complete(retry.turnID);
    assert.equal(results.retry.ok, true, JSON.stringify(results.retry));
    assert.match(fs.readFileSync(path.join(projectRoot, 'main.ts'), 'utf8'), /function renamedTarget/);
    assert.match(fs.readFileSync(path.join(projectRoot, 'use.ts'), 'utf8'), /renamedTarget\(\)/);
    assert.equal((await api(`/sessions/${session.id}/turns/${retry.turnID}`)).fileChanges.length, 2);
    check('a reviewed fresh retry renames both definition and reference and records the complete turn changes');
    await api(`/sessions/${session.id}/turns/${retry.turnID}/file-changes/undo`, 'POST', { expectedRevision: (await api(`/sessions/${session.id}/turns/${retry.turnID}`)).fileChangeRevision });
    assert.equal(fs.readFileSync(path.join(projectRoot, 'main.ts'), 'utf8'), original);
    assert.equal(fs.readFileSync(path.join(projectRoot, 'use.ts'), 'utf8'), use);
    check('normal semantic rename remains reversible as one whole turn');
  } finally { provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve)); }
}
module.exports = { install, run };
