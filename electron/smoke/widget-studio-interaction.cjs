const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { webContents } = require('electron');

module.exports = async ({ api, js, waitFor, click, check, screenshot, token }) => {
  const q = JSON.stringify;
  let item = await api('/studio/items', 'POST', { kind: 'widget', name: 'Studio interaction fixture' });
  let draft = await api(`/studio/items/${item.id}/draft`, 'POST', {});
  const source = `import {pudding,useStorage,useWidgetInteraction} from '@pudding/widget'; import {useState} from 'react'; import {z} from 'zod';
  pudding.defineInterface({name:'addCard',description:'Add a card',input:z.object({title:z.string()}),run:async({title})=>{
    const saved=await pudding.storage.read(); const cards=Array.isArray(saved.data.cards)?saved.data.cards:[];
    await pudding.storage.write({expectedVersion:saved.version,data:{cards:[...cards,title]}});return {added:title};
  }});
  export default function App(){const saved=useStorage(),run=useWidgetInteraction();const [candidates,setCandidates]=useState<Awaited<ReturnType<typeof pudding.interaction.candidates>>|null>(null);
    const portrait=candidates?.sessions.find(s=>s.name==='小布')?.model.icon;
    return <main><h1>Studio cards</h1><p>{JSON.stringify(saved.data?.data.cards||[])}</p>
      <button id="candidates" onClick={async()=>setCandidates(await pudding.interaction.candidates())}>List players</button>
      <button id="invite-assistant" disabled={!candidates} onClick={async()=>{
        const assistant=candidates?.sessions.find(s=>s.name==='小布');if(!assistant)throw new Error('Assistant candidate missing');
        await pudding.interaction.connect({sessionIDs:[assistant.id]});
        await pudding.interaction.notify({id:'assistant-invite',audience:{kind:'all'},delivery:'inform',topic:'invitation',message:'Assistant player invitation fixture'});
      }}>Invite assistant</button>
      {portrait&&<img id="assistant-icon" src={portrait} width="128" height="128" alt="Assistant appearance"/>}
      <pre hidden id="candidate-data">{JSON.stringify(candidates)}</pre><pre hidden id="activity-data">{JSON.stringify(run)}</pre></main>}`;
  for (const [path, content] of Object.entries({
    'widget.json': JSON.stringify({ schemaVersion: 1, sdkVersion: '1', entry: 'src/App.tsx', sources: {}, operations: {} }),
    'src/App.tsx': source,
  })) draft = await api(`/studio/items/${item.id}/draft/file`, 'PUT', { path, content, expectedDraftHash: draft.draftHash });
  item = await api(`/studio/items/${item.id}/draft/commit`, 'POST', { expectedDraftHash: draft.draftHash, clientRequestID: randomUUID() });
  const built = await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);
  assert.equal(built.ok, true, JSON.stringify(built.diagnostics));
  item = await api(`/studio/items/${item.id}/activate`, 'POST', { expectedRevision: item.revision, revisionHash: item.headRevision });
  const first = await api('/sessions', 'POST', { provider: 'mock', model: 'mock', title: 'Studio session A' });
  const second = await api('/sessions', 'POST', { provider: 'mock', model: 'mock', title: 'Studio session B' });
  const call = (session, name, args = {}) => js(`import('/src/mcp/widgetInteractionTools.ts').then(m=>m.createWidgetInteractionTools(${q(token)}).find(t=>t.name===${q(name)}).handler(${q({ ...args, _pudding_session_id: session.id })}))`);
  const data = (result) => { assert.notEqual(result.isError, true, JSON.stringify(result)); return JSON.parse(result.content[0].text); };
  const targets = async (session) => data(await call(session, 'widget_targets')).targets;
  const navigate = (search) => js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:${q(search)}})})()`);
  await navigate({ view: 'studio', item: item.id });
  const guest = `webview[data-widget-ready="true"][data-session-id="library"][data-widget-guest^="${item.id}:"]`;
  await waitFor(() => js(`!!document.querySelector(${q(guest)})`), 'Studio widget ready before choosing a session');
  assert.deepEqual(await targets(first), []);
  assert.deepEqual(await targets(second), []);
  await click('[data-studio-conversation-toggle]');
  const choose = async (session) => {
    await click('[data-ai-request-session]');
    await waitFor(() => js(`!!document.querySelector('[data-ai-session-title="${session.title}"]')`), 'session choice visible');
    await click(`[data-ai-session-title="${session.title}"]`);
    await waitFor(async () => (await targets(session)).some(t => t.itemID === item.id), 'selected Studio session discovers library page');
  };
  const invoke = async (session, title) => {
    const target = (await targets(session)).find(t => t.itemID === item.id);
    const snapshot = data(await call(session, 'widget_observe', { targetID: target.targetID, include: ['interfaces'] }));
    assert.ok(snapshot.interfaces.some(i => i.name === 'addCard'));
    data(await call(session, 'widget_invoke', { targetID: target.targetID, name: 'addCard', input: { title }, expectedStateVersion: snapshot.stateVersion }));
    return target;
  };
  await choose(first);
  await invoke(first, 'A wrote this');
  assert.deepEqual(await targets(second), []);
  assert.deepEqual((await api(`/sessions/${first.id}/studio/mounts`)).items, [], 'Studio access needs no extra conversation mount');
  check('opening a Studio widget before choosing a conversation supports discovery and real storage writes');
  const old = (await targets(first))[0];
  await choose(second);
  assert.deepEqual(await targets(first), []);
  await assert.rejects(call(first, 'widget_observe', { targetID: old.targetID }), /unavailable/);
  await invoke(second, 'B wrote this');
  const refreshLabel = await js(`import('/src/i18n/index.ts').then(m=>m.translate('studio.refresh'))`);
  await click(`button[aria-label=${q(refreshLabel)}]`);
  await waitFor(async () => (await targets(second)).some(t => t.itemID === item.id && t.targetID !== old.targetID), 'refresh replaces target but preserves selected conversation');
  await assert.rejects(call(second, 'widget_observe', { targetID: old.targetID }), /expired/);
  await invoke(second, 'B after reload');
  assert.deepEqual((await api(`/studio/items/${item.id}/data`)).data.cards, ['A wrote this', 'B wrote this', 'B after reload']);
  check('switching conversations revokes the previous session; refreshing retains the new session and persisted cards');
  await navigate({ view: 'tasks' });
  await waitFor(async () => (await targets(second)).length === 0, 'hidden Studio widget revokes standalone access');
  await navigate({ view: 'studio', item: item.id });
  await waitFor(async () => (await targets(second)).some(t => t.itemID === item.id), 'returning restores chosen session access');
  await invoke(second, 'B after returning');
  assert.equal((await api(`/studio/items/${item.id}/data`)).data.cards.length, 4);
  await screenshot('studio-widget-interaction');
  check('hiding and reopening Studio restores access only to its selected conversation');
  const snapshot=await js(`import('/src/api/assistant.ts').then(async m=>{const s=await m.openAssistant(${q(token)},{locale:'zh-CN',provider:'mock',model:'mock'});return m.saveAssistant(${q(token)},{expectedRevision:s.assistant.revision,name:'小布',userName:'',communicationPreference:'',appearance:{...s.assistant.appearance,palette:'crimson',body:'devil',headwear:'horns',eyes:'mischief',mouth:'fangs',eyewear:'domino',backwear:'wings'}})})`);
  const assistantID=snapshot.assistant.sessionID;
  assert.ok(assistantID);
  assert.equal((await api('/sessions')).sessions.some(s=>s.id===assistantID),false,'assistant remains hidden from ordinary recent sessions');
  const page=webContents.fromId(await js(`document.querySelector(${q(guest)}).getWebContentsId()`));
  await page.executeJavaScript(`document.querySelector('#candidates').click()`);
  await waitFor(()=>page.executeJavaScript(`JSON.parse(document.querySelector('#candidate-data').textContent)?.sessions.some(s=>s.id===${q(assistantID)}&&s.name==='小布')`),'assistant is available as a player');
  const candidates=await page.executeJavaScript(`JSON.parse(document.querySelector('#candidate-data').textContent)`);
  assert.equal(candidates.sessions.filter(s=>s.id===assistantID).length,1);
  assert.equal(candidates.sessions.find(s=>s.id===assistantID).model.id,'mock');
  const portrait=candidates.sessions.find(s=>s.id===assistantID).model.icon;
  assert.ok(portrait.startsWith('data:image/svg+xml,'));
  assert.ok(decodeURIComponent(portrait.split(',').slice(1).join(',')).includes('data-palette="crimson"'));
  await waitFor(()=>page.executeJavaScript(`document.querySelector('#assistant-icon')?.complete&&document.querySelector('#assistant-icon').naturalWidth===128`),'assistant portrait loads as a widget image');
  await screenshot('assistant-widget-icon-crimson');
  await page.executeJavaScript(`document.querySelector('#invite-assistant').click()`);
  await waitFor(()=>page.executeJavaScript(`JSON.parse(document.querySelector('#activity-data').textContent)?.participants.some(p=>p.kind==='session'&&p.name==='小布')`),'assistant occupies a real session participant');
  await waitFor(async()=>(await api(`/sessions/${assistantID}/messages`)).messages.filter(m=>m.text.includes('Assistant player invitation fixture')).length===1,'assistant receives one canonical activity invitation');
  assert.equal((await api('/sessions')).sessions.some(s=>s.id===assistantID),false);
  check('the existing assistant appears once in player candidates, can be explicitly selected and receives activity notices without appearing in recent sessions');
  await js(`import('/src/api/assistant.ts').then(m=>m.saveAssistant(${q(token)},{expectedRevision:${snapshot.assistant.revision},name:'小布',userName:'',communicationPreference:'',appearance:{...${q(snapshot.assistant.appearance)},palette:'blue',body:'cat',headwear:'none'}}))`);
  await page.executeJavaScript(`document.querySelector('#candidates').click()`);
  await waitFor(()=>page.executeJavaScript(`document.querySelector('#assistant-icon')?.src!==${q(portrait)}&&document.querySelector('#assistant-icon').complete`),'candidate refresh uses the current assistant outfit');
  await screenshot('assistant-widget-icon-blue');
  check('assistant player icons use the chosen appearance and refresh when the outfit changes; model metadata stays unchanged');
};
