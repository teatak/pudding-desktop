// Real bundled LSPs, project APIs, editor input and local Git; disposable data only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

module.exports = async ({api, apiBase, token, js, waitFor, click, clickElement, clickText, input, check, screenshot, window, runFile, reportDir, projectID, projectRoot, sessionID}) => {
  await require('./windows-chrome.cjs')({js, waitFor, click, check, screenshot, window, sessionID});
  const endpoint = `/sessions/${sessionID}/project`;
  const rootID = (await api(`${endpoint}/tree`)).roots[0].id;
  const query = relativePath => new URLSearchParams({rootID, path: relativePath}).toString();
  const expectStatus = async (route, method, body, status) => {
    const response = await fetch(`${apiBase}${route}`, {method, headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
    const text = await response.text();
    assert.equal(response.status, status, `${method} ${route}: ${text}`);
  };
  const create = (parentPath, name, type) => api(`${endpoint}/entries`, 'POST', {rootID, parentPath, name, type});
  await create('.', '中文 空格', 'dir');
  const file = await create('中文 空格', '草稿.ts', 'file');
  const before = await api(`${endpoint}/file?${query(file.path)}`);
  const saved = await api(`${endpoint}/file`, 'PUT', {rootID, path: file.path, content: 'export const initial = 1;\n', expectedRevision: before.revision});
  assert.notEqual(saved.revision, before.revision);
  await expectStatus(`${endpoint}/file`, 'PUT', {rootID, path: file.path, content: 'stale', expectedRevision: before.revision}, 409);
  const renamed = await api(`${endpoint}/entries`, 'PATCH', {rootID, path: file.path, name: '源码.ts'});
  const copied = await api(`${endpoint}/entries/copy`, 'POST', {sourceRootID: rootID, sourcePath: renamed.path, targetRootID: rootID, targetParentPath: '中文 空格', name: '副本.ts'});
  await create('中文 空格', '移动目录', 'dir');
  const moved = await api(`${endpoint}/entries/move`, 'POST', {sourceRootID: rootID, sourcePath: copied.path, targetRootID: rootID, targetParentPath: '中文 空格/移动目录'});
  assert.equal(moved.path, '中文 空格/移动目录/副本.ts');
  assert.equal(fs.readFileSync(path.join(projectRoot, moved.path), 'utf8'), saved.content);
  await expectStatus(`${endpoint}/file?${query('../outside.txt')}`, 'GET', null, 403);
  const otherRoot = path.join(path.dirname(projectRoot), 'other-project');
  fs.mkdirSync(otherRoot);
  const otherProject = await api('/projects', 'POST', {name: 'Windows boundary', rootDirs: [otherRoot]});
  const other = await api('/sessions', 'POST', {title: 'Windows boundary', provider: 'mock', model: 'mock', projectID: otherProject.id});
  await expectStatus(`/sessions/${other.id}/project/file?${query(renamed.path)}`, 'GET', null, 400);
  check('Chinese/spaced paths create/save/rename/copy/move; stale revision, traversal and foreign root rejected');

  // Two language roots with Chinese path segments exercise real Windows file URIs.
  fs.mkdirSync(path.join(projectRoot, 'go 项目'));
  fs.writeFileSync(path.join(projectRoot, 'go 项目/go.mod'), 'module example.com/windows\n\ngo 1.25\n');
  fs.writeFileSync(path.join(projectRoot, 'go 项目/main.go'), 'package demo\n\nfunc Target() {}\n\nfunc Use() { Target() }\n\nfunc Broken() { Missing() }\n');
  fs.mkdirSync(path.join(projectRoot, 'ts 项目'));
  fs.writeFileSync(path.join(projectRoot, 'ts 项目/tsconfig.json'), '{"compilerOptions":{"strict":true},"include":["*.ts"]}');
  fs.writeFileSync(path.join(projectRoot, 'ts 项目/main.ts'), 'export function target(): number { return 1 }\nexport const use = target()\nexport const broken: string = 1\n');
  const calls = [];
  for (const language of ['go', 'typescript']) {
    const source = language === 'go' ? 'go 项目/main.go' : 'ts 项目/main.ts';
    const position = {scope: 'project', path: source, line: language === 'go' ? 5 : 2, column: language === 'go' ? 14 : 20};
    calls.push(
      {name: 'builtin_code_symbols', args: {scope: 'project', path: path.posix.dirname(source), language, query: language === 'go' ? 'Target' : 'target'}, count: 'resultCount'},
      {name: 'builtin_code_definition', args: position, count: 'locationCount'},
      {name: 'builtin_code_references', args: position, count: 'locationCount'},
      {name: 'builtin_code_diagnostics', args: {scope: 'project', paths: [source], severity: ['error']}, count: 'diagnosticCount'},
    );
  }
  const toolResults = new Map(), fixtureErrors = [];
  let toolRequests = 0;
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      const send = (delta, finish) => response.write(`data: ${JSON.stringify({choices: [{index: 0, delta, finish_reason: finish}]})}\n\n`);
      response.writeHead(200, {'Content-Type': 'text/event-stream'});
      if (body.tools?.some(t => t.function.name === 'builtin_code_symbols')) {
        const results = body.messages.filter(m => m.role === 'tool');
        if (results.length) {
          for (const result of results) toolResults.set(result.tool_call_id, JSON.parse(result.content));
          send({content: 'WINDOWS_LSP_OK'}, 'stop');
        } else {
          assert.equal(++toolRequests, 1, 'one bounded semantic tool batch');
          send({tool_calls: calls.map((call, index) => ({index, id: `semantic-${index}`, type: 'function', function: {name: call.name, arguments: JSON.stringify(call.args)}}))}, 'tool_calls');
        }
      } else send({content: 'Windows project'}, 'stop');
      response.end('data: [DONE]\n\n');
    } catch (error) { fixtureErrors.push(error.message); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', {id: 'windows-project', displayName: 'Windows project', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{id: 'windows', contextWindow: 64000, capabilities: {tools: true}, limits: {maxOutputTokens: 4096}}]});
    await api(`/sessions/${sessionID}`, 'PATCH', {provider: 'windows-project', model: 'windows', activeMode: 'code', modeLease: 'session'});
    const submitted = await api(`/sessions/${sessionID}/submit`, 'POST', {clientMessageID: 'windows-project-lsp', parts: [{type: 'text', text: 'Windows real bundled language services'}]});
    await waitFor(async () => {
      assert.deepEqual(fixtureErrors, []);
      return (await api(`/sessions/${sessionID}/turns/${submitted.turnID}`)).status === 'completed';
    }, 'real Go and TypeScript semantic tools complete', 90_000);
    fs.writeFileSync(path.join(reportDir, 'language-results.json'), JSON.stringify(Object.fromEntries(toolResults), null, 2));
    for (const [index, call] of calls.entries()) {
      const result = toolResults.get(`semantic-${index}`);
      assert.ok(result?.ok && result[call.count] >= 1, `${call.name}: ${JSON.stringify(result)}`);
      assert.equal(result.language, index < 4 ? 'go' : 'typescript');
    }
    check('bundled gopls and TypeScript server: symbols, definitions, references and diagnostics via real daemon turn');
  } finally {
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
  }

  await api(`${endpoint}/git/init`, 'POST', {rootID});
  for (const [key, value] of [['core.autocrlf', 'false'], ['user.name', 'Windows smoke'], ['user.email', 'windows@example.test']]) await runFile('git', ['-C', projectRoot, 'config', '--local', key, value]);
  await api(`${endpoint}/git/commit`, 'POST', {rootID, message: 'Windows fixture baseline', stageAll: true});
  const status = () => api(`${endpoint}/git/status?${new URLSearchParams({rootID})}`);
  assert.equal((await status()).clean, true);
  await js(`(async () => {
    const {router} = await import('/src/main.tsx');
    await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});
    await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});
    await router.navigate({to:'/',search:{session:${JSON.stringify(sessionID)}}});
    const {requestProjectFileReveal} = await import('/src/state/projectRevealStore.ts');
    requestProjectFileReveal({sessionID:${JSON.stringify(sessionID)},rootPath:${JSON.stringify(projectRoot)},relativePath:${JSON.stringify(renamed.path)}});
  })()`);
  const editorStarted = Date.now();
  try {
    // Each source smoke has a cold Vite cache; the Windows VM can still be
    // compiling Monaco after the shared 15-second UI wait has elapsed.
    await waitFor(() => js("Boolean(document.querySelector('[data-project-workspace] .monaco-editor textarea'))"), 'Windows Monaco editor', 60_000);
  } catch (error) {
    fs.writeFileSync(path.join(reportDir, 'editor-loading.json'), JSON.stringify(await js("({content:document.querySelector('[data-project-workspace]')?.innerText,resources:performance.getEntriesByType('resource').filter(e=>/ProjectEditor|monaco|editor.worker/.test(e.name)).map(e=>({name:e.name,start:e.startTime,duration:e.duration,responseEnd:e.responseEnd}))})"), null, 2));
    throw error;
  }
  console.log(`[windows-project] cold Monaco ready in ${Date.now() - editorStarted} ms`);
  await clickElement("document.querySelector('[data-project-workspace] .monaco-editor .view-lines')");
  window.webContents.sendInputEvent({type: 'keyDown', keyCode: 'Home', modifiers: ['control']});
  window.webContents.sendInputEvent({type: 'keyUp', keyCode: 'Home', modifiers: ['control']});
  await window.webContents.insertText('// WINDOWS_EDITOR_SAVE_OK 中文\n');
  await waitFor(() => js("document.querySelector('[data-project-workspace] .view-lines')?.textContent.includes('WINDOWS_EDITOR_SAVE_OK')"), 'native editor input');
  assert.equal(fs.readFileSync(path.join(projectRoot, renamed.path), 'utf8'), saved.content, 'editor draft is not disk state');
  window.webContents.sendInputEvent({type: 'keyDown', keyCode: 'S', modifiers: ['control']});
  window.webContents.sendInputEvent({type: 'keyUp', keyCode: 'S', modifiers: ['control']});
  await waitFor(() => fs.readFileSync(path.join(projectRoot, renamed.path), 'utf8').includes('WINDOWS_EDITOR_SAVE_OK'), 'Ctrl+S saves correct Chinese Windows path');
  check('real Monaco input and Windows Ctrl+S save the correct Chinese file');
  // Observe the existing UI subscription, so a five-second Git status poll
  // cannot make a missing native watcher look like a passing watcher check.
  await js(`(() => {
    window.__windowsProjectWatchSeen = false;
    window.__windowsProjectWatchOff = window.puddingElectronProjectFiles.onChanged(change => {
      if (change.changedPath === ${JSON.stringify(path.join(projectRoot, 'watcher 新文件.txt'))}) window.__windowsProjectWatchSeen = true;
    });
  })()`);
  try {
    fs.writeFileSync(path.join(projectRoot, 'watcher 新文件.txt'), 'WINDOWS_WATCHER_OK\n');
    await waitFor(() => js('window.__windowsProjectWatchSeen === true'), 'real native directory watcher reports the Chinese file');
  } finally {
    await js('window.__windowsProjectWatchOff(); delete window.__windowsProjectWatchOff; delete window.__windowsProjectWatchSeen;');
  }
  await click('[data-project-workspace] nav button[aria-label="源代码管理"]');
  await waitFor(() => js("document.querySelector('[data-project-git-list]')?.innerText.includes('watcher 新文件.txt')"), 'native watcher refreshes Git UI');
  await clickElement("Array.from(document.querySelectorAll('[data-project-git-list] [class~=\"group/git-file\"] button')).find(el => el.textContent.includes('源码.ts'))");
  await waitFor(() => js("document.querySelector('[data-project-workspace] .monaco-diff-editor')?.innerText.includes('WINDOWS_EDITOR_SAVE_OK')"), 'real Git diff viewer shows the saved change');
  await click('[data-project-git-list] button[aria-label="暂存全部更改"]');
  await waitFor(async () => (await status()).stagedCount === 2, 'UI stages both tracked and untracked changes');
  await click('[data-project-git-list] button[aria-label="取消暂存全部更改"]');
  await waitFor(async () => (await status()).stagedCount === 0, 'UI unstages changes');
  await click('[data-project-git-list] button[aria-label="暂存全部更改"]');
  await waitFor(async () => (await status()).stagedCount === 2, 'UI stages again');
  const diff = await api(`${endpoint}/git/diff?${new URLSearchParams({rootID, path: renamed.path, staged: 'true'})}`);
  assert.match(diff.newContent, /WINDOWS_EDITOR_SAVE_OK/);
  await input('[data-project-git-list] [aria-label="提交信息"]', 'Windows 中文源码提交');
  await screenshot('windows-project-git');
  await clickText('提交', '[data-project-git-list] button');
  await waitFor(async () => (await status()).clean, 'UI commits local staged changes');
  assert.equal((await runFile('git', ['-C', projectRoot, 'log', '-1', '--format=%s'])).stdout.trim(), 'Windows 中文源码提交');
  assert.equal((await runFile('git', ['-C', projectRoot, 'show', `HEAD:${renamed.path}`])).stdout, fs.readFileSync(path.join(projectRoot, renamed.path), 'utf8'));
  check('native watcher, real diff, UI stage/unstage/local commit and Chinese Git paths');
};
