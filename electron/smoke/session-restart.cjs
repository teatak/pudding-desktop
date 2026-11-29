const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {webContents} = require('electron');

module.exports = async ({api,token,js,waitFor,click,check,screenshot,home,restore}) => {
  const q = JSON.stringify;
  const base = process.env.PUDDING_SMOKE_BROWSER_URL;
  const fixturePath = path.join(home, 'session-restart.json');
  const navigate = sessionID => js(`import('/src/main.tsx').then(async({router})=>{await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{session:${q(sessionID)}}})})`);
  const select = (sessionID, key) => js(`import('/src/state/workspaceStore.ts').then(m=>m.openWorkspaceTab(${q(sessionID)},${q(key)}))`);
  const ui = sessionID => js(`import('/src/state/workspaceStore.ts').then(m=>m.getWorkspaceSessionUI(${q(sessionID)}))`);
  const live = sessionID => js(`window.puddingElectronBrowser.listTabs({sessionID:${q(sessionID)}}).then(r=>r.tabs.filter(t=>t.runtimeID))`);
  const counts = () => fetch(base+'/counts').then(r=>r.json());
  const widgetSelector = (f, item) => `webview[data-session-id="${f.session.id}"][data-widget-guest^="${item.id}:"][data-widget-ready="true"]`;
  async function widgetGuest(f, item) {
    const selector = widgetSelector(f,item);
    await waitFor(()=>js(`!!document.querySelector(${q(selector)})`),'widget guest ready');
    const guest = webContents.fromId(await js(`document.querySelector(${q(selector)}).getWebContentsId()`));
    await waitFor(()=>guest.executeJavaScript("!!document.querySelector('#saved')"),'widget source mounted');
    return guest;
  }
  async function browserGuest(f, name) {
    const tab = f.tabs[name];
    await waitFor(async()=> (await live(f.session.id)).some(t=>t.tabID===tab.id && !t.loading),`browser ${name} ready`);
    const snapshot = (await live(f.session.id)).find(t=>t.tabID===tab.id);
    const guest = webContents.fromId(Number(snapshot.runtimeID.split(':')[1]));
    await waitFor(()=>guest.executeJavaScript("!!document.querySelector('#draft')"),'browser fixture mounted');
    return guest;
  }
  async function createWidget(sessionID, name) {
    const source = `import {useState} from 'react';
      import {pudding,useWidgetState,useWidgetInteraction} from '@pudding/widget';
      pudding.interaction.onResume(()=>{});
      export default function App(){
        const saved=useWidgetState(),run=useWidgetInteraction(),[error,setError]=useState('');
        const act=(fn:()=>unknown)=>Promise.resolve().then(fn).catch(e=>setError(String(e)));
        return <main><h1>Restart widget</h1><p id="saved">{String(saved.data.count||0)}</p><p id="run">{run?.status||'none'}</p><p role="alert">{error}</p>
          <button id="save" onClick={()=>act(async()=>{await pudding.state.write({expectedVersion:saved.version,data:{count:7}});const s=await pudding.storage.read();await pudding.storage.write({expectedVersion:s.version,data:{note:'persisted'}})})}>Save</button>
          <button id="connect" onClick={()=>act(()=>pudding.interaction.connect({sessionIDs:[]}))}>Connect</button>
          <button id="resume" onClick={()=>act(()=>pudding.interaction.resume())}>Resume</button></main>;
      }`;
    let item = await api('/studio/items','POST',{kind:'widget',name,sourceSessionID:sessionID,clientRequestID:randomUUID(),initialFiles:{
      'widget.json':q({schemaVersion:1,sdkVersion:'1',entry:'src/App.tsx',sources:{},operations:{}}), 'src/App.tsx':source,
    }});
    const draft = await api(`/studio/items/${item.id}/draft`);
    item = await api(`/studio/items/${item.id}/draft/commit`,'POST',{expectedDraftHash:draft.draftHash,clientRequestID:randomUUID()});
    const build = await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);
    assert.equal(build.ok,true,q(build.diagnostics));
    item = await api(`/studio/items/${item.id}/activate`,'POST',{expectedRevision:item.revision,revisionHash:item.headRevision});
    const mount = await api(`/sessions/${sessionID}/studio/items/${item.id}/open`,'POST');
    return {item,mount};
  }

  if (!restore) {
    const session = await api('/sessions','POST',{provider:'mock',model:'mock',title:'Restart session'});
    const other = await api('/sessions','POST',{provider:'mock',model:'mock',title:'Background session'});
    await navigate(session.id);
    const widgets = [await createWidget(session.id,'Saved state'), await createWidget(session.id,'Dormant widget')];
    const f = {session,other,widgets,tabs:{},pid:process.pid};
    await navigate(session.id);
    await select(session.id,`studio:${widgets[0].mount.id}`);
    const widget = await widgetGuest(f,widgets[0].item);
    await widget.executeJavaScript("document.querySelector('#save').click()");
    await waitFor(()=>widget.executeJavaScript("document.querySelector('#saved').textContent==='7'"),'widget page state saved');
    await waitFor(async()=> (await api(`/studio/items/${widgets[0].item.id}/data`)).data.note==='persisted','widget storage saved');
    await widget.executeJavaScript("document.querySelector('#connect').click()");
    await waitFor(()=>widget.executeJavaScript("document.querySelector('#run').textContent==='running'"),'widget interaction running');
    assert.equal(await widget.executeJavaScript("document.querySelector('[role=alert]').textContent"),'');
    check('Widget commits page state and item storage, and starts an interaction');
    for (const name of ['a','b','c','d']) {
      const tab = await api(`/sessions/${session.id}/browser/tabs`,'POST');
      f.tabs[name] = await api(`/sessions/${session.id}/browser/tabs/${tab.id}/open`,'POST',{url:base+'/'+name});
    }
    const background = await api(`/sessions/${other.id}/browser/tabs`,'POST');
    await api(`/sessions/${other.id}/browser/tabs/${background.id}/open`,'POST',{url:base+'/other'});
    const a = await browserGuest(f,'a');
    await a.executeJavaScript("document.cookie='restart_cookie=kept; Max-Age=3600; Path=/';document.querySelector('#draft').value='not persisted'");
    await select(session.id,`browser:${f.tabs.a.id}`);
    await waitFor(async()=> (await ui(session.id)).tabOrder.filter(key=>/^(browser|studio):/.test(key)).length===6,'all browser and widget references retained');
    await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceTabOrder(${q(session.id)},${q([
      `studio:${widgets[1].mount.id}`,`browser:${f.tabs.b.id}`,`studio:${widgets[0].mount.id}`,
      `browser:${f.tabs.a.id}`,`browser:${f.tabs.c.id}`,`browser:${f.tabs.d.id}`,
    ])}))`);
    f.ui = await ui(session.id);
    assert.equal(await js(`!!document.querySelector(${q(widgetSelector(f,widgets[1].item))})`),false);
    assert.equal((await widgetGuest(f,widgets[0].item)).id, widget.id);
    fs.writeFileSync(fixturePath,q(f));
    await screenshot('before-full-exit');
    check('Mixed tab order and selection saved; inactive widget never mounted; loaded widget retained');
    return;
  }

  const f = JSON.parse(fs.readFileSync(fixturePath,'utf8'));
  assert.notEqual(process.pid,f.pid,'a new Electron process is required');
  await navigate(f.session.id);
  const a = await browserGuest(f,'a');
  await waitFor(async()=> (await ui(f.session.id)).tabOrder.length===f.ui.tabOrder.length,'saved tab list restored');
  assert.deepEqual(await ui(f.session.id),f.ui);
  assert.deepEqual((await live(f.session.id)).map(t=>t.tabID),[f.tabs.a.id]);
  assert.deepEqual(await counts(),{a:1});
  assert.equal(await js("document.querySelectorAll('webview[data-widget-guest]').length"),0);
  assert.match(await a.executeJavaScript('document.cookie'),/restart_cookie=kept/);
  assert.equal(await a.executeJavaScript("document.querySelector('#draft').value"),'initial');
  check('Full restart restores order, selection, URLs and persistent cookie; only selected browser loads once');

  // Closing a dormant tab must neither load it nor drop the other saved tabs.
  await api(`/sessions/${f.session.id}/browser/tabs/${f.tabs.c.id}/release`,'POST');
  await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['session',${q(f.session.id)},'browser','tabs']}))`);
  const listed = await api(`/sessions/${f.session.id}/browser/tabs`);
  assert.deepEqual(listed.tabs.map(t=>t.id).sort(),[f.tabs.a.id,f.tabs.b.id,f.tabs.d.id].sort());
  assert.deepEqual(await counts(),{a:1});
  check('Closing an unloaded browser preserves its dormant neighbours without loading any page');

  await js(`(()=>{const original=window.fetch;window.__restoreBrowserFetch=()=>{window.fetch=original};let failed=false;window.fetch=(input,init)=>{if(!failed&&String(input).endsWith('/browser/tabs/${f.tabs.b.id}/recover')){failed=true;return Promise.resolve(Response.json({error:'recovery unavailable'},{status:503}))}return original(input,init)}})()`);
  await select(f.session.id,`browser:${f.tabs.b.id}`);
  await waitFor(()=>js("!!document.querySelector('.pudding-browser-workspace-surface [role=alert] button')"),'visible recovery error');
  assert.deepEqual(await counts(),{a:1});
  await screenshot('lazy-recovery-error');
  await click('.pudding-browser-workspace-surface [role=alert] button');
  const b = await browserGuest(f,'b');
  await js('window.__restoreBrowserFetch()');
  check('A failed lazy recovery stays visible and retries successfully without starting other tabs');
  await b.executeJavaScript("document.querySelector('#draft').value='kept while switching'");
  await select(f.session.id,`browser:${f.tabs.a.id}`);
  await select(f.session.id,`browser:${f.tabs.b.id}`);
  assert.equal((await browserGuest(f,'b')).id,b.id);
  assert.equal(await b.executeJavaScript("document.querySelector('#draft').value"),'kept while switching');
  assert.deepEqual(await counts(),{a:1,b:1});
  check('Selecting another browser loads only that tab; switching back preserves its guest and input');

  await select(f.session.id,`studio:${f.widgets[0].mount.id}`);
  const widget = await widgetGuest(f,f.widgets[0].item);
  assert.equal(await widget.executeJavaScript("document.querySelector('#saved').textContent"),'7');
  assert.equal((await api(`/studio/items/${f.widgets[0].item.id}/data`)).data.note,'persisted');
  assert.equal(await widget.executeJavaScript("document.querySelector('#run').textContent"),'paused');
  await widget.executeJavaScript("document.querySelector('#resume').click()");
  await waitFor(()=>widget.executeJavaScript("document.querySelector('#run').textContent==='running'"),'restored widget resumes');
  assert.equal(await widget.executeJavaScript("document.querySelector('[role=alert]').textContent"),'');
  assert.equal(await js(`!!document.querySelector(${q(widgetSelector(f,f.widgets[1].item))})`),false);
  check('Widget opens lazily with saved page state, storage and paused interaction, then resumes normally');

  await navigate(f.other.id);
  await waitFor(async()=> (await api(`/sessions/${f.other.id}/browser/tabs`)).tabs.length===1,'background session metadata available');
  assert.deepEqual(await live(f.other.id),[]);
  assert.deepEqual(await counts(),{a:1,b:1});
  await navigate(f.session.id);
  assert.equal((await widgetGuest(f,f.widgets[0].item)).id,widget.id);
  check('Opening a collapsed background session does not load its browser; returning retains the widget');

  await api(`/sessions/${f.session.id}/browser/tabs/${f.tabs.d.id}/recover`,'POST');
  await browserGuest(f,'d');
  assert.deepEqual(await counts(),{a:1,b:1,d:1});
  assert.equal((await ui(f.session.id)).activeTab,`studio:${f.widgets[0].mount.id}`);
  check('Explicit background recovery loads only its target and preserves the selected widget');
  await screenshot('after-full-restart');
};
