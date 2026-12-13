const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, click, input, check, screenshot, window }) => {
  window.setContentSize(1680, 1000);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'puddy-dispatch-project-'));
  let nextCall, directoryResult, requestDirectory = false, callNumber = 0, workerRequests = 0;
  const failures = [];
  const provider = http.createServer(async (req, res) => {
    try {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      const system = body.messages.filter(m => ['system', 'developer'].includes(m.role)).map(m => m.content).join('\n');
      let delta = { content: 'Task receipt processed.' }, finish = 'stop';
      if (system.includes('## Personal Assistant Profile')) {
        assert.ok(system.includes('prefer available subagents'));
        if (nextCall) {
          const call = nextCall; nextCall = undefined;
          assert.ok(body.tools.some(t => t.function.name === call.name));
          delta = { tool_calls: [{ index: 0, id: `dispatch-${++callNumber}`, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } }] };
          finish = 'tool_calls';
        }
      } else {
        workerRequests++;
        assert.ok(!body.tools?.some(t => t.function.name.startsWith('builtin_assistant_')));
        if (requestDirectory) {
          requestDirectory = false;
          assert.ok(body.tools.some(t => t.function.name === 'builtin_request_capability'));
          delta = { tool_calls: [{ index: 0, id: 'worker-directory', type: 'function', function: {
            name: 'builtin_request_capability', arguments: JSON.stringify({ targetMode: 'code', projectDirs: [root], reason: 'Check the assigned project' }),
          } }] };
          finish = 'tool_calls';
        } else {
          const result = body.messages.find(m => m.role === 'tool' && m.tool_call_id === 'worker-directory');
          if (result) directoryResult = JSON.parse(result.content);
          delta = { content: 'PROJECT_WORK_VERIFIED' };
        }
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
    const dispatch = async (call, text) => {
      await waitIdle(); nextCall = call;
      await waitFor(() => js(`!!document.querySelector('${composer}')`), 'assistant composer ready');
      await input(composer, text);
      await click('[data-assistant-page] button[type=submit]');
    };
    const waitWork = async (expected, sessionID) => {
      await waitFor(async () => {
        assert.deepEqual(failures, []);
        assert.deepEqual((await approvals()).approvals, [], 'dispatch must not request approval in the source');
        const all = (await tasks()).tasks;
        const task = sessionID ? all.find(t => t.sessionID === sessionID) : all[0];
        return workerRequests === expected && task?.resultCollected && task.status === 'completed';
      }, 'work completes and reports');
      await waitIdle();
      assert.equal((await approvals()).approvals.length, 0);
    };
    const taskPrompt = '检查项目现有实现并给出结果。\n仅完成本次任务，保留无关文件。';
    await dispatch({ name: 'builtin_assistant_task_dispatch', args: { title: '小布新建工作', prompt: taskPrompt, project_id: project.id } }, '新建一个项目工作会话');
    await waitWork(1);
    const created = (await tasks()).tasks[0];
    const createdWorker = await api(`/sessions/${created.sessionID}`);
    assert.equal(createdWorker.activeMode, 'code');
    await dispatch({ name: 'builtin_assistant_task_send', args: { task_id: created.taskID, prompt: '继续刚才新建的任务' } }, '继续自己的工作');
    await waitWork(2, created.sessionID);
    check('new project work and follow-up to assistant-created work execute without dispatch approval');

    const worker = await api('/sessions', 'POST', { approvalMode: 'full', title: '已有项目会话', provider: 'dispatch-approval-fixture', model: 'fixture', projectID: project.id });
    assert.equal(worker.approvalMode, 'full');
    const call = { name: 'builtin_assistant_task_dispatch', args: { title: '项目工作验收', prompt: taskPrompt, session_id: worker.id } };
    await dispatch(call, '请调用已有项目会话执行任务');
    await waitWork(3, worker.id);
    const assigned = (await tasks()).tasks.find(t => t.sessionID === worker.id);
    let previousTurn = assigned.turnID;
    for (let i = 0; i < 5; i++) {
      await dispatch({ name: 'builtin_assistant_task_send', args: { task_id: assigned.taskID, prompt: '再验证一次刚才的结果' } }, '继续这个已有会话的任务');
      await waitWork(4 + i, worker.id);
      const follow = (await tasks()).tasks.find(t => t.taskID === assigned.taskID);
      assert.equal(follow.sessionID, worker.id);
      assert.notEqual(follow.turnID, previousTurn, 'follow-up produces a new execution of the same task');
      previousTurn = follow.turnID;
    }
    assert.equal((await api(`/sessions/${worker.id}`)).approvalMode, 'full');
    assert.equal((await api(`/sessions/${sid}`)).activeMode, 'chat');
    check('existing work and follow-up run directly and keep the original permissions');

    const standalone = await api('/sessions', 'POST', { title: '已有普通会话', approvalMode: 'ask', provider: 'dispatch-approval-fixture', model: 'fixture' });
    const beforeDirectory = workerRequests;
    requestDirectory = true;
    await dispatch({ name: 'builtin_assistant_task_dispatch', args: { title: '普通工作验收', prompt: '检查已有普通会话', session_id: standalone.id } }, '调用已有普通会话');
    const workerApprovals = async () => (await api(`/sessions/${standalone.id}/approvals`)).approvals;
    await waitFor(async () => {
      assert.deepEqual(failures, []);
      assert.deepEqual((await approvals()).approvals, []);
      return (await workerApprovals()).length === 1;
    }, 'only the worker asks for its directory');
    const [pending] = await workerApprovals();
    assert.equal(pending.sessionID, standalone.id);
    assert.equal(pending.approvalKind, 'capability');
    assert.equal(pending.callID, 'worker-directory');
    assert.deepEqual(pending.payload.projectDirs, [fs.realpathSync(root)]);
    assert.equal(workerRequests, beforeDirectory + 1);
    const task = (await tasks()).tasks.find(t => t.sessionID === standalone.id);
    await waitFor(() => js(`!!document.querySelector('[data-assistant-task="${task.taskID}"] [data-assistant-task-open]')`), 'assigned worker card');
    await click(`[data-assistant-task="${task.taskID}"] [data-assistant-task-open]`);
    await waitFor(() => js("!!document.querySelector('[data-approval-panel]')"), 'directory approval belongs to the worker');
    window.webContents.reload();
    await waitFor(() => js("!!document.querySelector('[data-approval-panel] [role=option]')"), 'worker approval survives reload');
    await screenshot('assigned-worker-directory-approval');
    const point = await js(`(()=>{const r=[...document.querySelectorAll('[data-approval-panel] [role=option]')].at(-1).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    const zoom = window.webContents.getZoomFactor();
    for (const type of ['mouseDown', 'mouseUp']) window.webContents.sendInputEvent({ type, button: 'left', clickCount: 1, x: Math.round(point.x*zoom), y: Math.round(point.y*zoom) });
    await waitFor(async () => (await workerApprovals()).length === 0, 'worker approval resolved');
    await waitWork(beforeDirectory + 2, standalone.id);
    assert.equal(directoryResult?.status, 'denied', 'the worker must receive the actual denial');
    const unchanged = await api(`/sessions/${standalone.id}`);
    assert.equal(unchanged.activeMode, standalone.activeMode);
    assert.equal(unchanged.approvalMode, 'ask');
    const refreshErrors = await js("import('/src/lib/notifications.ts').then(m=>m.toast.getHistory().filter(t=>String(t.title).includes('无法刷新审批状态')).map(t=>String(t.title)))");
    assert.deepEqual(refreshErrors, [], 'successful decisions must not show a refresh failure');
    check('direct assignment leaves directory access for the target to request and the user to deny');
  } finally {
    provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
};
