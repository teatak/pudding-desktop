const assert = require('node:assert/strict');

module.exports = async ({ api, js, waitFor, check, screenshot, window, shell, click, openPicker }) => {
  const ui = await require('./ui-text.cjs')(js, {"high": "provider.reasoningEffort.high"});
  const q = JSON.stringify;
  const input = `${shell} [data-composer-text-input]`;
  const create = '[data-ai-request-new-session]';
  const activeID = () => js(`document.querySelector('${shell} [data-studio-conversation]').dataset.sessionId`);
  const refresh = () => js(`import('/src/main.tsx').then(m=>m.router.options.context.queryClient.invalidateQueries({queryKey:['providers']}))`);
  const remember = (provider, model, effort) => js(`Promise.all([import('/src/state/draftStore.ts'),import('/src/state/reasoningEffortPreferenceStore.ts')]).then(([d,r])=>{d.useDraftStore.getState().setModel(${q({ provider, model })});r.useReasoningEffortPreferenceStore.getState().setForModel(${q(`${provider}:${model}`)},${q(effort)})})`);
  const settled = async () => {
    await waitFor(() => js(`!document.querySelector('[data-ai-session-picker]')&&!document.querySelector('[data-slot="popover-content"][data-state="open"]')`), 'picker closed');
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  };
  const chosen = async before => {
    await waitFor(async () => (await activeID()) !== before, 'new conversation bound');
    await settled();
    await waitFor(() => js(`document.activeElement===document.querySelector('${input}')`), 'new conversation input focused');
    return api(`/sessions/${await activeID()}`);
  };
  const profile = { id: 'new-session-models', displayName: 'Creation fixture', protocol: 'openai-compatible', baseURL: 'http://127.0.0.1:9/v1', apiKey: 'fixture-key', models: [{ id: 'remembered', displayName: 'Remembered model' }, { id: 'changed', displayName: 'Changed model' }] };
  await api('/providers', 'POST', profile); await refresh();
  await remember(profile.id, 'remembered', 'xhigh');
  const previous = await activeID();
  await js(`document.querySelector('${input}').focus();document.querySelector('${input}').select()`);
  await window.webContents.insertText('Keep the previous conversation draft');
  await waitFor(() => js(`document.querySelector('${input}').value==='Keep the previous conversation draft'`), 'previous draft entered');
  const count = (await api('/sessions')).sessions.length;
  // Hold only creation, leaving the real daemon's idempotency and effort PATCH
  // in place. Multiple clicks must not generate multiple HTTP requests.
  await js(`(()=>{const original=window.fetch;window.__newSessionCalls=[];window.__releaseNewSession=null;window.__newSessionFetchRestore=()=>{window.fetch=original};window.fetch=async(...args)=>{const p=new URL(String(args[0]),location.href).pathname;if(p==='/sessions'&&args[1]?.method==='POST'){window.__newSessionCalls.push(JSON.parse(args[1].body));await new Promise(resolve=>window.__releaseNewSession=resolve)}return original(...args)}})()`);
  await openPicker(); await click(create);
  await waitFor(() => js(`document.querySelector('${create}')?.disabled&&document.querySelector('${create}').getAttribute('aria-busy')==='true'&&window.__newSessionCalls.length===1`), 'creation pending');
  await js(`for(let i=0;i<5;i++)document.querySelector('${create}').dispatchEvent(new MouseEvent('click',{bubbles:true}))`);
  assert.equal(await js('window.__newSessionCalls.length'), 1);
  assert.equal(await js(`!!document.querySelector('[data-ai-select-model]')`), false, 'creation never opens a model-choice step');
  await js('window.__releaseNewSession();window.__newSessionFetchRestore()');
  let created = await chosen(previous);
  assert.equal(created.provider, profile.id); assert.equal(created.model, 'remembered'); assert.equal(created.reasoningEffort, 'xhigh');
  assert.equal((await api('/sessions')).sessions.length, count + 1);
  const rememberedID = created.id;
  check('New conversation directly creates and focuses the remembered model/effort; repeated clicks create once');

  await click(`${shell} .pudding-composer-model-picker`);
  await waitFor(() => js(`!!document.querySelector('[data-model-catalog-open]')`), 'model menu ready');
  await click('[data-model-catalog-open]');
  await waitFor(() => js(`!!document.querySelector('[data-model-option="${profile.id}:changed"]')`), 'model catalog ready');
  await click(`[data-model-option="${profile.id}:changed"]`);
  await waitFor(async () => (await api(`/sessions/${created.id}`)).model === 'changed', 'model changed in the regular menu');
  await waitFor(() => js(`!!document.querySelector('.pudding-effort-slider')`), 'effort menu ready');
  await waitFor(() => js(`import('/src/main.tsx').then(m=>m.router.options.context.queryClient.isMutating()===0)`), 'model change settled');
  await click(`.pudding-effort-slider button${ui.aria.high}`);
  await waitFor(async () => (await api(`/sessions/${created.id}`)).reasoningEffort === 'high', 'effort changed');
  await click(`${shell} .pudding-composer-model-picker`); await settled();
  await openPicker(); await click(create);
  created = await chosen(rememberedID);
  assert.equal(created.model, 'changed'); assert.equal(created.reasoningEffort, 'high');
  check('Changing model and effort in the new conversation updates the next New conversation default');

  const beforeFailure = created.id, inputsBeforeFailure = (await api('/sessions')).sessions.length;
  await js(`(()=>{const original=window.fetch;let fail=true;window.__retryCreation=[];window.__restoreRetryCreation=()=>{window.fetch=original};window.fetch=async(...args)=>{const p=new URL(String(args[0]),location.href).pathname;if(p==='/sessions'&&args[1]?.method==='POST'){window.__retryCreation.push(JSON.parse(args[1].body));if(fail){fail=false;const response=await original(...args);if(!response.ok)return response;throw new TypeError('Creation acknowledgement lost')}}return original(...args)}})()`);
  await openPicker(); await click(create);
  await waitFor(() => js(`document.querySelector('[data-ai-session-picker] [role="alert"]')?.textContent.includes('Creation acknowledgement lost')&&!document.querySelector('${create}').disabled`), 'creation error is retryable');
  assert.equal(await activeID(), beforeFailure);
  await click(create); created = await chosen(beforeFailure);
  const retry = await js('window.__retryCreation');
  assert.equal(retry.length, 2); assert.deepEqual(retry[0], retry[1]);
  assert.equal((await api('/sessions')).sessions.length, inputsBeforeFailure + 1);
  await js('window.__restoreRetryCreation()');
  check('Lost creation acknowledgement preserves the old destination; retry reuses the same session');

  await api(`/providers/${profile.id}`, 'DELETE');
  const fallback = { ...profile, id: 'fallback-models', models: [{ id: 'retired', unavailable: true }, { id: 'fallback', providerOptions: { openai: { reasoning_effort: 'low' } } }] };
  await api('/providers', 'POST', fallback); await refresh();
  await remember('deleted-provider', 'missing-model', 'max');
  const beforeFallback = created.id;
  await openPicker(); await click(create); created = await chosen(beforeFallback);
  assert.equal(created.provider, fallback.id); assert.equal(created.model, 'fallback'); assert.equal(created.reasoningEffort, 'low');
  check('Invalid recent choices fall back to the first available model and its configured effort');

  await openPicker();
  const previousRow = `[data-ai-session-picker][data-state="open"] [cmdk-item][data-value="${previous}"]`;
  await js(`document.querySelector(${q(previousRow)}).scrollIntoView({block:'nearest'})`);
  await click(previousRow); await settled();
  await waitFor(async () => (await activeID()) === previous, 'previous session selected');
  await waitFor(() => js(`document.querySelector('${input}').value==='Keep the previous conversation draft'`), 'old draft restored');
  for (const p of (await api('/providers')).providers) await api(`/providers/${p.id}`, 'DELETE');
  await refresh();
  const beforeEmpty = (await api('/sessions')).sessions.length;
  await openPicker(); await click(create);
  await waitFor(() => js(`!!document.querySelector('[data-ai-session-picker] [role="alert"] a[href*="section=model"]')`), 'missing models guide to settings');
  assert.equal(await js(`!!document.querySelector('[data-ai-session-picker] [role="alert"] a[href*="section=model"]')`), true);
  assert.equal((await api('/sessions')).sessions.length, beforeEmpty);
  assert.equal(await activeID(), previous);
  await screenshot('new-session-no-models');
  check('No available model creates nothing, keeps the draft and provides a Settings link');
  for (const s of (await api('/sessions')).sessions) assert.equal((await api(`/sessions/${s.id}/messages`)).messages.length, 0, 'new-conversation choices never submit model messages');
};
