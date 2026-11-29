const assert = require('node:assert/strict');
const http = require('node:http');
const { app, BrowserWindow } = require('electron');

module.exports = async ({ api, js, waitFor, click, check, screenshot, window, recorder }) => {
  let step, otherWindow;
  const errors = [];
  const provider = http.createServer(async (req, res) => {
    try {
      let raw = ''; for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      if (body.messages.some(message => ['system', 'developer'].includes(message.role) && String(message.content).includes('## Personal Assistant Profile'))) {
        assert.ok(step && !step.release, 'only the controlled assistant request waits');
        await new Promise(resolve => { step.release = resolve; });
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'Assistant background activity verified.' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
    } catch (error) { errors.push(String(error)); res.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const q = JSON.stringify;
  const navigate = search => js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${q(search)}}))`);
  const refreshSchedules = () => js("import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['scheduled-tasks']}))");
  const badge = status => `[data-rail-assistant] [data-session-attention="${status}"]`;
  const hasBadge = status => js(`!!document.querySelector(${q(badge(status))})`);
  const foreground = async () => {
    window.restore(); window.show(); app.focus({ steal:true }); window.focus();
    await waitFor(() => js('document.hasFocus() && !document.hidden'), 'main window focused');
  };
  const blur = async () => {
    otherWindow.show(); otherWindow.focus();
    await waitFor(() => otherWindow.isFocused() && !window.isFocused(), 'another native window owns focus');
    await waitFor(() => js('!document.hasFocus()'), 'renderer observes blur');
  };
  try {
    await api('/providers', 'POST', { id:'assistant-activity', displayName:'Activity fixture', protocol:'openai-compatible',
      baseURL:`http://127.0.0.1:${provider.address().port}/v1`, apiKey:'fixture', models:[{ id:'fixture', capabilities:{tools:true}, contextWindow:64000 }] });
    const snapshot = await api('/assistant/open', 'POST', { locale:'zh-CN', provider:'assistant-activity', model:'fixture',
      appearance:await js("import('/src/lib/assistantAppearance.ts').then(m=>m.DEFAULT_ASSISTANT_APPEARANCE)") });
    const sid = snapshot.assistant.sessionID;
    const ordinary = await api('/sessions', 'POST', { title:'Other conversation', provider:'assistant-activity', model:'fixture' });
    await js(`window.__activitySources=[];window.__activitySource=window.EventSource;
      window.EventSource=class extends window.__activitySource {constructor(url,options){super(url,options);if(String(url).includes('/sessions/${sid}/events'))window.__activitySources.push(this)}};void 0`);
    await js("import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries())");
    await navigate({ session:ordinary.id });
    await foreground();
    otherWindow = new BrowserWindow({ width:320, height:200, show:false, title:'Activity focus fixture', webPreferences:{ contextIsolation:true, nodeIntegration:false } });
    await otherWindow.loadURL('about:blank');
    const start = async label => {
      const task = await api('/scheduled-tasks', 'POST', { sessionID:sid, requestID:`activity-${label}`, name:label,
        prompt:`Verify ${label}`, schedule:{kind:'once',timezone:'UTC'}, delaySeconds:3600 });
      await refreshSchedules();
      step = {};
      const run = await api(`/scheduled-tasks/${task.id}/runs`, 'POST', { requestID:`run-${label}` });
      await waitFor(() => Boolean(step.release), `${label} provider held`);
      return { task, run };
    };
    const finish = async execution => {
      step.release(); step.release = undefined;
      await waitFor(async () => (await api(`/scheduled-tasks/${execution.task.id}/runs?limit=1`)).runs[0]?.status==='completed', 'scheduled execution completed');
    };
    await blur();
    const first = await start('background-other-conversation');
    await waitFor(() => js('window.__activitySources.filter(source=>source.readyState!==2).length===1 && window.__activitySources.some(source=>source.readyState===1)'), 'one assistant stream while another conversation is selected', 30_000);
    await waitFor(() => hasBadge('running'), 'assistant running indicator');
    await finish(first);
    await waitFor(() => hasBadge('completed'), 'background assistant completion dot');
    await waitFor(() => recorder.deliveries.some(delivery=>delivery.result && delivery.request.kind==='completed' && delivery.request.sessionID===sid), 'native completion notification');
    assert.equal(await js('new URLSearchParams(location.search).get("session")'), ordinary.id);
    await foreground();
    assert.equal(await hasBadge('completed'), true, 'focusing another conversation cannot acknowledge the assistant');
    await screenshot('assistant-unread-other-conversation');
    await blur();
    await navigate({ view:'assistant' });
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    assert.equal(await hasBadge('completed'), true, 'opening the route in an unfocused window is not reading');
    await foreground();
    await waitFor(async () => !(await hasBadge('completed')), 'viewing the assistant acknowledges completion');
    check('assistant scheduled completion has one background stream, native notification and unread dot; only an actual focused view acknowledges it');

    await blur();
    const mounted = await start('mounted-but-unfocused');
    await finish(mounted);
    await waitFor(() => hasBadge('completed'), 'mounted assistant in another window remains unread');
    await foreground();
    await waitFor(async () => !(await hasBadge('completed')), 'focus acknowledges the mounted assistant');
    const visible = await start('foreground-reading');
    await finish(visible);
    await refreshSchedules();
    assert.equal(await hasBadge('completed'), false, 'foreground reading does not leave an unread dot');
    for (const mode of ['hidden', 'minimized']) {
      const execution = await start(`mounted-${mode}`);
      if (mode==='hidden') window.hide(); else window.minimize();
      await waitFor(() => (mode==='hidden' ? !window.isVisible() : window.isMinimized()), `${mode} native window`);
      await waitFor(() => js('!document.hasFocus()'), `${mode} renderer is not reading`);
      await finish(execution);
      await waitFor(() => hasBadge('completed'), `${mode} completion remains unread`);
      await foreground();
      await waitFor(async () => !(await hasBadge('completed')), `restoring ${mode} assistant acknowledges completion`);
    }
    check('mounted background and focused foreground completions use viewing state rather than event subscription ownership');

    await navigate({ session:ordinary.id });
    const missed = await start('missed-terminal-event');
    await waitFor(() => hasBadge('running'), 'tracked turn before disconnect');
    await refreshSchedules();
    await js('window.__activitySources.forEach(source=>source.close())');
    window.hide();
    // Electron keeps document.hidden false with background throttling disabled;
    // native visibility and actual focus establish this scenario instead.
    await waitFor(() => !window.isVisible(), 'hidden native window');
    await waitFor(() => js('!document.hasFocus()'), 'hidden renderer is not reading');
    await finish(missed);
    await waitFor(() => hasBadge('completed'), 'background schedule snapshot reconciles the missed terminal event', 30_000);
    await foreground();
    assert.equal(await hasBadge('completed'), true, 'restoring another conversation retains completion');
    // A compact Studio composer owns an SSE stream but does not show history.
    const page = await api('/studio/items','POST',{kind:'page',name:'Activity fixture page',body:'Background assistant activity'});
    await js(`Promise.all([import('/src/state/aiRequestTargetStore.ts'),import('/src/state/studioConversationStore.ts')]).then(([a,s])=>{
      a.useAIRequestTargetStore.getState().select('studio:workspace',${q(sid)});s.useStudioConversationStore.getState().update({mode:'compact',expanded:'compact',presentation:'floating'});
    })`);
    await navigate({ view:'studio', item:page.id });
    await waitFor(() => js(`!!document.querySelector('[data-studio-conversation][data-session-id="${sid}"]')`), 'Studio selects the assistant');
    assert.equal(await js(`import('/src/state/overlayStore.ts').then(m=>m.useOverlayStore.getState().completedSessions[${q(sid)}])`), true, 'compact Studio chat does not mark unseen history read');
    await js("import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({mode:'full',expanded:'full'}))");
    await waitFor(() => js(`import('/src/state/overlayStore.ts').then(m=>!m.useOverlayStore.getState().completedSessions[${q(sid)}])`), 'expanded Studio history acknowledges completion');
    check('hidden-window polling reconciles a missed ending without a stuck spinner; compact Studio retains unread until history opens');
    assert.deepEqual(errors, []);
    assert.equal((await api('/sessions')).sessions.some(session=>session.id===sid), false, 'assistant never enters the ordinary list');
  } finally {
    step?.release?.(); otherWindow?.destroy(); provider.closeAllConnections();
    await new Promise(resolve=>provider.close(resolve)); recorder.restore();
  }
};
