const assert = require('node:assert/strict');
const http = require('node:http');

// Keep OS banners out of the user's notification center. Everything before
// native presentation (LLM, MCP, renderer, preload, IPC and focus policy) is real.
exports.observe = () => {
  const electron = require('electron');
  const notifications = [], deliveries = [];
  const background = require('../background-notifications.cjs');
  const originalDeliver = background.deliverNotification;
  const originalHandle = electron.ipcMain.handle;
  const scheduled = require('../scheduled-task-notifications.cjs');
  const originalScheduled = scheduled.createScheduledTaskNotifier;
  scheduled.createScheduledTaskNotifier = options => originalScheduled({...options, notify: (request, baseline) => {
    const result = options.notify(request, baseline);
    deliveries.push({ request, result, producer: 'scheduled' });
    return result;
  }});
  background.deliverNotification = ({ notification }) => {
    if (notification) notifications.push({
      options: { title: notification.title, body: notification.body, silent: notification.silent },
      emit: event => notification.emit(event),
    });
  };
  electron.ipcMain.handle = function (channel, listener) {
    if (channel !== 'pudding:desktop:notify-if-background') return originalHandle.call(this, channel, listener);
    return originalHandle.call(this, channel, async (event, request) => {
      const result = await listener(event, request);
      deliveries.push({ request, result });
      return result;
    });
  };
  return { notifications, deliveries, restore() {
    for (const notification of notifications) notification.emit('close');
    background.deliverNotification = originalDeliver;
    electron.ipcMain.handle = originalHandle;
    scheduled.createScheduledTaskNotifier = originalScheduled;
  } };
};

