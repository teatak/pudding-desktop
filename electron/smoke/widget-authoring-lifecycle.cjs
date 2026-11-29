const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { webContents } = require('electron');

// Real authoring/interaction tools, compiler, guest and Core. Only source file
// edits use the draft HTTP API; builtin_file_patch is covered by widget-code-edit.
module.exports = async ({ api, js, waitFor, check, screenshot, token }) => {
  const q = JSON.stringify;
  const session = await api('/sessions', 'POST', { provider: 'mock', model: 'mock', title: 'Widget authoring lifecycle' });
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'chat',session:${q(session.id)}}}))`);
  const call = async (kind, name, args = {}) => {
    const result = await js(`(async()=>{
      const {router}=await import('/src/main.tsx');
      const m=await import('/src/mcp/${kind === 'source' ? 'widgetSourceTools' : 'widgetInteractionTools'}.ts');
      const tools=m.${kind === 'source' ? 'createWidgetSourceTools' : 'createWidgetInteractionTools'}(${q(token)}${kind === 'source' ? ',router.options.context.queryClient' : ''});
      return tools.find(t=>t.name===${q(name)}).handler(${q({ ...args, _pudding_session_id: session.id })});
    })()`);
    const value = JSON.parse(result.content[0].text);
    if (name === 'widget_inspect' && value.ok !== false && value.build?.ok) assert.ok(result.content.some(c => c.type === 'image'), 'successful inspect returns a real screenshot');
    return value;
  };
  const created = await call('source', 'widget_draft_open', { name: 'Lifecycle counter', clientRequestID: randomUUID() });
  const id = created.widget.id;
  for (const name of ['widget_read', 'widget_preview', 'widget_inspect']) {
    const draftOnly = await call('source', name, { id });
    assert.equal(draftOnly.code, 'widget_revision_required');
    assert.match(draftOnly.nextStep, /widget_commit/);
  }
  check('a new uncommitted draft explains the commit step instead of looking like a missing widget');
  const app = `import {pudding,useWidgetState} from '@pudding/widget';import {z} from 'zod';import {revision} from './version';
    pudding.defineInterface({name:'readBoard',description:'Read the counter',input:z.object({}),run:()=>({revision,count:Number(pudding.state.read().data.count||0)})});
    pudding.defineInterface({name:'increment',description:'Increment and save the counter',input:z.object({amount:z.number().int().min(1).max(5)}),run:async({amount})=>{
      const state=pudding.state.read();const count=Number(state.data.count||0)+amount;
      await pudding.state.write({expectedVersion:state.version,data:{count}});
      const saved=await pudding.storage.read();await pudding.storage.write({expectedVersion:saved.version,data:{total:Number(saved.data.total||0)+amount}});
      return {revision,count};
    }});
    export default function App(){const state=useWidgetState();return <main><h1>Revision {revision}</h1><p>Count {Number(state.data.count||0)}</p></main>}`;
  const commit = async (revision, broken = false) => {
    let draft = (await call('source', 'widget_draft_open', { id })).draft;
    for (const [path, content] of Object.entries({
      'widget.json': q({ schemaVersion: 1, sdkVersion: '1.2.0', entry: 'src/App.tsx', sources: {}, operations: {} }),
      'src/App.tsx': app,
      'src/version.ts': broken ? 'export const revision: number = "broken";' : `export const revision = ${revision};`,
    })) draft = await api(`/studio/items/${id}/draft/file`, 'PUT', { path, content, expectedDraftHash: draft.draftHash });
    return (await call('source', 'widget_commit', { id, expectedDraftHash: draft.draftHash, clientRequestID: randomUUID() })).widget;
  };
  const discover = () => call('interaction', 'widget_targets');
  const observe = targetID => call('interaction', 'widget_observe', { targetID });
  const invoke = async (targetID, name, input = {}) => {
    const current = await observe(targetID);
    return call('interaction', 'widget_invoke', { targetID, name, input, expectedStateVersion: current.stateVersion });
  };
  const activateArgs = item => ({ id, revisionHash: item.headRevision, expectedRevision: item.revision });
  const assertReady = async (result, hash) => {
    assert.equal(result.page?.status, 'ready', q(result));
    assert.equal(result.page.revisionHash, hash);
    assert.equal(result.page.interactive, true);
    const found = (await discover()).targets.find(t => t.itemID === id);
    assert.equal(found?.targetID, result.page.targetID, 'returned target is immediately discoverable');
    assert.equal(found.revisionHash, hash);
    return found.targetID;
  };

  const first = await commit(1);
  const initialInspection = await call('source', 'widget_inspect', { id, revisionHash: first.headRevision });
  assert.equal(initialInspection.build.ok, true);
  const firstTarget = await assertReady(await call('source', 'widget_activate', activateArgs(first)), first.headRevision);
  assert.equal((await invoke(firstTarget, 'increment', { amount: 1 })).result.count, 1);
  check('create, multi-file commit, inspect and activate produce a directly usable target without manual opening or reload');

  const bad = await commit(2, true);
  const diagnostics = await call('source', 'widget_inspect', { id, revisionHash: bad.headRevision });
  assert.equal(diagnostics.ok, false);
  assert.equal((await api(`/studio/items/${id}`)).activeRevision, first.headRevision);
  const working = (await discover()).targets.find(t => t.itemID === id && t.revisionHash === first.headRevision);
  assert.ok(working, q(await discover()));
  assert.equal((await invoke(working.targetID, 'readBoard')).result.count, 1);
  check('failed feature edit returns build diagnostics and preserves the working page');

  const second = await commit(2);
  const beforeActivation = await call('source', 'widget_reload', { id });
  assert.equal(beforeActivation.page.revisionHash, first.headRevision);
  assert.equal(beforeActivation.pendingRevisionHash, second.headRevision);
  assert.match(beforeActivation.nextStep, /inspect and activate/);
  check('reloading after commit explains that the edits are not activated and preserves the active working version');
  await call('source', 'widget_preview', { id, revisionHash: second.headRevision });
  await call('source', 'widget_inspect', { id, revisionHash: second.headRevision });
  const previewStatus = await discover();
  assert.ok(previewStatus.unavailable?.some(p => p.itemID === id && p.revisionHash === second.headRevision), q(previewStatus));
  check('a visible unselected preview reports its reason instead of an unexplained empty target list');

  await js(`(()=>{const original=window.fetch.bind(window);window.__lifecycleFault={original,activations:0,hit:false};window.fetch=async(input,init)=>{
    const route=new URL(String(input),location.href).pathname;
    if(route==='/studio/items/${id}/activate')window.__lifecycleFault.activations++;
    if(route==='/studio/items/${id}/pages/select'&&init?.body&&JSON.parse(init.body).revisionHash===${q(second.headRevision)}&&!window.__lifecycleFault.hit){window.__lifecycleFault.hit=true;throw new TypeError('selection temporarily unavailable');}
    return original(input,init);
  }})()`);
  let secondTarget;
  try {
    const partial = await call('source', 'widget_activate', activateArgs(second));
    assert.equal(partial.code, 'widget_activation_failed');
    assert.equal(partial.widget.activeRevision, second.headRevision);
    const activated = await call('source', 'widget_activate', activateArgs(second));
    assert.equal(activated.warnings[0].code, 'widget_page_state_not_carried_over');
    assert.equal(activated.warnings[0].previousRevisionHash, first.headRevision);
    secondTarget = await assertReady(activated, second.headRevision);
    assert.equal(await js('window.__lifecycleFault.activations'), 1);
  } finally { await js('window.fetch=window.__lifecycleFault.original;delete window.__lifecycleFault'); }
  assert.equal((await invoke(secondTarget, 'increment', { amount: 2 })).result.count, 2);
  assert.equal((await api(`/studio/items/${id}/data`)).data.total, 3);
  check('feature activation synchronizes the page revision; retry after partial success does not activate twice or require closing the page');

  const reloaded = await call('source', 'widget_reload', { id });
  assert.equal(reloaded.warnings, undefined, 'same-version reload does not warn of a version change');
  let currentTarget = await assertReady(reloaded, second.headRevision);
  assert.notEqual(currentTarget, secondTarget);
  await assert.rejects(observe(secondTarget), /expired|unavailable|Script failed/);
  assert.equal((await invoke(currentTarget, 'readBoard')).result.count, 2);
  assert.equal((await invoke(currentTarget, 'increment', { amount: 3 })).result.count, 5);
  assert.equal((await api(`/studio/items/${id}/data`)).data.total, 6);
  check('LLM reload returns a new target and preserves both revision state and shared durable data');

  await js(`(()=>{const original=window.fetch.bind(window);window.__lifecycleDelay={original};window.fetch=async(input,init)=>{
    const route=new URL(String(input),location.href).pathname;
    if(route==='/studio/items/${id}/pages'&&init?.method==='POST'&&!window.__lifecycleDelay.release)await new Promise(resolve=>{window.__lifecycleDelay.release=resolve});
    return original(input,init);
  }})()`);
  const loading = call('source', 'widget_reload', { id });
  try {
    await waitFor(() => js('!!window.__lifecycleDelay.release'), 'page open delayed');
    const pending = await discover();
    assert.ok(pending.unavailable?.some(p => p.itemID === id && p.status === 'initializing'), q(pending));
    await js('window.__lifecycleDelay.release()');
    currentTarget = await assertReady(await loading, second.headRevision);
  } finally { await js('window.fetch=window.__lifecycleDelay.original;delete window.__lifecycleDelay'); }
  check('reload revokes its old target synchronously and reports initialization until the replacement is ready');

  await js(`(()=>{const original=window.fetch.bind(window);window.__lifecycleOpenFailure=original;window.fetch=(input,init)=>{
    const route=new URL(String(input),location.href).pathname;
    return route==='/studio/items/${id}/pages'&&init?.method==='POST'?Promise.reject(new TypeError('fixture page initialization failed')):original(input,init);
  }})()`);
  try {
    const failed = await call('source', 'widget_reload', { id });
    assert.equal(failed.page.status, 'failed');
    assert.match(failed.page.message, /initialization failed/);
    assert.ok((await discover()).unavailable.some(p => p.itemID === id && p.status === 'failed'));
    const inspectedFailure = await call('source', 'widget_inspect', { id });
    assert.equal(inspectedFailure.code, 'widget_inspection_failed');
    assert.equal(inspectedFailure.page.status, 'failed');
    assert.match(inspectedFailure.message, /initialization failed/);
  } finally { await js('window.fetch=window.__lifecycleOpenFailure;delete window.__lifecycleOpenFailure'); }
  currentTarget = await assertReady(await call('source', 'widget_reload', { id }), second.headRevision);
  assert.equal((await invoke(currentTarget, 'readBoard')).result.count, 5);
  check('initialization errors are reported immediately and an explicit retry restores the saved page');

  const nativePage = webContents.fromId(await js(`document.querySelector('webview[data-session-id="${session.id}"][data-widget-guest^="${id}:${second.headRevision}:"]').getWebContentsId()`));
  const capture = nativePage.capturePage;
  nativePage.capturePage = async () => { throw new Error('fixture screenshot unavailable'); };
  try {
    const partialInspection = await call('source', 'widget_inspect', { id });
    assert.equal(partialInspection.code, 'widget_screenshot_unavailable');
    assert.match(partialInspection.runtime.text, /Count 5/);
    assert.match(partialInspection.message, /screenshot unavailable/);
  } finally { nativePage.capturePage = capture; }
  assert.equal((await call('source', 'widget_inspect', { id })).build.ok, true);
  check('capture failure preserves text diagnostics and inspection can be retried without recreating the page');

  const oldPreview = await call('source', 'widget_reload', { id, revisionHash: first.headRevision });
  assert.equal(oldPreview.warnings[0].code, 'widget_page_state_not_carried_over');
  assert.equal(oldPreview.page.status, 'preview');
  assert.equal(oldPreview.page.targetID, undefined);
  currentTarget = await assertReady(await call('source', 'widget_reload', { id }), second.headRevision);
  assert.equal((await invoke(currentTarget, 'readBoard')).result.count, 5);
  await screenshot('widget-authoring-lifecycle');
  check('debugging an older revision and returning to the active version never resets the saved working page');

  // Reproduce a page left behind by the old activate-only tool: the displayed
  // source is active, but its selected page revision still points to v1.
  let metadata = await api(`/studio/items/${id}`);
  metadata = await api(`/studio/items/${id}/activate`, 'POST', { revisionHash: first.headRevision, expectedRevision: metadata.revision });
  const oldSelection = await api(`/studio/items/${id}/pages/select`, 'POST', { scope: session.id, revisionHash: first.headRevision });
  metadata = await api(`/studio/items/${id}/activate`, 'POST', { revisionHash: second.headRevision, expectedRevision: metadata.revision });
  await js(`(async()=>{const {router}=await import('/src/main.tsx');const {widgetPageSelectionKey}=await import('/src/studio/widgetPageClient.ts');
    router.options.context.queryClient.setQueryData(['studio',${q(id)}],${q(metadata)});
    router.options.context.queryClient.setQueryData(widgetPageSelectionKey(${q(id)},${q(session.id)}),${q(oldSelection)});
  })()`);
  await waitFor(async () => !(await discover()).targets.some(t => t.itemID === id), 'mismatched page no longer authorized');
  await js(`(async()=>{const {translate}=await import('/src/i18n/index.ts');const button=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===translate('studio.refresh')&&b.getClientRects().length);if(!button)throw new Error('visible refresh button missing');button.click()})()`);
  await waitFor(async () => (await discover()).targets.some(t => t.itemID === id && t.revisionHash === second.headRevision), 'toolbar refresh repairs old page selection');
  currentTarget = (await discover()).targets.find(t => t.itemID === id).targetID;
  assert.equal((await invoke(currentTarget, 'readBoard')).result.count, 5);
  check('toolbar refresh repairs a previously mismatched active page without closing it or clearing its saved snapshot');

  const other = await api('/sessions', 'POST', { provider: 'mock', model: 'mock', title: 'Unrelated foreground conversation' });
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'chat',session:${q(other.id)}}}))`);
  const background = await call('source', 'widget_inspect', { id, revisionHash: second.headRevision });
  assert.equal(background.build.ok, true);
  const backgroundReload = await call('source', 'widget_reload', { id });
  assert.equal(backgroundReload.page.status, 'background', q(backgroundReload));
  assert.match(backgroundReload.nextStep, /Repeated activation or reload will not/);
  assert.equal(await js('new URL(location.href).searchParams.get("session")'), other.id);
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'chat',session:${q(session.id)}}}))`);
  currentTarget = await assertReady(await call('source', 'widget_open', { id }), second.headRevision);
  assert.equal((await invoke(currentTarget, 'readBoard')).result.count, 5);
  check('background debugging and reload leave foreground focus unchanged; opening the original conversation recovers its working target');
};
