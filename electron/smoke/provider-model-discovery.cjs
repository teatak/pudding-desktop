const assert = require('node:assert/strict');
const http = require('node:http');

module.exports = async ({ api, js, waitFor, click, clickElement, clickText, input, check, screenshot, window }) => {
  const q = JSON.stringify;
  const provider = http.createServer((req, res) => {
    const endpoint = req.url.startsWith('/b/') ? 'b' : 'a';
    const key = (req.headers.authorization || 'Bearer anonymous').slice(7);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const data = [{ id: `endpoint-${endpoint}-${key}` }];
    if (key === 'fixture-editor-current') {
      for (let i = 0; i < 10; i++) data.push({ id: `extra-model-${i}` });
    }
    res.end(JSON.stringify({ data }));
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${provider.address().port}`;
  const tr = key => js(`import('/src/i18n/index.ts').then(m=>m.translate(${q(key)}))`);
  const gone = () => waitFor(() => js(`!!document.querySelector('[data-settings-dialog="model"]')
    && !document.querySelector('[role="dialog"]:not([data-settings-dialog]),[role="alertdialog"],#provider-profile-form')
    && document.querySelectorAll('[data-slot="dialog-overlay"]').length === 1`), 'back to model settings without a nested dialog');
  // Profiles redact keys. The local catalog echoes the actual credentials used for discovery in its model ID.
  const verifyConnection = async (profile, key) => {
    assert.equal(profile.baseURL, base + '/b/v1');
    assert.equal(profile.apiKeySet, true);
    const { models } = await api(`/providers/${profile.id}/models`);
    assert.ok(models.some(m => m.id === `endpoint-b-${key}`));
  };
  const idle = () => waitFor(() => js(`import('/src/main.tsx').then(m=>m.router.options.context.queryClient.getMutationCache().getAll().every(m=>m.state.status!=='pending'))`), 'provider mutations settled');
  const mode = value => js(`window.__b14.mode=${q(value)};void 0;`);
  const release = async index => {
    await js(`window.__b14.requests[${index}].release();void 0;`);
    await waitFor(() => js(`window.__b14.requests[${index}].finished`), 'probe response released');
    // Flush the client JSON parse and React update following the fetch promise.
    await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
  };
  const text = () => js('document.body.innerText');
  const probe = async (editor = false) => {
    const index = await js('window.__b14.requests.length');
    await clickText(await tr(editor ? 'provider.loadCandidates' : 'provider.testAndLoadModels'), '[role="dialog"] button');
    await waitFor(() => js(`Boolean(window.__b14.requests[${index}]?.release)`), 'real model probe response held');
    return index;
  };
  const probeDisabled = async (editor = false) => js(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${q(await tr(editor ? 'provider.loadCandidates' : 'provider.testAndLoadModels'))}).disabled`);
  const createDisabled = async () => js(`Array.from(document.querySelectorAll('[role="dialog"] button')).find(b=>b.textContent.trim()===${q(await tr('provider.create'))}).disabled`);
  const openPreset = async () => {
    await clickText(await tr('provider.addConfiguration'), '[data-settings-page="model"] button');
    await clickElement(`Array.from(document.querySelectorAll('[role="dialog"] .pudding-provider-preset-card')).find(e=>e.textContent.includes('Ollama'))`);
    await waitFor(() => js(`Boolean(document.querySelector('#provider-preset-base-url'))`), 'Ollama preset opened');
    await waitFor(() => js(`!document.querySelector('[role="dialog"][data-state="closed"]')`), 'preset picker finished closing');
    await input('#provider-preset-base-url', base + '/a/v1');
    await input('#provider-preset-api-key', 'fixture-a');
  };
  const closePreset = async () => {
    await click('[role="dialog"]:not([data-settings-dialog]) [data-slot="dialog-close"]');
    await clickText(await tr('common.unsavedChanges.discard'), '[role="alertdialog"] button');
    await gone();
  };
  await js(`(()=>{
    const original=window.fetch,state=window.__b14={mode:'hold',requests:[]};
    window.__b14Restore=()=>window.fetch=original;
    window.fetch=async(url,init)=>{
      const path=new URL(String(url),location.href).pathname;
      if(path!=='/providers/models'||init?.method!=='POST')return original(url,init);
      const mode=state.mode,request={body:JSON.parse(init.body),finished:false};state.requests.push(request);
      const response=mode==='hold'?await original(url,init):null;
      await new Promise(r=>request.release=r);
      request.finished=true;
      if(mode==='network')throw new TypeError('offline discovery fixture');
      return mode==='api'?Response.json({error:'unavailable'},{status:503}):response;
    };
  })()`);
  try {
    await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.navigate({to:'/',search:{view:'settings',section:'model'}});})()`);
    await openPreset();
    const old = await probe();
    await input('#provider-preset-base-url', base + '/b/v1');
    await input('#provider-preset-api-key', 'fixture-b');
    assert.equal(await probeDisabled(), false); assert.equal(await createDisabled(), true);
    await release(old);
    assert.equal((await text()).includes('endpoint-a-fixture-a'), false);
    assert.equal(await createDisabled(), true);
    const fresh = await probe(); await release(fresh);
    await waitFor(async () => (await text()).includes('endpoint-b-fixture-b'), 'new endpoint candidates');
    await screenshot('b14-current-endpoint');
    await clickText(await tr('provider.create'), '[role="dialog"] button'); await idle(); await gone();
    const saved = (await api('/providers')).providers.find(p => p.brand === 'ollama');
    await verifyConnection(saved, 'fixture-b');
    assert.deepEqual(saved.models.map(m => m.id), ['endpoint-b-fixture-b']);
    check('changing endpoint and key rejects the old real Core response; fresh discovery creates exactly the current endpoint and models');

    for (const outcome of ['hold', 'api', 'network']) {
      await openPreset(); await mode(outcome); const a = await probe();
      await input('#provider-preset-api-key', 'fixture-current'); await mode('hold'); const b = await probe();
      if (outcome === 'hold') await release(b);
      await release(a);
      assert.equal((await text()).includes('endpoint-a-fixture-a'), false);
      assert.equal((await text()).includes(await tr('provider.candidatesFailed')), false);
      if (outcome !== 'hold') {
        assert.equal(await probeDisabled(), true, 'old failure cannot finish the new probe');
        await release(b);
      }
      assert.ok((await text()).includes('endpoint-a-fixture-current'));
      assert.equal(await probeDisabled(), false);
      await closePreset();
      check(`late ${outcome === 'hold' ? 'success' : outcome + ' failure'} cannot replace current candidates, report a stale error or end a newer probe`);
    }

    for (const outcome of ['hold', 'network']) {
      await openPreset(); await mode(outcome); const old = await probe(); await closePreset();
      await openPreset(); await input('#provider-preset-api-key', 'fixture-reopened'); await mode('hold'); const current = await probe();
      await release(old);
      assert.equal(await probeDisabled(), true); assert.equal(await createDisabled(), true);
      assert.equal((await text()).includes(await tr('provider.candidatesFailed')), false);
      await release(current); assert.ok((await text()).includes('endpoint-a-fixture-reopened'));
      await closePreset();
      check(`closing and reopening the same preset rejects old ${outcome === 'hold' ? 'success' : 'failure'} and allows a new probe`);
    }

    await clickElement(`Array.from(document.querySelectorAll('[data-settings-page="model"] [role="listitem"] > button')).find(e=>e.textContent.includes(${q(saved.displayName)}))`);
    await input('#provider-base-url', base + '/a/v1'); await input('#provider-api-key', 'fixture-editor-old');
    const oldEditor = await probe(true);
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await waitFor(() => js(`!document.querySelector('[data-slot="popover-content"]')`), 'candidate popover closed');
    await input('#provider-base-url', base + '/b/v1'); await input('#provider-api-key', 'fixture-editor-current');
    // Sample through unmount: the final DOM alone misses a flip during the exit animation.
    const trackPanel = () => js(`(async () => {
      const panel = document.querySelector('[data-slot="popover-content"]');
      await Promise.all(panel.getAnimations().map(animation => animation.finished));
      const frames = window.__b14.frames = [];
      function sample() {
        if (!panel.isConnected) return;
        const rows = panel.querySelectorAll('[role="checkbox"]').length;
        const frame = [panel.dataset.side, panel.offsetHeight, rows].join(':');
        if (frames.at(-1) !== frame) frames.push(frame);
        requestAnimationFrame(sample);
      }
      sample();
    })()`);
    const verifyPanelClosed = async label => {
      await waitFor(() => js(`!document.querySelector('[data-slot="popover-content"]')`), label);
      const frames = await js('window.__b14.frames');
      const [side, height] = frames[0].split(':');
      assert.deepEqual(frames, [`${side}:${height}:0`, `${side}:${height}:11`], 'stable placement, height and loaded list through dismissal');
    };
    const newEditor = await probe(true);
    await trackPanel();
    await release(newEditor); await release(oldEditor);
    assert.equal((await text()).includes('endpoint-a-fixture-editor-old'), false);
    assert.ok((await text()).includes('endpoint-b-fixture-editor-current'));
    await waitFor(() => js(`document.querySelectorAll('[data-slot="popover-content"] [role="checkbox"]').length === 11`), 'long candidate list');
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await verifyPanelClosed('long candidate list closed');
    const reopened = await probe(true);
    await trackPanel();
    await release(reopened);
    await clickElement(`Array.from(document.querySelectorAll('[data-slot="popover-content"] label')).find(e=>e.textContent.includes('endpoint-b-fixture-editor-current')).querySelector('[role="checkbox"]')`);
    await clickText((await tr('provider.addSelectedModelsCount')).replace('{count}', '1'), '[data-slot="popover-content"] button');
    await idle();
    await verifyPanelClosed('selected model added');
    check('candidate panel stays in place while loading and retains its rows until closed by Escape or Add');
    await screenshot('b14-editor-current-candidate');
    await click('#provider-profile-form button[type="submit"]'); await idle();
    await click('[data-settings-subview-back]'); await gone();
    const updated = await api(`/providers/${saved.id}`);
    await verifyConnection(updated, 'fixture-editor-current');
    assert.deepEqual(updated.models.map(m => m.id), ['endpoint-b-fixture-b', 'endpoint-b-fixture-editor-current']);
    check('editor can dismiss an in-flight probe, change configuration, load and persist only new candidates while preserving already configured models');
  } finally {
    await js('window.__b14Restore?.();void 0;');
    await new Promise(resolve => provider.close(resolve));
  }
};
