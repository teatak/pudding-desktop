const assert = require('node:assert/strict');

module.exports = async ({ api, js, waitFor, click, clickElement, clickText, input, check, screenshot }) => {
  const q = JSON.stringify;
  const form = '#provider-profile-form', submit = `${form} button[type="submit"]`;
  const idle = () => waitFor(() => js(`import('/src/main.tsx').then(m=>m.router.options.context.queryClient.getMutationCache().getAll().every(m=>m.state.status!=='pending'))`), 'provider mutations settled');
  const gone = () => waitFor(() => js(`!document.querySelector('[role="dialog"],[role="alertdialog"]')`), 'provider editor closed');
  const navigate = search => js(`(async()=>{const{router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});await router.navigate({to:'/',search:${q(search)}});})()`);
  const tr = key => js(`import('/src/i18n/index.ts').then(m=>m.translate(${q(key)}))`);
  const mode = value => js(`window.__b13.mode=${q(value)};window.__b13.requests=[];window.__b13.release=null;void 0;`);
  const held = () => waitFor(() => js('Boolean(window.__b13.release)'), 'provider response held');
  const release = () => js('window.__b13.release();void 0;');
  const field = id => js(`document.querySelector(${q('#provider-' + id)})?.value`);
  const edit = async id => {
    const p = await api(`/providers/${id}`);
    await clickElement(`Array.from(document.querySelectorAll('[data-settings-page="model"] [role="listitem"] > button')).find(e=>e.textContent.includes(${q(p.displayName)}))`);
    await waitFor(() => js(`Boolean(document.querySelector(${q(form)}))`), 'editor opened');
  };
  const addModel = async id => {
    await clickText(await tr('provider.addModel'), `${form} button`);
    const modelForm = '[role="dialog"] form:not(#provider-profile-form)';
    await input(`${modelForm} input[name="id"]`, id);
    await click(`${modelForm} button[type="submit"]`);
    await waitFor(() => js(`!document.querySelector(${q(modelForm)})`), 'model committed');
  };
  await js(`(()=>{
    const original=window.fetch,state=window.__b13={mode:'pass',requests:[],release:null};
    window.__b13Restore=()=>window.fetch=original;
    window.fetch=async(url,init)=>{
      const p=new URL(String(url),location.href).pathname;
      if(!['POST','PATCH'].includes(init?.method)||!(p==='/providers'||(p.startsWith('/providers/')&&p.split('/').length===3))||p==='/providers/models')return original(url,init);
      const mode=state.mode;state.requests.push({path:p,method:init.method,body:JSON.parse(init.body)});
      if(mode==='api'||mode==='network'){
        await new Promise(r=>state.release=r);
        if(mode==='network')throw new TypeError('offline provider save fixture');
        return Response.json({error:'unavailable'},{status:503});
      }
      const response=await original(url,init);
      if(mode==='hold')await new Promise(r=>state.release=r);
      return response;
    };
  })()`);
  try {
    // Start at the real first-model guide, retaining the draft from model-setup.
    for (const p of (await api('/providers')).providers) await api(`/providers/${p.id}`, 'DELETE');
    await navigate({ draft: '1' });
    await clickText('自定义', '.pudding-draft-preset-grid button');
    await input('#provider-name', 'B13 initial'); await input('#provider-base-url', 'http://127.0.0.1:1/initial');
    await input('#provider-api-key', 'fixture-initial'); await addModel('fixture-model');
    await mode('hold'); await click(submit); await held();
    const initial = (await api('/providers')).providers[0];
    assert.equal(initial.displayName, 'B13 initial');
    await input('#provider-name', 'B13 guide later'); await input('#provider-base-url', 'http://127.0.0.1:1/later');
    await input('#provider-api-key', 'fixture-later'); await release(); await idle();
    assert.equal(await field('name'), 'B13 guide later');
    assert.equal(await field('api-key'), 'fixture-later');
    assert.equal(await js(`Boolean(document.querySelector('.pudding-draft-preset-grid'))`), false);
    assert.equal(await js(`document.querySelector(${q(submit)}).disabled`), false);
    await screenshot('b13-guide-later-edit');
    await mode('pass'); await click(submit); await idle(); await gone();
    const created = await api(`/providers/${initial.id}`);
    assert.equal(created.displayName, 'B13 guide later'); assert.equal(created.baseURL, 'http://127.0.0.1:1/later');
    assert.equal(created.apiKey, 'fixture-later'); assert.deepEqual(created.models.map(m=>m.id), ['fixture-model']);
    assert.equal((await api('/providers')).providers.length, 1);
    assert.equal(await js('window.__b13.requests[0].method'), 'PATCH');
    assert.equal(await js(`document.querySelector('.pudding-draft-stage textarea').value`), 'Keep this draft while configuring models.');
    check('first custom model save retains later edits across catalog refresh; resave patches the same profile and keeps the conversation draft');

    await navigate({ view: 'settings', section: 'model' });
    for (const locale of ['zh-CN', 'zh-TW', 'en']) {
      await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
      await edit(initial.id); await input('#provider-name', `B13 sent ${locale}`);
      await mode('hold'); await click(submit); await held();
      assert.equal(await js(`document.querySelector(${q(submit)}).disabled`), true);
      assert.equal(await js(`document.querySelector('${form} [role="combobox"]').disabled`), true);
      assert.equal(await js(`Array.from(document.querySelectorAll('${form} button')).find(b=>b.textContent.trim()===${q(await tr('provider.addModel'))}).disabled`), true);
      await input('#provider-name', `B13 later ${locale}`);
      await input('#provider-base-url', `http://127.0.0.1:1/${locale}`);
      await input('#provider-api-key', `fixture-${locale}`);
      await js(`document.querySelector(${q(form)}).dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));void 0;`);
      assert.equal(await js('window.__b13.requests.length'), 1);
      await click(`[role="dialog"] button[aria-label=${q(await tr('common.close'))}]`);
      assert.equal(await field('name'), `B13 later ${locale}`);
      await release(); await idle();
      assert.equal(await field('name'), `B13 later ${locale}`); assert.equal(await field('api-key'), `fixture-${locale}`);
      // The accepted snapshot becomes the clean baseline, so later edits still
      // receive the ordinary unsaved-changes guard and can be saved explicitly.
      await click(`[role="dialog"] button[aria-label=${q(await tr('common.close'))}]`);
      await clickText(await tr('common.unsavedChanges.keepEditing'), '[role="alertdialog"] button');
      await waitFor(() => js(`!document.querySelector('[role="alertdialog"]')`), 'discard confirmation finished closing');
      await screenshot(`b13-preserved-${locale}`);
      await mode('pass');
      if (locale === 'zh-CN') await addModel('added-after-ack');
      assert.equal(await field('name'), `B13 later ${locale}`);
      await click(submit); await idle(); await gone();
      const saved = await api(`/providers/${initial.id}`);
      assert.equal(saved.displayName, `B13 later ${locale}`); assert.equal(saved.apiKey, `fixture-${locale}`);
      assert.ok(saved.models.some(m=>m.id==='added-after-ack'));
      check(`${locale}: delayed edit acknowledgement preserves all text fields, guards discard and supports another save without changing model data`);
    }

    for (const failure of ['api', 'network']) {
      await edit(initial.id); await input('#provider-name', `B13 failed ${failure}`);
      await mode(failure); await click(submit); await held(); await input('#provider-name', `B13 retry ${failure}`);
      await release(); await idle();
      assert.equal(await field('name'), `B13 retry ${failure}`);
      assert.ok(await js(`Boolean(document.querySelector('${form} [role="alert"]'))`));
      await mode('pass'); await click(submit); await idle(); await gone();
      assert.equal((await api(`/providers/${initial.id}`)).displayName, `B13 retry ${failure}`);
      check(`${failure}: failed configuration save retains later input and succeeds on explicit retry`);
    }

    // Duplicating a configuration uses the custom creation path and retains its models.
    await clickElement(`Array.from(document.querySelectorAll('[role="listitem"]')).find(e=>e.textContent.includes('B13 retry network')).querySelector('button[aria-label="Copy"]')`);
    await input('#provider-name', 'B13 copy sent'); await mode('hold'); await click(submit); await held();
    const copy = (await api('/providers')).providers.find(p=>p.id!==initial.id);
    await input('#provider-name', 'B13 copy later'); await release(); await idle();
    assert.equal(await field('name'), 'B13 copy later'); await mode('pass'); await click(submit); await idle(); await gone();
    assert.equal((await api(`/providers/${copy.id}`)).displayName, 'B13 copy later');
    assert.deepEqual((await api(`/providers/${copy.id}`)).models, (await api(`/providers/${initial.id}`)).models);
    check('duplicated configuration keeps its models and uses one identity after a delayed create');

    for (const outcome of ['hold', 'api']) {
      await edit(initial.id); await input('#provider-name', `B13 departed ${outcome}`);
      await mode(outcome); await click(submit); await held();
      // Route changes unmount the settings editor even though its local close
      // control is guarded. The old response must not touch a new editor.
      await navigate({ draft: '1' }); await navigate({ view: 'settings', section: 'model' });
      await edit(copy.id); await input('#provider-name', `B13 other input ${outcome}`);
      await release(); await idle();
      assert.equal(await field('name'), `B13 other input ${outcome}`);
      assert.equal(await js(`Boolean(document.querySelector('${form} [role="alert"]'))`), false);
      await mode('pass'); await click(submit); await idle(); await gone();
      check(`late ${outcome==='hold'?'success':'failure'} after navigation cannot close, reset or report an error in another configuration editor`);
    }
  } finally {
    await js('window.__b13Restore?.();void 0;');
  }
};
