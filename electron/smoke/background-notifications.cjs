const assert = require('node:assert/strict');
const http = require('node:http');

// Source renderer/preload/IPC, real daemon approvals and scheduled runs; native
// Notification objects are recorded before presentation by the shared observer.
module.exports = async ({api, js, waitFor, check, screenshot, window, projectID, secondarySessionID, recorder}) => {
  const {app} = require('electron');
  const q = JSON.stringify;
  const errors = [];
  let step, call = 0;
  const output = '## 第 12 手已落 ⚪\n- **白棋**落 `I10`，查看[棋盘](https://example.com/board)。\n' + '下一步等待对手落子。'.repeat(20);
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      const compact = body.messages.some(message => message.role === 'system' && String(message.content).includes('You compact conversation history'));
      const toolModel = body.tools?.some(tool => tool.function.name === 'builtin_command_run');
      let delta = {content: compact ? '已保留关键结论。' : '通知验收'};
      let finish = 'stop';
      if (!compact && toolModel) {
        assert.ok(step, 'only controlled turns use this provider');
        const lastUser = body.messages.findLastIndex(message => message.role === 'user');
        const hasResult = body.messages.slice(lastUser + 1).some(message => message.role === 'tool');
        if (step.hold && !hasResult) {
          step.hold = false;
          await new Promise(resolve => { step.release = resolve; });
        }
        if (step.kind === 'approval' && !hasResult) {
          delta = {tool_calls: [{index: 0, id: `notification-command-${++call}`, type: 'function',
            function: {name: 'builtin_command_run', arguments: JSON.stringify({scope: 'project', command: 'printf notification-test', execution: 'host',
              host_access_reason: 'Isolated notification regression: deny this harmless command before execution.'})}}]};
          finish = 'tool_calls';
        } else delta = {content: output};
      }
      response.writeHead(200, {'Content-Type': 'text/event-stream'});
      response.write(`data: ${JSON.stringify({choices: [{index: 0, delta, finish_reason: finish}]})}\n\n`);
      response.end('data: [DONE]\n\n');
    } catch (error) { errors.push(String(error)); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  try {
    await api('/providers', 'POST', {id: 'notification-smoke', displayName: 'Notification smoke', protocol: 'openai-compatible',
      baseURL: `http://127.0.0.1:${provider.address().port}/v1`,
      models: [{id: 'notifications', contextWindow: 64000, capabilities: {tools: true}, limits: {maxOutputTokens: 2048}}]});
    const session = await api('/sessions', 'POST', {title: '每日新闻搜索任务', approvalMode: 'ask', provider: 'notification-smoke', model: 'notifications', projectID});
    await api(`/sessions/${session.id}`, 'PATCH', {activeMode: 'code', modeLease: 'session'});
    const navigate = id => js(`import('/src/main.tsx').then(async ({router}) => {
      await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});
      await router.navigate({to:'/',search:{session:${q(id)}}});
    })`);
    await navigate(session.id);
    await waitFor(() => js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${session.id}"] textarea'))`), 'notification owner rendered');
    const begin = async (kind, id) => {
      step = {kind, hold: true};
      const turn = await api(`/sessions/${session.id}/submit`, 'POST', {clientMessageID: id, text: id});
      await waitFor(() => Boolean(step.release), 'provider waits before producing output');
      return turn;
    };
    const release = () => { const resume = step.release; step.release = undefined; resume(); };
    const foreground = async () => {
      window.restore(); window.show(); app.focus({steal: true}); window.focus();
      await waitFor(() => window.isFocused(), 'real native foreground');
    };
    const approvals = async () => (await api(`/sessions/${session.id}/approvals`)).approvals;
    const waitApproval = async () => { await waitFor(async () => (await approvals()).length === 1, 'canonical pending approval'); return (await approvals())[0]; };
    const delivered = (kind, id) => recorder.deliveries.filter(item => item.request.kind === kind && item.request.id === id && item.result);
    const completionTitle = '回复已完成 · 每日新闻搜索任务';
    const approvalTitle = '需要审批 · 每日新闻搜索任务';

    await foreground();
    const completed = await begin('completed', 'plain-text-completion');
    window.hide(); release();
    await waitFor(() => delivered('completed', completed.turnID).length === 1, 'background completion delivery');
    const banner = recorder.notifications.find(item => item.options.title === completionTitle);
    assert.ok(banner);
    assert.ok(banner.options.body.includes('白棋落 I10，查看棋盘。'));
    assert.equal(/[\n*`\[\]]/.test(banner.options.body), false);
    assert.ok(Array.from(banner.options.body).length <= 80);
    assert.equal((await api(`/sessions/${session.id}`)).title, session.title);
    check('completion: explicit title, unchanged conversation name, Markdown-free body of at most 80 characters');

    await foreground();
    const waiting = await begin('approval', 'foreground-then-background');
    release();
    const approval = await waitApproval();
    await waitFor(() => recorder.deliveries.some(item => item.request.id === approval.id), 'foreground approval reaches IPC');
    assert.equal(delivered('approval', approval.id).length, 0);
    window.hide();
    await waitFor(() => delivered('approval', approval.id).length === 1, 'background transition recovers approval');
    const notice = recorder.notifications.find(item => item.options.title === approvalTitle);
    assert.ok(notice);
    const request = delivered('approval', approval.id)[0].request;
    assert.equal(await js(`import('/src/lib/desktopBridge.ts').then(m => m.notifyIfBackground(${q(request)}))`), false);
    await navigate(secondarySessionID); await navigate(session.id);
    await waitFor(() => recorder.deliveries.filter(item => item.request.id === approval.id).length > 2, 'subscription recreation re-observes pending approval');
    assert.equal(delivered('approval', approval.id).length, 1);
    await navigate(secondarySessionID);
    notice.emit('click');
    await waitFor(() => js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${session.id}"] [data-approval-panel]'))`), 'notification click returns to approval card');
    await api(`/sessions/${session.id}/approvals/${approval.id}/deny`, 'POST', {});
    await waitFor(async () => (await api(`/sessions/${session.id}/turns/${waiting.turnID}`)).status === 'completed', 'denied command ends without host execution');
    check('approval: foreground silent, background transition notifies, resubscription and duplicate IPC stay silent, click opens exact conversation');

    await foreground();
    await navigate(session.id);
    const otherConversation = await begin('approval', 'other-conversation-approval');
    await navigate(secondarySessionID); release();
    const otherApproval = await waitApproval();
    const findToast = `Array.from(document.querySelectorAll('[data-sonner-toast]')).find(item=>item.dataset.removed!=='true' && item.textContent.includes(${q(session.title)}) && item.textContent.includes('需要审批'))`;
    const dotSelector = `.pudding-session-rail-surface [data-session-item-id="${session.id}"]`;
    const hasDot = () => js(`Boolean(document.querySelector(${q(dotSelector)})?.closest('li')?.querySelector('[data-session-attention="waiting"]'))`);
    await waitFor(() => js(`Boolean(${findToast})`), 'other conversation in-app approval toast');
    await waitFor(hasDot, 'other conversation approval attention dot');
    assert.equal(delivered('approval', otherApproval.id).length, 0, 'foreground uses in-app attention without a native banner');
    assert.equal(await js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${secondarySessionID}"]'))`), true, 'approval does not switch conversations');
    await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['session',${q(session.id)},'approvals']}))`);
    assert.equal(await js(`Array.from(document.querySelectorAll('[data-sonner-toast]')).filter(item=>item.dataset.removed!=='true' && item.textContent.includes(${q(session.title)}) && item.textContent.includes('需要审批')).length`), 1);
    await waitFor(() => js(`(()=>{const toast=${findToast},rect=toast.getBoundingClientRect();return rect.bottom<=innerHeight-8 && rect.top>=0 && Number(getComputedStyle(toast).opacity)===1;})()`), 'approval toast animation settled inside the viewport');
    await screenshot('other-conversation-approval-reminder');
    await js(`(${findToast}).querySelector('[data-action]').click()`);
    await waitFor(() => js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${session.id}"] [data-approval-panel]'))`), 'in-app approval action opens the original card');
    assert.equal(await js(`new URLSearchParams(location.search).get('session')`), session.id, 'approval action changes the canonical conversation route');
    assert.deepEqual(await js(`Array.from(document.querySelectorAll('[data-session-item-id][data-active="true"]')).map(row=>row.dataset.sessionItemId)`), [session.id], 'approval navigation updates sidebar selection to the same conversation');
    // Button background colors transition for 120ms. Capture the final selected
    // row, not the first frame where the old conversation still has its gray fill.
    await waitFor(() => js(`Array.from(document.querySelectorAll('[data-session-item-id]')).every(row=>{getComputedStyle(row).backgroundColor;return row.getAnimations().every(animation=>animation.playState==='finished');})`), 'sidebar selection color transition finished');
    assert.notEqual(await js(`getComputedStyle(document.querySelector('[data-session-item-id="${session.id}"]')).backgroundColor`),
      await js(`getComputedStyle(document.querySelector('[data-session-item-id="${secondarySessionID}"]')).backgroundColor`), 'selected approval conversation has a distinct sidebar background');
    await waitFor(() => js(`!Array.from(document.querySelectorAll('[data-sonner-toast]')).some(item=>item.textContent.includes(${q(session.title)}) && item.textContent.includes('需要审批'))`), 'clicked approval toast finished dismissing');
    await screenshot('other-conversation-approval-opened');
    await api(`/sessions/${session.id}/approvals/${otherApproval.id}/deny`, 'POST', {});
    await waitFor(async () => (await api(`/sessions/${session.id}/turns/${otherConversation.turnID}`)).status === 'completed', 'other conversation approval resolved');
    await navigate(secondarySessionID);
    await waitFor(async () => !await hasDot(), 'canonical resolution clears the attention dot');
    check('other conversation: one in-app toast, orange attention dot, no native banner or automatic navigation, click opens approval, resolution clears attention');

    // Close the target's actual native EventSource before the transient approval
    // is published. Reload then restores it from the daemon's pending snapshot.
    await navigate(secondarySessionID);
    await js(`window.__notificationSources=[];window.__notificationEventSource=window.EventSource;
      window.EventSource=class extends window.__notificationEventSource {constructor(url,options){super(url,options);if(String(url).includes('/sessions/${session.id}/events'))window.__notificationSources.push(this);}};void 0;`);
    await navigate(session.id);
    const disconnected = await begin('approval', 'disconnected-approval');
    await js(`window.__notificationSources.forEach(source=>source.close());`);
    window.hide(); release();
    const missed = await waitApproval();
    const reloaded = new Promise(resolve => window.webContents.once('did-finish-load', resolve));
    window.webContents.reload();
    await reloaded;
    await waitFor(() => js(`Boolean(document.querySelector('.pudding-conversation[data-session-id="${session.id}"] textarea'))`), 'renderer remounted after reload');
    await waitFor(() => delivered('approval', missed.id).length === 1, 'renderer reload recovers missed approval');
    await api(`/sessions/${session.id}/approvals/${missed.id}/deny`, 'POST', {});
    await waitFor(async () => (await api(`/sessions/${session.id}/turns/${disconnected.turnID}`)).status === 'completed', 'recovered approval resolved');
    assert.equal(delivered('approval', missed.id).length, 1);
    check('disconnected approval: canonical snapshot restores one notification across renderer reload');

    // Wait for a fresh live stream after reload before allowing a fast run to
    // finish; a brand-new SSE connection intentionally starts at the tail.
    await navigate(secondarySessionID);
    await js(`window.__notificationSources=[];window.__notificationEventSource=window.EventSource;
      window.EventSource=class extends window.__notificationEventSource {constructor(url,options){super(url,options);if(String(url).includes('/sessions/${session.id}/events'))window.__notificationSources.push(this);}};void 0;`);
    await navigate(session.id);
    const task = await api('/scheduled-tasks', 'POST', {sessionID: session.id, requestID: 'notification-task', name: session.title,
      prompt: 'Check notification completion', schedule: {kind: 'once', timezone: 'UTC'}, delaySeconds: 3600});
    step = {kind: 'completed', hold: true};
    const run = await api(`/scheduled-tasks/${task.id}/runs`, 'POST', {requestID: 'notification-run'});
    await waitFor(() => Boolean(step.release), 'scheduled provider waits');
    window.hide();
    // Core flushes SSE on an event or its 15-second heartbeat, so establish the
    // live stream while the provider is held, before publishing completion.
    await waitFor(() => js(`window.__notificationSources.some(source=>source.readyState===1)`), 'scheduled run has a live SSE subscriber', 30_000);
    release();
    await waitFor(() => recorder.deliveries.some(item => item.producer === 'scheduled' && item.request.runID === run.id && item.request.kind === 'completed'), 'real scheduled notifier observes completion');
    const snapshot = recorder.deliveries.find(item => item.producer === 'scheduled' && item.request.runID === run.id && item.request.kind === 'completed');
    await waitFor(() => recorder.deliveries.some(item => !item.producer && item.request.kind === 'completed' && item.request.id === snapshot.request.id), 'SSE observes the same completed turn');
    assert.equal(delivered('completed', snapshot.request.id).length, 1);
    check('scheduled completion: real SSE and main-process snapshot polling share one delivery');

    const compact = await api(`/sessions/${session.id}/compact`, 'POST', {clientMessageID: 'manual-compression'});
    const marker = `[data-compact-message-id="${compact.summaryMessageID}"]`;
    await waitFor(() => js(`Boolean(document.querySelector(${q(marker)}))`), 'manual compaction saved to the hidden conversation');
    assert.equal(recorder.deliveries.some(({request}) => request.id === compact.turnID), false, 'manual compaction requests no system notification');
    check('manual compaction in the background keeps the history marker without notifying');
    assert.deepEqual(errors, []);
  } finally {
    step?.release?.();
    await new Promise(resolve => provider.close(resolve));
    recorder.restore();
  }
};
