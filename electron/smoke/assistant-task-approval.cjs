const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, click, input, check, screenshot, window }) => {
  window.setContentSize(1280, 900);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'puddy-dispatch-project-'));
  let nextCall, callNumber = 0, workerRequests = 0;
  const failures = [];
  const provider = http.createServer(async (req, res) => {
    try {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      const system = body.messages.filter(m => ['system', 'developer'].includes(m.role)).map(m => m.content).join('\n');
      let delta = { content: 'Task receipt processed.' }, finish = 'stop';
      if (system.includes('## Personal Assistant Profile')) {
        assert.ok(system.includes('prefer available subsessions'));
        if (nextCall) {
          const call = nextCall; nextCall = undefined;
          assert.ok(body.tools.some(t => t.function.name === call.name));
          delta = { tool_calls: [{ index: 0, id: `dispatch-${++callNumber}`, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } }] };
          finish = 'tool_calls';
        }
      } else {
        workerRequests++;
        assert.ok(!body.tools?.some(t => t.function.name.startsWith('builtin_assistant_')));
        delta = { content: 'PROJECT_WORK_VERIFIED' };
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`);
    } catch (err) { failures.push(err.message); res.destroy(err); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', { id: 'dispatch-approval-fixture', displayName: 'Dispatch fixture', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'fixture', capabilities: { tools: true }, contextWindow: 64000, limits: { maxOutputTokens: 2048 } }] });
    const project = await api('/projects', 'POST', { name: '项目审批验收', rootDirs: [root] });
    const opened = await api('/assistant/open', 'POST', { locale: 'zh-CN', provider: 'dispatch-approval-fixture', model: 'fixture', appearance: await js("import('/src/lib/assistantAppearance.ts').then(m=>m.DEFAULT_ASSISTANT_APPEARANCE)") });
    const sid = opened.assistant.sessionID;
    const navigate = () => js("import('/src/main.tsx').then(async({router})=>{await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{view:'assistant'}})})");
    await js("import('/src/i18n/index.ts').then(m=>m.setLocale('zh-CN'))");
    await navigate();
    const composer = '[data-assistant-page] [data-composer-text-input]';
    const approvals = () => api(`/sessions/${sid}/approvals`);
    const tasks = () => api(`/sessions/${sid}/assistant-tasks`);
    const waitIdle = () => waitFor(async () => { assert.deepEqual(failures, []); return !(await api(`/sessions/${sid}`)).running; }, 'assistant idle');
    const dispatch = async (call, text, approvalRequired = true) => {
      await waitIdle(); nextCall = call;
      await waitFor(() => js(`!!document.querySelector('${composer}')`), 'assistant composer ready');
      await input(composer, text);
      await click('[data-assistant-page] button[type=submit]');
      if (!approvalRequired) return;
      await waitFor(async () => { assert.deepEqual(failures, []); return (await approvals()).approvals.length === 1; }, 'dispatch approval owned by assistant');
      await waitFor(() => js("!!document.querySelector('[data-assistant-page] [data-assistant-task-approval]')"), 'dispatch details shown in assistant');
      return (await approvals()).approvals[0];
    };
    const decide = async approve => {
      const point = await js(`(()=>{const options=[...document.querySelectorAll('[data-assistant-page] [data-approval-panel] [role=option]')];const r=options[${approve ? '0' : 'options.length-1'}].getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      const zoom = window.webContents.getZoomFactor();
      for (const type of ['mouseDown', 'mouseUp']) window.webContents.sendInputEvent({ type, button: 'left', clickCount: 1, x: Math.round(point.x*zoom), y: Math.round(point.y*zoom) });
      await waitFor(async () => (await approvals()).approvals.length === 0, 'approval resolved');
      await waitFor(() => js("!document.querySelector('[data-assistant-task-approval]')"), 'approval card removed');
    };
    const waitWork = async (expected, sessionID) => {
      await waitFor(async () => {
        assert.deepEqual(failures, []);
        const all = (await tasks()).tasks;
        const task = sessionID ? all.find(t => t.sessionID === sessionID) : all[0];
        return workerRequests === expected && task?.resultCollected && task.status === 'completed';
      }, 'work completes and reports');
      await waitIdle();
      assert.equal((await approvals()).approvals.length, 0);
    };
    const taskPrompt = '检查项目现有实现并给出结果。\n仅完成本次任务，保留无关文件。';
    await dispatch({ name: 'builtin_assistant_task_dispatch', args: { title: '小布新建工作', prompt: taskPrompt, project_id: project.id } }, '新建一个项目工作会话', false);
    await waitWork(1);
    const created = (await tasks()).tasks[0];
    const createdWorker = await api(`/sessions/${created.sessionID}`);
    assert.equal(createdWorker.activeMode, 'code');
    await dispatch({ name: 'builtin_assistant_task_send', args: { task_id: created.taskID, prompt: '继续刚才新建的任务' } }, '继续自己的工作', false);
    await waitWork(2, created.sessionID);
    check('new project work and follow-up to assistant-created work execute without dispatch approval');

    const worker = await api('/sessions', 'POST', { approvalMode: 'full', title: '已有项目会话', provider: 'dispatch-approval-fixture', model: 'fixture', projectID: project.id });
    assert.equal(worker.approvalMode, 'full');
    const call = { name: 'builtin_assistant_task_dispatch', args: { title: '项目工作验收', prompt: taskPrompt, session_id: worker.id } };
    const pending = await dispatch(call, '请调用已有项目会话执行任务');
    assert.equal(pending.sessionID, sid);
    assert.equal(pending.payload.projectID, project.id);
    assert.equal(pending.payload.targetSessionID, worker.id);
    assert.equal(pending.payload.taskPrompt, taskPrompt);
    assert.equal((await tasks()).tasks.length, 1);
    assert.equal(workerRequests, 2);
    window.webContents.reload();
    await waitFor(() => js("document.querySelector('[data-assistant-task-approval]')?.textContent.includes('项目审批验收')"), 'pending approval survives renderer reload');
    assert.equal(await js("document.querySelectorAll('[data-approval-panel] [role=option]').length"), 2, 'only one-call approval and rejection are offered');
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    await screenshot('assistant-existing-dispatch-approval');
    await decide(false); await waitIdle();
    assert.equal((await tasks()).tasks.length, 1);
    assert.equal(workerRequests, 2);
    check('existing user-created project conversation waits in assistant even under Full Access; reload restores approval; rejection starts no work');

    await dispatch(call, '现在可以派发到已有项目会话');
    await decide(true);
    await waitWork(3, worker.id);
    const assigned = (await tasks()).tasks.find(t => t.sessionID === worker.id);
    const follow = await dispatch({ name: 'builtin_assistant_task_send', args: { task_id: assigned.taskID, prompt: '再验证一次刚才的结果' } }, '继续这个已有会话的任务');
    assert.equal(follow.payload.targetSessionID, worker.id);
    assert.equal(workerRequests, 3, 'previous assignment does not change who created the conversation');
    await js("import('/src/theme/theme.ts').then(m=>m.setTheme('dark'))");
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    await screenshot('assistant-existing-followup-approval-dark');
    await decide(false); await waitIdle();
    assert.equal(workerRequests, 3);
    assert.equal((await tasks()).tasks.find(t => t.taskID === assigned.taskID).turnID, assigned.turnID);
    assert.equal((await api(`/sessions/${sid}`)).activeMode, 'chat');
    check('approved existing work runs once; follow-up still requires approval; rejecting preserves result and permissions');

    const standalone = await api('/sessions', 'POST', { title: '已有普通会话', provider: 'dispatch-approval-fixture', model: 'fixture' });
    await dispatch({ name: 'builtin_assistant_task_dispatch', args: { title: '普通工作验收', prompt: '检查已有普通会话', session_id: standalone.id } }, '调用已有普通会话');
    assert.equal(await js("document.querySelector('[data-assistant-task-approval]').textContent.includes('已有普通会话')"), true);
    await decide(false); await waitIdle();
    assert.equal(workerRequests, 3);
    check('user-created standalone conversation also requires assistant-owned approval');
    for (let i = 0; i < 5; i++) {
      await dispatch({ name: 'builtin_assistant_task_send', args: { task_id: assigned.taskID, prompt: '验证审批后状态刷新' } }, '继续验证审批状态');
      await decide(true);
      await waitWork(4+i, worker.id);
    }
    const refreshErrors = await js("import('/src/lib/notifications.ts').then(m=>m.toast.getHistory().filter(t=>String(t.title).includes('无法刷新审批状态')).map(t=>String(t.title)))");
    assert.deepEqual(refreshErrors, [], 'successful decisions must not show a refresh failure');

  } finally {
    provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
};
