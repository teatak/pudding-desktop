// Exercise delayed/lost submit responses against real Core and the source UI.
const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, click, check, screenshot }) => {
  const failures = [], streams = new Set();
  const provider = http.createServer(async (request, response) => {
    try {
      let raw = '';
      for await (const chunk of request) raw += chunk;
      const body = JSON.parse(raw);
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const hold = body.tools?.length && /B05_HOLD|B05 immediate steer|B05 rejected direct steer|B05 promoted queue row/.test(JSON.stringify(body.messages.at(-1)));
      response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'Draft regression reply' }, finish_reason: hold ? null : 'stop' }] })}\n\n`);
      if (hold) { streams.add(response); response.on('close', () => streams.delete(response)); }
      else response.end('data: [DONE]\n\n');
    } catch (error) { failures.push(error.message); response.destroy(error); }
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const q = JSON.stringify, area = '[data-chat-pane-role="primary"] textarea';
  const draft = id => js(`(async () => { const {useSessionDraftStore} = await import('/src/state/sessionDraftStore.ts'); return useSessionDraftStore.getState().drafts[${q(id)}]; })()`);
  const navigate = async id => {
    await js(`(async () => { const {router} = await import('/src/main.tsx'); await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']}); await router.navigate({to:'/',search:{session:${q(id)}}}); })()`);
    await waitFor(() => js(`Boolean(document.querySelector(${q(area)}))`), 'session composer');
    await waitFor(async () => (await draft(id)) && await js(`document.querySelector(${q(area)}).value`) === (await draft(id)).text, 'matching session draft');
  };
  const type = async (id, text) => {
    await js(`(() => { const e = document.querySelector(${q(area)}); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${q(text)}); e.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    await waitFor(async () => (await draft(id))?.text === text, 'typed draft saved');
  };
  const send = async () => {
    const selector = '[data-chat-pane-role="primary"] button[type="submit"]:not(:disabled)';
    await waitFor(() => js(`Boolean(document.querySelector(${q(selector)}))`), 'enabled send control');
    await click(selector);
  };
  const pressGuideShortcut = (repeat = false) => js(`document.querySelector(${q(area)}).dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',${process.platform === 'darwin' ? 'metaKey' : 'ctrlKey'}:true,repeat:${repeat},bubbles:true,cancelable:true}))`);
  const idle = id => waitFor(() => js(`(async () => { const {router}=await import('/src/main.tsx'); return router.options.context.queryClient.getMutationCache().getAll().filter(m=>m.state.variables?.sessionID===${q(id)}).every(m=>m.state.status!=='pending'); })()`), 'submit callback settled');
  const fault = (id, mode, suffix = `/sessions/${id}/submit`) => js(`(() => {
    window.__b05Restore?.(); const original=window.fetch;
    window.__b05Requests=[]; window.__b05Ack=null; window.__b05Release=null; window.__b05Send=null;
    window.__b05Restore=()=>{window.fetch=original;delete window.__b05Restore;};
    window.fetch=async(input,init)=>{
      if(init?.method!=='POST'||!String(input).endsWith(${q(suffix)})) return original(input,init);
      const request=JSON.parse(init.body); window.__b05Requests.push(request);
      if(window.__b05Requests.length===1 && ${q(mode)}==='server') return Response.json({error:'fixture_unavailable'},{status:503});
      if(window.__b05Requests.length===1 && ${q(mode)}==='hold-direct') await new Promise(resolve=>window.__b05Send=resolve);
      const response=await original(input,init);
      window.__b05Ack=await response.clone().json();
      if(window.__b05Requests.length===1){
        if(['hold','hold-direct'].includes(${q(mode)})) await new Promise(resolve=>window.__b05Release=resolve);
        if(${q(mode)}==='lost') throw new TypeError('fixture response lost after acceptance');
      }
      return response;
    };
  })()`);
  const accepted = () => waitFor(() => js('Boolean(window.__b05Ack?.turnID || window.__b05Ack?.queued)'), 'Core accepted submission');
  const users = async id => (await api(`/sessions/${id}/turns`)).turns.flatMap(turn => turn.messages.filter(message => message.role === 'user'));
  const complete = (id, count) => waitFor(async () => {
    const turns = (await api(`/sessions/${id}/turns`)).turns;
    return turns.length === count && turns.every(turn => turn.status === 'completed');
  }, 'canonical completed turns');
  const create = title => api('/sessions', 'POST', { title, provider: 'draft-submit', model: 'fixture' });
  try {
    await api('/providers', 'POST', { id: 'draft-submit', displayName: 'Draft submit', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'fixture', contextWindow: 64000, capabilities: { tools: true }, limits: { maxOutputTokens: 2048 } }] });
    await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});})()`);
    const shortcutSession = await create('B05 queue head shortcut');
    const sessionPath = `/sessions/${shortcutSession.id}`;
    const shortcutTurn = await api(sessionPath + '/submit', 'POST', { text: 'B05_HOLD', clientMessageID: 'shortcut-turn' });
    const headID = 'shortcut-head', otherID = 'shortcut-other';
    await api(sessionPath + '/submit', 'POST', { text: 'later', clientMessageID: otherID });
    await api(sessionPath + '/submit', 'POST', { text: 'B05 promoted queue row via shortcut', clientMessageID: headID });
    await api(sessionPath + '/queued-inputs/reorder', 'POST', { clientMessageIDs: [headID, otherID] });
    await navigate(shortcutSession.id);
    const guideName = await js(`import('/src/i18n/index.ts').then(m=>m.translate('transcript.guideQueued'))`);
    const headGuide = `[data-queued-input="${headID}"]:first-child button[aria-label=${q(guideName)}]:not(:disabled)`;
    await waitFor(() => js(`!!document.querySelector(${q(headGuide)})`), 'reordered head ready to guide');
    assert.equal((await draft(shortcutSession.id)).text, '');
    await pressGuideShortcut();
    await waitFor(async () => (await api(sessionPath + '/turns/' + shortcutTurn.turnID)).messages.some(message => message.clientMessageID === headID), 'shortcut steered the head into the active turn');
    await idle(shortcutSession.id);
    await pressGuideShortcut(true);
    await idle(shortcutSession.id);
    assert.deepEqual((await api(sessionPath + '/queued-inputs')).queuedInputs.map(input => input.clientMessageID), [otherID]);
    await api(sessionPath + '/cancel', 'POST');
    await waitFor(async () => (await api(sessionPath + '/turns')).turns.some(t => t.clientMessageID === otherID && t.status === 'completed'), 'remaining message sent normally');
    check('empty composer shortcut steers only the visible queue head, including after reordering');

    const refresh = await create('B05 failed delivery after reload');
    const refreshRetry = '[data-transcript-message-role="user"] [data-retry-delivery]';
    await navigate(refresh.id); await type(refresh.id, 'B05 recover original'); await fault(refresh.id, 'server'); await send();
    await waitFor(() => js(`!!document.querySelector(${q(refreshRetry)})`), 'failed delivery before reload');
    const [beforeReload] = await js('window.__b05Requests');
    await type(refresh.id, 'B05 typed before reload');
    await js('setTimeout(()=>location.reload(),0);void 0');
    await waitFor(() => js(`!window.__b05Restore && !!document.querySelector(${q(refreshRetry)})`).catch(() => false), 'failed row restored');
    assert.equal(await js(`document.querySelector(${q(area)}).value`), 'B05 typed before reload');
    await fault(refresh.id, 'record'); await click(refreshRetry); await complete(refresh.id, 1);
    assert.deepEqual(await js('window.__b05Requests'), [beforeReload]);
    assert.equal((await users(refresh.id))[0].text, 'B05 recover original');
    assert.equal((await draft(refresh.id)).text, 'B05 typed before reload');
    check('after reload the original row retries once with its original ID and the newer draft remains editable');
    await js('window.__b05Restore()');

    const a = await create('B05 later draft'), b = await create('B05 other session');
    await navigate(a.id); await type(a.id, 'B05 first submitted message');
    await fault(a.id, 'hold'); await send(); await accepted();
    assert.equal(await js(`document.querySelector(${q(area)}).value`), '');
    await type(a.id, 'B05 later unsent message');
    await js(`(() => { const input=document.querySelector('[data-chat-pane-role="primary"] input[type="file"]'); const files=new DataTransfer(); files.items.add(new File(['later attachment content'],'later-b05.txt',{type:'text/plain'})); input.files=files.files; input.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    await waitFor(async () => (await draft(a.id)).attachments.some(item => item.name === 'later-b05.txt' && item.status === 'uploaded'), 'later file uploaded');
    await screenshot('later-draft-before-ack');
    await js('window.__b05Release()'); await idle(a.id);
    assert.equal((await draft(a.id)).text, 'B05 later unsent message');
    assert.equal((await draft(a.id)).attachments.length, 1);
    assert.equal(await js(`document.querySelector(${q(area)}).value`), 'B05 later unsent message');
    await screenshot('later-draft-after-ack');
    await complete(a.id, 1);
    assert.deepEqual((await users(a.id)).map(message => message.text), ['B05 first submitted message']);
    check('delayed acknowledgement preserves later text and a real uploaded attachment in the UI and draft');
    await send(); await waitFor(() => js('window.__b05Requests.length===2'), 'second request'); await idle(a.id); await complete(a.id, 2);
    const requests = await js('window.__b05Requests');
    assert.notEqual(requests[0].clientMessageID, requests[1].clientMessageID);
    const later = (await users(a.id)).find(message => message.text === 'B05 later unsent message');
    assert.ok(later.parts.some(part => part.type === 'attachment' && part.name === 'later-b05.txt'));
    assert.equal((await draft(a.id)).text, ''); assert.equal((await draft(a.id)).attachments.length, 0);
    check('retained draft sends independently with a new ID, one canonical message and its attachment; unchanged content clears');

    await type(a.id, 'B05 switch origin'); await fault(a.id, 'hold'); await send(); await accepted();
    await type(a.id, 'B05 origin later draft');
    await navigate(b.id); await type(b.id, 'B05 destination draft');
    await js('window.__b05Release()'); await idle(a.id);
    assert.equal((await draft(a.id)).text, 'B05 origin later draft');
    assert.equal((await draft(b.id)).text, 'B05 destination draft');
    assert.equal(await js(`document.querySelector(${q(area)}).value`), 'B05 destination draft');
    await navigate(a.id);
    assert.equal(await js(`document.querySelector(${q(area)}).value`), 'B05 origin later draft');
    check('switching conversations during a delayed response preserves both drafts and targets the original session');

    for (const mode of ['server', 'lost']) for (const edit of [false, true]) {
      const session = await create(`B05 ${mode} ${edit ? 'edited' : 'retry'}`);
      const original = `B05 ${mode} original ${edit}`, replacement = `B05 ${mode} changed`;
      await navigate(session.id); await type(session.id, original); await fault(session.id, mode); await send();
      await waitFor(() => js('window.__b05Requests.length===1'), 'first attempt'); await idle(session.id);
      assert.equal((await draft(session.id)).text, '');
      if (edit) await type(session.id, replacement);
      if (mode === 'server') {
        assert.equal((await users(session.id)).length, 0);
        await click('[data-transcript-message-role="user"] [data-retry-delivery]');
        await waitFor(() => js('window.__b05Requests.length===2'), 'retry on failed message');
        { const [initial, retried] = await js('window.__b05Requests'); assert.deepEqual(retried, initial); }
      }
      await complete(session.id, 1);
      await waitFor(() => js('!document.querySelector("[data-retry-delivery]")'), 'canonical history confirms delivery');
      assert.equal((await draft(session.id)).text, edit ? replacement : '');
      if (edit) {
        await send(); await complete(session.id, 2);
        const attempts = await js('window.__b05Requests');
        assert.notEqual(attempts[0].clientMessageID, attempts.at(-1).clientMessageID);
      }
      assert.deepEqual((await users(session.id)).map(message => message.text).sort(), (edit ? [original, replacement] : [original]).sort());
      check(`${mode}: accepts the original once and preserves independent later input (edited=${edit})`);
    }

    const running = await create('B05 queue');
    const turn = await api(`/sessions/${running.id}/submit`, 'POST', { clientMessageID: 'b05-hold', text: 'B05_HOLD' });
    await navigate(running.id);
    await waitFor(async () => (await api(`/sessions/${running.id}/turns/${turn.turnID}`)).status === 'running', 'running turn');
    await type(running.id, 'B05 queued input'); await fault(running.id, 'hold'); await send(); await accepted();
    assert.equal(await js('window.__b05Ack.queued'), true);
    assert.equal(await js(`document.querySelector(${q(area)}).value`), '');
    await type(running.id, 'B05 next queue draft'); await js('window.__b05Release()'); await idle(running.id);
    assert.equal((await draft(running.id)).text, 'B05 next queue draft');
    assert.equal((await api(`/sessions/${running.id}/queued-inputs`)).queuedInputs.filter(input => input.text === 'B05 queued input').length, 1);
    check('a delayed queue acceptance also preserves the later draft');
    await waitFor(() => streams.size === 1, 'original model response is held open');
    await type(running.id, 'B05 immediate steer');
    const turnUsers = `[data-transcript-attempt-id="${turn.turnID}"] [data-transcript-message-role="user"]`;
    await fault(running.id, 'hold-direct', `/sessions/${running.id}/turns/${turn.turnID}/steer`);
    await pressGuideShortcut();
    await waitFor(() => js(`!!window.__b05Send && [...document.querySelectorAll(${q(turnUsers)})].some(el=>el.textContent.includes('B05 immediate steer') && el.querySelector('[role="status"]'))`), 'pending guide shown on its target turn');
    assert.equal(await js(`document.querySelector('[data-composer-queue]').textContent.includes('B05 immediate steer')`), false);
    assert.equal(await js(`document.querySelector(${q(area)}).value`), '');
    await type(running.id, 'B05 after steer'); await js('window.__b05Send()'); await accepted();
    await js('window.__b05Release()'); await idle(running.id);
    // Core applies the guide at the model boundary, after the held response finishes.
    for (const stream of streams) {
      stream.end('data: ' + JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n');
    }
    await waitFor(() => js(`(() => { const guides=[...document.querySelectorAll(${q(turnUsers)})].filter(el=>el.textContent.includes('B05 immediate steer')); return guides.length===1 && !guides[0].querySelector('[role="status"]'); })()`), 'one confirmed guide on the original turn');
    assert.equal((await draft(running.id)).text, 'B05 after steer');
    const steered = await api(`/sessions/${running.id}/turns/${turn.turnID}`);
    assert.equal(steered.messages.filter(message => message.role === 'user' && message.text === 'B05 immediate steer').length, 1);
    check('a delayed immediate-steer response also preserves the later draft and writes to the original turn');
    for (const steer of [false, true]) {
      const text = steer ? 'B05 rejected direct steer' : 'B05 rejected queued message';
      const suffix = steer ? `/sessions/${running.id}/turns/${turn.turnID}/steer` : `/sessions/${running.id}/submit`;
      await type(running.id, text); await fault(running.id, 'server', suffix);
      if (steer) await pressGuideShortcut();
      else await send();
      const retry = (steer ? turnUsers : '[data-composer-queue]') + ' [data-retry-delivery]';
      await waitFor(() => js(`Boolean(document.querySelector(${q(retry)}))`), 'failed message owns retry');
      assert.equal(await js(`document.querySelector(${q(area)}).value`), '');
      await type(running.id, 'B05 keep drafting'); await click(retry);
      await waitFor(() => js('window.__b05Requests.length===2 && !!window.__b05Ack'), 'retry accepted');
      { const [initial, retried] = await js('window.__b05Requests'); assert.deepEqual(retried, initial); }
      assert.equal((await draft(running.id)).text, 'B05 keep drafting');
      if (steer) assert.equal((await api(`/sessions/${running.id}/turns/${turn.turnID}`)).messages.filter(m => m.text === text).length, 1);
      else assert.equal((await api(`/sessions/${running.id}/queued-inputs`)).queuedInputs.filter(i => i.text === text).length, 1);
      check(`rejected ${steer ? 'steer' : 'queue'} retries the original payload on the same destination and leaves later typing alone`);
    }
    const promote = await api(`/sessions/${running.id}/submit`, 'POST', { text: 'B05 promoted queue row', clientMessageID: 'b05-promote' });
    assert.ok(promote.queued);
    const row = '[data-queued-input="b05-promote"]';
    const guideLabel = await js(`import('/src/i18n/index.ts').then(m=>m.translate('transcript.guideQueued'))`);
    const guide = `${row} button[aria-label=${q(guideLabel)}]:not(:disabled)`;
    await fault(running.id, 'server', `/sessions/${running.id}/queued-inputs/b05-promote/steer`);
    await waitFor(() => js(`!!document.querySelector(${q(guide)})`), 'persisted queue row can steer');
    await click(guide);
    const retryGuide = row + ' [data-retry-delivery]';
    await waitFor(() => js(`!!document.querySelector(${q(retryGuide)})`), 'rejected queue-row steer');
    await click(retryGuide);
    await waitFor(async () => (await api(`/sessions/${running.id}/turns/${turn.turnID}`)).messages.some(m => m.clientMessageID === 'b05-promote'), 'queued item steered into original turn');
    { const [initial, retried] = await js('window.__b05Requests'); assert.deepEqual(retried, initial); }
    assert.equal((await draft(running.id)).text, 'B05 keep drafting');
    check('queue-row steer also retries on the same item and never touches the editor');

    await api(`/sessions/${running.id}/cancel`, 'POST');
    await waitFor(async () => (await api(`/sessions/${running.id}/turns`)).turns.some(item =>
      item.status === 'completed' && item.messages.some(message => message.role === 'user' && message.text === 'B05 queued input')),
    'queued turn completes before fixture shutdown');
    assert.deepEqual(failures, []);
  } finally {
    await js('window.__b05Send?.();window.__b05Release?.();window.__b05Restore?.();').catch(() => {});
    for (const response of streams) response.destroy();
    provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve));
  }
};
