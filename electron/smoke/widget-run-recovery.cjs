const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { webContents } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({ api, js, waitFor, check, screenshot, token, home }) => {
  const q = JSON.stringify;
  const descriptor = JSON.parse(fs.readFileSync(path.join(home, 'mcp', 'widget-mcp.json'), 'utf8'));
  let requestID = 0;
  async function rpc(sessionID, method, params) {
    const response = await fetch(descriptor.url, { method: 'POST', headers: {
      'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${descriptor.token}`,
      ...(sessionID ? { 'mcp-session-id': sessionID, 'mcp-protocol-version': '2025-06-18' } : {}),
    }, body: q({ jsonrpc: '2.0', id: ++requestID, method, params }) });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(!body.error, q(body));
    return { result: body.result, sessionID: response.headers.get('mcp-session-id') };
  }
  const initialize = () => rpc(null, 'initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'Recovery fixture', version: '1' }, capabilities: {} });
  const join = async (sessionID, input = {}) => {
    const { result } = await rpc(sessionID, 'tools/call', { name: 'widget_join', arguments: input });
    assert.ok(!result.isError, q(result));
    return result._meta?.pudding?.canonical ?? JSON.parse(result.content[0].text);
  };
  let channel = (await initialize()).sessionID;
  await waitFor(async()=>!(await rpc(channel,'tools/call',{name:'widget_targets',arguments:{}})).result.isError,'MCP renderer registered');
  const player = await join(channel);
  let item = await api('/studio/items','POST',{kind:'widget',name:'Activity recovery fixture'});
  let draft = await api(`/studio/items/${item.id}/draft`,'POST',{});
  const source = `import {useState} from 'react';
    import {pudding,useWidgetInteraction,useWidgetState} from '@pudding/widget';
    pudding.interaction.onResume(async()=>{
      const s=pudding.state.read();await pudding.state.write({expectedVersion:s.version,data:{...s.data,resumes:Number(s.data.resumes||0)+1}});
    });
    export default function App(){const [count,setCount]=useState(0),run=useWidgetInteraction(),state=useWidgetState();
      return <main><h1>Activity fixture</h1><p id="local">{count}</p><button id="counter" onClick={()=>setCount(c=>c+1)}>Count</button>
      <button id="start" onClick={async()=>{await pudding.interaction.connect({sessionIDs:[${q(player.participantID)}]});const s=pudding.state.read();await pudding.state.write({expectedVersion:s.version,data:{marker:'saved',resumes:0}})}}>Start</button>
      <button id="pause" onClick={()=>pudding.interaction.pause()}>Pause</button>
      <button id="continue" onClick={()=>pudding.interaction.resume()}>Continue</button>
      <pre id="run">{JSON.stringify(run)}</pre><pre id="saved">{JSON.stringify(state.data)}</pre></main>}`;
  for(const [path,content] of Object.entries({
    'widget.json':JSON.stringify({schemaVersion:1,sdkVersion:'1',entry:'src/App.tsx',sources:{},operations:{}}),
    'src/App.tsx':source,
  })) draft = await api(`/studio/items/${item.id}/draft/file`,'PUT',{path,content,expectedDraftHash:draft.draftHash});
  item = await api(`/studio/items/${item.id}/draft/commit`,'POST',{expectedDraftHash:draft.draftHash,clientRequestID:randomUUID()});
  const built = await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);
  assert.equal(built.ok,true,JSON.stringify(built.diagnostics));
  item = await api(`/studio/items/${item.id}/activate`,'POST',{expectedRevision:item.revision,revisionHash:item.headRevision});
  await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{view:'studio',item:${q(item.id)}}})})()`);
  const selector = `webview[data-widget-ready="true"][data-session-id="library"][data-widget-guest^="${item.id}:"]`;
  await waitFor(()=>js(`!!document.querySelector(${q(selector)})`),'activity guest ready');
  const guestID = await js(`document.querySelector(${q(selector)}).getWebContentsId()`);
  const guest = webContents.fromId(guestID);
  const run = () => guest.executeJavaScript(`JSON.parse(document.querySelector('#run').textContent)`);
  const saved = () => guest.executeJavaScript(`JSON.parse(document.querySelector('#saved').textContent)`);
  await guest.executeJavaScript(`document.querySelector('#counter').click();document.querySelector('#start').click()`);
  await waitFor(async()=>!!(await run())?.id && (await saved()).marker==='saved','activity connected and saved');
  const first = await run();
  await fetch(descriptor.url, { method: 'DELETE', headers: { authorization: `Bearer ${descriptor.token}`, 'mcp-session-id': channel } });
  await waitFor(async()=>(await js('window.puddingElectronDesktop.widgetMCP.clients()')).some(p=>p.id===player.participantID&&!p.connected),'original MCP player disconnects');
  const target = await js(`import('/src/studio/interactionRuntime.ts').then(m=>m.listWidgetTargets("library").find(t=>t.itemID===${q(item.id)}).targetID)`);
  await js(`(()=>{const original=window.fetch;window.__activityOutage=true;window.fetch=async(input,init)=>{
    if(window.__activityOutage&&String(input).includes('/widget-runs/${first.id}')){
      return new Response(JSON.stringify({error:'service unavailable'}),{status:503,headers:{'content-type':'application/json'}});
    }return original(input,init);
  }})()`);
  await waitFor(async()=>(await run()).reason==='connection_lost','heartbeat loss pauses the activity locally');
  assert.deepEqual((await run()).participants,first.participants);
  assert.equal(await js(`!!document.querySelector('[data-widget-error]')`),false,'Core outages do not show host banners');
  check('Core outage is handled silently while preserving participants, the page and local state');

  // The real daemon lease expires while requests are unavailable. Background
  // retries then restore it without requiring a manual recovery action.
  const lostAt=Date.now();
  await waitFor(()=>Date.now()-lostAt>=46_000,'daemon lease expires during the outage',48_000);
  assert.equal(await js(`!!document.querySelector('[data-widget-error]')`),false);
  await js(`window.__activityOutage=false`);
  await waitFor(async()=>(await run())?.id!==first.id,'expired lease automatically restored without reload');
  const restored = await run();
  assert.equal(restored.status,'paused');
  assert.equal(restored.reason,'connection_lost');
  assert.deepEqual(restored.participants,first.participants);
  assert.deepEqual(restored.receipts,[]);
  assert.equal(await js(`document.querySelector(${q(selector)}).getWebContentsId()`),guestID);
  assert.equal(await guest.executeJavaScript(`document.querySelector('#local').textContent`),'1');
  assert.deepEqual(await saved(),{marker:'saved',resumes:0});
  assert.equal(await js(`import('/src/studio/interactionRuntime.ts').then(m=>m.listWidgetTargets("library").find(t=>t.itemID===${q(item.id)}).targetID)`),target);
  check('expired activity restores the same players, target and state, and waits for offline MCP players');
  await js(`(()=>{const original=window.fetch;window.__resumeRequests=0;window.fetch=async(input,init)=>{
    const response=await original(input,init);
    if(String(input).includes('/widget-runs/')&&init?.method==='PATCH'&&JSON.parse(init.body).action==='resume'){
      window.__resumeRequests++;if(window.__resumeRequests===1)return new Response(JSON.stringify({error:'lost resume response'}),{status:503,headers:{'content-type':'application/json'}});
    }return response;
  }})()`);
  channel = (await initialize()).sessionID;
  const rejoined = await join(channel, { resumeToken: player.resumeToken });
  assert.equal(rejoined.participantID, player.participantID);
  await waitFor(async()=>(await run()).status==='running'&&(await saved()).resumes===1,'original MCP reconnect automatically continues once');
  assert.equal(await js('window.__resumeRequests'),1,'lost response is confirmed by heartbeat instead of repeating resume');
  check('original MCP reconnection resumes once without a click, including a lost resume response');
  const recoveredID=(await run()).id;
  await js(`(()=>{const original=window.fetch;window.__transientFailure=false;window.__transientAttempts=0;window.fetch=async(input,init)=>{
    if(String(input).includes('/widget-runs/${recoveredID}')&&init?.method==='PATCH'){
      window.__transientAttempts++;
      if(!window.__transientFailure){window.__transientFailure=true;return new Response(JSON.stringify({error:'temporary failure'}),{status:503,headers:{'content-type':'application/json'}});}
    }return original(input,init);
  }})()`);
  await waitFor(async()=>await js(`window.__transientAttempts>=2`)&&(await run()).status==='running','transient failure automatically recovers the live lease');
  assert.equal((await run()).id,recoveredID);
  assert.equal((await saved()).resumes,1,'reconnection does not invoke the resume handler again');
  assert.equal(await js(`!!document.querySelector('[data-widget-error]')`),false);
  check('transient failures recover the existing live lease silently without extra resume actions');
  await guest.executeJavaScript(`document.querySelector('#pause').click()`);
  await waitFor(async()=>(await run()).status==='paused','user pauses activity');
  await js(`(()=>{const original=window.fetch;window.__manualOutage=true;window.fetch=(input,init)=>window.__manualOutage&&String(input).includes('/widget-runs/${recoveredID}')?Promise.resolve(new Response(JSON.stringify({error:'service unavailable'}),{status:503,headers:{'content-type':'application/json'}})):original(input,init)})()`);
  await waitFor(async()=>(await run()).reason==='connection_lost','paused activity loses Core connection');
  const manualLostAt=Date.now();
  await waitFor(()=>Date.now()-manualLostAt>=46_000,'manually paused lease expires during the outage',48_000);
  await js('window.__manualOutage=false');
  await waitFor(async()=>(await run()).id!==recoveredID&&(await run()).reason!=='connection_lost','paused activity restores its expired lease');
  assert.equal((await run()).status,'paused');
  assert.equal((await saved()).resumes,1);
  await guest.executeJavaScript(`document.querySelector('#continue').click()`);
  await waitFor(async()=>(await run()).status==='running'&&(await saved()).resumes===2,'manual pause still needs explicit continuation');
  await screenshot('widget-run-recovered');
  check('Core reconnection preserves a manual pause even after lease expiry until the user explicitly continues');
};
