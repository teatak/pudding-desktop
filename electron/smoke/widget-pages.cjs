const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { webContents } = require("electron");

// Host persistence contracts, independent of Hub games and their evolving UI.
// Run twice with the first report's fixtureHome as PUDDING_SMOKE_RESTORE_HOME.
module.exports = async ({ api, js, waitFor, check, screenshot, window, token, home, restore }) => {
  const q = JSON.stringify;
  const fixture = path.join(home, "widget-pages-fixture.json");
  const source = `import {pudding,useWidgetState,useWidgetInteraction} from '@pudding/widget';
    async function increment(){
      const state=pudding.state.read();
      await pudding.state.write({expectedVersion:state.version,data:{...state.data,count:Number(state.data.count||0)+1,opaque:'unrevealed-test-value'}});
    }
    pudding.interaction.onResume(async()=>{
      const state=pudding.state.read();
      await pudding.state.write({expectedVersion:state.version,data:{...state.data,resumes:Number(state.data.resumes||0)+1}});
    });
    export default function App(){const state=useWidgetState(),run=useWidgetInteraction();return <main>
      <h1>State fixture v1</h1><output id="count">{Number(state.data.count||0)}</output>
      <output id="resumes">{Number(state.data.resumes||0)}</output>
      <output id="opaque">{state.data.opaque==='unrevealed-test-value'?'saved':'empty'}</output>
      <output id="run-status">{run?.status||'none'}</output><output id="run-id">{run?.id||''}</output>
      <button id="start" onClick={()=>void pudding.interaction.connect({sessionIDs:[]})}>Start</button>
      <button id="increment" onClick={()=>void increment()}>Increment</button>
      <button id="resume" disabled={run?.status!=='paused'} onClick={()=>void pudding.interaction.resume()}>Resume</button>
    </main>}`;
  const navigate = item => js(`(async()=>{
    const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();
    await router.navigate({to:'/',search:{view:'studio',item:${q(item.id)}}});
  })()`);
  const selector = item => `webview[data-session-id="library"][data-widget-guest^="${item.id}:"][data-widget-ready="true"]`;
  async function guest(item) {
    await waitFor(() => js(`!!document.querySelector(${q(selector(item))})`), "widget hydrated");
    const page = webContents.fromId(await js(`document.querySelector(${q(selector(item))}).getWebContentsId()`));
    await waitFor(() => page.executeJavaScript("!!document.querySelector('#count')"), "fixture mounted");
    return page;
  }
  async function open(item) { await navigate(item); return guest(item); }
  const text = (page, id) => page.executeJavaScript(`document.getElementById(${q(id)}).textContent`);
  const targets = () => js("import('/src/studio/interactionRuntime.ts').then(m=>m.listWidgetTargets('library'))");
  async function target(item) {
    await waitFor(async () => (await targets()).some(t => t.itemID === item.id), "target registered");
    return (await targets()).find(t => t.itemID === item.id);
  }
  async function click(page, id) {
    await waitFor(() => page.executeJavaScript(`!document.getElementById(${q(id)}).disabled`), `${id} enabled`);
    await page.executeJavaScript(`document.getElementById(${q(id)}).click()`);
  }
  async function increment(page, expected) {
    await click(page, "increment");
    await waitFor(async () => await text(page, "count") === String(expected), "page state committed");
  }
  async function resume(page, expected) {
    assert.equal(await text(page, "run-status"), "paused");
    await click(page, "resume");
    await waitFor(async () => await text(page, "run-status") === "running" && await text(page, "resumes") === String(expected), "run and author callback resumed");
    assert.equal(await text(page, "resumes"), String(expected), "author resume callback committed");
  }
  async function reload(contents) {
    const loaded = new Promise(resolve => contents.once("did-finish-load", resolve));
    contents.reload();
    await loaded;
  }
  async function activate(item, appSource) {
    let draft = await api(`/studio/items/${item.id}/draft`, "POST", {});
    for (const [file, content] of Object.entries({
      "widget.json": q({schemaVersion:1,sdkVersion:"1.2.0",entry:"src/App.tsx",sources:{},operations:{}}),
      "src/App.tsx": appSource,
    })) draft = await api(`/studio/items/${item.id}/draft/file`, "PUT", {path:file,content,expectedDraftHash:draft.draftHash});
    item = await api(`/studio/items/${item.id}/draft/commit`, "POST", {expectedDraftHash:draft.draftHash,clientRequestID:randomUUID()});
    const build = await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);
    assert.equal(build.ok, true, q(build.diagnostics));
    return api(`/studio/items/${item.id}/activate`, "POST", {expectedRevision:item.revision,revisionHash:item.headRevision});
  }
  if (!restore) {
    const item = await activate(await api("/studio/items", "POST", {kind:"widget",name:"Page state fixture"}), source);
    let page = await open(item);
    await click(page, "start");
    await waitFor(async () => await text(page, "run-status") === "running", "run connected");
    let previousRunID = await text(page, "run-id");
    await increment(page, 1);
    await increment(page, 2);
    await activate(item, source.replace("State fixture v1", "State fixture v2"));
    await navigate(item);
    await waitFor(() => js("!!document.querySelector('[data-widget-update]')"), "update notice");
    assert.equal((await api(`/studio/items/${item.id}/pages/select`, "POST", {scope:"library"})).revisionHash, item.activeRevision);
    assert.equal((await guest(item)).id, page.id);
    check("activating a new default keeps an open page pinned to its source revision");

    let previousTarget = await target(item);
    await reload(page);
    page = await guest(item);
    assert.equal(await text(page, "count"), "2");
    // Core restores the participant definition into a new paused run, never
    // reviving the old scheduling identity (OpenWidgetPage's contract).
    assert.notEqual(await text(page, "run-id"), previousRunID);
    assert.notEqual((await target(item)).targetID, previousTarget.targetID);
    assert.ok(!(await targets()).some(t => t.targetID === previousTarget.targetID));
    await resume(page, 1);
    await increment(page, 3);
    check("guest reload restores state, replaces its target and invokes the author resume callback");

    previousTarget = await target(item);
    previousRunID = await text(page, "run-id");
    await reload(window.webContents);
    page = await guest(item);
    assert.equal(await text(page, "count"), "3");
    assert.notEqual(await text(page, "run-id"), previousRunID);
    assert.notEqual((await target(item)).targetID, previousTarget.targetID);
    assert.ok(!(await targets()).some(t => t.targetID === previousTarget.targetID));
    await resume(page, 2);
    await increment(page, 4);
    check("renderer restart preserves state and restores a paused run without retaining stale targets");

    await api(`/studio/items/${item.id}/data`, "PUT", {
      revisionHash:(await api(`/studio/items/${item.id}`)).activeRevision,expectedVersion:0,data:{keep:"shared"},
    });
    assert.equal(await text(page, "opaque"), "saved");
    assert.equal(await page.executeJavaScript("document.body.innerText.includes('unrevealed-test-value')"), false);
    fs.writeFileSync(fixture, q({item,runID:await text(page, "run-id")}));
    await screenshot("widget-pages-before-exit");
    check("page state includes undisplayed fields independently of shared durable storage");
    return;
  }
  const {item,runID} = JSON.parse(fs.readFileSync(fixture, "utf8"));
  let page = await open(item);
  const current = await api(`/studio/items/${item.id}`);
  assert.notEqual(current.activeRevision, item.activeRevision);
  assert.equal((await api(`/studio/items/${item.id}/pages/select`, "POST", {scope:"library"})).revisionHash, item.activeRevision);
  await waitFor(() => js("!!document.querySelector('[data-widget-update]')"), "restored update notice");
  assert.equal(await text(page, "count"), "4");
  assert.equal(await text(page, "opaque"), "saved");
  assert.notEqual(await text(page, "run-id"), runID);
  await resume(page, 3);
  await increment(page, 5);
  check("full app and daemon restart retains the pinned revision, opaque state and paused run");

  const previousTarget = await target(item);
  await js(`(async()=>{
    const {translate}=await import('/src/i18n/index.ts');
    const label=translate('studio.closeTab')+' '+${q(item.name)};
    const close=Array.from(document.querySelectorAll('button')).find(b=>b.getAttribute('aria-label')===label);
    if(!close)throw new Error('Missing Studio close action: '+label);
    close.click();
  })()`);
  await waitFor(() => js(`!document.querySelector(${q(selector(item))})`), "explicit tab close");
  assert.ok(!(await targets()).some(t => t.targetID === previousTarget.targetID));
  page = await open(item);
  assert.equal((await api(`/studio/items/${item.id}/pages/select`, "POST", {scope:"library"})).revisionHash, current.activeRevision);
  assert.equal(await text(page, "count"), "0");
  assert.equal(await text(page, "resumes"), "0");
  assert.equal(await text(page, "opaque"), "empty");
  assert.equal(await text(page, "run-status"), "none");
  assert.deepEqual((await api(`/studio/items/${item.id}/data`)).data, {keep:"shared"});
  check("explicit close/reopen uses the active source and clears page/run bindings while keeping durable storage");
  await screenshot("widget-pages-after-restart");
};
