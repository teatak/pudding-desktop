const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, click, clickElement, clickText, check, screenshot, window }) => {
  const q = JSON.stringify;
  let contextWindow = 64000;
  const provider = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'fixture-model', context_length: contextWindow }] }));
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const profile = { id: 'b15-sync', displayName: 'B15 sync', brand: 'openrouter', protocol: 'openai-compatible',
    baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: 'fixture-key', models: [{ id: 'fixture-model', contextWindow: 32000 }] };
  const tr = key => js(`import('/src/i18n/index.ts').then(m=>m.translate(${q(key)}))`);
  const navigate = search => js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});await router.navigate({to:'/',search:${q(search)}});})()`);
  const idle = () => waitFor(() => js(`import('/src/main.tsx').then(m=>m.router.options.context.queryClient.getMutationCache().getAll().every(m=>m.state.status!=='pending'))`), 'provider operation settled');
  const cached = () => js(`import('/src/main.tsx').then(m=>m.router.options.context.queryClient.getQueryData(['providers']).providers)`);
  const gone = () => waitFor(() => js(`!document.querySelector('[role="alertdialog"],[role="dialog"]')`), 'confirmation closed');
  const mode = (operation, value) => js(`window.__b15[${q(operation)}]=${q(value)};void 0;`);
  const messages = () => js(`window.__b15Toast.getHistory().slice(window.__b15.toastStart).flatMap(x=>'title' in x?[String(x.title)]:[])`);
  const resetNotices = () => js(`window.__b15Toast.dismiss();window.__b15.toastStart=window.__b15Toast.getHistory().length;void 0;`);
  const visibleToast = message => waitFor(() => js(`Array.from(document.querySelectorAll('[data-sonner-toast][data-visible="true"]')).some(e=>e.textContent.includes(${q(message)})&&getComputedStyle(e).opacity==='1')`), 'localized provider failure visible');
  const deleteButton = () => '[role="alertdialog"] [data-slot="alert-dialog-action"]';
  const syncButton = async () => `button[aria-label=${q(await tr('picker.syncModels'))}]`;
  const openDelete = async id => {
    const p = await api(`/providers/${id}`);
    await clickElement(`Array.from(document.querySelectorAll('[data-settings-page="model"] [role="listitem"]')).find(e=>e.textContent.includes(${q(p.displayName)})).querySelector('button[aria-label="'+${q(await tr('common.delete'))}+'"]')`);
  };
  const createDeleteTarget = async id => {
    await api('/providers', 'POST', { ...profile, brand: '', id, displayName: id });
    await navigate({ view: 'settings', section: 'model' });
    await openDelete(id);
  };
  const release = async () => { await js('window.__b15.release();void 0;'); await idle(); };
  const count = operation => js(`window.__b15.calls.filter(c=>c.operation===${q(operation)}).length`);
  const openPicker = async () => {
    await click('.pudding-composer-model-picker');
    if (await js(`Boolean(document.querySelector('[data-model-catalog-open]'))`)) await click('[data-model-catalog-open]');
  };
  await api('/providers', 'POST', profile);
  const session = await api('/sessions', 'POST', { title: 'B15 operations', provider: profile.id, model: 'fixture-model' });
  await js(`(async()=>{
    const source=await(await fetch('/src/hooks/useSessionMetadata.ts')).text();
    const url=source.match(/from ["']([^"']*sonner[^"']*)["']/)[1];window.__b15Toast=(await import(url)).toast;
    const original=window.fetch,state=window.__b15={delete:'pass',sync:'hold',reads:false,calls:[],release:null,toastStart:window.__b15Toast.getHistory().length};
    window.__b15Restore=()=>window.fetch=original;
    window.fetch=async(url,init)=>{
      const path=new URL(String(url),location.href).pathname,method=init?.method||'GET';
      if(state.reads&&method==='GET'&&path==='/providers')throw new TypeError('offline catalog read fixture');
      const operation=method==='DELETE'&&path.startsWith('/providers/')?'delete':method==='POST'&&path.endsWith('/sync')?'sync':null;
      if(!operation)return original(url,init);
      const mode=state[operation];state.calls.push({operation,path});
      if(mode==='api')return Response.json({error:'unavailable'},{status:503});
      if(mode==='network')throw new TypeError('offline provider operation fixture');
      const response=await original(url,init);
      if(mode==='hold')await new Promise(r=>state.release=r);
      if(mode==='lost')throw new TypeError('lost provider operation acknowledgement');
      return response;
    };
  })()`);
  try {
    for (const locale of ['zh-CN', 'zh-TW', 'en']) {
      await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
      for (const fault of ['api', 'network']) {
        const id = `b15-delete-${locale}-${fault}`;
        await createDeleteTarget(id); await mode('delete', fault); const before = await count('delete');
        await click(deleteButton()); await idle();
        assert.equal(await js(`document.querySelector('[role="alertdialog"] [role="alert"]').textContent`), await tr('provider.deleteFailed'));
        assert.equal(await js(`document.querySelector(${q(deleteButton())}).textContent.trim()`), await tr('common.retry'));
        assert.ok((await cached()).some(p=>p.id===id)); assert.equal((await api(`/providers/${id}`)).id, id);
        assert.equal(await count('delete'), before + 1);
        await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
        await screenshot(`b15-delete-${locale}-${fault}`);
        await mode('delete', 'pass'); await click(deleteButton()); await idle(); await gone();
        assert.equal((await cached()).some(p=>p.id===id), false);
        assert.equal((await api('/providers')).providers.some(p=>p.id===id), false);
        check(`${locale} ${fault}: deletion failure retains the confirmation and actual configuration; explicit retry deletes successfully`);
      }
    }

    await createDeleteTarget('b15-delete-lost'); await mode('delete', 'lost'); const lostCount = await count('delete');
    await click(deleteButton()); await idle(); await gone();
    assert.equal(await count('delete'), lostCount + 1);
    assert.equal((await cached()).some(p=>p.id==='b15-delete-lost'), false);
    check('lost DELETE acknowledgement reconciles the committed deletion and closes the confirmation without another DELETE');

    await createDeleteTarget('b15-delete-pending'); await mode('delete', 'hold'); await js('window.__b15.release=null;void 0;');
    const pendingCount = await count('delete'); await click(deleteButton());
    await waitFor(() => js('Boolean(window.__b15.release)'), 'delete response held after Core committed');
    assert.equal(await js(`document.querySelector(${q(deleteButton())}).disabled`), true);
    await js(`document.querySelector(${q(deleteButton())}).click();void 0;`);
    await click('[role="alertdialog"] [data-dialog-dismiss]');
    assert.equal(await count('delete'), pendingCount + 1);
    assert.ok(await js(`Boolean(document.querySelector('[role="alertdialog"]'))`));
    await release(); await gone();
    check('pending deletion disables repeats and keeps its confirmation until the response and canonical refresh finish');

    await mode('sync', 'hold'); await resetNotices(); await js('window.__b15.release=null;void 0;');
    await navigate({ session: session.id }); await openPicker();
    await waitFor(() => js('Boolean(window.__b15.release)'), 'automatic sync held');
    assert.equal(await js(`document.querySelector(${q(await syncButton())}).disabled`), true);
    const autoCount = await count('sync');
    await js(`document.querySelector(${q(await syncButton())}).click();void 0;`);
    assert.equal(await count('sync'), autoCount);
    await release(); assert.equal((await api(`/providers/${profile.id}`)).models[0].contextWindow, contextWindow);
    assert.deepEqual(await messages(), []);
    check('automatic sync shares visible pending state with the manual button, prevents duplicate requests and refreshes real model metadata');

    for (const locale of ['zh-CN', 'zh-TW', 'en']) {
      await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
      // Locale changes resize and reposition the open catalog. Wait for its
      // actual target geometry before delivering native pointer input.
      await js(`new Promise(resolve=>{let previous='',stable=0;const frame=()=>{const r=document.querySelector(${q(await syncButton())}).getBoundingClientRect();const next=JSON.stringify([r.x,r.y,r.width,r.height]);stable=next===previous?stable+1:0;previous=next;if(stable>=10)resolve();else requestAnimationFrame(frame);};requestAnimationFrame(frame);})`);
      for (const fault of ['api', 'network']) {
        await mode('sync', fault); await resetNotices(); const before = await count('sync');
        await click(await syncButton()); await idle(); await visibleToast(await tr('provider.syncFailed'));
        assert.deepEqual(await messages(), [await tr('provider.syncFailed')]); assert.equal(await count('sync'), before + 1);
        assert.equal(await js(`document.querySelector(${q(await syncButton())}).disabled`), false);
        assert.deepEqual((await cached()).find(p=>p.id===profile.id), await api(`/providers/${profile.id}`));
        await screenshot(`b15-sync-${locale}-${fault}`);
        await resetNotices(); await mode('sync', 'pass'); contextWindow += 1000;
        await click(await syncButton()); await idle();
        assert.equal((await cached()).find(p=>p.id===profile.id).models[0].contextWindow, contextWindow);
        assert.deepEqual(await messages(), []);
        assert.ok(await js(`Boolean(document.querySelector('[data-model-option="b15-sync:fixture-model"]'))`));
        check(`${locale} ${fault}: manual sync shows one localized failure, keeps the catalog open and retries to the real current model metadata`);
      }
    }

    await resetNotices(); await mode('sync', 'lost'); contextWindow += 1000; const syncCount = await count('sync');
    await click(await syncButton()); await idle(); await visibleToast(await tr('provider.syncFailed'));
    assert.equal(await count('sync'), syncCount + 1);
    assert.equal((await cached()).find(p=>p.id===profile.id).models[0].contextWindow, contextWindow);
    assert.deepEqual((await cached()).find(p=>p.id===profile.id), await api(`/providers/${profile.id}`));
    check('lost sync acknowledgement reports uncertainty, reloads committed metadata and does not repeat the synchronization');

    await resetNotices(); await mode('sync', 'pass'); contextWindow += 1000;
    await js('window.__b15.reads=true;void 0;'); await click(await syncButton()); await idle();
    await visibleToast(await tr('provider.refreshFailed'));
    assert.equal((await api(`/providers/${profile.id}`)).models[0].contextWindow, contextWindow);
    assert.notEqual((await cached()).find(p=>p.id===profile.id).models[0].contextWindow, contextWindow);
    await screenshot('b15-catalog-refresh-failed');
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await navigate({ view: 'settings', section: 'model' });
    await waitFor(() => js(`Boolean(document.querySelector('[data-settings-page="model"] [role="alert"]'))`), 'catalog read failure');
    await js('window.__b15.reads=false;void 0;'); await clickText(await tr('common.refresh'), '[data-settings-page="model"] button');
    await waitFor(async () => (await cached()).find(p=>p.id===profile.id).models[0].contextWindow===contextWindow, 'explicit list refresh reconciles metadata');
    check('accepted sync with failed catalog read reports the read failure; settings refresh recovers actual state without fabricating a successful list update');

    await resetNotices(); await mode('sync', 'network'); const backgroundCount = await count('sync');
    await navigate({ session: session.id }); await openPicker();
    await waitFor(async () => await count('sync') > backgroundCount, 'automatic failure actually requested'); await idle();
    assert.deepEqual(await messages(), []);
    assert.equal(await js(`document.querySelector(${q(await syncButton())}).disabled`), false);
    check('failed automatic synchronization stays silent and leaves explicit synchronization available');
  } finally {
    await js('window.__b15.reads=false;window.__b15Restore?.();void 0;');
    await new Promise(resolve => provider.close(resolve));
  }
};
