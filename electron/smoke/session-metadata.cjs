const assert = require('node:assert/strict');

module.exports = async ({ api, js, waitFor, click, clickText, input, check, screenshot }) => {
  const q = JSON.stringify;
  const row = id => `[data-session-item-id="${id}"]`;
  const field = 'input[aria-label="重命名"],input[aria-label="重新命名"],input[aria-label="Rename"]';
  const navigate = id => js(`(async()=>{const{router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});await router.navigate({to:'/',search:{session:${q(id)}}});})()`);
  const cached = id => js(`(async()=>{const{router}=await import('/src/main.tsx');return router.options.context.queryClient.getQueryData(['sessions']).sessions.find(s=>s.id===${q(id)});})()`);
  const idle = () => waitFor(() => js(`(async()=>{const{router}=await import('/src/main.tsx');return router.options.context.queryClient.getMutationCache().getAll().every(m=>m.state.status!=='pending');})()`), 'metadata mutation settled');
  const dismiss = () => js(`(async()=>{const source=await(await fetch('/src/hooks/useSessionMetadata.ts')).text();const url=source.match(/from ["']([^"']*sonner[^"']*)["']/)[1];(await import(url)).toast.dismiss();})()`);
  const menu = async (id, label) => {
    await waitFor(() => js(`Boolean(document.querySelector(${q(row(id))}))`), 'session row present');
    await click(`li:has(${row(id)}) button[aria-haspopup="menu"]`);
    await waitFor(() => js(`Array.from(document.querySelectorAll('[role="menuitem"]')).some(e=>e.textContent.trim()===${q(label)})`), `menu ${label}`);
    await clickText(label, '[role="menuitem"]');
  };
  const rename = async (id, label, title) => {
    await menu(id, label);
    await waitFor(() => js(`Boolean(document.querySelector(${q(field)}))`), 'rename input');
    await input(field, title);
  };
  const enter = () => js(`document.querySelector(${q(field)}).dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));void 0;`);
  const install = (id, mode, reads = false) => js(`(()=>{
    window.__b09Restore?.();const original=window.fetch;
    const state=window.__b09={count:0,release:null};
    window.__b09Restore=()=>{window.fetch=original;delete window.__b09Restore;};
    window.fetch=async(url,init)=>{
      const path=new URL(String(url),location.href).pathname,method=init?.method||'GET';
      if(${reads}&&method==='GET'&&(path.endsWith('/sessions')||path.endsWith(${q(`/sessions/${id}`)})))throw new TypeError('offline read');
      if(method!=='PATCH'||!path.endsWith(${q(`/sessions/${id}`)}))return original(url,init);
      state.count++;
      if(state.count!==1)return original(url,init);
      if(${q(mode)}==='network')throw new TypeError('offline PATCH');
      if(${q(mode)}==='api')return Response.json({error:'unavailable'},{status:503});
      if(${q(mode)}==='delayed-error'){await new Promise(resolve=>state.release=resolve);return Response.json({error:'unavailable'},{status:503});}
      const response=await original(url,init);
      if(${q(mode)}==='hold')await new Promise(resolve=>state.release=resolve);
      if(${q(mode)}==='lost')throw new TypeError('lost ACK');
      return response;
    };
  })()`);
  const visibleToast = text => waitFor(() => js(`Array.from(document.querySelectorAll('[data-sonner-toast][data-visible="true"]')).some(e=>e.textContent.includes(${q(text)})&&getComputedStyle(e).opacity==='1')`), 'visible localized failure');
  const first = await api('/sessions', 'POST', { title: 'B09 Original', provider: 'mock', model: 'mock' });
  const other = await api('/sessions', 'POST', { title: 'B09 Other', provider: 'mock', model: 'mock' });
  await navigate(first.id);
  await js(`window.__b09Unhandled=[];window.addEventListener('unhandledrejection',e=>window.__b09Unhandled.push(String(e.reason)));void 0;`);
  try {
    for (const [locale, label, pin, unpin, failure] of [
      ['zh-CN','重命名','置顶','取消置顶',['改名请求失败','置顶请求失败','取消置顶请求失败']],
      ['zh-TW','重新命名','置頂','取消置頂',['重新命名請求失敗','置頂請求失敗','取消置頂請求失敗']],
      ['en','Rename','Pin','Unpin',['Rename request failed','Pin request failed','Unpin request failed']],
    ]) {
      await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
      for (const fault of ['api', 'network']) {
        const title = `B09 ${locale} ${fault}`;
        const original = (await api(`/sessions/${first.id}`)).title;
        await install(first.id, fault); await rename(first.id, label, title); await enter(); await idle();
        await visibleToast(failure[0]);
        assert.equal(await js(`document.querySelector(${q(field)}).value`), title);
        assert.equal(await js(`document.querySelector(${q(field)}).readOnly`), false);
        assert.equal((await api(`/sessions/${first.id}`)).title, original);
        if (locale === 'zh-CN' && fault === 'api') await screenshot('rename-failure-retains-input');
        await enter(); await idle();
        assert.equal((await api(`/sessions/${first.id}`)).title, title);
        await waitFor(() => js(`!document.querySelector(${q(field)})`), 'successful rename closes editor');
        await dismiss();
        for (const [pinned, action, message] of [[true,pin,failure[1]],[false,unpin,failure[2]]]) {
          await install(first.id, fault); await menu(first.id, action); await idle(); await visibleToast(message);
          assert.equal((await api(`/sessions/${first.id}`)).pinned, !pinned);
          assert.equal((await cached(first.id)).pinned, !pinned);
          await menu(first.id, action); await idle();
          assert.equal((await api(`/sessions/${first.id}`)).pinned, pinned);
          assert.equal((await cached(first.id)).pinned, pinned);
          await dismiss();
        }
        check(`${locale} ${fault}: rename preserves input, rename/pin/unpin report failure and retry successfully`);
      }
    }
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale('zh-CN'))`);
    await install(first.id, 'hold'); await rename(first.id, '重命名', 'B09 held rename'); await enter();
    await waitFor(() => js('Boolean(window.__b09.release)'), 'held rename accepted');
    await enter();
    await click(row(other.id));
    assert.equal(await js('window.__b09.count'), 1, 'Enter plus blur while pending sends one PATCH');
    assert.equal(await js(`document.querySelector(${q(field)}).readOnly`), true);
    await js('window.__b09.release()'); await idle();
    assert.equal((await cached(first.id)).title, 'B09 held rename');
    assert.ok(await js(`location.search.includes(${q(other.id)})`));
    check('pending rename is guarded against duplicate Enter/blur and remains bound to its session after navigation');

    await install(first.id, 'delayed-error'); await menu(first.id, '置顶');
    await waitFor(() => js('Boolean(window.__b09.release)'), 'delayed pin failure');
    await menu(first.id, '置顶'); await waitFor(async () => (await cached(first.id)).pinned, 'later pin succeeded');
    await rename(other.id, '重命名', 'B09 Other newer title'); await enter();
    await waitFor(async () => (await cached(other.id)).title === 'B09 Other newer title', 'other session rename succeeded');
    await js('window.__b09.release()'); await idle();
    assert.equal((await cached(first.id)).pinned, true);
    assert.equal((await cached(other.id)).title, 'B09 Other newer title');
    check('late pin failure preserves a newer pin and another session rename');
    await dismiss();

    await install(first.id, 'network', true); await rename(first.id, '重命名', 'B09 offline draft'); await enter(); await idle();
    await visibleToast('改名请求失败');
    assert.equal(await js(`document.querySelector(${q(field)}).value`), 'B09 offline draft');
    await js('window.__b09Restore()'); await enter(); await idle();
    assert.equal((await api(`/sessions/${first.id}`)).title, 'B09 offline draft');
    check('failed PATCH and failed refresh keep the list and rename input mounted; reconnection permits retry');
    await dismiss();

    await install(first.id, 'lost'); await rename(first.id, '重命名', 'B09 committed lost ACK'); await enter(); await idle();
    assert.equal((await cached(first.id)).title, 'B09 committed lost ACK');
    assert.equal(await js(`document.querySelector(${q(field)}).value`), 'B09 committed lost ACK');
    await enter(); await idle();
    assert.equal(await js('window.__b09.count'), 1, 'already reconciled title closes without another PATCH');
    check('lost acknowledgement reconciles committed title and retained input without restoring an old snapshot');
    assert.deepEqual(await js('window.__b09Unhandled'), []);
    check('no unhandled renderer rejections');
  } finally { await js('window.__b09Restore?.()'); }
};
