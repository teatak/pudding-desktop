const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {Script} = require('node:vm');
const {webContents} = require('electron');

const name = 'Windows Widget acceptance';
const source = (label) => `import {useState} from 'react';
import {Card,CardContent,Button} from '@pudding/ui';
export default function App(){const [count,setCount]=useState(0);return <main className="p-6"><Card><CardContent className="space-y-4 p-6"><h1 className="text-xl font-semibold">${label}</h1><p>Windows native compiler / React / Tailwind</p><Button onClick={()=>setCount(count+1)}>Count {count}</Button></CardContent></Card></main>}`;

module.exports = async (ctx) => {
  const {api, token, js: execute, waitFor, click, check, screenshot, window, reportDir, restore, sessionID} = ctx;
  window.webContents.on('console-message', (details) => {
    if (details.level === 'error') console.error('[windows-widget] renderer:', details.message);
  });
  // Electron otherwise hides renderer exceptions behind "Script failed to execute".
  const js = async (expression) => {
    try { new Script(expression); }
    catch (error) { throw new Error(`Invalid smoke renderer expression: ${error.message}`); }
    const result = await execute(`(async()=>{try{return {value:await (${expression})}}catch(error){return {error:error?.stack || String(error)}}})()`);
    assert.equal(result.error, undefined, result.error);
    return result.value;
  };
  window.setContentSize(1280, 800);
  const stateFile = path.join(restore ? path.dirname(reportDir) : reportDir, 'widget-state.json');
  const selector = (id, hash) => `webview[data-session-id="library"][title="${name}"][data-widget-guest^="${id}:${hash}:"][data-widget-ready="true"]`;
  const select = async (id, hash) => {
    const search = {view:'studio',item:id,revision:hash};
    await js(`(async()=>{const {router}=await import('/src/main.tsx');const {invalidateStudioItems}=await import('/src/studio/client.ts');await invalidateStudioItems(router.options.context.queryClient);await router.navigate({to:'/',search:${JSON.stringify(search)}})})()`);
    await waitFor(() => js(`document.querySelector(${JSON.stringify(selector(id, hash))})?.closest('[data-widget-runtime]')?.dataset.presentation==='workspace'`), 'real Widget guest ready and visible', 45000);
  };
  const guest = async (id, hash) => webContents.fromId(await js(`document.querySelector(${JSON.stringify(selector(id, hash))}).getWebContentsId()`));
  const inspect = (id, hash) => js(`import('/src/studio/runtime.ts').then(m=>m.inspectWidget(${JSON.stringify(id)},${JSON.stringify(hash)},10000,'library'))`);
  const verifyRuntime = async (id, hash, label, shot) => {
    await select(id, hash);
    const result = await inspect(id, hash);
    assert.match(result.text, new RegExp(label));
    assert.match(result.text, /Count 0/, 'ephemeral React state is not canonical persistence');
    assert.deepEqual(result.errors, []);
    assert.equal(result.layout.horizontalOverflow, false);
    assert.match(result.screenshot, /^data:image\/png;base64,/);
    fs.writeFileSync(path.join(reportDir, `${shot}-guest.png`), Buffer.from(result.screenshot.split(',')[1], 'base64'));
    const page = await guest(id, hash);
    const isolation = await page.executeJavaScript(`({node:typeof window.require,process:typeof window.process,bridge:typeof window.puddingElectronDesktop,csp:document.querySelector('meta[http-equiv="Content-Security-Policy"]').content})`);
    assert.deepEqual([isolation.node, isolation.process, isolation.bridge], ['undefined','undefined','undefined']);
    assert.match(isolation.csp, /connect-src 'none'/);
    const point = await page.executeJavaScript(`(()=>{const r=document.querySelector('button').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
    for (const type of ['mouseMove','mouseDown','mouseUp']) page.sendInputEvent({type,...point,...(type==='mouseMove'?{}:{button:'left',clickCount:1})});
    await waitFor(async()=> (await page.executeJavaScript('document.body.innerText')).includes('Count 1'), 'native Widget interaction');
    await page.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    await screenshot(shot);
    check(`${shot}: real guest renders exact source, native click works, CSP/Node isolation and screenshot pass`);
  };
  if (restore) {
    const expected = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    const item = await api(`/studio/items/${expected.id}`);
    assert.equal(item.activeRevision, expected.hash);
    assert.equal(item.headRevision, expected.hash);
    assert.equal((await api(`/studio/items/${item.id}/revisions`)).revisions.length, 2);
    const revision = await api(`/studio/items/${item.id}/revisions/${expected.hash}`);
    assert.equal(revision.package.files['src/App.tsx'], source('Saved version 2'));
    const draft = await api(`/studio/items/${item.id}/draft`);
    assert.equal(draft.draftHash, expected.draftHash);
    const draftFile = await api(`/studio/items/${item.id}/draft/file?path=src%2FApp.tsx`);
    assert.equal(draftFile.content, source('Pending draft 3'));
    const mounts = await api(`/sessions/${expected.sessionID}/studio/mounts`);
    assert.ok(mounts.items.some(mount => mount.itemID === item.id && mount.sessionID === expected.sessionID), 'session resource mount survives daemon restart');
    check('fresh Electron and daemon recover two immutable versions, active revision, pending draft and session mount from canonical storage');
    await verifyRuntime(item.id, expected.hash, 'Saved version 2', 'widget-restored');
    return;
  }

  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'studio'}}))`);
  await waitFor(() => js(`!!document.querySelector('[data-widget-template="blank"]')`), 'Studio blank Widget entry');
  await click('[data-widget-template="blank"]');
  await waitFor(() => js(`new URL(location.href).searchParams.get('widgetDraft')==='new'`), 'creation request draft');
  assert.equal((await api('/studio/items')).items.length, 0, 'UI request does not prematurely create business content');
  check('Windows Studio creation entry opens an authoring request without fabricated content');
  await api(`/sessions/${sessionID}`, 'PATCH', {activeMode:'code',modeLease:'session'});
  await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.navigate({to:'/',search:{session:${JSON.stringify(sessionID)}}});const {createWidgetSourceTools}=await import('/src/mcp/widgetSourceTools.ts');window.__windowsWidgetTools=createWidgetSourceTools(${JSON.stringify(token)},router.options.context.queryClient)})()`);
  check('Widget authoring tools initialized in the Code session');
  const tool = async (method, args) => {
    const result = await js(`window.__windowsWidgetTools.find(t=>t.name===${JSON.stringify(method)}).handler({...${JSON.stringify(args)},_pudding_session_id:${JSON.stringify(sessionID)}})`);
    return JSON.parse(result.content.find(c=>c.type==='text').text);
  };
  const opened = await tool('widget_draft_open', {name,clientRequestID:require('node:crypto').randomUUID()});
  check('canonical Widget draft created through the authoring tool');
  let draft = opened.draft;
  const id = opened.widget.id;
  const write = async (file, content) => {
    draft = await api(`/studio/items/${id}/draft/file`, 'PUT', {path:file, content, expectedDraftHash:draft.draftHash});
  };
  await write('widget.json', JSON.stringify({schemaVersion:1,sdkVersion:'1',entry:'src/App.tsx',sources:{},operations:{}}));
  await write('src/App.tsx', source('Created version 1'));
  const first = await tool('widget_commit', {id,expectedDraftHash:draft.draftHash});
  await verifyRuntime(id, first.revisionHash, 'Created version 1', 'widget-created');
  await click('[data-widget-activate]');
  await waitFor(async()=> (await api(`/studio/items/${id}`)).activeRevision === first.revisionHash, 'activate first exact revision');
  check('real TypeScript/esbuild/Tailwind build receipt permits UI activation of the first saved revision');

  await require('./widget-code-edit.cjs')(ctx);
  draft = await api(`/studio/items/${id}/draft`, 'POST', {});
  await write('src/App.tsx', source('Saved version 2'));
  assert.equal((await api(`/studio/items/${id}`)).activeRevision, first.revisionHash, 'draft editing never replaces running source');
  const second = await tool('widget_commit', {id,expectedDraftHash:draft.draftHash});
  assert.notEqual(second.revisionHash, first.revisionHash);
  await verifyRuntime(id, second.revisionHash, 'Saved version 2', 'widget-edited');
  await click('[data-widget-activate]');
  await waitFor(async()=> (await api(`/studio/items/${id}`)).activeRevision === second.revisionHash, 'activate edited exact revision');
  draft = await api(`/studio/items/${id}/draft`, 'POST', {});
  await write('src/App.tsx', source('Pending draft 3'));
  fs.writeFileSync(stateFile, JSON.stringify({id,sessionID,hash:second.revisionHash,draftHash:draft.draftHash},null,2));
  check('edited version is saved and active; a newer uncommitted draft remains separate for restart verification');
};
