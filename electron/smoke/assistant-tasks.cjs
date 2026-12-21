const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, click, input, check, screenshot, window }) => {
  window.setContentSize(1680, 1000);
  const originalResult = `## ORIGINAL_VERIFIED_RESULT

**珠海天气简报**
- 当前：27.6°C，体感 30.2°C，大部晴朗。
- 湿度 59%，东北风 11.1 km/h。

| 日期 | 天气 | 气温 |
| --- | --- | --- |
| 今天 | 晴 | 24.1 / 29.4°C |
| 明天 | 晴 | 22.6 / 30.3°C |

建议：注意防晒，穿轻薄透气衣物。详见[天气报告](https://example.com/weather)。`;
  let assistantRound = 0, taskID;
  const releases = new Map(), failures = [], workers = [];
  const parallelTasks = ['Parallel alpha', 'Parallel beta'];
  const provider = http.createServer(async (req, res) => {
    try {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      const system = body.messages.filter(m => ['system', 'developer'].includes(m.role)).map(m => m.content).join('\n');
      const assistant = system.includes('## Personal Assistant Profile');
      const finish = (delta, reason = 'stop') => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: reason }] })}\n\ndata: [DONE]\n\n`);
      };
      if (!assistant) {
        workers.push(body);
        assert.ok(!body.tools?.some(tool => tool.function.name.startsWith('builtin_assistant_')));
        assert.ok(!system.includes('PRIVATE_USER') && !system.includes('PRIVATE_PREFERENCE'));
        const last = JSON.stringify(body.messages.findLast(m => m.role === 'user')?.content);
        const parallel = parallelTasks.find(title => last.includes(title));
        if (parallel) releases.set(parallel, () => finish({ content: parallel + ' verified' }));
        else if (last.includes('MANUAL_INPUT')) finish({ content: 'UNRELATED_MANUAL_REPLY' });
        else releases.set(last.includes('WORK_TWO') ? 'two' : 'one', () => finish({ content: last.includes('WORK_TWO') ? 'FOLLOWUP_VERIFIED_RESULT' : originalResult }));
        return;
      }
      const round = assistantRound++;
      if (round === 0 || round === 3) {
        const name = round === 0 ? 'builtin_assistant_task_dispatch' : 'builtin_assistant_task_send';
        assert.ok(body.tools.some(tool => tool.function.name === name));
        const args = round === 0 ? { title: 'Assigned work fixture', prompt: 'WORK_ONE: produce a short result and state validation.' } : { task_id: taskID, prompt: 'WORK_TWO: continue the same task and verify the change.' };
        finish({ tool_calls: [{ index: 0, id: `assignment-${round}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, 'tool_calls');
      } else if (round === 6) {
        const tool_calls = parallelTasks.map((title, index) => ({
          index, id: 'parallel-' + index, type: 'function',
          function: { name: 'builtin_assistant_task_dispatch', arguments: JSON.stringify({ title, prompt: title }) },
        }));
        finish({ tool_calls }, 'tool_calls');
      } else if (round === 2 || round === 5) {
        const expected = round === 2 ? 'ORIGINAL_VERIFIED_RESULT' : 'FOLLOWUP_VERIFIED_RESULT';
        assert.ok(body.messages.some(m => String(m.content).includes('Assigned work result:') && String(m.content).includes(expected)));
        finish({ content: `${expected}: work finished and validation is available in the assigned conversation.` });
      } else finish({ content: 'Assigned to the independent work conversation. I will report the result.' });
    } catch (err) { failures.push(err.message); res.destroy(err); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const tasks = sid => api(`/sessions/${sid}/assistant-tasks`);
  try {
    await api('/providers', 'POST', { id: 'assignment-fixture', displayName: 'Assignment fixture', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'fixture', capabilities: { tools: true }, contextWindow: 64000, limits: { maxOutputTokens: 2048 } }] });
    const opened = await api('/assistant/open', 'POST', { locale: 'zh-CN', provider: 'assignment-fixture', model: 'fixture', appearance: await js("import('/src/lib/assistantAppearance.ts').then(m=>m.DEFAULT_ASSISTANT_APPEARANCE)") });
    const sid = opened.assistant.sessionID;
    await api('/assistant', 'PUT', { expectedRevision: opened.assistant.revision, name: '小验', userName: 'PRIVATE_USER', communicationPreference: 'PRIVATE_PREFERENCE', appearance: opened.assistant.appearance });
    await js("import('/src/main.tsx').then(async({router})=>{await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{view:'assistant'}})})");
    const composer = '[data-assistant-page] [data-composer-text-input]';
    await waitFor(() => js(`!!document.querySelector('${composer}')`), 'assistant ready');
    await input(composer, '请安排一个独立工作任务');
    await click('[data-assistant-page] button[type=submit]');
    await waitFor(async () => { assert.deepEqual(failures, []); return releases.has('one') && !(await api(`/sessions/${sid}`)).running; }, 'worker running while assistant is available');
    let assigned = (await tasks(sid)).tasks[0]; taskID = assigned.taskID;
    const workerID = assigned.sessionID;
    assert.equal(assigned.status, 'running');
    assert.equal((await api('/sessions')).sessions.filter(s => s.id === workerID).length, 1, 'work remains an ordinary root session');
    assert.equal((await api(`/sessions/${workerID}`)).assistantSessionID, sid);
    assert.equal((await api(`/sessions/${workerID}`)).assistantTaskActive, true);
    assert.equal((await api(`/sessions/${workerID}`)).activeMode, 'work');
    assert.equal((await api(`/sessions/${workerID}`)).modeLease, 'session');
    await waitFor(() => js(`!!document.querySelector('[data-assistant-task="${taskID}"][data-task-status=running]')`), 'running task card');
    await waitFor(() => js("document.querySelector('[data-assistant-page] .pudding-conversation')?.dataset.activityRail==='wide'"), 'assignment reserves the activity rail');
    assert.equal(await js("!!document.querySelector('[data-assistant-page] [data-activity-cards] [data-assistant-task]')"), true, 'assignment belongs to the existing task/artifact area');
    assert.equal(await js("!!document.querySelector('[data-conversation-composer] [data-assistant-task]')"), false, 'assignment never occupies the composer overlay');
    assert.equal(await js("!!document.querySelector('[data-assistant-task-followup]')"), false, 'assistant owns follow-up; the status card has no management action');
    await waitFor(() => js(`!!document.querySelector('[data-session-id="${workerID}"] [data-assistant-task-avatar] .assistant-appearance')`), 'active assignment shows assistant avatar before sidebar title');
    assert.equal(await js(`(()=>{const card=document.querySelector('[data-assistant-task]').getBoundingClientRect();return [...document.querySelectorAll('[data-assistant-page] .pudding-composer-mascot-anchor,[data-assistant-page] [data-assistant-seasonal]')].every(e=>{const r=e.getBoundingClientRect();return r.bottom<=card.top||r.top>=card.bottom||r.right<=card.left||r.left>=card.right})})()`),true,'task card must not overlap the mascot or seasonal notice');
    assert.equal(await js("document.querySelector('[data-assistant-page]').textContent.includes('获得 9 项信息')"),false,'dispatch receipt metadata is not presented as retrieved information');
    const badge = `[data-session-id="${workerID}"] [data-assistant-task-avatar]`;
    const expectedLabel = await js("import('/src/i18n/index.ts').then(m=>m.translate('assistant.taskAssignedBy',{name:'小验'}))");
    assert.equal(await js(`document.querySelector('${badge}').getAttribute('aria-label')`), expectedLabel);
    assert.equal(await js(`document.querySelector('${badge} [data-ambient-motion]').dataset.ambientMotion`), 'false', 'active task avatar is static');
    await waitFor(() => js(`(() => {
      const source=document.querySelector('[data-session-id="${workerID}"] [data-assistant-task-avatar] .assistant-appearance'),rail=document.querySelector('[data-rail-assistant] .assistant-appearance');
      const sameSize=(a,b)=>Math.abs(a.width-b.width)<0.1&&Math.abs(a.height-b.height)<0.1;
      const a=[...source.querySelectorAll('svg')],b=[...rail.querySelectorAll('svg')];
      return sameSize(source.getBoundingClientRect(),rail.getBoundingClientRect())&&source.dataset.palette===rail.dataset.palette&&a.length===b.length&&a.every((svg,i)=>sameSize(svg.getBoundingClientRect(),b[i].getBoundingClientRect()))&&JSON.stringify([...source.querySelectorAll('path')].map(p=>p.getAttribute('d')))===JSON.stringify([...rail.querySelectorAll('path')].map(p=>p.getAttribute('d')));
    })()`), 'active task uses the same SVG and dimensions as the sidebar assistant icon');
    await screenshot('assistant-task-running');
    window.setContentSize(1100, 1000);
    await js("import('/src/theme/theme.ts').then(m=>m.setTheme('dark'))");
    const previewTrigger = '[data-workspace-toggle]';
    const previewSelector = '[data-workspace-activity-preview]';
    const triggerPoint = () => js(`(()=>{const r=document.querySelector(${JSON.stringify(previewTrigger)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await waitFor(() => js("!!document.querySelector('[data-assistant-page] [data-activity-rail=toolbar]')"), 'narrow assignment uses the toolbar preview');
    const point = await triggerPoint();
    const zoom = window.webContents.getZoomFactor();
    window.webContents.sendInputEvent({ type:'mouseMove', x:Math.round(point.x*zoom), y:Math.round(point.y*zoom) });
    await waitFor(() => js(`!!document.querySelector('${previewSelector} [data-assistant-task-open]')`), 'toolbar preview exposes the work conversation');
    assert.equal(await js("!!document.querySelector('[data-assistant-task-followup]')"), false, 'compact details have no manual follow-up action');
    await screenshot('assistant-task-compact-dark');
    window.webContents.sendInputEvent({ type:'mouseMove', x:100, y:100 });
    window.setContentSize(1680, 1000);
    await js("import('/src/theme/theme.ts').then(m=>m.setTheme('light'))");
    await waitFor(() => js("!!document.querySelector('[data-assistant-page] [data-activity-rail=wide] [data-assistant-task]')"), 'assignment returns to wide card');
    await click('.pudding-workspace-focus-control button[aria-expanded]');
    await waitFor(() => js("!!document.querySelector('[data-workspace-overview]:not([aria-hidden=true]) [data-overview-assistant-tasks] [data-assistant-task]')"), 'workspace overview owns the assignment');
    await waitFor(() => js("!document.querySelector('.pudding-workspace-stage[data-transition=opening], .pudding-workspace-stage[data-transition=closing]')"), 'workspace opening transition settles');
    assert.equal(await js("!!document.querySelector('[data-assistant-page] [data-assistant-task]')"), false, 'open workspace hides the duplicate conversation card');
    assert.equal(await js("!!document.querySelector('[data-assistant-task-followup]')"), false, 'overview also keeps assignment cards informational');
    await screenshot('assistant-task-overview');
    await click('.pudding-workspace-focus-control button[aria-expanded]');
    await waitFor(() => js("!!document.querySelector('[data-assistant-page] [data-activity-cards] [data-assistant-task]')"), 'assignment returns to the right rail after closing workspace');
    check('informational assignment card shares the activity rail, compact details and overview; assistant owns progress and result reporting');
    check('assignment creates one independent, marked work conversation; no personal profile or assistant tools transfer');
    releases.get('one')();
    await waitFor(async () => { assert.deepEqual(failures, []); const task = (await tasks(sid)).tasks[0]; return task.status === 'completed' && task.resultCollected && assistantRound === 3 && !(await api(`/sessions/${sid}`)).running; }, 'automatic exact-result report');
    await waitFor(() => js("document.querySelector('[data-assistant-task-summary]')?.textContent.includes('ORIGINAL_VERIFIED_RESULT')"), 'completed card updates');
    const verifyPreview = async () => {
      const preview = await js(`(()=>{const e=document.querySelector('[data-assistant-task-summary]');const s=getComputedStyle(e);return {text:e.textContent,height:e.getBoundingClientRect().height,lineHeight:parseFloat(s.lineHeight),elements:e.children.length}})()`);
      assert.ok(Array.from(preview.text).length <= 120 && preview.text.endsWith('…'), 'preview is a short excerpt');
      assert.ok(!/[|*#]/.test(preview.text), 'Markdown syntax is removed');
      assert.equal(preview.elements, 0, 'preview renders plain text only');
      assert.ok(preview.height <= preview.lineHeight + 1, 'preview never grows beyond one line');
    };
    await verifyPreview();
    await screenshot('assistant-task-summary-rail');
    await click('.pudding-workspace-focus-control button[aria-expanded]');
    const finishedToggle = '[data-workspace-overview] [data-finished-tasks][aria-expanded="false"]';
    await waitFor(() => js(`!!document.querySelector('${finishedToggle}')`), 'completed assignments start collapsed');
    assert.equal(await js("!!document.querySelector('[data-workspace-overview] [data-assistant-task-summary]')"), false);
    await click(finishedToggle);
    await waitFor(() => js("!!document.querySelector('[data-workspace-overview] [data-assistant-task-summary]')"), 'completed summary in overview');
    await waitFor(() => js("!document.querySelector('.pudding-workspace-stage[data-transition=opening], .pudding-workspace-stage[data-transition=closing]') && !document.querySelector('[data-assistant-page] [data-assistant-task]')"), 'overview summary layout settles');
    await verifyPreview();
    const overviewCard = '[data-overview-assistant-tasks] [data-assistant-task-open]';
    const overviewPoint = await js(`(() => {
      const card = document.querySelector(${JSON.stringify(overviewCard)});
      const group = card.closest('section');
      const heading = document.getElementById(group.getAttribute('aria-labelledby'));
      const summary = card.querySelector('[data-assistant-task-summary]');
      const bounds = summary.getBoundingClientRect();
      return { headingOutside: heading.matches('h2') && !card.contains(heading), background: getComputedStyle(card).backgroundColor, x: bounds.left + 8, y: bounds.top + bounds.height / 2 };
    })()`);
    assert.ok(overviewPoint.headingOutside, 'group heading sits outside the task link');
    window.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(overviewPoint.x * zoom), y: Math.round(overviewPoint.y * zoom) });
    await waitFor(() => js(`(() => {
      const card = document.querySelector(${JSON.stringify(overviewCard)});
      const style = getComputedStyle(card);
      return card.matches(':hover') && style.backgroundColor !== ${JSON.stringify(overviewPoint.background)}
        && style.cursor === 'default' && style.textDecorationLine === 'none';
    })()`), 'hovering the summary highlights the whole card with the default cursor');
    await screenshot('assistant-task-summary-overview');
    await click('.pudding-workspace-focus-control button[aria-expanded]');
    window.webContents.sendInputEvent({ type:'mouseMove', x:100, y:100 });
    await waitFor(() => js("!!document.querySelector('[data-assistant-page] [data-assistant-task-summary]') && !document.querySelector('[data-workspace-transition=closing]')"), 'completed summary back in settled conversation');
    window.setContentSize(1100, 1000);
    await js("import('/src/theme/theme.ts').then(m=>m.setTheme('dark'))");
    await waitFor(() => js("!!document.querySelector('[data-assistant-page] [data-activity-rail=toolbar]') && !document.querySelector('[data-workspace-toggle]:hover')"), 'completed task in toolbar mode before pointer entry');
    const summaryPoint = await triggerPoint();
    window.webContents.sendInputEvent({ type:'mouseMove', x:Math.round(summaryPoint.x*zoom), y:Math.round(summaryPoint.y*zoom) });
    await waitFor(() => js(`!!document.querySelector('${previewSelector} [data-assistant-task-summary]')`), 'toolbar summary visible');
    await verifyPreview();
    await screenshot('assistant-task-summary-compact-dark');
    window.webContents.sendInputEvent({ type:'mouseMove', x:100, y:100 });
    window.setContentSize(1680, 1000);
    await js("import('/src/theme/theme.ts').then(m=>m.setTheme('light'))");
    await waitFor(() => js("!!document.querySelector('[data-activity-cards] [data-assistant-task-summary]')"), 'summary returns to wide rail');
    check('task result previews are plain text, at most 120 characters and one line in rail, overview and compact details');
    await waitFor(() => js(`!document.querySelector('[data-session-id="${workerID}"] [data-assistant-task-avatar]')`), 'completed assignment removes sidebar avatar');
    const firstTurn = (await tasks(sid)).tasks[0].turnID;
    await click('[data-assistant-task-open]');
    await waitFor(() => js(`!!document.querySelector('[data-session-id="${workerID}"] [data-composer-text-input]')`), 'work conversation opens');
    await waitFor(() => js(`!!document.querySelector('[data-toolbar-session-menu="${workerID}"]')`), 'work conversation toolbar');
    assert.equal(await js("!!document.querySelector('[data-assistant-task-source], [data-assistant-task-avatar]')"), false, 'no permanent assistant icon after completion');
    await screenshot('assistant-task-work-conversation');
    const manual = await api(`/sessions/${workerID}/submit`, 'POST', { clientMessageID: 'manual-input', parts: [{ type: 'text', text: 'MANUAL_INPUT: unrelated chat' }] });
    await waitFor(async () => (await api(`/sessions/${workerID}/turns?limit=1`)).turns.some(t => t.id === manual.turnID && t.status === 'completed'), 'manual takeover completed');
    assigned = (await tasks(sid)).tasks[0];
    assert.equal(assigned.turnID, firstTurn); assert.equal(assigned.summary, originalResult, 'display formatting does not change the original result');
    assert.equal(assistantRound, 3, 'unrelated manual reply must not wake the assistant');
    await click('[data-rail-assistant]');
    await waitFor(() => js(`!!document.querySelector('${composer}')`), 'sidebar returns to assistant');
    await input(composer, '继续跟进这个任务并补充验证');
    await click('[data-assistant-page] button[type=submit]');
    await waitFor(async () => releases.has('two') && !(await api(`/sessions/${sid}`)).running, 'follow-up queued in same work conversation');
    await waitFor(() => js(`!!document.querySelector('[data-session-id="${workerID}"] [data-assistant-task-avatar] .assistant-appearance')`), 'follow-up restores sidebar avatar');
    releases.get('two')();
    await waitFor(async () => { assert.deepEqual(failures, []); const task = (await tasks(sid)).tasks[0]; return task.resultCollected && task.summary === 'FOLLOWUP_VERIFIED_RESULT' && assistantRound === 6 && !(await api(`/sessions/${sid}`)).running; }, 'follow-up reported');
    const followed = (await tasks(sid)).tasks[0];
    assert.equal(followed.taskID, taskID); assert.equal(followed.sessionID, workerID); assert.notEqual(followed.turnID, firstTurn);
    assert.equal((await api(`/sessions/${workerID}/turns/${followed.turnID}`)).mode, 'work', 'follow-up retains Work capability');
    assert.equal((await tasks(sid)).tasks.length, 1); assert.equal(workers.length, 3);
    await waitFor(() => js(`!document.querySelector('[data-session-id="${workerID}"] [data-assistant-task-avatar]')`), 'follow-up completion removes sidebar avatar');
    await screenshot('assistant-task-followup-reported');
    check('completion wakes assistant once; manual takeover cannot replace the assigned result; follow-up stays in the same task and work conversation');
    window.webContents.reload();
    await waitFor(() => js("document.querySelector('[data-assistant-task-summary]')?.textContent.includes('FOLLOWUP_VERIFIED_RESULT')"), 'assignment card restored after reload');
    assert.equal(assistantRound, 6, 'reload does not dispatch or report twice');
    check('reload restores the assignment and exact execution receipt without duplicate work or reports');
    await api(`/sessions/${workerID}/archive`, 'POST', {});
    window.webContents.reload();
    await waitFor(() => js("!!document.querySelector('[data-assistant-task-unavailable]')"), 'archived work card loses its open links');
    assert.equal(await js("!!document.querySelector('[data-assistant-task] a')"), false);
    const navigate = search => js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${JSON.stringify(search)}}))`);
    await navigate({ session: workerID });
    await waitFor(() => js("[...document.querySelectorAll('[data-session-unavailable]')].some(element => element.getBoundingClientRect().width > 0) && !document.querySelector('.pudding-chat-pane [data-conversation-loading]')"), 'archived deep link displays its visible unavailable state');
    assert.equal(await js('new URLSearchParams(location.search).get("session")'), workerID, 'archived work never redirects to an unrelated conversation');
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    await screenshot('assistant-task-archived-link');
    await api(`/sessions/${workerID}`, 'DELETE');
    window.webContents.reload();
    await waitFor(() => js("!!document.querySelector('[data-session-unavailable]')"), 'deleted deep link displays its unavailable state');
    assert.equal(await js('new URLSearchParams(location.search).get("session")'), workerID, 'deleted work never redirects to another conversation');
    await navigate({ view: 'assistant' });
    await waitFor(() => js(`!!document.querySelector('${composer}') && !document.querySelector('[data-assistant-task]')`), 'permanent deletion removes the assignment card');
    assert.equal((await tasks(sid)).tasks.length, 0);
    assert.equal(assistantRound, 6, 'deletion does not create or report new work');
    check('archived task cards disable opening; archived and deleted deep links never open another conversation; permanent deletion removes the task card');
    await input(composer, '请同时派两项独立任务');
    await click('[data-assistant-page] button[type=submit]');
    await waitFor(() => parallelTasks.every(title => releases.has(title)), 'both workers reached the provider');
    const parallel = (await tasks(sid)).tasks;
    assert.deepEqual(parallel.map(t => t.title).sort(), parallelTasks);
    assert.equal(new Set(parallel.map(t => t.sessionID)).size, 2);
    const readCards = scope => js(`Array.from(document.querySelectorAll(${JSON.stringify(scope + ' [data-assistant-task]')}), row => ({
      id: row.dataset.assistantTask, status: row.dataset.taskStatus,
      session: new URL(row.querySelector('a').href).searchParams.get('session'),
      summary: row.querySelector('[data-assistant-task-summary]')?.textContent
    }))`);
    const matches = (rows, status) => parallel.every(t => rows.some(row =>
      row.id === t.taskID && row.session === t.sessionID && row.status === status
      && (status === 'running' || row.summary === t.title + ' verified')));
    await waitFor(async () => matches(await readCards('[data-activity-cards]'), 'running'), 'two independently linked running cards');
    await click('.pudding-workspace-focus-control button[aria-expanded]');
    await waitFor(async () => matches(await readCards('[data-overview-assistant-tasks]'), 'running'), 'both running assignments in overview');
    for (const title of parallelTasks) releases.get(title)();
    await waitFor(() => js(`!!document.querySelector('${finishedToggle}') && !document.querySelector('[data-overview-assistant-tasks] [data-task-status="running"]')`), 'both assignments move into the finished group');
    await click(finishedToggle);
    await waitFor(async () => matches(await readCards('[data-overview-assistant-tasks]'), 'completed'), 'each card shows its own result');
    check('parallel work conversations have distinct running cards, destinations and result previews');
  } finally { provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve)); }
};