exports.run = async ({ api, js, waitFor, check, window, token, secondarySessionID, projectID, recorder }) => {
  const { app, BrowserWindow } = require('electron');
  const q = JSON.stringify;
  let nextQuestion, releaseQuestion, focusWindow, callIndex = 0;
  const errors = [];
  const provider = http.createServer(async (req, res) => {
    try {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      const question = body.tools?.some(tool => tool.function.name === 'builtin_request_user_input') ? nextQuestion : undefined;
      if (question) {
        nextQuestion = undefined;
        await new Promise(resolve => { releaseQuestion = resolve; });
      }
      const delta = question ? { tool_calls: [{ index: 0, id: `question-${++callIndex}`, type: 'function',
        function: { name: 'builtin_request_user_input', arguments: JSON.stringify(question) } }] } : { content: 'Done' };
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: question ? 'tool_calls' : 'stop' }] })}\n\n`);
      res.end('data: [DONE]\n\n');
    } catch (error) { errors.push(String(error)); res.end(); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', { id: 'question-smoke', displayName: 'Question smoke', protocol: 'openai-compatible',
      baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture',
      models: [{ id: 'questions', displayName: 'Questions', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    const session = await api('/sessions', 'POST', { title: 'Question notification owner', provider: 'question-smoke', model: 'questions', projectID });
    const navigate = search => js(`import('/src/main.tsx').then(async ({router}) => {
      await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});
      await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});
      await router.navigate({to:'/',search:${q(search)}});
    })`);
    await navigate({ session: session.id });
    await waitFor(() => js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${session.id}"] textarea'))`), 'question session rendered');
    const runtimeID = await js(`import('/src/state/runtime.ts').then(m => m.getRuntimeID())`);
    await waitFor(async () => (await api('/mcp/browser-sessions')).sessions.some(item => item.runtimeID === runtimeID && item.tools.some(tool => tool.name === 'builtin_request_user_input')), 'desktop question tool registered');
    const submit = mode => js(`import('/src/api/client.ts').then(m => m.submitMessage(${q(token)}, ${q(session.id)}, ${q({clientMessageID:`notification-${mode}`,parts:[{type:'text',text:`Ask the ${mode} question.`}]})}))`);

    for (const [kind, shape] of [['form', { type: 'form', steps: [{}] }],
      ['repeat', { type: 'repeat', repeatSteps: [{ id: 'answer', title: 'Answer', type: 'unsupported' }] }]]) {
      const title = `Invalid notification regression: ${kind}`;
      nextQuestion = { title, waitSeconds: 0, ...shape };
      const completionCount = recorder.deliveries.filter(item => item.request.title === session.title).length;
      const submitted = await submit(`invalid-${kind}`);
      await waitFor(() => Boolean(releaseQuestion), 'LLM processing before invalid question');
      window.hide();
      await waitFor(() => !window.isVisible(), 'invalid question arrives in background');
      releaseQuestion(); releaseQuestion = undefined;
      await waitFor(async () => (await api(`/sessions/${session.id}/turns/${submitted.turnID}`)).status === 'completed', 'invalid question rejected without waiting');
      await waitFor(() => recorder.deliveries.filter(item => item.request.title === session.title).length > completionCount, 'completion notification IPC settled');
      assert.equal(recorder.deliveries.some(item => item.request.body === title), false, 'unrenderable question never attempts a notification');
      assert.equal(await js(`import('/src/state/inputFlowStore.ts').then(m => m.useInputFlowStore.getState().requests.some(r => r.sessionID === ${q(session.id)}))`), false);
      const turn = await api(`/sessions/${session.id}/turns/${submitted.turnID}`);
      assert.ok(turn.messages.flatMap(message => message.parts).some(part => part.type === 'tool_result' && part.name === 'builtin_request_user_input' && part.ok === false), 'the LLM receives a failed tool result instead of a false acknowledgement');
      check(`invalid ${kind}: no question panel or notification; tool failure lets the LLM continue`);
    }

    window.show(); app.focus({ steal: true }); window.focus();
    await waitFor(() => window.isFocused(), 'in-app notification test foreground');
    await navigate({ session: secondarySessionID });
    const appTitle = 'Other conversation question';
    nextQuestion = { title: appTitle, type: 'form', waitSeconds: 0, steps: [{ id: 'answer', type: 'text_input', title: 'Which plan?' }] };
    const appTurn = await submit('other-conversation');
    await waitFor(() => Boolean(releaseQuestion), 'in-app question ready');
    releaseQuestion(); releaseQuestion = undefined;
    const dot = `.pudding-session-rail-surface [data-session-item-id="${session.id}"]`;
    const hasDot = () => js(`Boolean(document.querySelector(${q(dot)})?.closest('li')?.querySelector('[data-session-attention="waiting"]'))`);
    await waitFor(() => js(`Array.from(document.querySelectorAll('[data-sonner-toast]')).some(item => item.textContent.includes(${q(appTitle)}))`), 'one in-app question reminder');
    await waitFor(hasDot, 'other conversation orange dot');
    assert.equal(recorder.notifications.some(item => item.options.body === appTitle), false, 'foreground in-app reminder does not show an OS banner');
    assert.equal(await js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${secondarySessionID}"]'))`), true, 'question never steals the current conversation');
    await waitFor(async () => (await api(`/sessions/${session.id}/turns/${appTurn.turnID}`)).status === 'completed', 'asynchronous question turn ended');
    assert.equal(await hasDot(), true, 'reply attention has priority over the completion dot');
    await js(`document.querySelector('[data-project-group-key="${projectID}"] [data-sidebar="group-label"] button').click()`);
    await waitFor(() => js(`Boolean(document.querySelector('[data-project-group-key="${projectID}"] [data-sidebar="group-label"] [data-session-attention="waiting"]'))`), 'collapsed project carries reply attention');
    await js(`(async () => {
      const { router } = await import('/src/main.tsx');
      await router.options.context.queryClient.cancelQueries({ queryKey: ['session', ${q(session.id)}, 'input-request'] });
      const original = window.fetch;
      const gate = new Promise(resolve => { window.__releaseQuestionOpen = resolve; });
      window.__questionOpenReads = 0;
      window.__restoreQuestionOpen = () => { window.fetch = original; };
      window.fetch = async (...args) => {
        if (String(args[0]).includes('/sessions/${session.id}/input-requests/')) {
          window.__questionOpenReads++;
          await gate;
        }
        return original(...args);
      };
      const button = Array.from(document.querySelectorAll('[data-sonner-toast]')).find(item => item.textContent.includes(${q(appTitle)})).querySelector('[data-action]');
      button.click(); button.click();
    })()`);
    try {
      await waitFor(() => js(`Boolean(document.querySelector('[data-sonner-toast][data-type="loading"] [data-slot="spinner"]'))`), 'opening question shows loading feedback');
      assert.equal(await js(`document.querySelector('[data-sonner-toast][data-type="loading"]').querySelectorAll('[data-action], [data-cancel]').length`), 0, 'opening question has no repeatable actions');
      assert.equal(await js(`window.__questionOpenReads`), 1, 'rapid double click starts one question fetch');
      assert.ok(await js(`(() => {
        const notice = document.querySelector('[data-sonner-toast][data-type="loading"]');
        const icon = notice.querySelector('[data-slot="spinner"]').getBoundingClientRect();
        const title = notice.querySelector('[data-title]').getBoundingClientRect();
        return Math.abs(icon.top + icon.height / 2 - title.top - title.height / 2) < 1;
      })()`), 'question loading spinner aligns vertically with text');
    } finally {
      await js(`window.__restoreQuestionOpen();window.__releaseQuestionOpen()`);
    }
    check('question notification has aligned loading feedback and prevents repeated open actions');
    await waitFor(() => js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${session.id}"] [data-input-flow-panel]'))`), 'in-app reminder opens the exact question');
    assert.equal(await hasDot(), false, 'the presented conversation has no extra orange dot');
    const appRequest = await js(`import('/src/state/inputFlowStore.ts').then(m => m.useInputFlowStore.getState().requests.find(r => r.sessionID === ${q(session.id)}))`);
    await js(`document.querySelector('[data-project-group-key="${projectID}"] [data-sidebar="group-label"] button').click()`);
    await navigate({ session: secondarySessionID });
    await waitFor(hasDot, 'unanswered dot returns after leaving');
    assert.equal(await js(`Array.from(document.querySelectorAll('[data-sonner-toast]')).filter(item => item.dataset.removed !== 'true' && item.textContent.includes(${q(appTitle)})).length`), 0, 'switching conversations never repeats a reminder');
    // This is the same panel-only collapse performed by the inactivity timer.
    await js(`import('/src/state/inputFlowStore.ts').then(m => m.dismissInputFlow(${q(appRequest)}))`);
    assert.equal(await hasDot(), true, 'panel collapse does not acknowledge an unanswered question');
    await navigate({ session: session.id });
    await js(`import('/src/state/inputFlowStore.ts').then(m => m.showInputFlow(${q(appRequest)}))`);
    await waitFor(() => js(`Boolean(document.querySelector('[data-input-flow-panel] input'))`), 'question reopened');
    await js(`document.querySelector('[data-input-flow-panel] input').focus()`);
    await window.webContents.insertText('Use plan A');
    await js(`document.querySelector('[data-input-flow-entry] button:last-child').click()`);
    await waitFor(async () => (await api(`/sessions/${session.id}/input-requests/${encodeURIComponent(appRequest.id)}`)).status === 'answered', 'actual answer acknowledged by backend');
    await navigate({ session: secondarySessionID });
    await waitFor(async () => !await hasDot(), 'answer clears reply attention');
    check('other conversation: one clickable reminder, orange priority, folded project summary, no repeat, panel collapse retention and authoritative answer clearing');

    const ignoreTitle = 'Explicitly ignored reminder';
    nextQuestion = { title: ignoreTitle, type: 'form', waitSeconds: 0, steps: [{ id: 'answer', type: 'text_input', title: 'Which plan?' }] };
    const ignoredTurn = await submit('ignored-reminder');
    await waitFor(() => Boolean(releaseQuestion), 'ignored reminder ready');
    releaseQuestion(); releaseQuestion = undefined;
    await waitFor(() => js(`Array.from(document.querySelectorAll('[data-sonner-toast]')).some(item => item.textContent.includes(${q(ignoreTitle)}))`), 'ignore action shown');
    await waitFor(hasDot, 'ignore candidate orange dot');
    await js(`Array.from(document.querySelectorAll('[data-sonner-toast]')).find(item => item.textContent.includes(${q(ignoreTitle)})).querySelector('[data-cancel]').click()`);
    await waitFor(async () => !await hasDot(), 'explicit ignore acknowledges attention');
    await waitFor(async () => (await api(`/sessions/${session.id}/turns/${ignoredTurn.turnID}`)).status === 'completed', 'ignored asynchronous turn ended');
    const ignoredRequest = await js(`import('/src/state/inputFlowStore.ts').then(m => m.useInputFlowStore.getState().requests.find(r => r.sessionID === ${q(session.id)}))`);
    assert.equal((await api(`/sessions/${session.id}/input-requests/${encodeURIComponent(ignoredRequest.id)}`)).status, 'awaiting_user', 'ignoring attention does not fabricate a backend answer');
    await js(`import('/src/state/inputFlowStore.ts').then(m => m.dismissInputFlow(${q(ignoredRequest)}))`);
    await navigate({ session: session.id });
    check('explicit ignore removes the orange reminder without inventing an answer');

    for (const [mode, waitSeconds] of [['foreground', 60], ['unfocused', 60], ['hidden', 0], ['minimized', 60]]) {
      window.restore(); window.show(); app.focus({ steal: true }); window.focus();
      await waitFor(() => window.isFocused(), 'test window foreground');
      const title = `Notification regression: ${mode}`;
      nextQuestion = { title, type: 'form', waitSeconds, steps: [{ id: 'answer', type: 'text_input', title: 'Which plan?' }] };
      // Submit through the real renderer client so the request carries its UI runtime ID.
      const submitted = await submit(mode);
      await waitFor(() => Boolean(releaseQuestion), 'LLM processing before question');
      if (mode === 'unfocused') {
        // Transfer focus to another real test window; blur alone can leave the
        // foreground HWND focused on Windows when there is no replacement.
        focusWindow = new BrowserWindow({ width: 320, height: 200, show: false,
          title: 'Notification focus fixture', webPreferences: { contextIsolation: true, nodeIntegration: false } });
        await focusWindow.loadURL('about:blank');
        focusWindow.show(); focusWindow.focus();
      }
      if (mode === 'hidden') window.hide();
      if (mode === 'minimized') window.minimize();
      await waitFor(() => mode === 'foreground' ? window.isFocused() : mode === 'hidden' ? !window.isVisible() : mode === 'minimized' ? window.isMinimized() : focusWindow.isFocused() && !window.isFocused(), `${mode} window state`);
      releaseQuestion(); releaseQuestion = undefined;
      await waitFor(() => recorder.deliveries.some(item => item.request.body === title), `${mode} question notification IPC`);
      const delivery = recorder.deliveries.filter(item => item.request.body === title);
      assert.equal(delivery.length, 1, 'one notification attempt per new question');
      assert.equal(delivery[0].result, mode !== 'foreground');
      assert.equal(delivery[0].request.sessionID, session.id);
      assert.equal(delivery[0].request.kind, 'input');
      assert.equal(delivery[0].request.title, 'Pudding');
      const shown = recorder.notifications.filter(item => item.options.body === title);
      assert.equal(shown.length, mode === 'foreground' ? 0 : 1);
      if (shown.length) {
        assert.equal(shown[0].options.silent, false);
        assert.equal(shown[0].options.title, '需要你回复 · Pudding');
      }
      const request = await js(`import('/src/state/inputFlowStore.ts').then(m => m.useInputFlowStore.getState().requests.find(r => r.sessionID === ${q(session.id)}))`);
      assert.equal(request.title, title);
      if (shown.length) {
        // A notification still opens its owner if the user navigated elsewhere.
        await navigate({ session: secondarySessionID });
        shown[0].emit('click');
        await waitFor(() => js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${session.id}"] [data-input-flow-panel]'))`), 'notification click returns to pending question');
        check(`${mode}: new question notifies and clicking returns to its owning conversation`);
      } else check('foreground: new question stays silent');
      await api(`/sessions/${session.id}/input-requests/${encodeURIComponent(request.id)}`, 'POST', { action: 'dismiss' });
      await waitFor(async () => (await api(`/sessions/${session.id}/turns/${submitted.turnID}`)).status === 'completed', 'question turn completed');
      await js(`import('/src/state/inputFlowStore.ts').then(m => m.dismissInputFlow(${q(request)}))`);
      focusWindow?.destroy(); focusWindow = undefined;
    }
    assert.deepEqual(errors, []);
  } finally {
    releaseQuestion?.();
    focusWindow?.destroy();
    await new Promise(resolve => provider.close(resolve));
    recorder.restore();
  }
};
