// Exercise the displayed scopes against real session updates and capability
// approvals. All folders and provider responses belong to this smoke fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

module.exports = async ({ api, js, waitFor, click, clickText, check, screenshot, home, projectID }) => {
  const extra = path.join(home, 'permission-scope-folder');
  fs.mkdirSync(extra);
  const failures = [];
  let calls = 0;
  let firstReadComplete = false;
  const finishFirstTurn = Promise.withResolvers();
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (delta, finish) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      const results = body.messages.slice(body.messages.findLastIndex(message => message.role === 'user') + 1).filter(message => message.role === 'tool');
      for (const result of results.filter(message => message.tool_call_id.startsWith('list-'))) {
        assert.equal(JSON.parse(result.content).ok, true, result.content);
      }
      if (results.length >= 3 && calls === 3) {
        firstReadComplete = true;
        await finishFirstTurn.promise;
      }
      if (!body.tools?.length || results.length >= 3) send({ content: '权限范围验收完成' }, 'stop');
      else {
        assert.ok(++calls <= 12, 'bounded fixture calls');
        const name = results.length ? 'builtin_file_list' : 'builtin_request_capability';
        const args = results.length ? { scope: 'project', path: extra } : { targetMode: 'code', reason: '读取测试目录', projectDirs: [extra] };
        send({ tool_calls: [{ index: 0, id: `${results.length ? 'list' : 'capability'}-${calls}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, 'tool_calls');
      }
      response.end('data: [DONE]\n\n');
    } catch (error) { failures.push(error.message); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', { id: 'permission-scopes', displayName: 'Permission scopes', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'scopes', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    const create = title => api('/sessions', 'POST', { title, projectID, provider: 'permission-scopes', model: 'scopes' });
    const first = await create('权限范围 A'), second = await create('权限范围 B');
    assert.deepEqual([first.approvalMode, second.approvalMode], ['auto', 'auto']);
    const navigate = async id => {
      await js(`(async () => { const {router} = await import('/src/main.tsx'); await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']}); await router.navigate({to:'/',search:{session:${JSON.stringify(id)}}}); })()`);
      await waitFor(() => js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${id}"] textarea'))`), 'scope conversation');
    };
    const locale = value => js(`import('/src/i18n/index.ts').then(module => module.setLocale(${JSON.stringify(value)}))`);
    const capture = async (name, selector) => {
      await waitFor(() => js(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); return element && getComputedStyle(element).opacity === '1' && element.getAnimations({subtree:true}).every(animation => animation.playState !== 'running'); })()`), 'permission surface animation settles');
      await screenshot(name);
    };
    const languages = [
      { id: 'zh-CN', full: '完全访问', sandbox: '命令绕过沙箱', exception: '首次访问应用', copy: '复制涉及授权目录外的路径', scope: '当前对话', turn: '本轮剩余过程', next: '下一轮恢复原模式', persisted: '重启后仍保留', count: '0 项命令授权', temporary: '目录授权仅本轮有效', kept: '已保存的目录和应用授权保留', lifetime: '本会话允许的目录会在重启后保留' },
      { id: 'zh-TW', full: '完全存取', sandbox: '命令繞過沙箱', exception: '首次存取應用程式', copy: '複製涉及授權目錄外的路徑', scope: '目前對話', turn: '本輪剩餘過程', next: '下一輪恢復原模式', persisted: '重新啟動後仍保留', count: '0 項命令授權', temporary: '目錄授權僅本輪有效', kept: '已儲存的目錄和應用程式授權會保留', lifetime: '本對話允許的目錄會在重新啟動後保留' },
      { id: 'en', full: 'Full access', sandbox: 'commands bypass the sandbox', exception: 'First access to an app', copy: 'copies involving paths outside authorized folders', scope: 'this conversation', turn: 'rest of this turn', next: 'next turn returns', persisted: 'after restart', count: '0 remembered command permissions', temporary: 'Folder access lasts for this turn', kept: 'Saved folders and app permissions are kept', lifetime: 'folder access is saved across restarts' },
    ];
    await navigate(first.id);
    for (const language of languages) {
      await locale(language.id);
      await click('.pudding-composer-approval-control');
      await waitFor(() => js(`Boolean(document.querySelector('[role="radiogroup"][aria-description]'))`), 'approval modes and accessible scope');
      const scope = await js(`document.querySelector('[role="radiogroup"]').getAttribute('aria-description')`);
      assert.ok(scope.includes(language.scope), scope);
      const full = await js(`document.querySelector('[role="radio"][aria-label=${JSON.stringify(language.full)}]')?.textContent`);
      for (const snippet of [language.sandbox, language.exception, language.copy]) assert.ok(full?.includes(snippet), `${language.id}: ${full}`);
      await capture(`project-approval-${language.id}`, '[role="radiogroup"]');
      if (language.id === 'zh-CN') {
        await click('[role="radiogroup"] button[aria-haspopup="dialog"]');
        await waitFor(() => js(`(() => {
          const toggle = document.querySelector('[role="dialog"] [role="switch"]');
          if (!toggle) return false;
          const r = toggle.getBoundingClientRect();
          return toggle.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        })()`), 'AI approval switch is visible and reachable after clicking the arrow');
        check('AI approval settings open beside the approval mode');
      }
      await click('[role="radio"][aria-checked="true"]');
    }
    await locale('zh-CN');
    await click('.pudding-composer-approval-control');
    await click('[role="radio"][aria-label="完全访问"]');
    await waitFor(async () => (await api(`/sessions/${first.id}`)).approvalMode === 'full', 'first conversation policy saved');
    await navigate(second.id);
    await waitFor(() => js(`document.querySelector('.pudding-composer-approval-control')?.textContent.includes('替我审批')`), 'second conversation starts in Auto');
    await click('.pudding-composer-approval-control');
    await click('[role="radio"][aria-label="请求批准"]');
    await waitFor(async () => (await api(`/sessions/${second.id}`)).approvalMode === 'ask', 'second conversation policy saved');
    await navigate(first.id);
    await waitFor(() => js("document.querySelector('.pudding-composer-approval-control')?.textContent.includes('完全访问')"), 'first conversation retains Full');
    check('two conversations in the same project keep independent approval modes');

    // Project conversations start in Code; explicitly seed Chat to exercise a
    // temporary capability upgrade rather than only an extra-directory grant.
    await api(`/sessions/${first.id}`, 'PATCH', { activeMode: 'chat', modeLease: 'none' });
    await js(`import('/src/main.tsx').then(({router}) => router.options.context.queryClient.invalidateQueries({queryKey:['session',${JSON.stringify(first.id)}]}))`);
    await navigate(first.id);
    assert.equal((await api(`/sessions/${first.id}`)).activeMode, 'chat');
    const submit = id => api(`/sessions/${first.id}/submit`, 'POST', { clientMessageID: `scopes-${id}`, text: '读取测试目录两次' });
    const completed = turn => waitFor(async () => {
      assert.deepEqual(failures, []);
      return (await api(`/sessions/${first.id}/turns/${turn.turnID}`)).status === 'completed';
    }, 'capability turn completes');
    const turn = await submit('turn');
    await waitFor(() => js(`Boolean(document.querySelector('[data-approval-panel] [role="option"]'))`), 'capability approval');
    for (const language of languages) {
      await locale(language.id);
      await waitFor(() => js(`document.querySelector('[data-approval-panel]')?.textContent.includes(${JSON.stringify(language.turn)})`), 'translated capability approval');
      const text = await js(`document.querySelector('[data-approval-panel]').textContent`);
      for (const snippet of [language.turn, language.next, language.persisted, language.lifetime]) assert.ok(text.includes(snippet), `${language.id}: ${text}`);
      await capture(`capability-scope-${language.id}`, '[data-approval-panel]');
    }
    await locale('zh-CN');
    await click('[data-approval-panel] [role="option"]:first-child');
    await waitFor(() => firstReadComplete, 'both reads succeeded during the live turn');
    assert.deepEqual((await api(`/sessions/${first.id}/command-approvals`)).projectDirs, [extra]);
    const row = `[data-sidebar="menu-item"]:has([data-session-item-id="${first.id}"])`;
    await js(`document.querySelector(${JSON.stringify(row)}).scrollIntoView({block:'nearest'})`);
    await click(`${row} button[aria-label="操作"]`);
    await clickText('临时授权', '[role="menuitem"]');
    for (const language of languages) {
      await locale(language.id);
      await waitFor(() => js(`document.querySelector('[data-command-approvals]')?.textContent.includes(${JSON.stringify(language.count)})`), 'translated command count');
      const text = await js(`document.querySelector('[data-command-approvals]').textContent`);
      for (const snippet of [extra, language.count, language.temporary, language.kept]) assert.ok(text.includes(snippet), `${language.id}: ${text}`);
      await capture(`directory-only-permissions-${language.id}`, '[data-command-approvals]');
    }
    await locale('zh-CN');
    await clickText('撤销临时目录和命令授权');
    await waitFor(() => js(`!document.querySelector('[data-temporary-directory-grants]')`), 'temporary directory revoked');
    assert.deepEqual((await api(`/sessions/${first.id}/command-approvals`)).projectDirs, []);
    assert.equal((await api(`/sessions/${first.id}`)).activeMode, 'chat');
    check('directory-only access displays zero command permissions; revocation removes folders while preserving the conversation mode');
    await click('[data-command-approvals] [data-slot="dialog-close"]');
    finishFirstTurn.resolve();
    await completed(turn);
    assert.equal((await api(`/sessions/${first.id}`)).activeMode, 'chat');
    assert.deepEqual((await api(`/sessions/${first.id}/command-approvals`)).projectDirs, []);
    const remembered = await submit('session');
    await waitFor(() => js(`Boolean(document.querySelector('[data-approval-panel] [role="option"]'))`), 'next turn needs fresh capability approval');
    await click('[data-approval-panel] [role="option"]:nth-child(2)');
    await completed(remembered);
    assert.equal((await api(`/sessions/${first.id}`)).activeMode, 'code');
    const status = await api(`/sessions/${first.id}/command-approvals`);
    assert.deepEqual(status.projectDirs, []);
    assert.deepEqual((await api(`/sessions/${first.id}/directories`)).rootDirs, [extra]);
    assert.equal(status.grantCount, 0);
    check('turn capability covers two later calls but expires next turn; remembered capability keeps the session mode and folder access');

    assert.deepEqual(failures, []);
  } finally {
    finishFirstTurn.resolve();
    await js(`import('/src/i18n/index.ts').then(module => module.setLocale('zh-CN'))`).catch(() => {});
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
  }
};
