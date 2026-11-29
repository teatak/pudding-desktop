const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, click, clickText, input, check, screenshot }) => {
  const q = JSON.stringify, textarea = '[data-chat-pane-role="primary"] textarea';
  let summaries = 0;
  const provider = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const compact = JSON.stringify(body.messages).includes('You compact conversation history');
    if (compact) summaries++;
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: compact ? 'Decision: retain the original requirements. Continue the latest task.' : 'Source facts recorded.' }, finish_reason: 'stop' }] })}\n\n`);
    res.end('data: [DONE]\n\n');
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const tr = key => js(`import('/src/i18n/index.ts').then(m=>m.translate(${q(key)}))`);
  const nav = async id => {
    await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});await router.navigate({to:'/',search:{session:${q(id)}}});})()`);
    await waitFor(() => js(`Boolean(document.querySelector(${q(textarea)}))&&new URL(location.href).searchParams.get('session')===${q(id)}`), 'target composer');
  };
  const seed = async title => {
    const session = await api('/sessions', 'POST', { title, provider: 'b16', model: 'fixture' });
    for (let i = 0; i < 3; i++) {
      const turn = await api(`/sessions/${session.id}/submit`, 'POST', { clientMessageID: `source-${i}`, text: i === 0 ? 'Source decisions: ' + 'facts '.repeat(500) : `Recent question ${i}` });
      await waitFor(async () => (await api(`/sessions/${session.id}/turns/${turn.turnID}`)).status === 'completed', 'source turn complete');
    }
    await nav(session.id); return session;
  };
  const idle = () => waitFor(() => js(`import('/src/main.tsx').then(m=>m.router.options.context.queryClient.getMutationCache().getAll().every(m=>m.state.status!=='pending'))`), 'compact settled');
  const mode = value => js(`window.__b16.mode=${q(value)};window.__b16.release=null;void 0;`);
  const draft = id => js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().drafts[${q(id)}]?.text)`);
  const command = async text => {
    await input(textarea, text);
    const button = `button[aria-label=${q(await tr('composer.send'))}]`;
    await waitFor(() => js(`Boolean(document.querySelector(${q(button)})&&!document.querySelector(${q(button)}).disabled)`), 'send enabled');
    await click(button);
  };
  const recovery = () => waitFor(() => js(`Boolean(document.querySelector('[data-compact-recovery]'))`), 'failed command recovery');
  const retry = async () => { await clickText(await tr('common.retry'), '[data-compact-recovery] button'); await idle(); };
  const release = async () => { await js('window.__b16.release();void 0;'); await idle(); };
  const snap = async name => { await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))'); await screenshot(name); };
  const posts = () => js('window.__b16.calls');
  try {
    await api('/settings', 'PUT', { compact_auto_threshold_percent: '0' });
    await api('/providers', 'POST', { id: 'b16', displayName: 'B16 fixture', protocol: 'openai-compatible', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture', models: [{ id: 'fixture', contextWindow: 32000 }] });
    await js(`(()=>{const original=window.fetch,state=window.__b16={mode:'pass',offline:false,calls:[],release:null};window.__b16Restore=()=>window.fetch=original;
      window.fetch=async(url,init)=>{
        const p=new URL(String(url),location.href).pathname;
        if(state.offline&&p.includes('/turns'))throw new TypeError('offline reconciliation');
        if(init?.method!=='POST'||!p.endsWith('/compact'))return original(url,init);
        const mode=state.mode;state.calls.push({path:p,body:JSON.parse(init.body)});
        if(mode.startsWith('hold-fail'))await new Promise(r=>state.release=r);
        if(mode==='api'||mode==='hold-fail-api')return Response.json({error:'unavailable'},{status:503});
        if(mode==='network'||mode==='hold-fail-network')throw new TypeError('offline compact');
        const response=await original(url,init);
        if(mode==='hold-success')await new Promise(r=>state.release=r);
        if(mode==='lost-offline'||mode==='refresh')state.offline=true;
        if(mode.startsWith('lost'))throw new TypeError('lost compact acknowledgement');
        return response;
      };
    })()`);
    for (const locale of ['zh-CN', 'zh-TW', 'en']) {
      await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
      for (const failure of ['api', 'network']) {
        const session = await seed(`${locale} ${failure}`), text = `/compact 保留原始决定与原因 ${locale} ${failure}`;
        await mode(failure); await command(text); await idle(); await recovery();
        assert.equal(await draft(session.id), text); assert.equal(await js(`document.querySelector(${q(textarea)}).value`), text);
        assert.ok((await js(`document.querySelector('[data-compact-recovery]').innerText`)).includes(text));
        const failed = (await posts()).at(-1); const before = summaries;
        await mode('pass'); await retry();
        assert.deepEqual((await posts()).at(-1), failed); assert.equal(summaries, before + 1);
        assert.equal(await draft(session.id), '');
        const turns = (await api(`/sessions/${session.id}/turns`)).turns;
        assert.equal(turns.filter(t => t.clientMessageID === failed.body.clientMessageID).length, 1);
        check(`${locale}: ${failure} preserves the command and hint; explicit retry writes exactly one canonical compact`);
      }
    }
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale('zh-CN'))`);
    for (const outcome of ['hold-fail-api', 'hold-success']) {
      const session = await seed(outcome), other = await api('/sessions', 'POST', { title: 'Other B16 session', provider: 'b16', model: 'fixture' });
      const text = '/compact 原始保留要求 ' + outcome;
      await mode(outcome); await command(text);
      await waitFor(() => js('Boolean(window.__b16.release)'), 'response held');
      assert.equal(await draft(session.id), text);
      await input(textarea, '等待期间的新输入');
      await nav(other.id); await input(textarea, '另一会话的草稿'); await release();
      assert.equal(await draft(other.id), '另一会话的草稿'); assert.equal(await draft(session.id), '等待期间的新输入');
      await nav(session.id); assert.equal(await js(`document.querySelector(${q(textarea)}).value`), '等待期间的新输入');
      if (outcome === 'hold-fail-api') {
        await recovery(); assert.ok((await js(`document.querySelector('[data-compact-recovery]').innerText`)).includes(text)); await snap('failure-retains-original-and-new-input');
        await mode('pass'); await retry(); assert.equal(await draft(session.id), '等待期间的新输入');
      }
      check(`${outcome}: late response targets the original session and preserves new input; failed original remains retryable`);
    }
    for (const outcome of ['lost', 'lost-offline', 'refresh']) {
      const session = await seed(outcome), before = summaries, count = (await posts()).length;
      await mode(outcome); await command('/compact 保留回包丢失前的要求'); await idle();
      assert.equal(summaries, before + 1);
      if (outcome === 'lost-offline') {
        await recovery(); await retry(); assert.equal((await posts()).length, count + 1, 'offline reconciliation must not repeat POST');
        await js('window.__b16.offline=false;void 0;'); await mode('pass'); await retry();
      }
      assert.equal(await draft(session.id), ''); assert.equal((await posts()).length, count + 1);
      if (outcome === 'refresh') {
        const message = await tr('composer.compactRefreshFailed');
        await waitFor(() => js(`Array.from(document.querySelectorAll('[data-sonner-toast][data-visible="true"]')).some(e=>e.textContent.includes(${q(message)})&&getComputedStyle(e).opacity==='1'&&e.getBoundingClientRect().top>=16)`), 'accepted but refresh failed notice');
        await snap('accepted-refresh-failed');
      }
      await js('window.__b16.offline=false;void 0;'); await mode('pass');
      assert.equal((await api(`/sessions/${session.id}/turns`)).turns.filter(t => t.clientMessageID.startsWith('compact:')).length, 1);
      check(`${outcome}: accepted compaction acknowledges only its snapshot and never repeats the provider request`);
    }
    const cancelled = await seed('cancel recovery'); await mode('api'); await command('/compact 可以取消的要求'); await idle(); await recovery();
    await input(textarea, '取消时保留的新草稿'); const beforeCancel = (await posts()).length;
    await clickText(await tr('common.cancel'), '[data-compact-recovery] button');
    assert.equal(await draft(cancelled.id), '取消时保留的新草稿'); assert.equal((await posts()).length, beforeCancel);
    assert.equal(await js(`Boolean(document.querySelector('[data-compact-recovery]'))`), false);
    await snap('cancel-keeps-latest-draft'); check('cancel dismisses the failed request without changing the latest draft or sending a request');
  } finally {
    await js('window.__b16Restore?.();void 0;'); await new Promise(resolve => provider.close(resolve));
  }
};
