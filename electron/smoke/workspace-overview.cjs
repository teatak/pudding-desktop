const assert = require('node:assert/strict');

// The same interactions run in the source desktop smoke and the isolated
// renderer fixture. All business changes go through the existing task APIs.
module.exports = async function verifyWorkspaceOverview({
  api, js, waitFor, click, clickText, input, check, screenshot, rightClick,
  sessionID, secondaryID, childIDs, setContentSize,
}) {
  const chat = `.pudding-conversation[data-session-id="${sessionID}"]`;
  const overview = '[data-workspace-overview]';
  const activity = chat + ' [data-conversation-activity-card]';
  const startTab = '[data-workspace-start-tab]';
  const contentTab = '[data-workspace-tab-key]';
  const clickFromStart = async (selector, ready, label) => {
    // The final order alone misses an extra tab that disappears on the next render.
    await js(`(() => {
      const tabs = () => document.querySelectorAll('${contentTab}');
      const count = tabs().length;
      let extraTabs;
      const observer = new MutationObserver(() => {
        const current = tabs();
        if (current.length > count) extraTabs = Array.from(current, el => el.dataset.workspaceTabKey);
      });
      observer.observe(document.body, {subtree:true, childList:true});
      window.finishTabCheck = () => {
        observer.disconnect();
        delete window.finishTabCheck;
        return extraTabs;
      };
    })()`);
    await click(selector);
    await waitFor(ready, label);
    assert.equal(await js('window.finishTabCheck()'), undefined, label + ' without a temporary extra tab');
  };
  const task = await api('/scheduled-tasks', 'POST', {
    sessionID, requestID: 'overview-primary-task', name: '每日城市天气对比',
    prompt: '整理北京、上海和广州的天气。',
    schedule: {kind: 'daily', timezone: 'Asia/Shanghai', time: '09:20'},
  });
  const other = await api('/scheduled-tasks', 'POST', {
    sessionID: secondaryID, requestID: 'overview-other-task', name: '其他会话任务',
    prompt: '独立会话任务。', schedule: {kind: 'daily', timezone: 'Asia/Shanghai', time: '10:20'},
  });
  // These fixture writes bypass the renderer's mutation and its invalidation.
  await js("import('/src/main.tsx').then(({router}) => router.options.context.queryClient.invalidateQueries({queryKey:['scheduled-tasks']}))");
  const taskRow = `[data-scheduled-task-id="${task.id}"]`;
  const taskTab = `[data-workspace-tab-key="task:${task.id}"]`;
  const detail = `[data-workspace-task-detail="${task.id}"]`;
  const taskState = async () => (await api('/scheduled-tasks')).tasks.find(t => t.id === task.id);
  const route = () => js(`({session:new URLSearchParams(location.search).get('session'),split:new URLSearchParams(location.search).get('split'),view:new URLSearchParams(location.search).get('view')})`);
  const goOverview = async () => {
    const showing = () => js(`!!document.querySelector('${startTab}[data-selected=true]') && document.querySelector('${overview}:not([aria-hidden=true])')?.checkVisibility() === true`);
    if (await showing()) return;
    const selector = await js(`!!document.querySelector('${startTab}')`) ? startTab + ' .pudding-workspace-tab-select' : '[data-workspace-add]';
    await waitFor(() => js(`(() => {const el=document.querySelector(${JSON.stringify(selector)});if(!el)return false;const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));})()`), 'new tab is reachable after route transition');
    await click(selector);
    await waitFor(showing, 'new tab shows its overview');
  };
  const navigate = search => js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${JSON.stringify(search)}}))`);

  await waitFor(() => js(`Boolean(document.querySelector(${JSON.stringify(activity+' '+taskRow)}))`), 'closed workspace shows its task card');
  assert.equal(await js(`Boolean(document.activeElement?.closest(${JSON.stringify(overview)}))`), false, 'hidden overview cannot steal composer focus');
  await click('button[aria-label="打开工作区"]');
  await waitFor(() => js(`document.querySelector(${JSON.stringify(overview)})?.getAttribute('aria-hidden')==='false'`), 'overview opens');
  await waitFor(() => js(`!Array.from(document.querySelectorAll('.pudding-workspace-stage')).some(el=>['opening','closing'].includes(el.dataset.transition))`), 'workspace entrance settles');
  assert.ok(await js(`!!document.querySelector('${startTab}[data-selected=true] .pudding-workspace-tab-close')`), 'the new tab is selected and closable');
  assert.ok(await js(`!!document.querySelector('[data-workspace-tab-key^="studio:"] [aria-roledescription="sortable"]')`), 'dynamic tabs are sortable');
  assert.ok(await js(`!!document.querySelector('${startTab} [aria-roledescription="sortable"]')`), 'the start page is also sortable');
  assert.equal(await js(`!!document.querySelector('[data-workspace-tab-key="project"]')`), false, 'project is not pinned');
  assert.equal(await js(`Boolean(document.querySelector(${JSON.stringify(activity)}))`), false, 'workspace expansion removes the original conversation task rail');
  assert.equal(await js(`Boolean(document.querySelector(${JSON.stringify(overview+' [data-scheduled-task-id="'+other.id+'"]')}))`), false, 'overview excludes another session task');
  await waitFor(() => js(`document.querySelector(${JSON.stringify(overview)})?.getAttribute('aria-busy')==='false'`), 'overview resources settle before artifact checks');
  assert.equal(await js(`Boolean(document.querySelector('[data-library-studio]'))`), true, 'open Studio content remains accessible in the overview');
  const isOpen = () => js("import('/src/i18n/index.ts').then(m => document.querySelector('[data-library-studio] [data-library-open]')?.textContent.includes(m.translate('studio.opened')))");
  assert.equal(await isOpen(), true, 'Studio marks an item with an open tab');
  assert.equal(await js("!!document.querySelector('[data-overview-outputs] [data-library-open]')"), false, 'a mounted widget alone is not a recent output');
  assert.equal(await js("!!document.querySelector('[data-recent-widget]')"), false, 'a background mount is not a widget visit');
  const widgetTab = '[data-workspace-tab-key="studio:smoke-01"]';
  await click(widgetTab+' .pudding-workspace-tab-select');
  await click(widgetTab+' .pudding-workspace-tab-close');
  await goOverview();
  await waitFor(() => js(`!document.querySelector(${JSON.stringify(widgetTab)}) && Boolean(document.querySelector('[data-library-studio]'))`), 'closed Studio content stays in the overview');
  assert.equal(await isOpen(), false, 'closing the tab clears the open indicator');
  assert.equal((await api(`/sessions/${sessionID}/studio/mounts`)).items.length, 1, 'closing the view preserves the canonical artifact');
  for (const marker of ['data-overview-collaboration','data-overview-scheduled-tasks','data-library-studio']) {
    assert.ok(await js(`Boolean(document.querySelector('[${marker}]'))`), marker);
  }
  await waitFor(() => js(`document.querySelector(${JSON.stringify(overview)})?.getAttribute('aria-busy')==='false'`), 'overview resources settle');
  assert.equal(await js(`Boolean(document.querySelector(${JSON.stringify(overview+' [role="alert"]')}))`), false, 'overview fixtures satisfy resource contracts');
  await screenshot('workspace-overview');
  const search = '[data-overview-search]';
  const taskMatch = `[role="option"][data-suggestion-id="task:${task.id}"]`;
  const positions = () => js(`['[data-library-studio]', '[data-overview-collaboration]', '[data-overview-scheduled-tasks]']
    .map(key => document.querySelector(key).getBoundingClientRect().toJSON())`);
  const beforeSearch = await positions();
  await input(search, task.name);
  await waitFor(() => js(`!!document.querySelector('${taskMatch}')`), 'search suggests the matching task');
  assert.deepEqual(await positions(), beforeSearch, 'suggestions do not filter or reflow the overview');
  await waitFor(() => js(`(() => {
    const field = document.querySelector('${search}').getBoundingClientRect();
    const list = document.querySelector('${taskMatch}').closest('[data-slot="popover-content"]').getBoundingClientRect();
    return list.top >= field.bottom && list.top - field.bottom < 14 && Math.abs(list.width - field.width) < 4;
  })()`), 'suggestions align immediately below the field after the popover animation');
  await screenshot('workspace-overview-search');
  await input(search, '');
  await waitFor(() => js(`Boolean(document.querySelector('${overview}[aria-busy=false] [data-overview-collaboration]'))`), 'clearing the overview search restores session groups');
  check('closable new tab, current-session groups, hidden conversation task rail and no hidden focus theft');

  if (childIDs.length > 3) {
    assert.equal(await js(`document.querySelectorAll('[data-overview-collaboration] [data-child-session-id]').length`), 0, 'completed group starts collapsed');
    await click('[data-overview-collaboration] button[aria-expanded="false"]');
    await waitFor(() => js(`document.querySelectorAll('[data-overview-collaboration] [data-child-session-id]').length===${childIDs.length}`), 'completed children expand');
    await screenshot('workspace-overview-expanded');
  }
  const openChild = async () => {
    await clickFromStart(`[data-overview-collaboration] [data-child-session-id="${childIDs[0]}"]`,
      () => js(`Boolean(document.querySelector('[data-workspace-tab-key="child:${childIDs[0]}"][data-selected="true"]'))`), 'collaboration selects the requested child workspace tab');
  };
  await openChild();
  assert.equal(await js(`document.querySelectorAll('${startTab}').length`), 0, 'the child replaces the start page');
  assert.equal((await route()).session, sessionID, 'opening child detail retains parent route');
  await goOverview();

  const browserCount = async () => (await api(`/sessions/${sessionID}/browser/tabs`)).tabs.length;
  const tabKeys = () => js(`Array.from(document.querySelectorAll('${contentTab}'), el=>el.dataset.workspaceTabKey)`);
  const original = await tabKeys();
  if (childIDs.length > 3) await click('[data-overview-collaboration] button[aria-expanded="false"]');
  await openChild();
  assert.deepEqual(await tabKeys(), original, 'returning to a child retains the start tab and the original order');
  await goOverview();
  const startKey = await js(`document.querySelector('${startTab}').dataset.workspaceTabKey`);
  const initialCount = await browserCount();
  const project = '[data-workspace-tab-key="project"]';
  await clickFromStart('[data-workspace-project-open]', () => js(`!!document.querySelector('${project}[data-selected=true]')`), 'project opens from the new tab');
  assert.deepEqual(await tabKeys(), original.map(key => key === startKey ? 'project' : key), 'project takes the exact place of the start tab');
  assert.equal(await browserCount(), initialCount - Number(startKey.startsWith('browser:')), 'project releases the blank browser if present');
  await click('[data-workspace-add]');
  await waitFor(() => js(`!!document.querySelector('${startTab}[data-selected=true]') && document.activeElement === document.querySelector('${search}')`), 'plus focuses the shared search field');
  const countBeforeReuse = await browserCount();
  await click('[data-workspace-add]');
  assert.equal(await js(`document.querySelectorAll('${startTab}').length`), 1);
  assert.equal(await browserCount(), countBeforeReuse, 'reusing the start page creates no browser tab');
  const beforeProjectSwitch = await tabKeys();
  await click('[data-workspace-project-open]');
  await waitFor(() => js(`!!document.querySelector('${project}[data-selected=true]')`), 'the existing project becomes active');
  assert.equal(await js(`document.querySelectorAll('${project}').length`), 1, 'project is reused');
  assert.deepEqual(await tabKeys(), beforeProjectSwitch, 'returning to the project keeps the start tab in place');
  assert.equal(await browserCount(), countBeforeReuse, 'switching to the project retains the native blank tab');
  await click(project + ' .pudding-workspace-tab-close');
  await waitFor(() => js(`!document.querySelector('${project}')`), 'project closes');
  await goOverview();
  check('collaboration, project and the new tab share one tab strip; plus reuses the start page');

  await clickFromStart(overview+' '+taskRow, () => js(`Boolean(document.querySelector(${JSON.stringify(detail+' h2')}))`), 'task opens inside workspace');
  assert.equal(await js(`document.querySelectorAll('${startTab}').length`), 0, 'the scheduled task replaces the start page');
  assert.equal((await route()).view, null, 'task details do not enter the global task route');
  assert.ok(await js(`Boolean(document.querySelector(${JSON.stringify(chat+' textarea')}))`), 'main composer remains mounted beside task detail');
  await goOverview();
  const beforeTaskSwitch = await tabKeys();
  await input(search, task.name);
  await waitFor(() => js(`!!document.querySelector('${taskMatch}')`), 'the open task is a search result');
  await js(`document.querySelector('${search}').dispatchEvent(new KeyboardEvent('keydown', {key:'Tab', bubbles:true, cancelable:true}))`);
  await waitFor(() => js(`document.activeElement === document.querySelector('${search}') && !!document.querySelector('${taskMatch}[aria-selected=true]')`), 'Tab selects the task and keeps the input focused');
  await js(`document.querySelector('${search}').dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true}))`);
  await waitFor(() => js(`!!document.querySelector('${taskTab}[data-selected=true]')`), 'Enter selects the existing task');
  assert.deepEqual(await tabKeys(), beforeTaskSwitch, 'keyboard navigation retains the start tab and the original task tab');
  const [editTask, frequency, cronOption, weeklyOption, saveTask] = await js("import('/src/i18n/index.ts').then(({translate}) => ['edit', 'frequency', 'cron', 'weekly', 'save'].map(key => translate('schedule.'+key)))");
  const frequencyTabs = '[role="dialog"] [role="tablist"][aria-label="'+frequency+'"] [role="tab"]';
  await clickText(editTask,detail+' button');
  await clickText(cronOption, frequencyTabs);
  const expression = '0 9,18 * * 1-5';
  await waitFor(() => js("!!document.querySelector('#task-cron')"), 'Cron tab shows its input');
  await input('#task-cron', expression);
  await clickText(weeklyOption, frequencyTabs);
  await waitFor(() => js("!!document.querySelector('#task-time') && !document.querySelector('#task-cron')"), 'weekly tab switches to time settings');
  await clickText(cronOption, frequencyTabs);
  await waitFor(() => js(`document.querySelector('#task-cron')?.value==='${expression}'`), 'switching tabs preserves the unsaved Cron expression');
  await clickText(saveTask,'[role="dialog"] button');
  await waitFor(() => js(`!document.querySelector('[role="dialog"]') && document.querySelector('${detail}').textContent.includes('${expression}')`), 'saved Cron schedule is visible');
  const cronTask = await taskState();
  assert.deepEqual(cronTask.schedule, {kind:'cron', timezone:'Asia/Shanghai', cron:expression});
  assert.ok(cronTask.nextAt);
  await clickText(editTask,detail+' button');
  await waitFor(() => js(`document.querySelector('#task-cron')?.value==='${expression}'`), 'editor restores the Cron expression');
  await input('#task-name','每日城市天气对比 · 已编辑');
  await clickText(saveTask,'[role="dialog"] button');
  await waitFor(async () => (await taskState()).name.endsWith('已编辑'), 'shared task editor persists name');
  await waitFor(() => js(`!document.querySelector('[role="dialog"]')`), 'editor closes after saving');
  assert.equal((await taskState()).scheduleRevision, cronTask.scheduleRevision, 'renaming a Cron task keeps its rule');
  const [pause, resume] = await js("import('/src/i18n/index.ts').then(({translate}) => [translate('schedule.pause'), translate('schedule.resume')])");
  await clickText(pause, detail+' button');
  await waitFor(async () => !(await taskState()).enabled, 'pause uses shared task mutation');
  await clickText(resume, detail+' button');
  await waitFor(async () => (await taskState()).enabled, 'resume uses shared task mutation');
  await click(taskTab+' .pudding-workspace-tab-select');
  await click(taskTab+' .pudding-workspace-tab-close');
  await waitFor(() => js(`!document.querySelector(${JSON.stringify(taskTab)})`), 'task tab closes');
  assert.equal((await taskState()).enabled, true, 'closing a detail does not pause its schedule');
  await goOverview();
  assert.equal(await js(`document.querySelector('${search}').value`), task.name, 'the search survives switching to an open tab');
  await input(search, '');
  await waitFor(() => js(`!!document.querySelector('${overview}[aria-busy=false] [data-overview-collaboration]')`), 'unfiltered overview restored');
  await click(overview+' '+taskRow);
  await waitFor(() => js(`document.querySelector(${JSON.stringify(detail+' h2')})?.textContent.includes('已编辑')`), 'task reopens with authoritative updated name');
  check('workspace task details reuse edit, pause and resume; closing only closes the view');

  await navigate({session:sessionID,split:secondaryID});
  await waitFor(() => js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${secondaryID}"] textarea'))`), 'secondary conversation mounted');
  await clickText('立即执行',detail+' button');
  await waitFor(async () => (await api(`/scheduled-tasks/${task.id}/runs`)).runs.some(r => r.status === 'completed'), 'manual run completes');
  const run=(await api(`/scheduled-tasks/${task.id}/runs`)).runs.find(r => r.status==='completed');
  assert.equal(run.sessionID,sessionID);assert.ok(run.turnID);
  await waitFor(() => js(`Array.from(document.querySelectorAll(${JSON.stringify(detail+' button')})).some(el=>el.textContent.trim()==='查看结果')`),'completed result action');
  await clickText('查看结果',detail+' button');
  assert.deepEqual(await route(),{session:sessionID,split:secondaryID,view:null},'run result retains primary and split route');
  await waitFor(() => js(`Boolean(document.querySelector(${JSON.stringify(chat+' [data-transcript-turn-id="'+run.turnID+'"]')}))`), 'run result reveals its exact turn');
  assert.equal((await taskState()).enabled,true,'successful recurring run keeps schedule enabled');
  check('run now completes in its owning conversation; viewing the result preserves split layout and recurring schedule');

  await navigate({session:sessionID});
  await setContentSize(960,760);
  await waitFor(() => js(`Boolean(document.querySelector(${JSON.stringify(detail)}))`),'narrow task detail');
  await screenshot('workspace-task-detail-narrow');
  assert.ok(await js(`(()=>{const el=document.querySelector(${JSON.stringify(detail)});return el.scrollWidth<=el.clientWidth+1})()`),'narrow task detail has no horizontal overflow');
  await setContentSize(1800,1000);
  await goOverview();
  await click('button[aria-label="收起工作区"]');
  await waitFor(() => js(`Boolean(document.querySelector(${JSON.stringify(activity+' '+taskRow)}))`),'collapsed workspace restores its conversation task card');
  await waitFor(() => js(`!Array.from(document.querySelectorAll('.pudding-workspace-stage')).some(el=>['opening','closing'].includes(el.dataset.transition))`), 'workspace collapse settles before clicking the moving task card');
  await click(activity+' '+taskRow);
  await waitFor(() => js(`Boolean(document.querySelector(${JSON.stringify(detail+' h2')}))`),'conversation task row opens workspace detail');
  check('narrow task detail fits; collapsing restores conversation tasks and its row reopens the same workspace detail');

  await navigate({view:'tasks',task:task.id});
  await waitFor(() => js(`Array.from(document.querySelectorAll('h2')).some(el=>el.textContent==='每日城市天气对比 · 已编辑')`),'global task management reuses updated details');
  await click('[data-section-back]');
  await waitFor(() => js(`Boolean(document.querySelector('[data-scheduled-task-item="${task.id}"]'))`),'global task list restored');
  await click(`[data-scheduled-task-item="${task.id}"] ~ div button[aria-label="更多操作"]`);
  await clickText(pause,'[role="menuitem"]');
  await waitFor(async () => !(await taskState()).enabled,'global task pause updates same definition');
  await navigate({session:sessionID});
  await waitFor(() => js(`document.querySelector(${JSON.stringify(detail)})?.textContent.includes('已暂停')`),'workspace reflects global pause');
  await goOverview();
  await screenshot('workspace-overview-final');
  check('global task management and workspace detail share one task definition and operations');

  const beforeClose = await taskState();
  await rightClick(contentTab);
  const closeAll = await js("import('/src/i18n/index.ts').then(m => m.translate('workspace.closeAllTabs'))");
  await clickText(closeAll,'[role="menuitem"]');
  await waitFor(() => js(`!document.querySelector('${contentTab}') || Boolean(document.querySelector('[role="alertdialog"]'))`), 'close all resolves content or asks to save');
  if (await js(`Boolean(document.querySelector('[role="alertdialog"]'))`)) {
    await clickText('保留修改并关闭','[role="alertdialog"] button');
  }
  await waitFor(() => js(`!document.querySelector('${contentTab}')`), 'all content views close');
  await waitFor(() => js(`!!document.querySelector('button[aria-label="打开工作区"]') && !document.querySelector('.pudding-workspace-stage[data-transition=closing]')`), 'close all collapses the workspace');
  assert.equal((await taskState()).enabled,beforeClose.enabled,'close all preserves task state');
  await click('button[aria-label="打开工作区"]');
  await waitFor(() => js(`!!document.querySelector('${startTab}[data-selected=true]') && !document.querySelector('.pudding-workspace-stage[data-transition=opening]')`), 'reopening starts with a new tab');
  assert.deepEqual(await js(`Array.from(document.querySelectorAll('${contentTab}'), el=>el.dataset.workspaceTabKey)`), ['library']);
  check('close all hides the workspace, preserves task definitions and reopens on a single start page');
  await require('./overview-studio.cjs')({api, js, waitFor, click, clickFromStart, clickText, input, check, screenshot, goOverview, sessionID, secondaryID});
};
